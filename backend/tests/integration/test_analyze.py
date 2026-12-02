"""claim·observe·interpret 핸들러: 선점·재사용·대기, 관찰·해석 S3 저장, 실패 기록."""

from collections.abc import Sequence
from dataclasses import replace
from datetime import timedelta

import pytest

from functions.claim import handler as claim_fn
from functions.interpret import handler as interpret_fn
from functions.observe import handler as observe_fn
from shared.clients.errors import InvalidModelOutput
from shared.clients.gemini import Observation
from shared.repos import Repos, with_refs
from shared.schemas.events import ClaimOutput, FailOutput, VideoTask
from shared.schemas.interpretation import InterpretationResult
from shared.schemas.items import JobItem, VideoRef
from shared.schemas.observation import ObservationResult
from shared.settings import Settings
from tests.fakes import FakeBedrock, FakeGemini
from tests.integration.factories import (
    NOW,
    V1,
    VERSION,
    guest_job,
    osaka_interpretation,
    osaka_observation,
)


def _job_with_video(repos: Repos, video_id: str = V1, channel_id: str = "c1") -> JobItem:
    job = guest_job()
    repos.jobs.create(job)
    ref = VideoRef(video_id=video_id, channel_id=channel_id, analysis_version=VERSION)
    return repos.jobs.mutate(str(job.job_id), lambda j: with_refs(j, [ref]), NOW)


def _task(job: JobItem, video_id: str = V1, channel_id: str = "c1") -> VideoTask:
    return VideoTask(
        job_id=job.job_id, video_id=video_id, channel_id=channel_id, analysis_version=VERSION
    )


def _claim(job: JobItem, deps: claim_fn.Deps, wait_count: int = 0) -> ClaimOutput:
    out = claim_fn.run({**_task(job).model_dump(mode="json"), "waitCount": wait_count}, deps)
    assert isinstance(out, ClaimOutput)
    return out


@pytest.fixture
def claim_deps(repos: Repos, settings: Settings) -> claim_fn.Deps:
    return claim_fn.Deps(settings=settings, repos=repos, clock=lambda: NOW)


def _analyze(
    repos: Repos, settings: Settings, job: JobItem, gemini: FakeGemini, bedrock: FakeBedrock
) -> None:
    """observe → interpret → (match 대신) 분석 완료 기록."""
    obs = observe_fn.run(
        _task(job),
        observe_fn.Deps(settings=settings, repos=repos, gemini=gemini, clock=lambda: NOW),
    )
    interpret_fn.run(
        obs, interpret_fn.Deps(settings=settings, repos=repos, bedrock=bedrock, clock=lambda: NOW)
    )
    repos.video_analysis.mark_done(V1, VERSION, job_id=str(job.job_id), now=NOW)


def test_claim_analyze_marks_job_video_analyzing(repos: Repos, claim_deps: claim_fn.Deps) -> None:
    job = _job_with_video(repos)
    assert _claim(job, claim_deps).decision == "ANALYZE"
    assert repos.jobs.require(str(job.job_id)).video_refs[0].state == "ANALYZING"


def test_observe_and_interpret_store_s3_and_usage(repos: Repos, settings: Settings) -> None:
    job = _job_with_video(repos)
    claim_fn.run(_task(job).model_dump(mode="json"), claim_fn.Deps(settings, repos, lambda: NOW))
    gemini = FakeGemini({V1: osaka_observation()})
    bedrock = FakeBedrock({V1: osaka_interpretation()})

    obs_out = observe_fn.run(_task(job), observe_fn.Deps(settings, repos, gemini, lambda: NOW))
    assert obs_out.observation_s3_key == f"analysis/{V1}/{VERSION}/observation.json"
    assert repos.blobs.get_model(obs_out.observation_s3_key, ObservationResult) == (
        osaka_observation()
    )

    int_out = interpret_fn.run(obs_out, interpret_fn.Deps(settings, repos, bedrock, lambda: NOW))
    stored = repos.blobs.get_model(int_out.interpretation_s3_key, InterpretationResult)
    assert [c.candidate_id for c in stored.candidates] == ["c1", "c2"]

    va = repos.video_analysis.get(V1, VERSION)
    assert va is not None and va.status == "ANALYZING"
    assert va.observation_s3_key == obs_out.observation_s3_key
    assert va.interpretation_s3_key == int_out.interpretation_s3_key
    assert (va.usage.gemini_tokens, va.usage.bedrock_input_tokens) == (1000, 100)
    metrics = repos.jobs.require(str(job.job_id)).metrics
    assert (metrics.gemini_tokens, metrics.bedrock_output_tokens) == (1000, 50)


