import json

import pytest

from shared.data import AREAS_PATH, city_hubs
from shared.rules.area import area_groups, distance_km
from shared.rules.evidence import choose_display_name
from shared.schemas.areas import AreasFile, CityAreas, Hub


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


TOKYO_HUBS = city_hubs("도쿄")


def test_tokyo_places_go_to_nearest_hub_even_without_video_neighborhood() -> None:
    # 12/9 실서버: 시부야 장소의 영상 표기에 동네가 없어 "지역 N"으로 빠졌다
    pts = [
        ("tower", 35.6586, 139.7454),  # 도쿄 타워
        ("shibuya-ramen", 35.6595, 139.6990),
        ("shinjuku-bar", 35.6938, 139.7036),
        ("ginza-cafe", 35.6710, 139.7660),
    ]
    names = {"tower": ["도쿄 타워 · 긴자"], "shibuya-ramen": ["멘야무사시"]}
    groups = area_groups(pts, names=names, destination="도쿄", hubs=TOKYO_HUBS)
    assert groups == {
        "tower": "도쿄타워·시바",  # 영상 표기("긴자")보다 위치가 우선
        "shibuya-ramen": "시부야",
        "shinjuku-bar": "신주쿠",
        "ginza-cafe": "긴자",
    }


def test_places_outside_hubs_fall_back_to_distance_groups() -> None:
    hubs = [Hub(name="시부야", lat=35.6585, lng=139.7016)]
    pts = [
        ("disney-1", 35.6329, 139.8804),  # 시부야에서 17 km
        ("disney-2", 35.6340, 139.8790),
        ("kichijoji", 35.7031, 139.5797),
    ]
    names = {"disney-1": ["디즈니 · 마이하마"], "disney-2": ["x · 마이하마"]}
    groups = area_groups(pts, names=names, hubs=hubs)
    assert groups == {"disney-1": "마이하마", "disney-2": "마이하마", "kichijoji": "지역 1"}


def test_distance_groups_do_not_chain() -> None:
    # 1 km 간격 4곳: 첫 장소 기준 1.2 km라 끝없이 이어지지 않는다
    pts = [(f"p{i}", 34.0 + i * 0.009, 135.0) for i in range(4)]
    groups = area_groups(pts)
    assert groups["p0"] == groups["p1"] != groups["p2"]
    assert groups["p2"] == groups["p3"]


def test_hint_named_group_does_not_reuse_a_hub_name() -> None:
    hubs = [Hub(name="우메다", lat=34.7025, lng=135.4959)]
    pts = [("a", 34.7025, 135.4959), ("b", 34.80, 135.70)]
    groups = area_groups(pts, names={"b": ["y · 우메다"]}, hubs=hubs)
    assert groups == {"a": "우메다", "b": "우메다 2"}


def test_city_hubs_match_aliases_and_spaces() -> None:
    assert city_hubs(" 도쿄 ") == city_hubs("Tokyo") == city_hubs("東京") == TOKYO_HUBS
    assert city_hubs("타이페이") == city_hubs("타이베이")
    assert city_hubs("없는도시") == ()


def test_areas_file_is_valid_and_hubs_stay_inside_their_city() -> None:
    data = AreasFile.model_validate(json.loads(AREAS_PATH.read_text(encoding="utf-8"))).root
    assert {"도쿄", "오사카", "교토", "타이베이"} <= set(data)
    # 12/10 실서버에서 검색된 도시(결정 0018 추가분)
    assert {
        "후쿠오카",
        "삿포로",
        "나고야",
        "히로시마",
        "센다이",
        "니가타",
        "싱가포르",
        "하노이",
        "홍콩",
        "선전",
        "상하이",
        "가오슝",
    } <= set(data)
    keys = [k for c, a in data.items() for k in (c, *a.aliases)]
    norm = ["".join(k.split()).casefold() for k in keys]
    assert len(norm) == len(set(norm))  # 다른 도시와 별칭이 겹치지 않는다
    for city, areas in data.items():
        pts = [(h.lat, h.lng) for h in areas.hubs]
        center = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        assert all(distance_km(center, p) < 50 for p in pts), city  # 좌표 오타(다른 도시) 방지
    with pytest.raises(ValueError):
        CityAreas(hubs=[Hub(name="a", lat=0, lng=0), Hub(name="a", lat=1, lng=1)])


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
