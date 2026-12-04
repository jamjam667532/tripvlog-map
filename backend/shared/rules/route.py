"""동선 규칙 (결정 0017). 순수 함수.

이동 시간은 호출하는 쪽이 cost 함수로 넘긴다(Google Routes 실제 시간, 없으면 직선 어림).
여기서는 어느 장소를 넣을지, 동네를 어느 날에 둘지, 하루 안 순서를 정한다.
시각(몇 시에 어디)은 만들지 않는다.
"""

import itertools
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass

from shared.rules.area import distance_km
from shared.schemas.route import Slot, TravelMode

MAX_STOPS_PER_DAY = 6  # 하루 안 순서를 전부 비교한다(6! = 720)
DEFAULT_STOPS_PER_DAY = 4  # 장소를 고르지 않았을 때 하루에 넣는 수

EARLY_SITUATIONS = frozenset({"OPENING", "MORNING"})
LATE_SITUATIONS = frozenset({"EVENING", "NIGHT", "SUNSET"})

# Google 경로가 없을 때 직선거리 어림. 길이 곧지 않으므로 1.3배
SPEED_KMH: dict[TravelMode, float] = {"WALK": 4.5, "TRANSIT": 18.0, "DRIVE": 25.0}
DETOUR = 1.3


@dataclass(frozen=True)
class Stop:
    place_id: str
    name: str
    area: str | None
    lat: float
    lng: float
    slot: Slot | None = None

    def __repr__(self) -> str:  # 좌표를 로그에 남기지 않는다
        return f"Stop(place_id={self.place_id!r})"


def slot_of(situations: Iterable[str]) -> Slot | None:
    """영상 시간대 근거 → 하루 앞(EARLY)·뒤(LATE). 둘 다 있거나 없으면 None."""
    s = set(situations)
    early, late = bool(s & EARLY_SITUATIONS), bool(s & LATE_SITUATIONS)
    if early == late:
        return None
    return "EARLY" if early else "LATE"


def choose_stops(
    ranked: Sequence[Stop], selected: Sequence[str] | None, days: int
) -> tuple[list[Stop], list[str]]:
    """넣을 장소(순위 순)와 뺀 장소 ID.

    selected가 없으면 순위 상위 days x DEFAULT_STOPS_PER_DAY곳.
    있으면 그 장소들을 순위 순으로, days x MAX_STOPS_PER_DAY곳까지. 결과에 없는 ID는 뺀다.
    """
    if selected is None:
        limit = days * DEFAULT_STOPS_PER_DAY
        return list(ranked[:limit]), [s.place_id for s in ranked[limit:]]
    wanted = list(dict.fromkeys(selected))
    known = {s.place_id for s in ranked}
    picked = [s for s in ranked if s.place_id in set(wanted)]
    limit = days * MAX_STOPS_PER_DAY
    skipped = [pid for pid in wanted if pid not in known] + [s.place_id for s in picked[limit:]]
    return picked[:limit], skipped


def estimate_sec(a: tuple[float, float], b: tuple[float, float], mode: TravelMode) -> int:
    """직선거리로 어림한 이동 시간(초)."""
    km = distance_km(a, b) * DETOUR
    return round(km / SPEED_KMH[mode] * 3600)


def group_areas(stops: Sequence[Stop], cap: int = MAX_STOPS_PER_DAY) -> list[list[Stop]]:
    """같은 동네끼리 묶는다(순위 순으로 먼저 나온 동네가 앞). 동네가 없으면 혼자 한 묶음.

    하루 상한보다 큰 동네는 상한 크기로 나눈다.
    """
    groups: dict[str, list[Stop]] = {}
    for s in stops:
        groups.setdefault(s.area or f"#{s.place_id}", []).append(s)
    out: list[list[Stop]] = []
    for members in groups.values():
        out.extend(members[i : i + cap] for i in range(0, len(members), cap))
    return out


def centroid(group: Sequence[Stop]) -> tuple[float, float]:
    n = len(group)
    return sum(s.lat for s in group) / n, sum(s.lng for s in group) / n


