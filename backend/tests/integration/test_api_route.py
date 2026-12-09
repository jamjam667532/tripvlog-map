"""동선 추천 경로 (결정 0017). Google·Bedrock은 가짜."""

import json
from collections.abc import Sequence
from typing import Any

import pytest

from functions.api_jobs import handler as jobs_api
from functions.api_public import handler as public_api
from functions.api_public.handler import hash_token
from functions.route_api import RouteDeps
from shared.clients.errors import ExternalApiError
from shared.clients.routes import Leg, Point
from shared.repos import Repos, result_key
from shared.rules.route import estimate_sec
from shared.schemas.places import GeoPoint
from shared.schemas.result import JobResult
from shared.schemas.route import RouteSummaryItem, RouteSummaryTask, TravelMode
from shared.settings import Settings
from tests.fakes import FakeStarter
from tests.integration.factories import NOW, guest_job

TOKEN = "token"
SUB = "sub-route"
# 숙소: 난바(남쪽)·우메다(북쪽)
HOTELS = {
    "hotel-namba": GeoPoint(lat=34.665, lng=135.501),
    "hotel-umeda": GeoPoint(lat=34.703, lng=135.496),
}


def place(
    pid: str, rank: int, area: str, lat: float, lng: float, night: bool = False
) -> dict[str, Any]:
    p: dict[str, Any] = {
        "placeId": pid,
        "name": f"{pid} · {area}",
        "category": "RESTAURANT",
        "lat": lat,
        "lng": lng,
        "areaGroup": area,
        "rank": rank,
        "matchStatus": "CONFIRMED",
        "channels": {"visited": 1, "denominator": 3},
    }
    if night:
        p["timeEvidence"] = [{"kind": "SCENE", "situation": "NIGHT", "channels": 1}]
    return p


def result(job_id: str) -> JobResult:
    return JobResult.model_validate(
        {
            "jobId": job_id,
            "destination": "오사카",
            "analyzedChannels": 3,
            "failedVideos": 0,
            "places": [
                place("dotonbori-night", 1, "도톤보리", 34.6687, 135.5013, night=True),
                place("umeda-ramen", 2, "우메다", 34.7025, 135.4959),
                place("namba-cafe", 3, "난바", 34.6650, 135.5010),
                place("umeda-sky", 4, "우메다", 34.7053, 135.4896),
            ],
        }
    )


class FakeLocator:
    def __init__(self, fail: bool = False) -> None:
        self.asked: list[str] = []
        self.fail = fail

    def place_location(self, place_id: str) -> GeoPoint | None:
        self.asked.append(place_id)
        if self.fail:
            raise ExternalApiError("places", 429, "RESOURCE_EXHAUSTED")
        return HOTELS.get(place_id)


class FakeRoutes:
    """직선 어림을 실제 시간인 척 돌려준다. fail이면 모든 호출이 실패한다.

    no_transit이면 일본처럼 대중교통 경로만 오류 없이 "없음".
    """

    def __init__(self, fail: bool = False, no_transit: bool = False) -> None:
        self.fail = fail
        self.no_transit = no_transit
        self.calls = 0
        self.route_modes: list[str] = []

    def matrix(
        self, origins: Sequence[Point], destinations: Sequence[Point], mode: TravelMode
    ) -> list[list[int | None]]:
        self.calls += 1
        if self.fail:
            raise OSError("down")
        if self.no_transit and mode == "TRANSIT":
            return [
                [0 if i == j else None for j in range(len(destinations))]
                for i in range(len(origins))
            ]
        return [[estimate_sec(o, d, mode) for d in destinations] for o in origins]

    def route(self, origin: Point, destination: Point, mode: TravelMode) -> Leg | None:
        self.calls += 1
        self.route_modes.append(mode)
        if self.fail:
            raise OSError("down")
        if self.no_transit and mode == "TRANSIT":
            return None
        return Leg(
            duration_sec=estimate_sec(origin, destination, mode),
            distance_m=100,
            encoded_polyline="poly",
        )


