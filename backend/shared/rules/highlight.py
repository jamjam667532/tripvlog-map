"""장소 카드의 한 줄 평 (결정 0015). 영상 속 말을 그대로 쓰고, AI는 군더더기를 지우기만 한다.

AI가 다듬은 문장은 원문 낱말만, 같은 순서로 써야 한다.
새 낱말이 있거나 주변의 부정어가 빠지면 버리고
원문을 잘라 쓴다("케이크"→"치즈케이크", "안 질겨요"→"질겨요"를 막는다).
"""

import re
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence

from shared.rules.aggregation import PlaceAggregate
from shared.rules.evidence import evidence_span
from shared.schemas.common import Category, Ratings
from shared.schemas.highlight import HighlightProposal, HighlightTask, VideoHighlight
from shared.schemas.interpretation import InterpretationResult
from shared.schemas.items import PlaceEvidenceItem
from shared.schemas.observation import ObservationResult

MAX_CHARS = 60
_WORD = re.compile(r"[0-9A-Za-z가-힣ぁ-んァ-ヶー一-龥]+")
# 뜻을 뒤집는 낱말: 남긴 구간과 바로 앞뒤에서 빠지면 탈락
_NEGATION = re.compile(r"^(안|못|별로|전혀|덜)$|않|없|아니|아닌|말고")
# 뜻을 제한하는 낱말: 남긴 구간 안에서 빠지면 탈락(앞 절을 통째로 지우는 것은 괜찮다)
_LIMIT = re.compile(r"^(다만|근데|그런데|하지만)$|지만|는데|은데|인데|애매|아쉽|아쉬")


def words(text: str) -> list[str]:
    return _WORD.findall(text)


def _match(short: list[str], full: list[str]) -> list[int] | None:
    """short가 full의 부분 순서열이면 맞춘 위치들(뒤에서부터 맞춰 구간을 좁힌다)."""
    at: list[int] = []
    end = len(full)
    for w in reversed(short):
        i = next((k for k in range(end - 1, -1, -1) if full[k] == w), None)
        if i is None:
            return None
        at.append(i)
        end = i
    return at[::-1]


def is_faithful(text: str, source: str) -> bool:
    short, full = words(text), words(source)
    if len(short) < 2:
        return False
    at = _match(short, full)
    if at is None:
        return False
    kept = set(at)
    inside = range(at[0], at[-1] + 1)
    if any(i not in kept and _LIMIT.search(full[i]) for i in inside):
        return False
    near = range(max(0, at[0] - 1), min(len(full), at[-1] + 2))  # 앞뒤 한 낱말까지
    return all(i in kept or not _NEGATION.search(full[i]) for i in near)


def clip(source: str, limit: int = MAX_CHARS) -> str:
    """원문을 한 줄로. 길면 낱말 경계에서 자른다."""
    text = " ".join(source.split())
    if len(text) <= limit:
        return text
    cut = text[: limit - 1]
    return (cut.rsplit(" ", 1)[0] if " " in cut else cut).rstrip(" .,") + "…"


def is_rated(ratings: Ratings) -> bool:
    return any(v in ("POSITIVE", "NEGATIVE", "MIXED") for v in ratings.model_dump().values())


def highlight_tasks(
    interpretation: InterpretationResult, observation: ObservationResult
) -> list[HighlightTask]:
    """방문했고 평가가 있는 후보의 발화만. 시작 위치가 겹쳐 장소를 못 가리면 뺀다."""
    tasks: list[HighlightTask] = []
    for c in interpretation.candidates:
        if c.visit_status != "VISITED" or not is_rated(c.ratings):
            continue
        quotes: dict[str, int] = {}
        for i in c.clue_refs:
            clue = observation.clues[i]
            text = " ".join((clue.utterance or "").split())
            if text:
                quotes.setdefault(text, clue.start_sec)
        if quotes:
            tasks.append(
                HighlightTask(
                    id=c.candidate_id,
                    name=c.names[0],
                    evidence_start_sec=evidence_span(observation.clues, c.clue_refs).start_sec,
                    quotes=list(quotes),
                    quote_start_secs=list(quotes.values()),
                )
            )
    starts = Counter(
        evidence_span(observation.clues, c.clue_refs).start_sec for c in interpretation.candidates
    )
    ids = Counter(t.id for t in tasks)
    return [t for t in tasks if starts[t.evidence_start_sec] == 1 and ids[t.id] == 1]


