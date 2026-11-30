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