def test_same_video_two_jobs_calls_gemini_once(
    repos: Repos, settings: Settings, claim_deps: claim_fn.Deps
) -> None:
    gemini = FakeGemini({V1: osaka_observation()})
    bedrock = FakeBedrock({V1: osaka_interpretation()})
    job_a, job_b = _job_with_video(repos), _job_with_video(repos)

    assert _claim(job_a, claim_deps).decision == "ANALYZE"
    waiting = _claim(job_b, claim_deps)
    assert (waiting.decision, waiting.wait_count) == ("WAIT", 1)

    _analyze(repos, settings, job_a, gemini, bedrock)

    assert _claim(job_b, claim_deps, waiting.wait_count).decision == "REUSE"
    assert repos.jobs.require(str(job_b.job_id)).video_refs[0].state == "DONE"
    assert gemini.calls == {V1: 1}
    assert bedrock.calls == {V1: 1}


def test_claim_wait_times_out(repos: Repos, settings: Settings, claim_deps: claim_fn.Deps) -> None:
    job_a, job_b = _job_with_video(repos), _job_with_video(repos)
    _claim(job_a, claim_deps)
    deps = replace(claim_deps, settings=replace(settings, max_claim_waits=2))
    assert _claim(job_b, deps, wait_count=1).decision == "WAIT"
    with pytest.raises(claim_fn.ClaimWaitTimeout):
        _claim(job_b, deps, wait_count=2)


def test_observe_failure_then_fail_action(
    repos: Repos, settings: Settings, claim_deps: claim_fn.Deps
) -> None:
    job = _job_with_video(repos)
    _claim(job, claim_deps)
    with pytest.raises(InvalidModelOutput):
        observe_fn.run(_task(job), observe_fn.Deps(settings, repos, FakeGemini({}), lambda: NOW))

    out = claim_fn.run(
        {
            **_task(job).model_dump(mode="json"),
            "action": "fail",
            "error": {"Error": "InvalidModelOutput", "Cause": "raw model text 비밀"},
        },
        claim_deps,
    )
    assert isinstance(out, FailOutput)
    ref = repos.jobs.require(str(job.job_id)).video_refs[0]
    assert (ref.state, ref.error) == ("FAILED", "InvalidModelOutput")
    va = repos.video_analysis.get(V1, VERSION)
    assert va is not None and va.status == "FAILED"
    # 실패한 영상은 다음 작업이 다시 선점할 수 있다
    other = _job_with_video(repos)
    assert _claim(other, claim_deps).decision == "ANALYZE"


def test_fail_does_not_touch_analysis_owned_by_other_job(
    repos: Repos, claim_deps: claim_fn.Deps
) -> None:
    owner, waiter = _job_with_video(repos), _job_with_video(repos)
    _claim(owner, claim_deps)
    claim_fn.run({**_task(waiter).model_dump(mode="json"), "action": "fail"}, claim_deps)
    va = repos.video_analysis.get(V1, VERSION)
    assert va is not None and va.status == "ANALYZING" and va.lock_owner == str(owner.job_id)
    assert repos.jobs.require(str(waiter.job_id)).video_refs[0].error == "Unknown"


def test_new_analysis_version_reuses_observation_of_observation_version(
    repos: Repos, settings: Settings
) -> None:
    """해석만 바뀐 분석 버전: 관찰 버전의 Gemini 결과가 있으면 다시 부르지 않는다."""
    s = replace(settings, observation_version="obs-v1")
    job = _job_with_video(repos)
    claim_fn.run(_task(job).model_dump(mode="json"), claim_fn.Deps(s, repos, lambda: NOW))
    gemini = FakeGemini({V1: osaka_observation()})

    first = observe_fn.run(_task(job), observe_fn.Deps(s, repos, gemini, lambda: NOW))
    assert first.observation_s3_key == f"analysis/{V1}/obs-v1/observation.json"
    assert gemini.calls == {V1: 1}

    again = observe_fn.run(_task(job), observe_fn.Deps(s, repos, gemini, lambda: NOW))
    assert again.observation_s3_key == first.observation_s3_key
    assert gemini.calls == {V1: 1}  # 재사용
    va = repos.video_analysis.get(V1, VERSION)
    assert va is not None and va.usage.gemini_tokens == 1000  # 재사용분은 0으로 더해진다


