"""[3][4] aggregate: 실패 영상 대체 연결과 결과 집계 (spec §5.5, 결정 0002-5·0003·0004-2).

action=replace
  대체되지 않은 FAILED 영상이 있으면 예비 영상 하나를 videoRefs에 넣고(replaces) 돌려준다.
  Step Functions는 그 영상으로 claim부터 다시 돌린 뒤 replace를 또 부른다. 없으면 replacement=null.
action=aggregate (기본)
  DONE 영상의 근거(videoId-index)와 매칭 요약으로 채널 단위 집계·시간대 근거·순위·지역 묶음을
  만들고 결과 JSON을 S3 results/{jobId}/result.json에 쓴다. 조회수 등 API 지표는 쓰지 않는다.
action=snapshot
  같은 집계를 지금까지 끝난(DONE) 영상만으로 만들어 results/{jobId}/live.json에 쓴다.
  상태·진행 중 영상은 건드리지 않는다. 분모는 끝난 영상의 채널뿐이다("지금까지 분석한 N개 채널").

한 줄 평(결정 0015): 최종 집계에서 아직 없는 영상만 Bedrock으로 만들어 S3에 두고 다시 쓴다.
실패해도 집계는 계속한다(그 영상의 한 줄 평만 빠진다). 중간 결과와 rerank는 저장된 것만 읽는다.
"""

import logging
from collections import defaultdict
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from botocore.exceptions import ClientError

from shared.clients.bedrock import GatewayChat
from shared.clients.highlight import HIGHLIGHT_VERSION, GatewayHighlighter, Highlighter
from shared.clients.secrets import SECRET_LLM_API_KEY, SECRET_LLM_BASE_URL, get_secret
from shared.data import city_hubs
from shared.repos import Repos, analysis_key, highlight_key, live_result_key, result_key, with_refs
from shared.rules.aggregation import (
    PlaceAggregate,
    aggregate_places,
    job_status,
    successful_channels,
)
from shared.rules.area import (
    area_groups,
    destination_key,
    duplicate_places,
    near_destination,
)
from shared.rules.evidence import choose_display_name
from shared.rules.highlight import (
    accept_highlights,
    choose_highlight,
    highlight_tasks,
    is_area_like,
)
from shared.rules.interests import place_theme_boosts
from shared.rules.ranking import is_everyday_store, rank_places
from shared.rules.replacement import choose_replacement
from shared.rules.taste import profile_of
from shared.schemas.common import Category
from shared.schemas.events import AggregateInput, AggregateOutput, ReplaceOutput, VideoTask
from shared.schemas.highlight import VideoHighlight, VideoHighlights
from shared.schemas.interpretation import InterpretationResult, link_to_observation
from shared.schemas.items import JobItem, PlaceEvidenceItem, VideoAnalysisItem, VideoRef
from shared.schemas.match import MatchSummary
from shared.schemas.observation import ObservationResult
from shared.schemas.result import EvidenceLink, Highlight, JobResult, ResultPlace, UnconfirmedPlace
from shared.settings import Settings

logger = logging.getLogger(__name__)

HIGHLIGHT_TIMEOUT_SEC = 25.0  # 호출 하나
# 모든 영상 합쳐 기다리는 시간. 재시도가 겹치면 호출만으로 Lambda 제한(120초)을 넘을 수 있다
HIGHLIGHT_DEADLINE_SEC = 40.0


@dataclass(frozen=True)
class Deps:
    settings: Settings
    repos: Repos
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    highlighter: Highlighter | None = None  # 없으면 저장된 한 줄 평만 읽는다


# ---------- replace ----------


def _uncovered_failures(refs: Sequence[VideoRef]) -> list[VideoRef]:
    attempted = {r.replaces for r in refs if r.replaces is not None}
    return [r for r in refs if r.state == "FAILED" and r.video_id not in attempted]


