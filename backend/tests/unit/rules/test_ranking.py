import inspect
from collections.abc import Sequence

from shared.rules import ranking
from shared.rules.aggregation import PlaceAggregate, aggregate_places
from shared.rules.ranking import rank_places
from shared.schemas.common import Category
from shared.schemas.items import PlaceEvidenceItem

from .factories import evidence, ref

REFS = [ref(f"v{i}", f"ch{i}") for i in range(1, 6)]


def _aggs(evs: Sequence[PlaceEvidenceItem]) -> list[PlaceAggregate]:
    return aggregate_places(evs, REFS)


def test_more_visiting_channels_rank_higher() -> None:
    evs = [evidence("A", "ch1", "v1")] + [evidence("B", f"ch{i}", f"v{i}") for i in (1, 2, 3)]
    ranked = rank_places(_aggs(evs), categories={})
    assert [(r.place_id, r.rank) for r in ranked] == [("B", 1), ("A", 2)]


def test_explicit_positive_breaks_equal_visits() -> None:
    evs = [
        evidence("A", "ch1", "v1"),
        evidence("B", "ch2", "v2", ratings={"overall": "POSITIVE"}),
    ]
    assert [r.place_id for r in rank_places(_aggs(evs), categories={})] == ["B", "A"]


def test_preferred_style_and_reference_channel_boost() -> None:
    evs = [evidence("CAFE1", "ch1", "v1"), evidence("FOOD1", "ch2", "v2")]
    cats: dict[str, Category] = {"CAFE1": "CAFE", "FOOD1": "RESTAURANT"}
    assert rank_places(_aggs(evs), categories=cats, styles=["카페·포토스팟"])[0].place_id == "CAFE1"
    assert (
        rank_places(_aggs(evs), categories=cats, reference_channel_ids=["ch2"])[0].place_id
        == "FOOD1"
    )


def test_value_style_uses_price_positive() -> None:
    evs = [evidence("A", "ch1", "v1"), evidence("B", "ch2", "v2", ratings={"price": "POSITIVE"})]
    assert rank_places(_aggs(evs), categories={}, styles=["가성비"])[0].place_id == "B"


def test_mentioned_only_place_is_not_ranked() -> None:
    evs = [evidence("A", "ch1", "v1"), evidence("M", "ch2", "v2", visit="MENTIONED")]
    assert [r.place_id for r in rank_places(_aggs(evs), categories={})] == ["A"]


def test_ties_are_deterministic() -> None:
    evs = [evidence("Z", "ch1", "v1"), evidence("A", "ch2", "v2")]
    assert [r.place_id for r in rank_places(_aggs(evs), categories={})] == ["A", "Z"]


def test_ranking_takes_no_popularity_metrics() -> None:
    banned = ("view", "like", "subscriber", "published", "upload")
    params = [
        p for fn in (ranking.score, ranking.rank_places) for p in inspect.signature(fn).parameters
    ]
    assert not [p for p in params if any(b in p.lower() for b in banned)]


def _tagged(place_id: str, channel_id: str, video_id: str, tags: list[str]) -> PlaceEvidenceItem:
    return evidence(place_id, channel_id, video_id).model_copy(update={"tags": tags})


def test_tag_styles_match_places_with_that_tag() -> None:
    evs = [_tagged("MALL", "ch1", "v1", ["쇼핑"]), _tagged("VIEW", "ch2", "v2", ["야경"])]
    cats: dict[str, Category] = {"MALL": "OTHER", "VIEW": "ATTRACTION"}
    assert rank_places(_aggs(evs), categories=cats, styles=["쇼핑"])[0].place_id == "MALL"
    assert rank_places(_aggs(evs), categories=cats, styles=["야경"])[0].place_id == "VIEW"


def test_companion_tag_adds_weight_only_for_chosen_companion() -> None:
    evs = [_tagged("A", "ch1", "v1", []), _tagged("KIDS", "ch2", "v2", ["가족"])]
    assert rank_places(_aggs(evs), categories={}, companion="가족")[0].place_id == "KIDS"
    assert (
        rank_places(_aggs(evs), categories={}, companion="커플")[0].place_id == "A"
    )  # 동점 → id 순


def test_place_tags_are_the_union_over_its_evidence() -> None:
    evs = [_tagged("P", "ch1", "v1", ["시장·길거리"]), _tagged("P", "ch2", "v2", ["친구"])]
    assert _aggs(evs)[0].tags == {"시장·길거리", "친구"}


def test_other_places_need_a_place_tag_to_be_ranked() -> None:
    """확정 결정 7: 호텔·교통(OTHER, 태그 없음·동행뿐)은 빼고 쇼핑몰·시장(OTHER+태그)은 남긴다."""
    evs = [
        _tagged("HOTEL", "ch1", "v1", ["친구", "혼자"]),
        _tagged("TRAIN", "ch2", "v2", []),
        _tagged("MALL", "ch3", "v3", ["쇼핑"]),
        _tagged("FOOD", "ch4", "v4", []),
    ]
    cats: dict[str, Category] = {
        "HOTEL": "OTHER",
        "TRAIN": "OTHER",
        "MALL": "OTHER",
        "FOOD": "RESTAURANT",
    }
    assert {r.place_id for r in rank_places(_aggs(evs), categories=cats)} == {"MALL", "FOOD"}


def test_ties_prefer_more_ratings_then_time_evidence() -> None:
    """방문 채널 수가 같으면 placeId가 아니라 근거가 많은 장소가 앞(호텔이 1위로 오던 문제)."""
    evs = [
        evidence("A_plain", "ch1", "v1"),
        evidence("Z_rated", "ch2", "v2", ratings={"taste": "POSITIVE", "service": "POSITIVE"}),
        evidence("M_timed", "ch3", "v3", time=[{"kind": "SCENE", "situation": "NIGHT"}]),
    ]
    assert [r.place_id for r in rank_places(_aggs(evs), categories={})] == [
        "Z_rated",
        "M_timed",
        "A_plain",
    ]


def test_convenience_stores_and_supermarkets_are_everyday_stores() -> None:
    from shared.rules.ranking import is_everyday_store

    assert is_everyday_store(["패밀리마트 · 간사이공항"])
    assert is_everyday_store(["라이프 마트"])
    assert is_everyday_store(["セブンイレブン 難波店"])
    assert not is_everyday_store(["돈키호테 · 도톤보리"])
    assert not is_everyday_store(["스마트 카페"])
