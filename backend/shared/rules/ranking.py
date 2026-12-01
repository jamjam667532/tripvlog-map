"""[4] 장소 순위 (spec §5.5). 조회수·좋아요 수·구독자 수 등 API 지표는 입력으로 받지 않는다.

점수 = 방문 채널 수
     + 명시적 긍정(overall POSITIVE) 채널 수 x POSITIVE_WEIGHT
     + 선호 스타일 일치 x STYLE_WEIGHT
     + 참고 채널 방문 수 x REFERENCE_WEIGHT
     + 고른 동행 태그가 있으면 COMPANION_WEIGHT
     + 취향 스타일 비율과 겹치는 몫 x TASTE_WEIGHT (로그인 작업, 결정 0010 개정)
     + 이 장소가 나온 영상의 관심사 점수 x THEME_WEIGHT (로그인 작업, 결정 0011)

범위(확정 결정 7: 식당·카페·관광지): 분류가 OTHER인 장소는 장소 태그(쇼핑·시장·체험·야경 등)가
있을 때만 순위에 넣는다. 호텔·교통처럼 태그가 없거나 동행 태그뿐이면 뺀다.
동점: 방문 채널 수 → 긍정 평가 수(모든 항목) → 시간대 근거 수 → 근거 수 → placeId.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import get_args

from shared.rules.aggregation import PlaceAggregate
from shared.schemas.common import Category, Companion, Style

COMPANION_TAGS: frozenset[str] = frozenset(get_args(Companion))

# TODO(tune): experiments/의 dev 라벨로 조정한다
POSITIVE_WEIGHT = 0.5
STYLE_WEIGHT = 1.0
REFERENCE_WEIGHT = 1.0
TASTE_WEIGHT = 1.0
THEME_WEIGHT = 2.0  # 관심사 점수는 0.25~0.6 정도라 채널 1곳 방문과 비슷한 크기가 되게

# 결정 0003-5: 스타일 → 영상에서 본 장소 분류. 가성비는 가격 긍정, 쇼핑은 아직 대응 분류 없음
STYLE_CATEGORIES: Mapping[Style, Category] = {
    "맛집": "RESTAURANT",
    "카페·포토스팟": "CAFE",
    "관광·역사": "ATTRACTION",
}
# 장소 태그(Bedrock이 영상 근거로 붙임)로 판단하는 스타일. 스타일 이름 = 태그 이름
TAG_STYLES: frozenset[Style] = frozenset(
    {"쇼핑", "시장·길거리", "디저트", "술집·바", "자연·공원", "체험", "야경"}
)
COMPANION_WEIGHT = 0.5  # TODO(tune): 고른 동행에 맞다는 근거(태그)가 있는 장소


@dataclass(frozen=True)
class Ranked:
    place_id: str
    rank: int
    score: float


def matched_styles(agg: PlaceAggregate, category: Category | None) -> set[Style]:
    """이 장소가 해당하는 스타일. 분류(식당·카페·관광지), 가격 긍정(가성비), 장소 태그로 정한다."""
    found: set[Style] = {s for s, c in STYLE_CATEGORIES.items() if c == category}
    found |= {s for s in TAG_STYLES if s in agg.tags}
    if agg.ratings["price"].positive > 0:
        found.add("가성비")
    return found


def style_match(agg: PlaceAggregate, category: Category | None, styles: Collection[Style]) -> bool:
    return bool(matched_styles(agg, category) & set(styles))


def score(
    agg: PlaceAggregate,
    *,
    category: Category | None,
    styles: Collection[Style] = (),
    reference_channel_ids: Collection[str] = (),
    style_weights: Mapping[Style, float] | None = None,
    theme_boost: float = 0.0,
    companion: Companion | None = None,
) -> float:
    s = float(agg.channels_visited)
    s += POSITIVE_WEIGHT * agg.overall.positive
    if style_match(agg, category, styles):
        s += STYLE_WEIGHT
    s += REFERENCE_WEIGHT * len(agg.visited_channel_ids & set(reference_channel_ids))
    if style_weights:
        s += TASTE_WEIGHT * sum(style_weights.get(x, 0.0) for x in matched_styles(agg, category))
    s += THEME_WEIGHT * theme_boost
    if companion and companion in agg.tags:
        s += COMPANION_WEIGHT
    return s


# 편의점·슈퍼마켓은 여행 추천이 아니다. #쇼핑·#디저트가 붙어도 OTHER면 뺀다(오사카, 2026-12-02).
# 돈키호테 같은 쇼핑 명소는 해당하지 않는다. 띄어쓰기·대소문자 무시
EVERYDAY_STORE_WORDS = (
    "패밀리마트",
    "훼미리마트",
    "ファミリーマート",
    "familymart",
    "세븐일레븐",
    "セブンイレブン",
    "7-eleven",
    "seveneleven",
    "로손",
    "ローソン",
    "lawson",
    "미니스톱",
    "ミニストップ",
    "라이프마트",
    "ライフ",
    "슈퍼마켓",
    "スーパー",
    "편의점",
    "コンビニ",
)


def is_everyday_store(names: Collection[str]) -> bool:
    text = " ".join(names).casefold().replace(" ", "")
    return any(w.casefold() in text for w in EVERYDAY_STORE_WORDS)


def in_scope(agg: PlaceAggregate, category: Category | None) -> bool:
    """확정 결정 7: 식당·카페·관광지. OTHER는 동행 말고 장소 태그가 있을 때만(쇼핑몰·시장 등)."""
    if category != "OTHER":  # 식당·카페·관광지, 또는 분류를 모르면(빼지 않는다)
        return True
    return bool(agg.tags - COMPANION_TAGS)


def tie_break(agg: PlaceAggregate) -> tuple[int, int, int, int, str]:
    positives = sum(r.positive for r in agg.ratings.values()) + agg.overall.positive
    return (
        -agg.channels_visited,
        -positives,
        -len(agg.time_evidence),
        -len(agg.evidence),
        agg.place_id,
    )


def rank_places(
    aggregates: Sequence[PlaceAggregate],
    *,
    categories: Mapping[str, Category],
    styles: Collection[Style] = (),
    reference_channel_ids: Collection[str] = (),
    style_weights: Mapping[Style, float] | None = None,
    theme_boosts: Mapping[str, float] | None = None,
    companion: Companion | None = None,
) -> list[Ranked]:
    """방문 채널이 없는(언급만 된) 장소는 순위에서 뺀다. 동점은 방문 채널 수, placeId 순."""
    scored = [
        (
            score(
                a,
                category=categories.get(a.place_id),
                styles=styles,
                reference_channel_ids=reference_channel_ids,
                style_weights=style_weights,
                theme_boost=(theme_boosts or {}).get(a.place_id, 0.0),
                companion=companion,
            ),
            a,
        )
        for a in aggregates
        if a.channels_visited > 0 and in_scope(a, categories.get(a.place_id))
    ]
    scored.sort(key=lambda x: (-x[0], *tie_break(x[1])))
    return [Ranked(a.place_id, i, s) for i, (s, a) in enumerate(scored, start=1)]