def replace(job_id: str, deps: Deps) -> ReplaceOutput:
    s, repos = deps.settings, deps.repos
    job = repos.jobs.require(job_id)
    if not _uncovered_failures(job.video_refs):
        return ReplaceOutput(job_id=job.job_id)
    analyzed = repos.video_analysis.done_video_ids(
        [sp.video_id for sp in job.spare_videos], s.analysis_version
    )
    chosen: list[VideoRef] = []

    def promote(j: JobItem) -> JobItem:
        chosen.clear()
        targets = _uncovered_failures(j.video_refs)
        pick = choose_replacement(
            j.spare_videos,
            j.video_refs,
            analyzed_video_ids=analyzed,
            max_replacements=s.max_replacements_per_job,
        )
        if not targets or pick is None:
            return j
        ref = VideoRef(
            video_id=pick.video_id,
            channel_id=pick.channel_id,
            analysis_version=s.analysis_version,
            replaces=targets[0].video_id,
        )
        chosen.append(ref)
        spares = [sp for sp in j.spare_videos if sp.video_id != pick.video_id]
        return with_refs(j, [*j.video_refs, ref]).model_copy(update={"spare_videos": spares})

    repos.jobs.mutate(job_id, promote, deps.clock())
    if not chosen:
        return ReplaceOutput(job_id=job.job_id)
    ref = chosen[0]
    return ReplaceOutput(
        job_id=job.job_id,
        replacement=VideoTask(
            job_id=job.job_id,
            video_id=ref.video_id,
            channel_id=ref.channel_id,
            analysis_version=ref.analysis_version,
        ),
    )


# ---------- aggregate ----------


def _summary(repos: Repos, ref: VideoRef) -> MatchSummary | None:
    try:
        return repos.blobs.get_model(
            analysis_key(ref.video_id, ref.analysis_version, "match"), MatchSummary
        )
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        raise


def _unconfirmed(summaries: Sequence[MatchSummary]) -> list[UnconfirmedPlace]:
    """같은 지점 후보 묶음(placeId 집합)은 하나로 합치고 이름은 나온 순서대로 모은다."""
    merged: dict[frozenset[str], list[str]] = {}
    for summary in summaries:
        for u in summary.unconfirmed:
            names = merged.setdefault(frozenset(u.place_ids), [])
            names.extend(n for n in u.names if n not in names)
    return [UnconfirmedPlace(names=names, reason="MULTIPLE_BRANCHES") for names in merged.values()]


def _finish_pending(job: JobItem) -> JobItem:
    """집계 시점에 끝나지 않은 영상은 건너뜀(SKIPPED)으로 둔다."""
    refs = [
        r.model_copy(update={"state": "SKIPPED"}) if r.state in ("PENDING", "ANALYZING") else r
        for r in job.video_refs
    ]
    return with_refs(job, refs)


# ---------- 한 줄 평 (결정 0015) ----------


def _highlight_key(ref: VideoRef, item: VideoAnalysisItem) -> str:
    at = int(item.analyzed_at.timestamp()) if item.analyzed_at else 0
    return highlight_key(ref.video_id, ref.analysis_version, HIGHLIGHT_VERSION, at)


def _make_highlights(ref: VideoRef, deps: Deps, highlighter: Highlighter) -> None:
    repos = deps.repos
    try:
        item = repos.video_analysis.get(ref.video_id, ref.analysis_version)
        if item is None or item.status != "DONE":
            return
        if item.observation_s3_key is None or item.interpretation_s3_key is None:
            return
        key = _highlight_key(ref, item)
        if repos.blobs.find_model(key, VideoHighlights) is not None:
            return
        observation = repos.blobs.get_model(item.observation_s3_key, ObservationResult)
        interpretation = link_to_observation(
            repos.blobs.get_model(item.interpretation_s3_key, InterpretationResult), observation
        )
        tasks = highlight_tasks(interpretation, observation)
        items = accept_highlights(tasks, highlighter.propose(tasks)) if tasks else []
        repos.blobs.put_model(key, VideoHighlights(video_id=ref.video_id, items=items))
    except Exception as e:  # 부가 기능이라 어떤 실패도 집계를 막지 않는다. 발화는 남기지 않는다
        logger.warning("highlight skipped video=%s error=%s", ref.video_id, type(e).__name__)


def ensure_highlights(refs: Sequence[VideoRef], deps: Deps) -> None:
    done = [r for r in refs if r.state == "DONE"]
    highlighter = deps.highlighter
    if highlighter is None or not done:
        return
    pool = ThreadPoolExecutor(max_workers=len(done))
    jobs = [pool.submit(_make_highlights, r, deps, highlighter) for r in done]
    late = wait(jobs, timeout=HIGHLIGHT_DEADLINE_SEC).not_done
    pool.shutdown(wait=False, cancel_futures=True)  # 늦는 호출은 두고 집계를 끝낸다
    if late:
        logger.warning("highlight deadline passed videos=%d", len(late))


def _stored_highlights(refs: Sequence[VideoRef], deps: Deps) -> dict[str, list[VideoHighlight]]:
    out: dict[str, list[VideoHighlight]] = {}
    for ref in refs:
        try:
            item = deps.repos.video_analysis.get(ref.video_id, ref.analysis_version)
            if item is None or item.status != "DONE":
                continue
            found = deps.repos.blobs.find_model(_highlight_key(ref, item), VideoHighlights)
        except ClientError as e:
            code = e.response.get("Error", {}).get("Code", "")
            logger.warning("highlight read failed video=%s code=%s", ref.video_id, code)
            continue
        if found is not None:
            out[ref.video_id] = list(found.items)
    return out


