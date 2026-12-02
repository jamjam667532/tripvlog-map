import pytest

from shared.rules.observation_fill import (
    FILL_COOLDOWN_SEC,
    MAX_FILL_ATTEMPTS,
    failed_fill,
    merge_fill,
    should_fill,
)
from shared.schemas.observation import ObservationResult


def obs(*starts: int, **kw: object) -> ObservationResult:
    clues = [{"start_sec": s, "end_sec": s + 1, "clue_type": "SPEECH"} for s in starts]
    return ObservationResult.model_validate({"video_id": "v", "clues": clues, **kw})


@pytest.mark.parametrize(
    ("kw", "now", "want"),
    [
        ({}, 10**6, False),
        ({"missing_segments": [(0, 9)]}, 10**6, True),
        ({"missing_segments": [(0, 9)], "fill_attempts": MAX_FILL_ATTEMPTS}, 10**6, False),
        ({"missing_segments": [(0, 9)], "tried_at": 100}, 99 + FILL_COOLDOWN_SEC, False),
        ({"missing_segments": [(0, 9)], "tried_at": 100}, 100 + FILL_COOLDOWN_SEC, True),
    ],
)
def test_should_fill(kw: dict[str, object], now: int, want: bool) -> None:
    assert should_fill(obs(1, **kw), now) is want


def test_merge_appends_so_stored_clue_numbers_stay_valid() -> None:
    merged = merge_fill(
        obs(5, 50, missing_segments=[(10, 20), (20, 30)]),
        obs(12, missing_segments=[(20, 30)]),
        now=7,
    )
    assert [c.start_sec for c in merged.clues] == [5, 50, 12]
    assert merged.missing_segments == [(20, 30)]
    assert (merged.fill_attempts, merged.tried_at) == (1, 7)


def test_failed_fill_keeps_everything() -> None:
    old = obs(5, missing_segments=[(10, 20)])
    after = failed_fill(old, now=7)
    assert after.clues == old.clues and after.missing_segments == old.missing_segments
    assert (after.fill_attempts, after.tried_at) == (1, 7)


def test_old_files_without_the_fields_still_load() -> None:
    assert obs(1).missing_segments == [] and not should_fill(obs(1), 10**9)
