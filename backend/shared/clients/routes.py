"""Google Routes API (결정 0017). 서버 키(keys.json의 places 키)로 부른다.

- 이동 시간 표(computeRouteMatrix)와 두 지점 경로(computeRoutes)만 쓴다.
- 응답은 요청 안에서만 쓰고 저장·로그하지 않는다. 경로 선은 화면에 그리도록 그대로 돌려준다.
- 대중교통 이동 시간 표는 한 번에 100칸이 상한이라, 호출하는 쪽이 출발지를 나눠 부른다.
"""

import json
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from shared.clients.errors import ExternalApiError
from shared.clients.http import HttpRequest, Transport, error_reason, urllib_transport
from shared.schemas.route import TravelMode

MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix"
ROUTE_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
MATRIX_FIELD_MASK = "originIndex,destinationIndex,duration,distanceMeters,condition"
ROUTE_FIELD_MASK = "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline"
MAX_MATRIX_ELEMENTS = 100  # TRANSIT 상한. 다른 방식은 더 크지만 같은 값으로 묶는다

Point = tuple[float, float]


@dataclass(frozen=True)
class Leg:
    duration_sec: int
    distance_m: int | None
    encoded_polyline: str | None


class RoutesClient(Protocol):
    def matrix(
        self, origins: Sequence[Point], destinations: Sequence[Point], mode: TravelMode
    ) -> list[list[int | None]]: ...

    def route(self, origin: Point, destination: Point, mode: TravelMode) -> Leg | None: ...


def _waypoint(p: Point) -> dict[str, Any]:
    return {"location": {"latLng": {"latitude": p[0], "longitude": p[1]}}}


def _seconds(raw: Any) -> int | None:
    """ "123s" → 123."""
    if not isinstance(raw, str) or not raw.endswith("s"):
        return None
    try:
        return round(float(raw[:-1]))
    except ValueError:
        return None


class GoogleRoutes:
    def __init__(
        self,
        api_key: str,
        *,
        language: str = "ko",
        transport: Transport = urllib_transport,
        timeout: float = 10.0,
    ) -> None:
        self._key = api_key
        self._language = language
        self._transport = transport
        self._timeout = timeout
        self.calls = 0

    def __repr__(self) -> str:
        return "GoogleRoutes()"

    def _post(self, url: str, field_mask: str, body: dict[str, Any]) -> bytes:
        req = HttpRequest(
            "POST",
            url,
            headers={
                "Content-Type": "application/json",
                "X-Goog-Api-Key": self._key,
                "X-Goog-FieldMask": field_mask,
            },
            body=json.dumps(body).encode(),
        )
        self.calls += 1
        try:
            resp = self._transport(req, self._timeout)
        except OSError as e:
            raise ExternalApiError("routes", None, type(e).__name__) from None
        if not 200 <= resp.status < 300:
            raise ExternalApiError("routes", resp.status, error_reason(resp.body))
        return resp.body

    def matrix(
        self, origins: Sequence[Point], destinations: Sequence[Point], mode: TravelMode
    ) -> list[list[int | None]]:
        """출발지 x 도착지 이동 시간(초). 경로가 없거나 같은 지점이면 None."""
        if len(origins) * len(destinations) > MAX_MATRIX_ELEMENTS:
            raise ValueError("matrix too large")
        out: list[list[int | None]] = [[None] * len(destinations) for _ in origins]
        if not origins or not destinations:
            return out
        body: dict[str, Any] = {
            "origins": [{"waypoint": _waypoint(p)} for p in origins],
            "destinations": [{"waypoint": _waypoint(p)} for p in destinations],
            "travelMode": mode,
            "languageCode": self._language,
        }
        raw = self._post(MATRIX_URL, MATRIX_FIELD_MASK, body)
        try:
            items = json.loads(raw or b"[]")
        except ValueError:
            raise ExternalApiError("routes", 200, "unexpected body") from None
        if not isinstance(items, list):
            raise ExternalApiError("routes", 200, "unexpected body")
        for it in items:
            if not isinstance(it, dict) or it.get("condition") != "ROUTE_EXISTS":
                continue
            o, d = it.get("originIndex", 0), it.get("destinationIndex", 0)
            if (
                isinstance(o, int)
                and isinstance(d, int)
                and o < len(origins)
                and d < len(destinations)
            ):
                out[o][d] = _seconds(it.get("duration"))
        return out

    def route(self, origin: Point, destination: Point, mode: TravelMode) -> Leg | None:
        """두 지점 경로(시간·거리·경로 선). 경로가 없으면 None."""
        body = {
            "origin": _waypoint(origin),
            "destination": _waypoint(destination),
            "travelMode": mode,
            "languageCode": self._language,
        }
        raw = self._post(ROUTE_URL, ROUTE_FIELD_MASK, body)
        try:
            data = json.loads(raw or b"{}")
        except ValueError:
            raise ExternalApiError("routes", 200, "unexpected body") from None
        routes = data.get("routes") if isinstance(data, dict) else None
        if not routes or not isinstance(routes[0], dict):
            return None
        r = routes[0]
        sec = _seconds(r.get("duration"))
        if sec is None:
            return None
        dist = r.get("distanceMeters")
        line = (r.get("polyline") or {}).get("encodedPolyline")
        return Leg(
            duration_sec=sec,
            distance_m=dist if isinstance(dist, int) else None,
            encoded_polyline=line if isinstance(line, str) else None,
        )
