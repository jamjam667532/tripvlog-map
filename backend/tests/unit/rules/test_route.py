"""동선 규칙 (결정 0017)."""

import math

import pytest

from shared.rules.route import (
    MAX_STOPS_PER_DAY,
    Stop,
    accept_summary,
    area_sequence,
    bearing,
    best_order,
    choose_stops,
    cut_days,
    drop_far,
    estimate_sec,
    group_areas,
    leg_modes,
    plan_days,
    slot_of,
    sweep,
)

HOTEL = (34.0, 135.0)


def stop(
    pid: str, area: str | None = None, x: float = 0.0, slot: str | None = None, y: float = 0.0
) -> Stop:
    return Stop(place_id=pid, name=f"{pid} 가게", area=area, lat=34.0 + y, lng=135.0 + x, slot=slot)  # type: ignore[arg-type]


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


def test_choose_stops_default_fills_up_to_six_per_day() -> None:
    ranked = [stop(f"p{i}") for i in range(14)]
    chosen, skipped = choose_stops(ranked, None, 2)
    assert [s.place_id for s in chosen] == [f"p{i}" for i in range(12)]
    assert skipped == ["p12", "p13"]
    assert choose_stops(ranked[:5], None, 2) == (ranked[:5], [])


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


def test_drop_far_uses_nearest_hotel_and_mode_limit() -> None:
    # 경도 0.1도 ≈ 9.2 km (위도 34도)
    stops = [stop("near", x=0.03), stop("mid", x=0.12), stop("osaka", x=0.45)]
    kept, far = drop_far(stops, [HOTEL], "TRANSIT")
    assert [s.place_id for s in kept] == ["near", "mid"] and far == ["osaka"]
    kept, far = drop_far(stops, [HOTEL], "WALK")
    assert [s.place_id for s in kept] == ["near"] and far == ["mid", "osaka"]
    # 둘째 숙소가 가까우면 남긴다
    kept, far = drop_far(stops, [HOTEL, (34.0, 135.45)], "TRANSIT")
    assert far == []


@pytest.mark.parametrize(
    ("mode", "km", "possible", "modes"),
    [
        ("TRANSIT", 5.0, True, ["TRANSIT", "DRIVE"]),
        ("TRANSIT", 1.0, True, ["TRANSIT", "WALK", "DRIVE"]),
        ("TRANSIT", 1.0, False, ["WALK", "DRIVE"]),  # 표에서 대중교통 경로가 없었다
        ("TRANSIT", 5.0, False, ["DRIVE"]),
        ("WALK", 5.0, False, ["WALK"]),
        ("DRIVE", 1.0, True, ["DRIVE"]),
    ],
)
def test_leg_modes(mode: str, km: float, possible: bool, modes: list[str]) -> None:
    assert leg_modes(mode, km, possible) == modes  # type: ignore[arg-type]


def test_bearing_is_clockwise_from_north() -> None:
    assert bearing(HOTEL, (34.1, 135.0)) == pytest.approx(0.0)
    assert bearing(HOTEL, (34.0, 135.1)) == pytest.approx(math.pi / 2)
    assert bearing(HOTEL, (33.9, 135.0)) == pytest.approx(math.pi)
    assert bearing(HOTEL, (34.0, 134.9)) == pytest.approx(3 * math.pi / 2)


def test_sweep_starts_after_the_widest_empty_direction() -> None:
    # 북(0°)·북동(45°)·동(90°)에만 장소가 있다 → 남·서쪽 빈 틈 다음인 북쪽부터
    n, ne, e = [stop("n", y=0.1)], [stop("ne", x=0.1, y=0.1)], [stop("e", x=0.1)]
    order = sweep([e, n, ne], HOTEL)
    assert [b[0].place_id for b in order] == ["n", "ne", "e"]
    assert sweep([], HOTEL) == []


def test_cut_days_balances_and_keeps_areas_whole() -> None:
    assert cut_days([3, 3], 2) == [3, 3]
    assert cut_days([2, 2, 2], 2) in ([4, 2], [2, 4])  # 동네를 가르지 않는다
    assert cut_days([1] * 7, 2) in ([4, 3], [3, 4])
    assert cut_days([6, 6], 2) == [6, 6]
    assert cut_days([8], 2, cap=6) in ([4, 4], [6, 2], [2, 6])  # 큰 동네는 갈라도 된다
    assert sum(cut_days([1, 1], 3)) == 2  # 장소보다 날이 많으면 빈 날
    with pytest.raises(ValueError):
        cut_days([7], 1)


def test_plan_days_same_hotel_groups_by_direction() -> None:
    # 숙소 하나, 북쪽 동네 둘·남쪽 동네 둘 → 북쪽끼리, 남쪽끼리 같은 날
    groups = [
        [stop("n1", "북1", y=0.03), stop("n2", "북1", y=0.031)],
        [stop("s1", "남1", y=-0.03), stop("s2", "남1", y=-0.031)],
        [stop("n3", "북2", x=0.01, y=0.04)],
        [stop("s3", "남2", x=-0.01, y=-0.04)],
    ]
    days = plan_days(groups, [HOTEL], [0, 0], lambda h, g: 1.0)
    ids = sorted(sorted(s.place_id[0] for s in d) for d in days)
    assert ids == [["n", "n", "n"], ["s", "s", "s"]]


def test_plan_days_two_hotels_take_nearest_areas_and_spill_when_full() -> None:
    cost = {(0, 0): 10, (0, 1): 90, (1, 0): 80, (1, 1): 5}
    a = [stop(f"a{i}", "A", y=0.01) for i in range(2)]
    b = [stop(f"b{i}", "B", y=-0.01) for i in range(2)]
    days = plan_days([a, b], [HOTEL, HOTEL], [0, 1], lambda h, g: cost[(h, g)])
    assert [[s.place_id for s in d] for d in days] == [["a0", "a1"], ["b0", "b1"]]
    # 숙소 0 쪽 동네가 하루 상한을 넘으면 남는 곳은 숙소 1의 날로
    big = [stop(f"a{i}", "A", y=0.01) for i in range(4)]
    days = plan_days([big], [HOTEL, HOTEL], [0, 1], lambda h, g: cost[(h, g)], cap=3)
    assert [len(d) for d in days] == [3, 1]
    with pytest.raises(ValueError):
        plan_days([big], [HOTEL], [0], lambda h, g: 1.0, cap=3)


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