class FakeSummarizer:
    def __init__(self) -> None:
        self.tasks: list[RouteSummaryTask] = []

    def summarize(self, tasks: Sequence[RouteSummaryTask]) -> list[RouteSummaryItem]:
        self.tasks = list(tasks)
        out = []
        for t in tasks:
            first = t.stops[0]["name"].split(" · ")[0]
            out.append(RouteSummaryItem(day=t.day, text=f"{first}에서 시작해요."))
        return out


@pytest.fixture
def fakes() -> tuple[FakeLocator, FakeRoutes, FakeSummarizer]:
    return FakeLocator(), FakeRoutes(), FakeSummarizer()


def route_deps(f: tuple[FakeLocator, FakeRoutes, FakeSummarizer]) -> RouteDeps:
    return RouteDeps(locator=f[0], routes=f[1], summarizer=f[2])


def finished_job(repos: Repos, **kw: Any) -> str:
    job = guest_job(status="SUCCEEDED", **kw)
    key = result_key(str(job.job_id))
    repos.blobs.put_model(key, result(str(job.job_id)))
    repos.jobs.create(job.model_copy(update={"result_s3_key": key}))
    return str(job.job_id)


def public(
    repos: Repos, settings: Settings, f: Any, job_id: str, body: Any, token: str = TOKEN
) -> tuple[int, dict[str, Any]]:
    deps = public_api.Deps(
        settings=settings,
        repos=repos,
        starter=FakeStarter(),
        clock=lambda: NOW,
        route=lambda: route_deps(f),
    )
    resp = public_api.run(
        {
            "routeKey": "POST /public/jobs/{jobId}/route",
            "pathParameters": {"jobId": job_id},
            "headers": {"x-guest-access-token": token},
            "body": json.dumps(body),
        },
        deps,
    )
    return resp["statusCode"], json.loads(resp["body"])


def test_two_hotels_split_areas_by_day_and_night_place_goes_last(
    repos: Repos, settings: Settings, fakes: Any
) -> None:
    job_id = finished_job(repos)
    status, body = public(
        repos, settings, fakes, job_id, {"days": 2, "hotelPlaceIds": ["hotel-umeda", "hotel-namba"]}
    )
    assert status == 200, body
    day1, day2 = body["days"]
    assert {s["placeId"] for s in day1["stops"]} == {"umeda-ramen", "umeda-sky"}
    assert day1["areas"] == ["우메다"] and day1["hotelIndex"] == 0
    # 2일 차: 난바 숙소 근처. 야경 장소는 마지막
    assert [s["placeId"] for s in day2["stops"]] == ["namba-cafe", "dotonbori-night"]
    assert day2["stops"][-1]["slot"] == "LATE"
    # 숙소 → 장소들 → 숙소
    legs = day2["legs"]
    assert "fromPlaceId" not in legs[0]  # 숙소에서 출발(null은 응답에서 빠진다)
    assert [leg.get("toPlaceId") for leg in legs] == ["namba-cafe", "dotonbori-night", None]
    assert all(leg["encodedPolyline"] == "poly" and not leg["estimated"] for leg in legs)
    assert all(leg["travelMode"] == "TRANSIT" for leg in legs)
    assert day2["totalSec"] == sum(leg["durationSec"] for leg in legs)
    assert day1["summary"].endswith("에서 시작해요.")
    # 숙소·좌표는 응답에도 Bedrock 입력에도 없다
    raw = json.dumps(body)
    assert "hotel-" not in raw and "34.66" not in raw
    tasks = json.dumps([t.model_dump() for t in fakes[2].tasks], ensure_ascii=False)
    assert "hotel" not in tasks and "34." not in tasks


def test_google_failure_falls_back_to_estimates(repos: Repos, settings: Settings) -> None:
    f = (FakeLocator(), FakeRoutes(fail=True), FakeSummarizer())
    job_id = finished_job(repos)
    status, body = public(repos, settings, f, job_id, {"days": 1, "hotelPlaceIds": ["hotel-namba"]})
    assert status == 200
    legs = body["days"][0]["legs"]
    assert legs and all(leg["estimated"] and "encodedPolyline" not in leg for leg in legs)


