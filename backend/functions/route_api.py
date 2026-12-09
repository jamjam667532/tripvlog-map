"""[결정 0017] 동선 추천 공통 부분 (api_public 게스트, api_jobs 로그인).

끝난 작업의 결과 장소로 동선을 만든다. 저장하지 않는다.
1. 숙소 좌표(Places). 숙소에서 너무 먼 장소를 빼고, 넣을 장소를 골라 동네로 묶는다(rules/route).
2. 동네를 숙소에 나누고(숙소가 둘 이상이면 Routes 표), 숙소마다 방향 순서로 날짜에 자른다.
3. 날짜마다 숙소·장소 사이 이동 시간 표 → 이동 시간 합이 가장 작은 순서.
4. 정한 순서의 구간 경로(경로 선)와 Bedrock 날짜별 설명을 같이 받는다.
   대중교통 경로가 없는 구간(예: 일본)은 도보(가까우면)·자동차 경로를 받아 그 수단으로 표시한다.
Google 호출이 실패하거나 경로가 없으면 직선거리로 어림하고 estimated로 표시한다.

숙소 ID·좌표, Routes 응답은 로그에 남기지 않는다(개수와 오류 종류만).
"""

import itertools
import logging
import time
from collections.abc import Callable, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from typing import Any, TypeVar

from pydantic import ValidationError

from functions.job_api import error, json_body, response
from shared.clients.places import PlaceLocator
from shared.clients.route_summary import RouteSummarizer
from shared.clients.routes import MAX_MATRIX_ELEMENTS, Leg, Point, RoutesClient
from shared.repos import Repos
from shared.rules.area import distance_km
from shared.rules.route import (
    Stop,
    accept_summary,
    area_sequence,
    best_order,
    centroid,
    choose_stops,
    drop_far,
    estimate_sec,
    group_areas,
    leg_modes,
    plan_days,
    slot_of,
)
from shared.schemas.api import TERMINAL_STATUSES
from shared.schemas.items import JobItem
from shared.schemas.result import JobResult
from shared.schemas.route import (
    RouteDay,
    RouteLeg,
    RouteRequest,
    RouteResponse,
    RouteStop,
    RouteSummaryTask,
    TravelMode,
)
from shared.settings import Settings

logger = logging.getLogger(__name__)

# API Gateway 통합 제한 29초. 콜드 스타트·keys.json 읽기·Bedrock 응답 몫을 남긴다
DEADLINE_SEC = 20.0
WORKERS = 16  # 구간마다 대중교통 → 도보·자동차를 차례로 물을 수 있다
SUMMARY_TIMEOUT_SEC = 12.0
GOOGLE_TIMEOUT_SEC = 8.0

T = TypeVar("T")


@dataclass(frozen=True)
class RouteDeps:
    locator: PlaceLocator
    routes: RoutesClient
    summarizer: RouteSummarizer | None = None
    clock: Callable[[], float] = field(default=time.monotonic)


class HotelNotFound(Exception):
    pass


class HotelLookupFailed(Exception):
    """숙소 위치 조회 자체가 실패(Google 상한 429·오류·시간 초과). 숙소가 없는 것과 구분한다."""


def handle(
    event: dict[str, Any],
    job: JobItem,
    repos: Repos,
    settings: Settings,
    now: datetime,
    route_deps: Callable[[], RouteDeps],
) -> dict[str, Any]:
    """HTTP 처리: 작업 상태·본문 검사 → 요청 상한 → 동선.

    상한: 작업별·하루 전체 요청 수(YoutubeCache 카운터). 같은 입력의 결과는 Google 응답이라
    저장(캐시)하지 않는다.
    """
    if job.status not in TERMINAL_STATUSES or not job.result_s3_key:
        return error(409, "NOT_FINISHED", "analysis is still running", job_id=job.job_id)
    try:
        req = RouteRequest.model_validate(json_body(event))
    except (ValueError, ValidationError):
        return error(400, "INVALID_REQUEST", "request body is invalid")
    result = repos.blobs.get_model(job.result_s3_key, JobResult)
    if result is None or not result.places:
        return error(409, "NO_PLACES", "no places to plan", job_id=job.job_id)
    if not repos.youtube_cache.take_route_quota(
        now.strftime("%Y-%m-%d"),
        str(job.job_id),
        per_job=settings.route_requests_per_job,
        per_day=settings.route_requests_per_day,
        now=int(now.timestamp()),
    ):
        return error(429, "ROUTE_LIMIT", "too many route requests", job_id=job.job_id)
    try:
        plan = plan_route(result, req, route_deps())
    except HotelNotFound:
        return error(400, "HOTEL_NOT_FOUND", "hotel place not found")
    except HotelLookupFailed:
        return error(503, "PLACES_UNAVAILABLE", "hotel lookup failed, try again later")
    return response(200, plan)


