from shared.rules.area import area_groups
from shared.rules.evidence import choose_display_name


def test_nearby_places_share_area_and_labels_follow_rank() -> None:
    groups = area_groups(
        [
            ("dotonbori-1", 34.6687, 135.5013),
            ("umeda", 34.7025, 135.4959),  # 약 4 km 북쪽
            ("dotonbori-2", 34.6690, 135.5020),
        ]
    )
    assert groups == {"dotonbori-1": "지역 1", "umeda": "지역 2", "dotonbori-2": "지역 1"}


def test_area_groups_empty() -> None:
    assert area_groups([]) == {}


def test_choose_display_name_majority_then_channel_order() -> None:
    assert choose_display_name(
        [("c2", "이치란"), ("c1", "이치란 · 도톤보리"), ("c3", "이치란")]
    ) == ("이치란")
    assert choose_display_name([("c2", "B"), ("c1", "A")]) == "A"
    assert choose_display_name([]) is None


KYOTO = (35.0116, 135.7681)
NARA = (34.6851, 135.8048)  # 약 36 km
GYEONGJU = (35.8562, 129.2247)  # 약 600 km
OSAKA = (34.6937, 135.5023)  # 약 43 km


def test_far_places_from_destination_are_dropped() -> None:
    from shared.rules.area import near_destination

    pts = [("kinkaku", 35.0394, 135.7292), ("nara", *NARA), ("gyeongju", *GYEONGJU)]
    assert near_destination(pts, KYOTO) == {"kinkaku", "nara"}


def test_without_center_the_median_resists_a_few_far_places() -> None:
    from shared.rules.area import near_destination

    pts = [(f"k{i}", KYOTO[0] + i * 0.01, KYOTO[1]) for i in range(5)]
    pts += [("g1", *GYEONGJU), ("g2", GYEONGJU[0] + 0.01, GYEONGJU[1])]
    assert near_destination(pts, None) == {f"k{i}" for i in range(5)}


def test_distance_and_destination_key() -> None:
    from shared.rules.area import destination_key, distance_km

    assert 40 < distance_km(KYOTO, OSAKA) < 47
    assert destination_key("  교토 ") == "DEST#교토"
    assert near_destination_empty()


def near_destination_empty() -> bool:
    from shared.rules.area import near_destination

    return near_destination([], None) == set()


def test_area_named_by_most_common_video_neighborhood() -> None:
    pts = [("a", 34.6687, 135.5013), ("b", 34.6690, 135.5020), ("c", 34.6935, 135.5050)]
    names = {
        "a": ["글리코 사인 · 도톤보리", "글리코 · 도톤보리"],
        "b": ["스시로 · 도톤보리점", "이치란 · 난바"],
        "c": ["모토커피"],  # 동네 표기 없음
    }
    groups = area_groups(pts, names=names)
    assert groups["a"] == groups["b"] == "도톤보리"
    assert groups["c"] == "지역 1"


def test_area_hint_ignores_branch_words() -> None:
    from shared.rules.area import area_hint

    assert area_hint("스시로 · 난바 분점") == "난바"
    assert area_hint("가게 · 본관") is None
    assert area_hint("가게 · 2호점") is None
    assert area_hint("가게") is None


def test_same_neighborhood_in_two_cells_gets_a_number() -> None:
    pts = [("a", 34.66, 135.50), ("b", 34.80, 135.70)]
    names = {"a": ["x · 우메다"], "b": ["y · 우메다"]}
    assert area_groups(pts, names=names) == {"a": "우메다", "b": "우메다 2"}


def test_destination_name_is_not_an_area_name() -> None:
    from shared.rules.area import area_hint

    assert area_hint("가게 · 교토", "교토") is None
    assert area_hint("가게 · 교토가라스마", "교토") == "가라스마"
    assert area_hint("가게 · 교토 기온", "교토") == "기온"


def test_same_name_within_1km_keeps_the_higher_ranked() -> None:
    from shared.rules.area import duplicate_places

    ranked = [
        ("dotonbori-a", "도톤보리", 34.6687, 135.5013),
        ("sushiro-1", "스시로 · 도톤보리점", 34.6690, 135.5020),
        ("dotonbori-b", "도톤보리 ", 34.6690, 135.5030),  # 같은 이름, 약 0.2 km
        ("sushiro-2", "스시로 · 난바점", 34.6650, 135.5010),  # 이름이 달라 남는다
        ("dotonbori-far", "도톤보리", 34.70, 135.55),  # 같은 이름이라도 멀면 남긴다
    ]
    assert duplicate_places(ranked) == {"dotonbori-b"}
