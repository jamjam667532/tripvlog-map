"""[2-2] observe: Gemini로 영상을 관찰한다 (spec §5.2).
영상은 내려받지 않고 공개 YouTube URL만 넘긴다.

입력 VideoTask → 관찰 결과를 S3 analysis/{videoId}/{관찰 버전}/observation.json에 쓰고 키만 준다.
관찰 버전(OBSERVATION_VERSION)의 결과가 이미 있으면 Gemini를 부르지 않고 그것을 쓴다
(해석만 바뀐 분석 버전에서 관찰을 다시 하지 않는다).
검증 실패 재요청은 클라이언트가 1회 한다. 그래도 실패하면 예외 → Step Functions Catch → claim(fail).
Gemini 전역 동시 호출 수는 이 Lambda의 예약 동시성으로 제한한다(M5).
"""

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
from shared.repos import Repos, analysis_key, with_metrics
from shared.schemas.events import ObserveOutput, VideoTask
from shared.schemas.observation import ObservationResult
from shared.settings import Settings, require


@dataclass(frozen=True)
class Deps:
    settings: Settings
    repos: Repos
    gemini: GeminiObserver
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)


def run(event: VideoTask, deps: Deps) -> ObserveOutput:
    version = deps.settings.observation_version or event.analysis_version
    key = analysis_key(event.video_id, version, "observation")
    tokens = 0
    if deps.repos.blobs.find_model(key, ObservationResult) is None:
        observation = deps.gemini.observe(event.video_id)
        deps.repos.blobs.put_model(key, observation.result)
        tokens = observation.tokens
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