def _stops(result: JobResult) -> list[Stop]:
    return [
        Stop(
            place_id=p.place_id,
            name=p.name,
            area=p.area_group,
            lat=p.lat,
            lng=p.lng,
            slot=slot_of(t.situation for t in p.time_evidence),
        )
        for p in sorted(result.places, key=lambda p: p.rank)
    ]


class _Run:
    """요청 하나. 병렬 호출과 마감 시간을 묶는다."""

    def __init__(self, deps: RouteDeps, pool: ThreadPoolExecutor) -> None:
        self.deps = deps
        self.pool = pool
        self.deadline = deps.clock() + DEADLINE_SEC
        self.failures: dict[str, int] = {}

    def gather(self, futures: Sequence[Future[T]], kind: str) -> list[T | None]:
        out: list[T | None] = []
        for f in futures:
            try:
                out.append(f.result(timeout=max(0.0, self.deadline - self.deps.clock())))
            except FutureTimeout:
                self.failures[kind] = self.failures.get(kind, 0) + 1
                out.append(None)
            except Exception as e:  # Google 오류는 어림으로 대신한다
                key = f"{kind}:{type(e).__name__}"
                self.failures[key] = self.failures.get(key, 0) + 1
                out.append(None)
        return out


def _matrix(
    run: _Run, origins: Sequence[Point], dests: Sequence[Point], mode: TravelMode
) -> Future[list[list[int | None]]]:
    return run.pool.submit(run.deps.routes.matrix, origins, dests, mode)


