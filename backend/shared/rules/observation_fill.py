"""빠진 구간만 다시 보기 (결정 0016). 언제 다시 볼지와 어떻게 합칠지."""

from shared.schemas.observation import ObservationResult

MAX_FILL_ATTEMPTS = 3
FILL_COOLDOWN_SEC = 30 * 60  # 과부하가 이어질 때 검색마다 늦어지지 않게


def should_fill(obs: ObservationResult, now: int) -> bool:
    return (
        bool(obs.missing_segments)
        and obs.fill_attempts < MAX_FILL_ATTEMPTS
        and now - obs.tried_at >= FILL_COOLDOWN_SEC
    )


def merge_fill(old: ObservationResult, new: ObservationResult, now: int) -> ObservationResult:
    """새 단서를 **뒤에** 붙인다. 저장된 해석이 단서를 번호로 가리키므로 순서를 바꾸지 않는다."""
    return old.model_copy(
        update={
            "clues": [*old.clues, *new.clues],
            "missing_segments": list(new.missing_segments),
            "fill_attempts": old.fill_attempts + 1,
            "tried_at": now,
        }
    )


def failed_fill(old: ObservationResult, now: int) -> ObservationResult:
    return old.model_copy(update={"fill_attempts": old.fill_attempts + 1, "tried_at": now})
