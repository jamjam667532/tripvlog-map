"""[4] 지역 묶음 (spec §5.5, 결정 0018). 일자·순서 개념은 없다.

1. 목적지에 동네 중심지 목록(data/areas.json, 사람이 만든 데이터)이 있으면 각 장소를
   가장 가까운 중심지(HUB_KM 안)에 붙이고 그 이름을 쓴다.
2. 남은 장소는 순위 순으로 묶음의 첫 장소에서 LINK_KM 안이면 그 묶음, 아니면 새 묶음
   (사슬처럼 끝없이 이어지지 않게 첫 장소 기준).
   이름: Google 응답 이름은 저장할 수 없으므로 묶음 안 장소들의 **영상 표기**
   ("글리코 사인 · 도톤보리"의 "도톤보리")에서 가장 많이 나온 동네 이름. 없으면 "지역 1"….
처음 규칙(2 km 고정 격자 + 영상 표기 이름)은 격자가 동네를 임의로 자르고, 표기가 없는
동네(도쿄 시부야)는 이름이 없어 빠졌다(12/9).
"""

import math
from collections import Counter
from collections.abc import Mapping, Sequence

from shared.schemas.areas import Hub

HUB_KM = 1.5  # TODO(tune): 중심지에 붙이는 최대 거리
LINK_KM = 1.2  # TODO(tune): 중심지 밖 장소를 같은 묶음으로 보는 거리(묶음 첫 장소 기준)


# 동네 이름이 아닌 지점 표기
_NOT_AREA = frozenset({"본관", "별관", "신관", "본점", "분점", "지점", "본사"})


def area_hint(name: str, destination: str = "") -> str | None:
    """영상 표기 "가게 · 동네"에서 동네 이름. "도톤보리점"·"난바 분점" → "도톤보리"·"난바".

    목적지 이름은 지역 이름이 아니다: "교토" → 없음, "교토 가라스마"·"교토가라스마" → "가라스마".
    """
    if " · " not in name:
        return None
    hint = name.rsplit(" · ", 1)[1].strip()
    dest = destination.strip()
    if dest and hint.startswith(dest):
        hint = hint[len(dest) :].strip()
    words = hint.split()
    if words and words[-1] in _NOT_AREA:
        words = words[:-1]
    hint = " ".join(words)
    if hint.endswith("점") and len(hint) > 2:
        hint = hint[:-1]
    if len(hint) < 2 or hint in _NOT_AREA or any(ch.isdigit() for ch in hint):
        return None
    return hint


def _hint_label(
    members: Sequence[str], names: Mapping[str, Sequence[str]], destination: str
) -> str | None:
    """묶음 안 영상 표기에서 가장 많이 나온 동네 이름(같으면 순위가 앞선 장소의 것)."""
    hints: Counter[str] = Counter()
    first: dict[str, int] = {}
    for i, pid in enumerate(members):
        for n in names.get(pid, ()):
            h = area_hint(n, destination)
            if h:
                hints[h] += 1
                first.setdefault(h, i)
    if not hints:
        return None
    return min(hints, key=lambda h: (-hints[h], first[h], h))


def area_groups(
    ranked_points: Sequence[tuple[str, float, float]],
    *,
    names: Mapping[str, Sequence[str]] | None = None,
    destination: str = "",
    hubs: Sequence[Hub] = (),
    hub_km: float = HUB_KM,
    link_km: float = LINK_KM,
) -> dict[str, str]:
    """(placeId, lat, lng)를 순위 순으로 받아 placeId → 지역 이름."""
    result: dict[str, str] = {}
    rest: list[tuple[str, float, float]] = []
    for pid, lat, lng in ranked_points:
        near = min(hubs, key=lambda h: distance_km((lat, lng), (h.lat, h.lng)), default=None)
        if near is not None and distance_km((lat, lng), (near.lat, near.lng)) <= hub_km:
            result[pid] = near.name
        else:
            rest.append((pid, lat, lng))

    # 중심지 밖: 순위 순, 묶음 첫 장소 기준 거리로 묶는다
    clusters: list[tuple[tuple[float, float], list[str]]] = []
    for pid, lat, lng in rest:
        for seed, members in clusters:
            if distance_km(seed, (lat, lng)) <= link_km:
                members.append(pid)
                break
        else:
            clusters.append(((lat, lng), [pid]))

    used = set(result.values())
    unnamed = 0
    for _, members in clusters:
        label = _hint_label(members, names or {}, destination)
        if label is not None:
            k, base = 2, label
            while label in used:  # 떨어진 두 묶음(또는 중심지)이 같은 이름이면 번호를 붙인다
                label, k = f"{base} {k}", k + 1
        else:
            unnamed += 1
            label = f"지역 {unnamed}"
        used.add(label)
        for pid in members:
            result[pid] = label
    return result


# ---------- 목적지 밖 장소 걸러내기 ----------
# 제목에 목적지가 있어도 다른 도시를 다루는 영상이 있다(교토 검색에 경주 영상, 2026-12-01).
# 목적지 중심에서 이보다 먼 장소는 결과에서 뺀다. 근교(교토~나라 약 35 km)는 남는다.
MAX_DESTINATION_KM = 50.0  # TODO(tune)
EARTH_KM = 6371.0


def destination_key(destination: str) -> str:
    """좌표 캐시에 목적지 중심을 둘 때의 키(장소 ID와 겹치지 않게 접두사)."""
    return "DEST#" + " ".join(destination.split())


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * EARTH_KM * math.asin(min(1.0, math.sqrt(h)))


def median_center(points: Sequence[tuple[float, float]]) -> tuple[float, float] | None:
    """목적지 중심을 모를 때: 장소들의 위도·경도 중앙값(소수의 먼 장소에 끌려가지 않는다)."""
    if not points:
        return None
    lats, lngs = sorted(p[0] for p in points), sorted(p[1] for p in points)
    mid = len(points) // 2
    if len(points) % 2:
        return lats[mid], lngs[mid]
    return (lats[mid - 1] + lats[mid]) / 2, (lngs[mid - 1] + lngs[mid]) / 2


def near_destination(
    points: Sequence[tuple[str, float, float]],
    center: tuple[float, float] | None,
    *,
    max_km: float = MAX_DESTINATION_KM,
) -> set[str]:
    """(placeId, lat, lng) 중 중심에서 max_km 안인 placeId. 중심이 없으면 중앙값을 쓴다."""
    c = center or median_center([(lat, lng) for _, lat, lng in points])
    if c is None:
        return set()
    return {pid for pid, lat, lng in points if distance_km(c, (lat, lng)) <= max_km}


# ---------- 같은 장소가 두 번(placeId만 다름) ----------
DUPLICATE_KM = 1.0  # TODO(tune)


def duplicate_places(
    ranked: Sequence[tuple[str, str, float, float]], *, max_km: float = DUPLICATE_KM
) -> set[str]:
    """(placeId, 표시 이름, lat, lng)를 순위 순으로 받아, 앞선 장소와 같은 이름·max_km 안이면 뺄 ID.

    Google이 같은 곳을 다른 placeId로 찾는 경우(예: "도톤보리" 1위·33위). 지점이 다른 체인은
    표시 이름에 동네가 붙어 이름이 달라 합쳐지지 않는다.
    """
    kept: list[tuple[str, float, float]] = []
    drop: set[str] = set()
    for pid, name, lat, lng in ranked:
        key = " ".join(name.split()).casefold()
        if any(k == key and distance_km((la, ln), (lat, lng)) <= max_km for k, la, ln in kept):
            drop.add(pid)
        else:
            kept.append((key, lat, lng))
    return drop