# ── 빠진 구간 채우기 (결정 0016) ──


def _partial(repos: Repos, settings: Settings) -> JobItem:
    """구간 하나가 빠진 채 끝난(DONE) 영상."""
    job = _job_with_video(repos)
    claim_fn.run(_task(job).model_dump(mode="json"), claim_fn.Deps(settings, repos, lambda: NOW))
    part = osaka_observation().model_copy(update={"missing_segments": [(600, 700)]})
    _analyze(
        repos, settings, job, FakeGemini({V1: part}), FakeBedrock({V1: osaka_interpretation()})
    )
    return job


def _later(settings: Settings, repos: Repos, minutes: int = 31) -> claim_fn.Deps:
    return claim_fn.Deps(settings, repos, lambda: NOW + timedelta(minutes=minutes))


def test_gap_reopens_done_analysis_after_cooldown(repos: Repos, settings: Settings) -> None:
    _partial(repos, settings)
    a, b = _job_with_video(repos), _job_with_video(repos)
    assert _claim(a, _later(settings, repos, 5)).decision == "REUSE"  # 방금 시도했다
    deps = _later(settings, repos)
    assert _claim(a, deps).decision == "ANALYZE"
    assert _claim(b, deps).decision == "WAIT"  # 한 작업만 채운다
    item = repos.video_analysis.get(V1, VERSION)
    assert item is not None and item.status == "ANALYZING" and item.interpretation_s3_key


def test_fill_sees_only_the_gap_and_keeps_old_clues(repos: Repos, settings: Settings) -> None:
    _partial(repos, settings)
    job, deps = _job_with_video(repos), _later(settings, repos)
    _claim(job, deps)
    found = osaka_observation().model_copy(update={"clues": osaka_observation().clues[:1]})
    gemini = FakeGemini({V1: found})
    out = observe_fn.run(_task(job), observe_fn.Deps(settings, repos, gemini, deps.clock))
    assert [list(b or []) for b in gemini.bounds] == [[(600, 700)]]
    stored = repos.blobs.get_model(out.observation_s3_key, ObservationResult)
    n = len(osaka_observation().clues)
    assert stored.clues[:n] == osaka_observation().clues and len(stored.clues) == n + 1
    assert stored.missing_segments == []
    repos.video_analysis.record_step(
        V1, VERSION, job_id=str(job.job_id), now=0, lease_sec=1, interpretation_s3_key="k"
    )
    repos.video_analysis.mark_done(V1, VERSION, job_id=str(job.job_id), now=deps.clock())
    again = _job_with_video(repos)
    assert _claim(again, _later(settings, repos, 120)).decision == "REUSE"  # 다 채웠다


def test_failed_fill_keeps_the_stored_observation(repos: Repos, settings: Settings) -> None:
    _partial(repos, settings)
    job, deps = _job_with_video(repos), _later(settings, repos)
    _claim(job, deps)
    out = observe_fn.run(_task(job), observe_fn.Deps(settings, repos, FakeGemini({}), deps.clock))
    stored = repos.blobs.get_model(out.observation_s3_key, ObservationResult)
    assert stored.clues == osaka_observation().clues
    assert stored.missing_segments == [(600, 700)] and stored.fill_attempts == 1


def test_fill_attempt_is_recorded_before_gemini_is_called(repos: Repos, settings: Settings) -> None:
    """Lambda가 죽거나 예상 못 한 예외가 나도 시도 횟수가 남고, 영상은 실패하지 않는다."""
    _partial(repos, settings)
    job, deps = _job_with_video(repos), _later(settings, repos)
    _claim(job, deps)
    seen: list[int] = []

    class Boom(FakeGemini):
        def observe(
            self, video_id: str, bounds: Sequence[tuple[int, int]] | None = None
        ) -> Observation:
            key = f"analysis/{V1}/{VERSION}/observation.json"
            seen.append(repos.blobs.get_model(key, ObservationResult).fill_attempts)
            raise RuntimeError("unexpected")

    out = observe_fn.run(_task(job), observe_fn.Deps(settings, repos, Boom({}), deps.clock))
    stored = repos.blobs.get_model(out.observation_s3_key, ObservationResult)
    assert seen == [1] and stored.fill_attempts == 1
    assert stored.clues == osaka_observation().clues
