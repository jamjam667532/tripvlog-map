"""동선 규칙 (결정 0017). 순수 함수.

이동 시간은 호출하는 쪽이 cost 함수로 넘긴다(Google Routes 실제 시간, 없으면 직선 어림).
여기서는 어느 장소를 넣을지, 동네를 어느 날에 둘지, 하루 안 순서를 정한다.
시각(몇 시에 어디)은 만들지 않는다.
"""

import itertools
import math
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass

from shared.rules.area import distance_km
from shared.schemas.route import Slot, TravelMode

MAX_STOPS_PER_DAY = 6  # 하루 안 순서를 전부 비교한다(6! = 720)

# 숙소(가장 가까운 숙소)에서 직선으로 이보다 먼 장소는 동선에서 뺀다
MAX_HOTEL_KM: dict[TravelMode, float] = {"WALK": 4.0, "TRANSIT": 15.0, "DRIVE": 15.0}
# 대중교통 경로가 없을 때 이 거리(직선) 이하면 도보, 넘으면 자동차 경로를 받는다
WALK_FALLBACK_KM = 2.0
# 하루 나누기에서 같은 동네를 두 날로 가르는 벌점(장소 수 차이 제곱과 비교)
SPLIT_PENALTY = 2.0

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

    selected가 없으면 순위 상위부터 days x MAX_STOPS_PER_DAY곳.
    있으면 그 장소들을 순위 순으로, 같은 상한까지. 결과에 없는 ID는 뺀다.
    """
    limit = days * MAX_STOPS_PER_DAY
    if selected is None:
        return list(ranked[:limit]), [s.place_id for s in ranked[limit:]]
    wanted = list(dict.fromkeys(selected))
    known = {s.place_id for s in ranked}
    picked = [s for s in ranked if s.place_id in set(wanted)]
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


def drop_far(
    stops: Sequence[Stop], hotels: Sequence[tuple[float, float]], mode: TravelMode
) -> tuple[list[Stop], list[str]]:
    """가장 가까운 숙소에서 직선 MAX_HOTEL_KM 안의 장소와, 멀어서 뺀 장소 ID."""
    limit = MAX_HOTEL_KM[mode]
    kept: list[Stop] = []
    far: list[str] = []
    for s in stops:
        km = min(distance_km((s.lat, s.lng), h) for h in hotels)
        if km <= limit:
            kept.append(s)
        else:
            far.append(s.place_id)
    return kept, far


def leg_modes(mode: TravelMode, km: float, transit_possible: bool) -> list[TravelMode]:
    """구간 경로를 물어볼 수단 순서. 앞에서 받으면 멈춘다.

    대중교통은 Google이 경로를 주지 않는 곳(예: 일본)이 있다. 그때는 가까우면 도보,
    멀면 자동차 경로를 받아 실제 받은 수단으로 보여준다. transit_possible은 이동 시간 표에서
    대중교통 시간이 나왔거나 표를 못 받은 경우(모름).
    """
    if mode != "TRANSIT":
        return [mode]
    out: list[TravelMode] = ["TRANSIT"] if transit_possible else []
    if km <= WALK_FALLBACK_KM:
        out.append("WALK")
    out.append("DRIVE")
    return out


def bearing(origin: tuple[float, float], p: tuple[float, float]) -> float:
    """origin에서 본 p의 방향(라디안, 북쪽 0에서 시계 방향, 0..2π)."""
    dy = p[0] - origin[0]
    dx = (p[1] - origin[1]) * math.cos(math.radians(origin[0]))
    return math.atan2(dx, dy) % (2 * math.pi)


def sweep(blocks: Sequence[Sequence[Stop]], hotel: tuple[float, float]) -> list[list[Stop]]:
    """숙소에서 본 방향 순서로 묶음을 늘어놓는다. 가장 빈 방향(각도 틈이 가장 큰 곳)에서 시작."""
    if not blocks:
        return []
    angles = [bearing(hotel, centroid(b)) for b in blocks]
    order = sorted(range(len(blocks)), key=lambda i: (angles[i], i))
    if len(order) > 1:
        gaps = [
            (angles[order[(k + 1) % len(order)]] - angles[order[k]]) % (2 * math.pi)
            for k in range(len(order))
        ]
        start = (max(range(len(gaps)), key=lambda k: (gaps[k], -k)) + 1) % len(order)
        order = order[start:] + order[:start]
    return [sorted(blocks[i], key=lambda s: bearing(hotel, (s.lat, s.lng))) for i in order]


def cut_days(block_sizes: Sequence[int], days: int, cap: int = MAX_STOPS_PER_DAY) -> list[int]:
    """순서대로 늘어놓은 장소를 days개의 연속 구간으로 자른다. 날마다 장소 수.

    날마다 수가 고르고(평균과 차이 제곱), 같은 동네를 가르지 않는(SPLIT_PENALTY) 자르기.
    하루는 cap곳을 넘지 않는다. 장소가 days x cap보다 많으면 ValueError.
    """
    n = sum(block_sizes)
    if n > days * cap:
        raise ValueError("too many stops for the days")
    inside = [False] * (n + 1)  # inside[i]: i번째 앞에서 자르면 동네가 갈린다
    pos = 0
    for size in block_sizes:
        for k in range(1, size):
            inside[pos + k] = True
        pos += size
    avg = n / days
    inf = float("inf")
    # best[j][i]: 앞 i곳을 j일로 나눈 최소 벌점
    best = [[inf] * (n + 1) for _ in range(days + 1)]
    prev = [[0] * (n + 1) for _ in range(days + 1)]
    best[0][0] = 0.0
    for j in range(1, days + 1):
        for i in range(n + 1):
            for a in range(max(0, i - cap), i + 1):
                if best[j - 1][a] == inf:
                    continue
                v = best[j - 1][a] + (i - a - avg) ** 2
                if 0 < a < n and inside[a] and a != i:
                    v += SPLIT_PENALTY
                if v < best[j][i]:
                    best[j][i], prev[j][i] = v, a
    sizes: list[int] = []
    i = n
    for j in range(days, 0, -1):
        a = prev[j][i]
        sizes.append(i - a)
        i = a
    return sizes[::-1]


def plan_days(
    groups: Sequence[Sequence[Stop]],
    hotels: Sequence[tuple[float, float]],
    day_hotels: Sequence[int],
    hotel_cost: Callable[[int, int], float],
    cap: int = MAX_STOPS_PER_DAY,
) -> list[list[Stop]]:
    """동네 묶음 → 날짜별 장소.

    1. 묶음마다 이동 시간(hotel_cost(숙소, 묶음))이 가장 짧은 숙소에 둔다. 그 숙소의 날들이
       다 차면 남은 장소는 다음으로 가까운 숙소로(큰 묶음부터).
    2. 숙소마다 그 숙소에서 본 방향 순서로 늘어놓고(sweep) 그 숙소의 날 수만큼 자른다.
       방향이 이웃한 동네끼리 같은 날이 된다.
    """
    used = sorted(set(day_hotels))
    room = {h: cap * list(day_hotels).count(h) for h in used}
    if sum(len(g) for g in groups) > sum(room.values()):
        raise ValueError("too many stops for the days")
    parts: dict[int, list[list[Stop]]] = {h: [] for h in used}
    for g in sorted(range(len(groups)), key=lambda g: (-len(groups[g]), g)):
        rest = list(groups[g])
        for h in sorted(used, key=lambda h: (hotel_cost(h, g), h)):
            take, rest = rest[: room[h]], rest[room[h] :]
            if take:
                parts[h].append(take)
                room[h] -= len(take)
            if not rest:
                break
    out: list[list[Stop]] = [[] for _ in day_hotels]
    for h in used:
        days_h = [d for d, x in enumerate(day_hotels) if x == h]
        blocks = sweep(parts[h], hotels[h])
        flat = [s for b in blocks for s in b]
        pos = 0
        for d, size in zip(
            days_h, cut_days([len(b) for b in blocks], len(days_h), cap), strict=True
        ):
            out[d] = flat[pos : pos + size]
            pos += size
    return out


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