def test_no_transit_routes_fall_back_to_walk_or_drive(repos: Repos, settings: Settings) -> None:
    f = (FakeLocator(), FakeRoutes(no_transit=True), FakeSummarizer())
    job_id = finished_job(repos)
    status, body = public(repos, settings, f, job_id, {"days": 1, "hotelPlaceIds": ["hotel-namba"]})
    assert status == 200
    legs = body["days"][0]["legs"]
    assert legs and all(not leg["estimated"] and leg["encodedPolyline"] for leg in legs)
    modes = {leg["travelMode"] for leg in legs}
    assert "TRANSIT" not in modes and modes <= {"WALK", "DRIVE"}
    assert "WALK" in modes  # 난바·도톤보리 사이는 2 km 안
    # 표에서 대중교통이 없다고 나온 구간은 대중교통 경로를 다시 묻지 않는다
    assert "TRANSIT" not in f[1].route_modes


def test_place_far_from_hotel_is_dropped(repos: Repos, settings: Settings, fakes: Any) -> None:
    job = guest_job(status="SUCCEEDED")
    key = result_key(str(job.job_id))
    r = result(str(job.job_id))
    kyoto = r.places[0].model_copy(update={"place_id": "kyoto-temple", "lat": 35.0, "lng": 135.77})
    repos.blobs.put_model(key, r.model_copy(update={"places": [*r.places, kyoto]}))
    repos.jobs.create(job.model_copy(update={"result_s3_key": key}))
    status, body = public(
        repos, settings, fakes, str(job.job_id), {"days": 1, "hotelPlaceIds": ["hotel-namba"]}
    )
    assert status == 200
    assert body["farPlaceIds"] == ["kyoto-temple"]
    assert "kyoto-temple" not in {s["placeId"] for s in body["days"][0]["stops"]}
    # 골라서 넣어도 멀면 뺀다(결과에 없는 장소와 구분)
    status, body = public(
        repos,
        settings,
        fakes,
        str(job.job_id),
        {"days": 1, "hotelPlaceIds": ["hotel-namba"], "placeIds": ["kyoto-temple", "namba-cafe"]},
    )
    assert body["farPlaceIds"] == ["kyoto-temple"] and body["skippedPlaceIds"] == []
    assert [s["placeId"] for s in body["days"][0]["stops"]] == ["namba-cafe"]


def test_one_hotel_splits_days_by_direction(repos: Repos, settings: Settings, fakes: Any) -> None:
    # 숙소 하나(난바)로 2일: 우메다(북쪽) 둘은 같은 날, 난바·도톤보리는 다른 날
    job_id = finished_job(repos)
    status, body = public(
        repos, settings, fakes, job_id, {"days": 2, "hotelPlaceIds": ["hotel-namba"]}
    )
    assert status == 200
    days = [{s["placeId"] for s in d["stops"]} for d in body["days"]]
    assert {"umeda-ramen", "umeda-sky"} in days
    assert fakes[1].calls > 0


def test_google_quota_on_hotel_lookup_is_503_not_hotel_not_found(
    repos: Repos, settings: Settings
) -> None:
    f = (FakeLocator(fail=True), FakeRoutes(), FakeSummarizer())
    job_id = finished_job(repos)
    status, body = public(repos, settings, f, job_id, {"days": 1, "hotelPlaceIds": ["hotel-namba"]})
    assert status == 503 and body["error"]["code"] == "PLACES_UNAVAILABLE"
    assert f[1].calls == 0


def test_selected_places_and_unknown_ids_are_skipped(
    repos: Repos, settings: Settings, fakes: Any
) -> None:
    job_id = finished_job(repos)
    status, body = public(
        repos,
        settings,
        fakes,
        job_id,
        {"days": 1, "hotelPlaceIds": ["hotel-namba"], "placeIds": ["umeda-sky", "ghost"]},
    )
    assert status == 200
    assert [s["placeId"] for s in body["days"][0]["stops"]] == ["umeda-sky"]
    assert body["skippedPlaceIds"] == ["ghost"]