def assign_days(
    sizes: Sequence[int],
    day_hotels: Sequence[int],
    cost: Callable[[int, int], float],
    cap: int = MAX_STOPS_PER_DAY,
) -> list[list[int]]:
    """동네 묶음 → 날짜. 날짜마다 묶음 위치 목록.

    큰 묶음부터, 상한이 남은 날 중 그날 숙소에서 가장 가까운 날(cost(숙소, 묶음))에 둔다.
    가깝기가 같으면 덜 찬 날, 그다음 앞날. 어느 날에도 안 들어가면 가장 덜 찬 날에 둔다.
    """
    days: list[list[int]] = [[] for _ in day_hotels]
    load = [0] * len(day_hotels)
    order = sorted(range(len(sizes)), key=lambda g: (-sizes[g], g))
    for g in order:
        fits = [d for d in range(len(days)) if load[d] + sizes[g] <= cap]
        if fits:
            d = min(fits, key=lambda d: (cost(day_hotels[d], g), load[d], d))
        else:
            d = min(range(len(days)), key=lambda d: (load[d], d))
        days[d].append(g)
        load[d] += sizes[g]
    return days


def _slots_ok(order: Sequence[int], slots: Sequence[Slot | None]) -> bool:
    """EARLY는 모두 다른 장소보다 앞, LATE는 모두 뒤."""
    seen_other = seen_late = False
    for i in order:
        if slots[i] == "EARLY":
            if seen_other or seen_late:
                return False
        elif slots[i] == "LATE":
            seen_late = True
        else:
            if seen_late:
                return False
            seen_other = True
    return True


def best_order(
    n: int, cost: Callable[[int, int], float], slots: Sequence[Slot | None]
) -> list[int]:
    """숙소 → 장소 n곳 → 숙소의 이동 시간 합이 가장 작은 순서(장소 위치 0..n-1).

    cost(i, j)의 i·j는 0 = 숙소, 1..n = 장소. 시간대 근거(EARLY 앞, LATE 뒤)를 지키는 순서만 본다.
    같으면 먼저 나온(순위가 앞선 장소가 앞인) 순서.
    """
    if n > MAX_STOPS_PER_DAY:
        raise ValueError("too many stops for one day")
    best: tuple[float, list[int]] | None = None
    for perm in itertools.permutations(range(n)):
        if not _slots_ok(perm, slots):
            continue
        path = [0, *(p + 1 for p in perm), 0]
        total = sum(cost(a, b) for a, b in itertools.pairwise(path))
        if best is None or total < best[0]:
            best = (total, list(perm))
    return best[1] if best else list(range(n))


def area_sequence(stops: Sequence[Stop]) -> list[str]:
    """하루 순서대로 지나는 동네 이름(연속 중복 제거, 이름 없는 곳 제외)."""
    out: list[str] = []
    for s in stops:
        if s.area and (not out or out[-1] != s.area):
            out.append(s.area)
    return out


SUMMARY_MAX_CHARS = 80
# 입력에 없는 정보: 숫자(시각·소요 시간·가격), 영업시간, 가격, 평가
_FORBIDDEN_SUMMARY = re.compile(r"\d|영업|가격|요금|유명|꼭 가")


def accept_summary(text: str | None, names: Sequence[str], areas: Sequence[str]) -> str | None:
    """Bedrock 설명 검사. 입력에 없는 숫자·시간·가격·평가가 있거나 너무 길면 버린다.

    설명이 그날 장소·동네 중 하나도 말하지 않으면 엉뚱한 설명으로 보고 버린다.
    """
    if not text:
        return None
    t = " ".join(text.split())
    if not t or len(t) > SUMMARY_MAX_CHARS or _FORBIDDEN_SUMMARY.search(t):
        return None
    words = [w for w in (*names, *areas) if w]
    if words and not any(_core(w) in t for w in words):
        return None
    return t


def _core(name: str) -> str:
    """영상 표기 "가게 · 동네"에서 가게 이름."""
    return name.split(" · ")[0].strip()
