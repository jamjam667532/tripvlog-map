"""Google Routes 클라이언트와 숙소 위치 조회 (결정 0017). 실제 호출 없음."""

import pytest

from shared.clients.errors import ExternalApiError
from shared.clients.places import PLACE_LOCATION_FIELD_MASK, PlacesTextSearch
from shared.clients.routes import MATRIX_FIELD_MASK, MATRIX_URL, ROUTE_URL, GoogleRoutes

from .transport import RecordingTransport

KEY = "test-routes-key"
A, B, C = (34.66, 135.50), (34.70, 135.49), (34.69, 135.52)


def test_matrix_parses_elements_and_skips_missing_routes() -> None:
    items = [
        {"originIndex": 0, "destinationIndex": 1, "duration": "600s", "condition": "ROUTE_EXISTS"},
        {"originIndex": 1, "destinationIndex": 0, "duration": "720s", "condition": "ROUTE_EXISTS"},
        {"originIndex": 0, "destinationIndex": 0, "condition": "ROUTE_NOT_FOUND"},
        {"originIndex": 1, "destinationIndex": 1, "duration": "0s", "condition": "ROUTE_EXISTS"},
    ]
    t = RecordingTransport(lambda r: (200, items))
    m = GoogleRoutes(KEY, transport=t).matrix([A, B], [A, B], "TRANSIT")
    assert m == [[None, 600], [720, 0]]
    req = t.requests[0]
    assert req.url == MATRIX_URL and KEY not in req.url
    assert req.headers["X-Goog-Api-Key"] == KEY
    assert req.headers["X-Goog-FieldMask"] == MATRIX_FIELD_MASK
    body = t.body()
    assert body["travelMode"] == "TRANSIT"
    assert body["origins"][1]["waypoint"]["location"]["latLng"] == {
        "latitude": 34.70,
        "longitude": 135.49,
    }


def test_matrix_rejects_more_than_transit_limit() -> None:
    t = RecordingTransport(lambda r: (200, []))
    with pytest.raises(ValueError):
        GoogleRoutes(KEY, transport=t).matrix([A] * 11, [B] * 10, "TRANSIT")
    assert not t.requests


def test_matrix_error_status_raises_without_body() -> None:
    t = RecordingTransport(lambda r: (403, {"error": {"status": "PERMISSION_DENIED"}}))
    with pytest.raises(ExternalApiError) as e:
        GoogleRoutes(KEY, transport=t).matrix([A], [B], "WALK")
    assert e.value.status == 403 and KEY not in str(e.value)


def test_route_returns_duration_distance_and_polyline() -> None:
    body = {
        "routes": [
            {"duration": "1260s", "distanceMeters": 5400, "polyline": {"encodedPolyline": "abc"}}
        ]
    }
    t = RecordingTransport(lambda r: (200, body))
    leg = GoogleRoutes(KEY, transport=t).route(A, C, "TRANSIT")
    assert leg is not None
    assert (leg.duration_sec, leg.distance_m, leg.encoded_polyline) == (1260, 5400, "abc")
    assert t.requests[0].url == ROUTE_URL


def test_route_without_routes_is_none() -> None:
    t = RecordingTransport(lambda r: (200, {}))
    assert GoogleRoutes(KEY, transport=t).route(A, C, "WALK") is None


def test_place_location_uses_location_only_and_hides_missing() -> None:
    t = RecordingTransport(lambda r: (200, {"location": {"latitude": 34.6, "longitude": 135.5}}))
    p = PlacesTextSearch(KEY, transport=t).place_location("ChIJhotel")
    assert p is not None and (p.lat, p.lng) == (34.6, 135.5)
    req = t.requests[0]
    assert req.method == "GET" and req.url.endswith("/places/ChIJhotel")
    assert req.headers["X-Goog-FieldMask"] == PLACE_LOCATION_FIELD_MASK == "location"

    gone = RecordingTransport(lambda r: (404, {"error": {"status": "NOT_FOUND"}}))
    assert PlacesTextSearch(KEY, transport=gone).place_location("ChIJgone") is None
