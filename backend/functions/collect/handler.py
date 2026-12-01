"""[1] collect: 목적지로 영상 후보를 찾고 분석할 영상 5개 + 예비 3개를 고른다 (spec §5.1).

입력 {jobId} → 출력 {jobId, videoRefs:[{jobId, videoId, channelId, analysisVersion}]}
YouTube 검색 결과·메타데이터는 YoutubeCache(25일)를 먼저 본다. 조회수 등 지표는 쓰지 않는다.

로그인 작업이면 관심사(결정 0011)로 테마 검색을 더하고, 영상 임베딩 유사도로
개인화 3 + 일반 2를 고른다.
관심사가 없으면 취향 프로필(결정 0010 개정, 구독 여행 채널 + 스타일 비율)로
영상을 고른다: 후보는 스타일 유사도 순, 구독 여행 채널의 이 도시 영상은 최대 2개 앞에 넣는다.
이미 분석된 영상을 먼저 고르고, 없으면 새로 분석한다(실시간).
개인 영상은 일반 영상 자리를 대신하므로 요청당 분석 영상 수(최대 5)는 늘지 않는다.
게스트 작업은 그대로다.
"""

import logging
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from shared.clients.embeddings import Embedder, GatewayEmbedder
from shared.clients.errors import ExternalApiError
from shared.clients.secrets import (
    SECRET_LLM_API_KEY,
    SECRET_LLM_BASE_URL,
    SECRET_YOUTUBE,
    get_secret,
)
from shared.clients.youtube import SearchOrder, YouTubeClient, YouTubeDataApi
from shared.repos import Repos, search_hash, with_metrics, with_refs
from shared.rules.interests import (
    SUBSCRIBED_THEME,
    Themed,
    active_interests,
    compose,
    theme_queries,
    theme_score,
    video_text,
)
from shared.rules.selection import eligible, merge_round_robin, select_videos
from shared.rules.taste import (
    TasteProfile,
    destination_uploads,
    personal_first,
    profile_of,
    video_taste_score,
)
from shared.schemas.events import CollectOutput, JobInput, VideoTask
from shared.schemas.items import JobItem, SpareVideo, VideoRef
from shared.schemas.youtube import VideoMeta
from shared.settings import Settings

# TODO(decision 0004-7): 정렬 혼합 방식
SEARCH_PLAN: tuple[tuple[str, SearchOrder], ...] = (
    ("{dest} 브이로그", "relevance"),
    ("{dest} 맛집", "relevance"),
    ("{dest} 여행", "date"),
)
logger = logging.getLogger(__name__)

MAX_RESULTS = 25
MAX_PERSONAL_CHANNELS = 5  # 업로드 목록 조회 상한(채널당 1 unit)
PERSONAL_UPLOADS_PER_CHANNEL = 3  # 채널마다 이 도시 영상 중 최근 몇 개까지 후보로 보는가
SEARCH_YEARS = 2


@dataclass(frozen=True)
class Deps:
    settings: Settings
    repos: Repos
    youtube: YouTubeClient
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    embedder: Embedder | None = None  # 결정 0011: 관심사 유사도. 없으면 관심사 단계를 건너뛴다


def published_after(now: datetime) -> datetime:
    """2년 전 달의 1일. 캐시 해시가 매일 바뀌지 않게 달 단위로 맞춘다(결정 0004-7)."""
    return datetime(now.year - SEARCH_YEARS, now.month, 1, tzinfo=UTC)


