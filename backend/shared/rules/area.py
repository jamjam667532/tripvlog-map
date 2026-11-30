"""[4] 지역 묶음 (spec §5.5). 좌표 격자로 가까운 장소를 묶는다. 일자·순서 개념은 없다.

이름은 Google 응답을 저장할 수 없어 "지역 1", "지역 2"…로 붙인다.
가장 높은 순위 장소가 있는 묶음이 "지역 1"이다(결정 0004-7).
"""

import math
from collections.abc import Sequence

# TODO(tune): 도시 크기에 맞게 조정. 약 2 km
CELL_KM = 2.0
KM_PER_DEG_LAT = 111.0


def _cell(lat: float, lng: float, cell_km: float) -> tuple[int, int]:
    lat_step = cell_km / KM_PER_DEG_LAT
    lng_step = cell_km / (KM_PER_DEG_LAT * max(math.cos(math.radians(lat)), 0.01))
    return math.floor(lat / lat_step), math.floor(lng / lng_step)


def area_groups(
    ranked_points: Sequence[tuple[str, float, float]], *, cell_km: float = CELL_KM
) -> dict[str, str]:
    """(placeId, lat, lng)를 순위 순으로 받아 placeId → 지역 이름."""
    labels: dict[tuple[int, int], str] = {}
    result: dict[str, str] = {}
    for place_id, lat, lng in ranked_points:
        cell = _cell(lat, lng, cell_km)
        if cell not in labels:
            labels[cell] = f"지역 {len(labels) + 1}"
        result[place_id] = labels[cell]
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
