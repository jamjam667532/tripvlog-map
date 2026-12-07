"""동선 규칙 (결정 0017)."""

import pytest

from shared.rules.route import (
    MAX_STOPS_PER_DAY,
    Stop,
    accept_summary,
    area_sequence,
    assign_days,
    best_order,
    choose_stops,
    estimate_sec,
    group_areas,
    slot_of,
)


def stop(pid: str, area: str | None = None, x: float = 0.0, slot: str | None = None) -> Stop:
    return Stop(place_id=pid, name=f"{pid} 가게", area=area, lat=34.0, lng=135.0 + x, slot=slot)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("situations", "slot"),
    [
        (["OPENING"], "EARLY"),
        (["MORNING", "LUNCH_PEAK"], "EARLY"),
        (["NIGHT"], "LATE"),
        (["SUNSET", "DAY"], "LATE"),
        (["OPENING", "NIGHT"], None),  # 둘 다면 근거 없음으로 본다
        (["LUNCH_PEAK"], None),
        ([], None),
    ],
)
def test_slot_of(situations: list[str], slot: str | None) -> None:
    assert slot_of(situations) == slot


def test_choose_stops_default_takes_top_four_per_day() -> None:
    ranked = [stop(f"p{i}") for i in range(10)]
    chosen, skipped = choose_stops(ranked, None, 2)
    assert [s.place_id for s in chosen] == [f"p{i}" for i in range(8)]
    assert skipped == ["p8", "p9"]


def test_choose_stops_selected_keeps_rank_order_and_drops_unknown_and_overflow() -> None:
    ranked = [stop(f"p{i}") for i in range(10)]
    chosen, skipped = choose_stops(ranked, ["p3", "ghost", "p1", "p3"], 1)
    assert [s.place_id for s in chosen] == ["p1", "p3"]
    assert skipped == ["ghost"]
    many = [f"p{i}" for i in range(10)]
    chosen, skipped = choose_stops(ranked, many, 1)
    assert len(chosen) == MAX_STOPS_PER_DAY
    assert skipped == ["p6", "p7", "p8", "p9"]


def test_group_areas_by_name_singletons_and_split() -> None:
    stops = [stop("a1", "난바"), stop("x"), stop("b1", "우메다"), stop("a2", "난바")]
    groups = group_areas(stops)
    assert [[s.place_id for s in g] for g in groups] == [["a1", "a2"], ["x"], ["b1"]]
    big = [stop(f"n{i}", "난바") for i in range(5)]
    assert [len(g) for g in group_areas(big, cap=2)] == [2, 2, 1]


def test_assign_days_puts_area_on_day_with_nearest_hotel() -> None:
    # 숙소 0은 묶음 0 근처, 숙소 1은 묶음 1 근처
    cost = {(0, 0): 10, (0, 1): 90, (1, 0): 80, (1, 1): 5}
    days = assign_days([2, 2], [0, 1], lambda h, g: cost[(h, g)])
    assert days == [[0], [1]]


def test_assign_days_same_hotel_spreads_areas() -> None:
    days = assign_days([3, 2, 2], [0, 0], lambda h, g: 10.0, cap=4)
    assert days == [[0], [1, 2]]


def test_assign_days_overflow_goes_to_least_loaded_day() -> None:
    days = assign_days([3, 3, 3], [0, 0], lambda h, g: 1.0, cap=4)
    assert sorted(len(d) for d in days) == [1, 2]


def line_cost(xs: list[float]) -> object:
    """0 = 숙소(x=0), 1..n = 장소. 거리 = |x 차이|."""
    pts = [0.0, *xs]
    return lambda i, j: abs(pts[i] - pts[j])


def test_best_order_walks_out_and_back_along_a_line() -> None:
    # 장소: 3, 1, 2 → 1, 2, 3 순서(또는 반대)가 최단
    order = best_order(3, line_cost([3, 1, 2]), [None, None, None])  # type: ignore[arg-type]
    assert [[3, 1, 2][i] for i in order] in ([1, 2, 3], [3, 2, 1])


def test_best_order_respects_early_and_late() -> None:
    # 가장 먼 곳이 야경(LATE) → 마지막, 가장 가까운 곳이 오픈(EARLY) → 처음은 아니어도 앞
    xs = [1, 2, 3]
    order = best_order(3, line_cost(xs), ["LATE", None, "EARLY"])  # type: ignore[arg-type]
    assert order[0] == 2 and order[-1] == 0


def test_best_order_rejects_too_many_stops() -> None:
    with pytest.raises(ValueError):
        best_order(MAX_STOPS_PER_DAY + 1, lambda i, j: 0.0, [None] * 7)


def test_area_sequence_skips_repeats_and_unnamed() -> None:
    stops = [stop("a", "난바"), stop("b", "난바"), stop("c"), stop("d", "도톤보리")]
    assert area_sequence(stops) == ["난바", "도톤보리"]


def test_estimate_sec_scales_with_mode() -> None:
    a, b = (34.0, 135.0), (34.0, 135.1)  # 약 9 km
    assert estimate_sec(a, b, "WALK") > estimate_sec(a, b, "TRANSIT") > 0


@pytest.mark.parametrize(
    ("text", "ok"),
    [
        ("난바에서 이치란 라멘으로 시작해 저녁엔 도톤보리 야경으로 마무리해요.", True),
        ("10시에 이치란에서 시작해요.", False),  # 시각
        ("이치란은 영업 전에 줄을 서요.", False),  # 영업시간
        ("유명한 이치란에서 시작해요.", False),  # 평가
        ("교토 기온 거리를 걸어요.", False),  # 그날 장소·동네가 없음
        ("이치란" + "가" * 80, False),  # 너무 김
        (None, False),
    ],
)
def test_accept_summary(text: str | None, ok: bool) -> None:
    got = accept_summary(text, ["이치란 · 도톤보리", "글리코 사인"], ["난바", "도톤보리"])
    assert (got is not None) == ok