def _normalize(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _search(deps: Deps, query: str, order: SearchOrder, after: datetime, now: int) -> list[str]:
    s = deps.settings
    cache = deps.repos.youtube_cache
    digest = search_hash(
        {
            "query": _normalize(query),
            "order": order,
            "page": 1,
            "maxResults": MAX_RESULTS,
            "language": "ko",
            "publishedAfter": after.date().isoformat(),
        }
    )
    cached = cache.get_search(digest, now=now)
    if cached is not None:
        return cached
    day = datetime.fromtimestamp(now, UTC).date().isoformat()
    if not cache.take_search_quota(day, limit=s.daily_search_limit, now=now):
        return []  # 오늘 검색 상한 도달 → 캐시만 쓴다
    ids = deps.youtube.search(query, order=order, published_after=after, max_results=MAX_RESULTS)
    cache.put_search(digest, ids, now=now, ttl_days=s.youtube_cache_ttl_days)
    return ids


def _metas(deps: Deps, video_ids: list[str], now: int) -> dict[str, VideoMeta]:
    cache = deps.repos.youtube_cache
    found = cache.get_videos(video_ids, now=now)
    # 채널 이름이 비어 있는 예전 캐시(결정 0008 2-3 이전)도 다시 받는다(50개당 1 unit)
    missing = [v for v in video_ids if v not in found or not found[v].channel_title]
    if missing:
        for meta in deps.youtube.videos(missing):
            cache.put_video(meta, now=now, ttl_days=deps.settings.youtube_cache_ttl_days)
            found[meta.video_id] = meta
    return found


def _personal_videos(
    deps: Deps, profile: TasteProfile, destination: str, now_dt: datetime, now: int
) -> list[VideoMeta]:
    """구독 여행 채널의 이 도시 영상. 이미 분석된(DONE) 영상이 앞, 나머지는 채널·최신 순."""
    version = deps.settings.analysis_version
    candidates: list[str] = []
    for channel_id in profile.travel_channel_ids[:MAX_PERSONAL_CHANNELS]:
        uploads = destination_uploads(deps.youtube.uploads(channel_id), destination)
        candidates.extend(v.video_id for v in uploads[:PERSONAL_UPLOADS_PER_CHANNEL])
    if not candidates:
        return []
    metas = _metas(deps, candidates, now)
    picked = [
        metas[v] for v in candidates if v in metas and eligible(metas[v], now_dt, destination)
    ]

    def analyzed(meta: VideoMeta) -> bool:
        item = deps.repos.video_analysis.get(meta.video_id, version)
        return item is not None and item.status == "DONE"

    # 이미 분석된 영상을 먼저 써서 첫 분석 비용과 기다림을 줄인다(정렬은 안정적: 같으면 원래 순서)
    return sorted(picked, key=lambda m: not analyzed(m))


def _embeddings(deps: Deps, metas: list[VideoMeta], now: int) -> dict[str, list[float]]:
    """영상 임베딩. 캐시(25일)에 없는 것만 게이트웨이로. 실패하면 캐시에 있는 것만 쓴다."""
    if deps.embedder is None or not metas:
        return {}
    model = deps.settings.embedding_model_id or "default"
    cache = deps.repos.youtube_cache
    found = cache.get_embeddings([m.video_id for m in metas], model=model, now=now)
    missing = [m for m in metas if m.video_id not in found]
    if missing:
        try:
            vectors = deps.embedder.embed([video_text(m) for m in missing])
        except ExternalApiError:
            logger.exception("video embedding failed")
            return found
        for m, vec in zip(missing, vectors, strict=True):
            cache.put_embedding(
                m.video_id, vec, model=model, now=now, ttl_days=deps.settings.youtube_cache_ttl_days
            )
            found[m.video_id] = vec
    return found


def _output(job: JobItem) -> CollectOutput:
    return CollectOutput(
        job_id=job.job_id,
        video_refs=[
            VideoTask(
                job_id=job.job_id,
                video_id=r.video_id,
                channel_id=r.channel_id,
                analysis_version=r.analysis_version,
            )
            for r in job.video_refs
        ],
    )


def run(event: JobInput, deps: Deps) -> CollectOutput:
    s = deps.settings
    job_id = str(event.job_id)
    now_dt = deps.clock()
    job = deps.repos.jobs.mutate(
        job_id, lambda j: j.model_copy(update={"status": "RUNNING"}), now_dt
    )
    if job.video_refs:
        return _output(job)  # Step Functions 재시도: 이미 고른 영상을 그대로 쓴다

    now = int(now_dt.timestamp())
    dest = job.request.destination
    after = published_after(now_dt)
    units_before = int(getattr(deps.youtube, "units_used", 0))
    results = [_search(deps, q.format(dest=dest), order, after, now) for q, order in SEARCH_PLAN]
    ids = merge_round_robin(results)
    # 로그인 작업이면 취향 프로필(결정 0010 개정)과 관심사(결정 0011)로 고른다
    user = deps.repos.users.get(job.user_id) if job.user_id else None
    profile = profile_of(user, now_dt)
    interests = active_interests(user, now_dt) if deps.embedder is not None else []
    theme_ids = merge_round_robin(
        [
            _search(deps, q, "relevance", after, now)
            for q in theme_queries(interests, dest, limit=s.theme_searches)
        ]
    )
    metas = _metas(deps, list(dict.fromkeys([*ids, *theme_ids])), now)
    picked = select_videos(
        (metas[v] for v in ids if v in metas),
        now=now_dt,
        preferred_styles=job.request.styles,
        destination=dest,
        max_videos=s.max_videos_per_job,
        max_spares=s.spare_videos_per_job,
        taste_score=(lambda m: video_taste_score(m, profile)) if profile else None,
    )
    personal = _personal_videos(deps, profile, dest, now_dt, now) if profile else []
    themes: dict[str, tuple[str, float | None]] = {}
    if interests:
        pool = [
            metas[v]
            for v in dict.fromkeys([*theme_ids, *ids])
            if v in metas and eligible(metas[v], now_dt, dest)
        ]
        vectors = _embeddings(deps, pool, now)
        themed = [
            Themed(m, label, score)
            for m in pool
            if m.video_id in vectors
            for label, score in [theme_score(vectors[m.video_id], interests, video_text(m))]
            if label is not None
        ]
        picked, themes = compose(
            picked,
            personal,
            themed,
            max_videos=s.max_videos_per_job,
            max_spares=s.spare_videos_per_job,
            max_personalized=s.max_personalized,
        )
    elif personal:
        picked = personal_first(
            picked, personal, max_videos=s.max_videos_per_job, max_spares=s.spare_videos_per_job
        )
        themes = {m.video_id: (SUBSCRIBED_THEME, None) for m in picked.chosen if m in personal}
    refs = [
        VideoRef(
            video_id=m.video_id,
            channel_id=m.channel_id,
            analysis_version=s.analysis_version,
            theme=themes[m.video_id][0] if m.video_id in themes else None,
            theme_score=themes[m.video_id][1] if m.video_id in themes else None,
        )
        for m in picked.chosen
    ]
    spares = [
        SpareVideo(video_id=m.video_id, channel_id=m.channel_id, duration_sec=m.duration_sec)
        for m in picked.spares
    ]
    units = int(getattr(deps.youtube, "units_used", 0)) - units_before

    def record(j: JobItem) -> JobItem:
        j = with_refs(j, refs).model_copy(update={"spare_videos": spares})
        return with_metrics(j, youtube_units=units)

    return _output(deps.repos.jobs.mutate(job_id, record, deps.clock()))


@lru_cache(maxsize=1)
def _deps() -> Deps:
    settings = Settings.from_env()
    embedder = (
        GatewayEmbedder(
            settings.embedding_model_id,
            api_key=get_secret(SECRET_LLM_API_KEY),
            base_url=get_secret(SECRET_LLM_BASE_URL),
        )
        if settings.embedding_model_id
        else None
    )
    return Deps(
        settings=settings,
        repos=Repos.from_settings(settings),
        youtube=YouTubeDataApi(get_secret(SECRET_YOUTUBE)),
        embedder=embedder,
    )


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    return run(JobInput.model_validate(event), _deps()).model_dump(mode="json")
