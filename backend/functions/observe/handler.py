"""[2-2] observe: Gemini로 영상을 관찰한다 (spec §5.2).
영상은 내려받지 않고 공개 YouTube URL만 넘긴다.

입력 VideoTask → 관찰 결과를 S3 analysis/{videoId}/{관찰 버전}/observation.json에 쓰고 키만 준다.
관찰 버전(OBSERVATION_VERSION)의 결과가 이미 있으면 Gemini를 부르지 않고 그것을 쓴다
(해석만 바뀐 분석 버전에서 관찰을 다시 하지 않는다).
빠진 구간이 기록돼 있으면 그 구간만 보고 합친다. 실패하면 있던 결과를 그대로 쓴다(결정 0016).
검증 실패 재요청은 클라이언트가 1회 한다. 그래도 실패하면 예외 → Step Functions Catch → claim(fail).
Gemini 전역 동시 호출 수는 이 Lambda의 예약 동시성으로 제한한다(M5).
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from shared.clients.gemini import (
    GeminiObserver,
    GeminiYouTubeObserver,
    RateLimiter,
    SegmentedObserver,
)
from shared.clients.secrets import SECRET_GEMINI, get_secret
from shared.repos import Repos, observation_key, with_metrics
from shared.rules.observation_fill import failed_fill, merge_fill, should_fill
from shared.schemas.events import ObserveOutput, VideoTask
from shared.schemas.observation import ObservationResult
from shared.settings import Settings, require

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Deps:
    settings: Settings
    repos: Repos
    gemini: GeminiObserver
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)


def _fill(video_id: str, key: str, stored: ObservationResult, deps: Deps) -> int:
    """빠진 구간만 다시 본다. 실패해도 있던 단서는 잃지 않는다. 쓴 토큰 수를 돌려준다."""
    # 시도를 먼저 남긴다: Lambda가 시간 초과로 죽어도 3번·30분 제한이 지켜진다
    merged = failed_fill(stored, int(deps.clock().timestamp()))
    deps.repos.blobs.put_model(key, merged)
    tokens = 0
    try:
        new = deps.gemini.observe(video_id, stored.missing_segments)
    except Exception as e:  # 어떤 실패도 끝난 영상을 실패로 만들지 않는다. 원문은 남기지 않는다
        logger.warning("observation fill failed: video=%s error=%s", video_id, type(e).__name__)
    else:
        tokens = new.tokens
        merged = merge_fill(stored, new.result, int(deps.clock().timestamp()))
        deps.repos.blobs.put_model(key, merged)
    # Lambda 기본 로그 수준(WARNING)에서 보이게
    logger.warning(
        "observation fill: video=%s missing=%d->%d attempt=%d",
        video_id,
        len(stored.missing_segments),
        len(merged.missing_segments),
        merged.fill_attempts,
    )
    return tokens


def run(event: VideoTask, deps: Deps) -> ObserveOutput:
    key = observation_key(event.video_id, event.analysis_version, deps.settings)
    tokens = 0
    stored = deps.repos.blobs.find_model(key, ObservationResult)
    if stored is None:
        observation = deps.gemini.observe(event.video_id)
        result = observation.result
        if result.missing_segments:
            result = result.model_copy(update={"tried_at": int(deps.clock().timestamp())})
        deps.repos.blobs.put_model(key, result)
        tokens = observation.tokens
    elif should_fill(stored, int(deps.clock().timestamp())):
        tokens = _fill(event.video_id, key, stored, deps)
    now = deps.clock()
    deps.repos.video_analysis.record_step(
        event.video_id,
        event.analysis_version,
        job_id=str(event.job_id),
        now=int(now.timestamp()),
        lease_sec=deps.settings.lease_sec,
        observation_s3_key=key,
        gemini_tokens=tokens,
    )
    deps.repos.jobs.mutate(str(event.job_id), lambda j: with_metrics(j, gemini_tokens=tokens), now)
    return ObserveOutput(**event.task_fields(), observation_s3_key=key)


def video_duration(repos: Repos, clock: Callable[[], datetime]) -> Callable[[str], int | None]:
    """collect가 YoutubeCache에 남긴 영상 길이(초). 구간 관찰기가 구간을 나눌 때 쓴다."""

    def lookup(video_id: str) -> int | None:
        found = repos.youtube_cache.get_videos([video_id], now=int(clock().timestamp()))
        meta = found.get(video_id)
        return meta.duration_sec if meta else None

    return lookup


def make_observer(s: Settings, repos: Repos, api_key: str) -> GeminiObserver:
    """GEMINI_MODELS가 있으면 구간 관찰(결정 0008), 없으면 영상 통째로 1회."""
    if s.gemini_models:
        return SegmentedObserver(
            s.gemini_models,
            duration_of=video_duration(repos, lambda: datetime.now(UTC)),
            api_key=api_key,
            limiter=RateLimiter(s.gemini_rpm),
            segment_sec=s.gemini_segment_sec,
            fps=s.gemini_fps,
            media_resolution=s.gemini_media_resolution,
        )
    return GeminiYouTubeObserver(
        require(s.gemini_model, "GEMINI_MODEL"),
        api_key=api_key,
        media_resolution=s.gemini_media_resolution,
    )


@lru_cache(maxsize=1)
def _deps() -> Deps:
    s = Settings.from_env()
    repos = Repos.from_settings(s)
    return Deps(settings=s, repos=repos, gemini=make_observer(s, repos, get_secret(SECRET_GEMINI)))


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    return run(VideoTask.model_validate(event), _deps()).model_dump(mode="json")