def plan_route(result: JobResult, req: RouteRequest, deps: RouteDeps) -> RouteResponse:
    mode = req.travel_mode
    # with 문은 끝날 때 남은 호출을 기다리므로 쓰지 않는다(마감 뒤에는 기다리지 않는다)
    pool = ThreadPoolExecutor(max_workers=WORKERS)
    try:
        run = _Run(deps, pool)

        # 숙소 좌표
        hotel_ids = list(dict.fromkeys(req.hotel_place_ids))
        futures = [pool.submit(deps.locator.place_location, h) for h in hotel_ids]
        found = run.gather(futures, "hotel")
        if run.failures:  # 조회 실패는 "숙소 없음"이 아니다
            logger.warning("route: hotel lookup failed %s", dict(sorted(run.failures.items())))
            raise HotelLookupFailed
        if any(p is None for p in found):
            raise HotelNotFound
        hotel_pt = {h: (p.lat, p.lng) for h, p in zip(hotel_ids, found, strict=True) if p}
        hotels: list[Point] = [hotel_pt[h] for h in hotel_ids]
        day_hotels = [
            hotel_ids.index(req.hotel_place_ids[req.hotel_of_day(d)]) for d in range(req.days)
        ]

        # 숙소에서 너무 먼 곳을 빼고 넣을 장소를 고른다
        near, far = drop_far(_stops(result), hotels, mode)
        selected = req.place_ids
        if selected is not None:
            far = [p for p in far if p in set(selected)]
            selected = [p for p in selected if p not in set(far)]
        chosen, skipped = choose_stops(near, selected, req.days)

        # 동네를 숙소에 나누고(숙소가 둘 이상일 때만 Routes 표), 숙소마다 방향 순서로 날짜에 자른다
        groups = group_areas(chosen)
        centers = [centroid(g) for g in groups]
        hotel_area: list[list[list[int | None]] | None] = []
        if len(hotels) > 1 and centers and len(centers) <= MAX_MATRIX_ELEMENTS:
            hotel_area = run.gather([_matrix(run, [h], centers, mode) for h in hotels], "matrix")

        def area_cost(h: int, g: int) -> float:
            row = hotel_area[h] if h < len(hotel_area) else None
            sec = row[0][g] if row else None
            return sec if sec is not None else estimate_sec(hotels[h], centers[g], mode)

        day_stops = plan_days(groups, hotels, day_hotels, area_cost)

        # 날짜마다 숙소·장소 이동 시간 표 → 순서
        points = [
            [hotels[day_hotels[d]], *((s.lat, s.lng) for s in day_stops[d])]
            for d in range(req.days)
        ]
        busy = [d for d in range(req.days) if day_stops[d]]
        got_m = run.gather([_matrix(run, points[d], points[d], mode) for d in busy], "matrix")
        day_matrix: list[list[list[int | None]] | None] = [None] * req.days
        for d, m in zip(busy, got_m, strict=True):
            day_matrix[d] = m

        def pair_cost(d: int) -> Callable[[int, int], tuple[float, bool]]:
            m = day_matrix[d]
            pts = points[d]

            def cost(i: int, j: int) -> tuple[float, bool]:
                if i == j:
                    return 0.0, False
                sec = m[i][j] if m else None
                if sec is not None:
                    return float(sec), False
                return float(estimate_sec(pts[i], pts[j], mode)), True

            return cost

        ordered: list[list[Stop]] = []
        for d in range(req.days):
            c = pair_cost(d)

            def seconds(i: int, j: int, c: Callable[[int, int], tuple[float, bool]] = c) -> float:
                return c(i, j)[0]

            order = best_order(len(day_stops[d]), seconds, [s.slot for s in day_stops[d]])
            ordered.append([day_stops[d][i] for i in order])

        # 구간 경로와 설명을 같이 받는다
        leg_specs: list[tuple[int, int, int]] = []  # (날짜, 출발 위치, 도착 위치) 0 = 숙소
        for d, stops in enumerate(ordered):
            if not stops:
                continue
            idx = [0, *(day_stops[d].index(s) + 1 for s in stops), 0]
            leg_specs.extend((d, a, b) for a, b in itertools.pairwise(idx))

        def transit_possible(d: int, a: int, b: int) -> bool:
            m = day_matrix[d]
            return m is None or m[a][b] is not None  # 표가 없으면 모른다

        leg_futures = [
            pool.submit(
                _fetch_leg,
                deps.routes,
                points[d][a],
                points[d][b],
                leg_modes(
                    mode,
                    distance_km(points[d][a], points[d][b]),
                    transit_possible(d, a, b),
                ),
            )
            for d, a, b in leg_specs
        ]
        summary_future = (
            pool.submit(deps.summarizer.summarize, _summary_tasks(result, ordered))
            if deps.summarizer is not None and any(ordered)
            else None
        )
        legs_out = run.gather(leg_futures, "route")
        for got in legs_out:  # 오류 없이 경로가 없던 구간·다른 수단으로 받은 구간도 센다
            if got is not None and (got[1] != mode or got[0] is None):
                key = f"route:{got[1] if got[0] is not None else 'none'}"
                run.failures[key] = run.failures.get(key, 0) + 1
        summaries: dict[int, str] = {}
        if summary_future is not None:
            got_s = run.gather([summary_future], "summary")[0]
            for item in got_s or []:
                if 1 <= item.day <= req.days:
                    stops = ordered[item.day - 1]
                    text = accept_summary(item.text, [s.name for s in stops], area_sequence(stops))
                    if text:
                        summaries[item.day] = text
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    days: list[RouteDay] = []
    legs_by_day: dict[int, list[RouteLeg]] = {}
    for (d, a, b), leg in zip(leg_specs, legs_out, strict=True):
        legs_by_day.setdefault(d, []).append(_leg(day_stops[d], a, b, leg, pair_cost(d)(a, b)))
    for d, stops in enumerate(ordered):
        legs = legs_by_day.get(d, [])
        days.append(
            RouteDay(
                day=d + 1,
                hotel_index=req.hotel_of_day(d),
                areas=area_sequence(stops),
                stops=[
                    RouteStop(place_id=s.place_id, name=s.name, area_group=s.area, slot=s.slot)
                    for s in stops
                ],
                legs=legs,
                total_sec=sum(leg.duration_sec or 0 for leg in legs),
                summary=summaries.get(d + 1),
            )
        )
    if run.failures:
        logger.warning("route: fallbacks %s", dict(sorted(run.failures.items())))
    logger.info(
        "route: days=%d stops=%d skipped=%d far=%d mode=%s",
        req.days,
        len(chosen),
        len(skipped),
        len(far),
        mode,
    )
    return RouteResponse(
        job_id=result.job_id,
        travel_mode=mode,
        days=days,
        skipped_place_ids=skipped,
        far_place_ids=far,
    )