def _place_highlight(
    agg: PlaceAggregate, by_video: dict[str, list[VideoHighlight]]
) -> Highlight | None:
    chosen = choose_highlight(agg, by_video)
    if chosen is None:
        return None
    e, h = chosen
    return Highlight(
        text=h.text, channel_id=e.channel_id, video_id=e.video_id, start_sec=h.start_sec
    )


def build_result(job: JobItem, deps: Deps, now: datetime) -> JobResult:
    """job.video_refs 중 DONE 영상으로 결과 JSON을 만든다(쓰기 없음)."""
    repos = deps.repos
    job_id = str(job.job_id)
    refs = job.video_refs
    done = [r for r in refs if r.state == "DONE"]

    evidences: list[PlaceEvidenceItem] = []
    summaries: list[tuple[VideoRef, MatchSummary]] = []
    for ref in done:
        evidences.extend(repos.places.evidence_for_video(ref.video_id, ref.analysis_version))
        summary = _summary(repos, ref)
        if summary is not None:
            summaries.append((ref, summary))

    aggregates = aggregate_places(evidences, refs)
    place_ids = [a.place_id for a in aggregates]
    stored = repos.places.get_places(place_ids)
    names_by_place: dict[str, list[tuple[str, str]]] = defaultdict(list)
    categories: dict[str, Category] = {}
    for ref, summary in summaries:
        for c in summary.confirmed:
            names_by_place[c.place_id].append((ref.channel_id, c.name))
            categories.setdefault(c.place_id, c.category)
    for pid, item in stored.items():
        categories[pid] = item.category_from_video

    # 로그인 작업이면 취향 프로필로 순위를 개인화한다(결정 0010 개정): 구독 여행 채널이 다녀간
    # 장소에 가중치, 장소 스타일이 취향 비율과 겹치는 만큼 가산
    profile = profile_of(repos.users.get(job.user_id), now) if job.user_id else None
    # 결정 0011: 장소는 자기가 나온 영상의 관심사 점수를 물려받는다
    boosts, themes = place_theme_boosts(
        {a.place_id: {e.video_id for e in a.evidence} for a in aggregates},
        {r.video_id: (r.theme, r.theme_score) for r in refs if r.theme},
    )
    ranked = rank_places(
        aggregates,
        categories=categories,
        styles=job.request.styles,
        reference_channel_ids=profile.travel_channel_ids if profile else (),
        style_weights=profile.style_weights if profile else None,
        theme_boosts=boosts,
        companion=job.request.companion,
    )
    dest_key = destination_key(job.request.destination)
    coords = repos.coords.get_many(
        [*(r.place_id for r in ranked), dest_key], now=int(now.timestamp())
    )
    center = (coords[dest_key].lat, coords[dest_key].lng) if dest_key in coords else None
    # 목적지 밖 장소(다른 도시를 다룬 영상에서 온 것)는 뺀다
    near = near_destination(
        [
            (r.place_id, coords[r.place_id].lat, coords[r.place_id].lng)
            for r in ranked
            if r.place_id in coords
        ],
        center,
    )
    display = {
        r.place_id: choose_display_name(names_by_place[r.place_id])
        or (stored[r.place_id].extracted_name if r.place_id in stored else r.place_id)
        for r in ranked
    }
    # 편의점·마트(OTHER)는 뺀다. 같은 이름이 1 km 안에 두 번이면 순위가 앞선 것만 남긴다
    stores = {
        r.place_id
        for r in ranked
        if categories.get(r.place_id) == "OTHER"
        and is_everyday_store([display[r.place_id], *(n for _, n in names_by_place[r.place_id])])
    }
    in_range = [r for r in ranked if r.place_id in near and r.place_id not in stores]
    dups = duplicate_places(
        [
            (r.place_id, display[r.place_id], coords[r.place_id].lat, coords[r.place_id].lng)
            for r in in_range
        ]
    )
    # TODO(decision 0004-4): 좌표가 만료된 장소는 지도 결과에서 빼고 순위를 다시 매긴다
    pinned = [r for r in in_range if r.place_id not in dups]
    areas = area_groups(
        [(r.place_id, coords[r.place_id].lat, coords[r.place_id].lng) for r in pinned],
        # 지역 이름은 영상 표기의 동네 이름에서(Google 이름 아님)
        names={pid: [n for _, n in named] for pid, named in names_by_place.items()},
        destination=job.request.destination,
        # 결정 0018: 도시별 동네 중심지(사람이 만든 목록)가 있으면 그 이름으로
        hubs=city_hubs(job.request.destination),
    )
    by_id = {a.place_id: a for a in aggregates}
    highlights = _stored_highlights(done, deps)
    unconfirmed = _unconfirmed([s for _, s in summaries])
    all_names = {pid: [n for _, n in named] for pid, named in names_by_place.items()}
    loose_names = [n for u in unconfirmed for n in u.names]

    places: list[ResultPlace] = []
    for rank, r in enumerate(pinned, start=1):
        agg = by_id[r.place_id]
        name = display[r.place_id]
        others = [n for pid, ns in all_names.items() if pid != r.place_id for n in ns]
        area_like = is_area_like(name, categories.get(r.place_id, "OTHER"), [*others, *loose_names])
        places.append(
            ResultPlace(
                place_id=r.place_id,
                name=name,
                category=categories.get(r.place_id, "OTHER"),
                lat=coords[r.place_id].lat,
                lng=coords[r.place_id].lng,
                area_group=areas[r.place_id],
                rank=rank,
                match_status="CONFIRMED",
                channels={"visited": agg.channels_visited, "denominator": agg.denominator},
                ratings=agg.ratings,
                time_evidence=agg.time_evidence,
                evidence=[
                    EvidenceLink(
                        channel_id=e.channel_id,
                        video_id=e.video_id,
                        start_sec=e.video_time_range.start_sec,
                        text=e.evidence_text,
                    )
                    for e in agg.evidence
                ],
                highlight=None if area_like else _place_highlight(agg, highlights),
                themes=themes.get(r.place_id, []),
                tags=sorted(agg.tags),
            )
        )

    return JobResult(
        job_id=job_id,
        destination=job.request.destination,
        analyzed_channels=len(successful_channels(refs)),
        failed_videos=sum(r.state == "FAILED" for r in refs),
        places=places,
        unconfirmed=unconfirmed,
    )


