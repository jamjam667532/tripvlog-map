from collections.abc import Mapping

import pytest

from shared.rules.aggregation import aggregate_places
from shared.rules.highlight import (
    MAX_CHARS,
    accept_highlights,
    choose_highlight,
    clip,
    highlight_tasks,
    is_area_like,
    is_faithful,
)
from shared.schemas.common import Category
from shared.schemas.highlight import HighlightProposal, HighlightTask, VideoHighlight
from shared.schemas.interpretation import InterpretationResult
from shared.schemas.observation import ObservationResult

from .factories import evidence, ref


@pytest.mark.parametrize(
    ("text", "source", "ok"),
    [
        ("커피가 무척 저렴했어요", "요긴 2인 800엔 지출.. 커피가 무척 저렴했어요.", True),
        ("치즈케이크 아주 맛있었어요", "케이크 아주 맛있었어요", False),  # 새 낱말
        ("맛있었어요 케이크", "케이크 맛있었어요", False),  # 순서
        ("곱창이 질겨요", "곱창이 안 질겨요", False),  # 부정어가 빠짐
        ("정말 맛있지", "정말 맛있지 않아요", False),  # 바로 뒤 부정어
        ("맛있어요 추천해요", "맛있어요 비싸지만 추천해요", False),  # 구간 안 제한
        ("고기가 참 부드러워요", "줄은 길었는데 고기가 참 부드러워요", True),  # 앞 절은 지워도 됨
        ("2시간 기다렸어요", "1시간 기다렸어요", False),
        ("맛있어", "맛있어", False),  # 한 낱말은 정리본으로 쓰지 않는다
    ],
)
def test_deletion_only(text: str, source: str, ok: bool) -> None:
    assert is_faithful(text, source) is ok


def test_clip_fits_one_line() -> None:
    assert clip("짧은  말") == "짧은 말"
    long = clip("아주 긴 말입니다 " * 20)
    assert len(long) <= MAX_CHARS and long.endswith("…")


def task(**kw: object) -> HighlightTask:
    data = {
        "id": "c1",
        "name": "가게",
        "evidence_start_sec": 10,
        "quotes": ["가게 왔어요", "국물이 정말 진하고 맛있어요"],
        "quote_start_secs": [10, 30],
        **kw,
    }
    return HighlightTask.model_validate(data)


def accept(text: str | None, n: int | None, pid: str = "c1") -> list[VideoHighlight]:
    return accept_highlights([task()], [HighlightProposal(id=pid, quote_index=n, text=text)])


def test_accept_uses_checked_text_with_its_own_position() -> None:
    assert accept("국물이 맛있어요", 1) == [
        VideoHighlight(evidence_start_sec=10, start_sec=30, text="국물이 맛있어요")
    ]


def test_accept_falls_back_to_source_or_drops() -> None:
    assert accept("국물이 최고예요", 1)[0].text == "국물이 정말 진하고 맛있어요"
    assert accept("참치마요 삼김 최고", 0) == []  # 번호와 문장이 다른 원문
    assert accept(None, 1) == accept("국물이 맛있어요", 9) == accept("국물이 맛있어요", -1) == []
    assert accept("국물이 맛있어요", 1, pid="made-up") == []


def _interp(*cands: Mapping[str, object]) -> InterpretationResult:
    base = {"names": ["가게"], "category": "RESTAURANT", "visit_status": "VISITED"}
    rated = {"ratings": {"taste": "POSITIVE"}}
    return InterpretationResult.model_validate(
        {
            "video_id": "v1",
            "analysis_version": "x",
            "candidates": [{**base, **rated, **c} for c in cands],
        }
    )


OBS = ObservationResult.model_validate(
    {
        "video_id": "v1",
        "clues": [
            {"start_sec": 5, "end_sec": 6, "clue_type": "SCREEN_TEXT", "seen_text": "간판"},
            {"start_sec": 9, "end_sec": 12, "clue_type": "SPEECH", "utterance": "정말 맛있어요"},
        ],
    }
)


def test_tasks_need_visit_rating_and_speech() -> None:
    (t,) = highlight_tasks(_interp({"candidate_id": "a", "clue_refs": [0, 1]}), OBS)
    assert (t.quotes, t.quote_start_secs, t.evidence_start_sec) == (["정말 맛있어요"], [9], 5)
    skips: list[dict[str, object]] = [
        {"visit_status": "MENTIONED"},
        {"ratings": {}},
        {"clue_refs": [0]},  # 간판뿐
    ]
    for skip in skips:
        c: dict[str, object] = {"candidate_id": "a", "clue_refs": [0, 1], **skip}
        assert highlight_tasks(_interp(c), OBS) == []


def test_tasks_drop_places_that_share_a_start() -> None:
    two = _interp(
        {"candidate_id": "a", "clue_refs": [0, 1]}, {"candidate_id": "b", "clue_refs": [0]}
    )
    assert highlight_tasks(two, OBS) == []


def test_choose_follows_the_majority_and_can_be_negative() -> None:
    refs = [ref(f"v{i}", f"c{i}") for i in (1, 2, 3)]
    h = {
        f"v{i}": [VideoHighlight(evidence_start_sec=0, start_sec=i, text=f"말 {i}")]
        for i in (1, 2, 3)
    }
    neg, pos = {"taste": "NEGATIVE"}, {"taste": "POSITIVE"}

    def pick(*ratings: dict[str, str]) -> str:
        evs = [evidence("P", f"c{i}", f"v{i}", ratings=r) for i, r in enumerate(ratings, 1)]
        chosen = choose_highlight(aggregate_places(evs, refs)[0], h)
        assert chosen is not None
        return chosen[1].text

    assert pick(neg, pos, pos) == "말 2"
    assert pick(pos, neg, neg) == "말 2"


def test_choose_is_empty_without_rating_or_highlight() -> None:
    (agg,) = aggregate_places([evidence("P", "c1", "v1")], [ref("v1", "c1")])
    h = {"v1": [VideoHighlight(evidence_start_sec=0, start_sec=0, text="말")]}
    assert choose_highlight(agg, h) is None and choose_highlight(agg, {}) is None


@pytest.mark.parametrize(
    ("name", "category", "area"),
    [
        ("도톤보리", "ATTRACTION", True),  # "돈키호테 · 도톤보리점"
        ("신사이바시", "ATTRACTION", True),  # "신사이바시 치이카와 랜드"
        ("도톤보리 글리코상", "ATTRACTION", False),
        ("글리코 사인 · 도톤보리", "ATTRACTION", False),
        ("오사카성", "ATTRACTION", False),
        ("도톤보리", "RESTAURANT", False),  # 가게 이름이면 그대로
        ("도톤", "ATTRACTION", False),  # 낱말 일부는 아니다
    ],
)
def test_area_like_places(name: str, category: Category, area: bool) -> None:
    others = ["돈키호테 · 도톤보리점", "신사이바시 치이카와 랜드", "스시로", "도톤보리"]
    assert is_area_like(name, category, others) is area