def _fetch_leg(
    routes: RoutesClient, a: Point, b: Point, modes: Sequence[TravelMode]
) -> tuple[Leg | None, TravelMode]:
    """modes 순서대로 물어 처음 받은 경로와 그 수단. 다 없으면 (None, 마지막 수단)."""
    for m in modes:
        leg = routes.route(a, b, m)
        if leg is not None:
            return leg, m
    return None, modes[-1]


def _leg(
    stops: Sequence[Stop],
    a: int,
    b: int,
    got: tuple[Leg | None, TravelMode] | None,
    fallback: tuple[float, bool],
) -> RouteLeg:
    from_id = stops[a - 1].place_id if a else None
    to_id = stops[b - 1].place_id if b else None
    leg, used = got if got is not None else (None, None)
    if leg is not None and used is not None:
        return RouteLeg(
            from_place_id=from_id,
            to_place_id=to_id,
            duration_sec=leg.duration_sec,
            distance_m=leg.distance_m,
            travel_mode=used,
            encoded_polyline=leg.encoded_polyline,
        )
    sec, estimated = fallback
    return RouteLeg(
        from_place_id=from_id, to_place_id=to_id, duration_sec=round(sec), estimated=estimated
    )


def _summary_tasks(result: JobResult, ordered: Sequence[Sequence[Stop]]) -> list[RouteSummaryTask]:
    category = {p.place_id: p.category for p in result.places}
    return [
        RouteSummaryTask(
            day=d + 1,
            areas=area_sequence(stops),
            stops=[
                {
                    "name": s.name,
                    "category": category.get(s.place_id, "OTHER"),
                    "slot": s.slot or "",
                }
                for s in stops
            ],
        )
        for d, stops in enumerate(ordered)
        if stops
    ]


@lru_cache(maxsize=1)
def default_route_deps() -> RouteDeps:
    """처음 동선 요청 때 만든다(작업 만들기·조회는 keys.json 없이도 된다)."""
    from shared.clients.bedrock import GatewayChat
    from shared.clients.places import PlacesTextSearch
    from shared.clients.route_summary import GatewayRouteSummarizer
    from shared.clients.routes import GoogleRoutes
    from shared.clients.secrets import (
        SECRET_LLM_API_KEY,
        SECRET_LLM_BASE_URL,
        SECRET_PLACES,
        get_secret,
    )

    s = Settings.from_env()
    key = get_secret(SECRET_PLACES)
    summarizer: RouteSummarizer | None = None
    if s.bedrock_interpreter_model_id:
        try:
            summarizer = GatewayRouteSummarizer(
                GatewayChat(
                    s.bedrock_interpreter_model_id,
                    api_key=get_secret(SECRET_LLM_API_KEY),
                    base_url=get_secret(SECRET_LLM_BASE_URL),
                    timeout_sec=SUMMARY_TIMEOUT_SEC,
                )
            )
        except Exception as e:  # 설명 없이도 동선은 준다
            logger.warning("route summary is off: %s", type(e).__name__)
    return RouteDeps(
        locator=PlacesTextSearch(key, timeout=GOOGLE_TIMEOUT_SEC),
        routes=GoogleRoutes(key, timeout=GOOGLE_TIMEOUT_SEC),
        summarizer=summarizer,
    )