def snapshot(job_id: str, deps: Deps) -> AggregateOutput:
    repos = deps.repos
    now = deps.clock()
    job = repos.jobs.require(job_id)
    key = repos.blobs.put_model(live_result_key(job_id), build_result(job, deps, now))
    repos.jobs.mutate(
        job_id, lambda j: j.model_copy(update={"live_result_s3_key": key}), deps.clock()
    )
    return AggregateOutput(job_id=job.job_id, status=job.status, result_s3_key=key)


def aggregate(job_id: str, deps: Deps) -> AggregateOutput:
    repos = deps.repos
    now = deps.clock()
    job = repos.jobs.mutate(job_id, _finish_pending, now)
    refs = job.video_refs
    ensure_highlights(refs, deps)
    result = build_result(job, deps, now)
    key = repos.blobs.put_model(result_key(job_id), result)
    status = job_status(refs)
    elapsed = max(0, int((now - job.created_at).total_seconds()))

    def finish(j: JobItem) -> JobItem:
        metrics = j.metrics.model_copy(update={"elapsed_sec": elapsed})
        return j.model_copy(update={"status": status, "result_s3_key": key, "metrics": metrics})

    repos.jobs.mutate(job_id, finish, deps.clock())
    return AggregateOutput(job_id=job.job_id, status=status, result_s3_key=key)


def run(event: AggregateInput, deps: Deps) -> ReplaceOutput | AggregateOutput:
    if event.action == "replace":
        return replace(str(event.job_id), deps)
    if event.action == "snapshot":
        return snapshot(str(event.job_id), deps)
    return aggregate(str(event.job_id), deps)


@lru_cache(maxsize=1)
def _deps() -> Deps:
    settings = Settings.from_env()
    return Deps(
        settings=settings,
        repos=Repos.from_settings(settings),
        highlighter=_highlighter(settings),
    )


def _highlighter(s: Settings) -> Highlighter | None:
    if not s.bedrock_interpreter_model_id:
        return None
    try:
        return GatewayHighlighter(
            GatewayChat(
                s.bedrock_interpreter_model_id,
                api_key=get_secret(SECRET_LLM_API_KEY),
                base_url=get_secret(SECRET_LLM_BASE_URL),
                timeout_sec=HIGHLIGHT_TIMEOUT_SEC,
            )
        )
    except Exception as e:  # 키를 못 읽어도 집계는 한다
        logger.warning("highlighter is off: %s", type(e).__name__)
        return None


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    return run(AggregateInput.model_validate(event), _deps()).model_dump(mode="json")