@pytest.mark.parametrize(
    "body",
    [
        {"days": 0, "hotelPlaceIds": ["hotel-namba"]},
        {"days": 8, "hotelPlaceIds": ["hotel-namba"]},
        {"days": 3, "hotelPlaceIds": ["hotel-namba", "hotel-umeda"]},  # 1개 또는 3개
        {"days": 1, "hotelPlaceIds": ["bad id!"]},
        {"days": 1, "hotelPlaceIds": ["hotel-namba"], "travelMode": "FLY"},
    ],
)
def test_invalid_body_is_400(repos: Repos, settings: Settings, fakes: Any, body: Any) -> None:
    job_id = finished_job(repos)
    assert public(repos, settings, fakes, job_id, body)[0] == 400


def test_unknown_hotel_is_400_and_wrong_token_404(
    repos: Repos, settings: Settings, fakes: Any
) -> None:
    job_id = finished_job(repos)
    status, body = public(repos, settings, fakes, job_id, {"days": 1, "hotelPlaceIds": ["nowhere"]})
    assert status == 400 and body["error"]["code"] == "HOTEL_NOT_FOUND"
    ok = {"days": 1, "hotelPlaceIds": ["hotel-namba"]}
    assert public(repos, settings, fakes, job_id, ok, token="wrong")[0] == 404


def test_running_job_is_409(repos: Repos, settings: Settings, fakes: Any) -> None:
    job = guest_job(status="RUNNING")
    repos.jobs.create(job)
    ok = {"days": 1, "hotelPlaceIds": ["hotel-namba"]}
    status, body = public(repos, settings, fakes, str(job.job_id), ok)
    assert status == 409 and body["error"]["code"] == "NOT_FINISHED"


def test_logged_in_route_only_for_own_job(repos: Repos, settings: Settings, fakes: Any) -> None:
    job_id = finished_job(repos, guestAccessHash=None, userId="google:" + SUB)
    deps = jobs_api.Deps(
        settings=settings,
        repos=repos,
        starter=FakeStarter(),
        clock=lambda: NOW,
        route=lambda: route_deps(fakes),
    )

    def call(sub: str) -> int:
        ev = {
            "routeKey": "POST /jobs/{jobId}/route",
            "pathParameters": {"jobId": job_id},
            "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub}}}},
            "body": json.dumps({"days": 1, "hotelPlaceIds": ["hotel-namba"]}),
        }
        return int(jobs_api.run(ev, deps)["statusCode"])

    assert call(SUB) == 200
    assert call("someone-else") == 404


def test_route_requests_are_capped_per_job(repos: Repos, settings: Settings, fakes: Any) -> None:
    from dataclasses import replace

    capped = replace(settings, route_requests_per_job=2)
    job_id = finished_job(repos)
    ok = {"days": 1, "hotelPlaceIds": ["hotel-namba"]}
    got = [public(repos, capped, fakes, job_id, ok)[0] for _ in range(3)]
    assert got == [200, 200, 429]
    calls = fakes[1].calls
    status, body = public(repos, capped, fakes, job_id, ok)
    assert status == 429 and body["error"]["code"] == "ROUTE_LIMIT"
    assert fakes[1].calls == calls  # 막힌 요청은 Google을 부르지 않는다


def test_invalid_request_does_not_use_quota(repos: Repos, settings: Settings, fakes: Any) -> None:
    from dataclasses import replace

    capped = replace(settings, route_requests_per_job=1)
    job_id = finished_job(repos)
    assert public(repos, capped, fakes, job_id, {"days": 0, "hotelPlaceIds": ["x"]})[0] == 400
    assert (
        public(repos, capped, fakes, job_id, {"days": 1, "hotelPlaceIds": ["hotel-namba"]})[0]
        == 200
    )


def test_token_hash_helper_matches_factory() -> None:
    assert hash_token(TOKEN) == guest_job().guest_access_hash