def accept_highlights(
    tasks: Sequence[HighlightTask], proposals: Iterable[HighlightProposal]
) -> list[VideoHighlight]:
    """원문 대조: 통과하면 정리본, 같은 말이면 원문을 자른 것, 아니면 버린다."""
    by_id = {t.id: t for t in tasks}
    out: dict[str, VideoHighlight] = {}
    for p in proposals:
        task, n = by_id.get(p.id), p.quote_index
        if task is None or p.id in out or not p.text or n is None:
            continue
        if not 0 <= n < len(task.quotes):
            continue
        source, text = task.quotes[n], " ".join(p.text.split())
        if not (len(text) <= MAX_CHARS and is_faithful(text, source)):
            # 번호와 문장이 다른 원문을 가리키면 무엇을 고른 것인지 알 수 없다
            if not set(words(text)) & set(words(source)):
                continue
            text = clip(source)
        out[p.id] = VideoHighlight(
            evidence_start_sec=task.evidence_start_sec,
            start_sec=task.quote_start_secs[n],
            text=text,
        )
    return list(out.values())


def is_area_like(name: str, category: Category, other_names: Iterable[str]) -> bool:
    """거리·동네처럼 넓은 관광지인가: 다른 장소 이름에 동네 표기로 쓰인다("돈키호테 · 도톤보리점").

    그 안의 가게 이야기가 동네의 평처럼 보여 한 줄 평을 붙이지 않는다(도톤보리에 빵 이야기).
    "도톤보리 글리코상"처럼 구체적인 곳은 다른 이름 안에 통째로 나오지 않아 남는다.
    """
    own = words(name)
    if category != "ATTRACTION" or not own:
        return False
    n = len(own)
    for other in other_names:
        full = words(other)
        for i in range(len(full) - n + 1):
            part = full[i : i + n]
            # 마지막 낱말에는 지점 표기("도톤보리점")를 허용한다
            same = part[:-1] == own[:-1] and part[-1] in (own[-1], own[-1] + "점")
            if same and len(full) > n:
                return True
    return False


def _direction(ratings: Ratings) -> str:
    values = {v for v in ratings.model_dump().values() if v in ("POSITIVE", "NEGATIVE", "MIXED")}
    if values == {"POSITIVE"}:
        return "POSITIVE"
    return "NEGATIVE" if values == {"NEGATIVE"} else "MIXED"


def _majority(agg: PlaceAggregate) -> str:
    counts = [agg.overall, *agg.ratings.values()]
    pos, neg = sum(c.positive for c in counts), sum(c.negative for c in counts)
    if pos > neg:
        return "POSITIVE"
    return "NEGATIVE" if neg > pos else "MIXED"


def choose_highlight(
    agg: PlaceAggregate, by_video: Mapping[str, Sequence[VideoHighlight]]
) -> tuple[PlaceEvidenceItem, VideoHighlight] | None:
    """장소의 대표 말: 다수 의견과 같은 방향 → 평가 항목이 많은 근거 → 앞선 근거(결정적)."""
    majority = _majority(agg)
    found: list[tuple[int, int, int, PlaceEvidenceItem, VideoHighlight]] = []
    for order, e in enumerate(agg.evidence):
        if e.visit_status != "VISITED" or not is_rated(e.ratings):
            continue
        for h in by_video.get(e.video_id, ()):
            if h.evidence_start_sec == e.video_time_range.start_sec:
                aspects = sum(
                    v in ("POSITIVE", "NEGATIVE", "MIXED") for v in e.ratings.model_dump().values()
                )
                found.append((_direction(e.ratings) != majority, -aspects, order, e, h))
    if not found:
        return None
    best = min(found, key=lambda x: x[:3])
    return best[3], best[4]
