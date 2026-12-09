"""동선 추천 요청·응답 (결정 0017).

숙소는 Google 장소 ID로만 받고 요청 안에서만 쓴다. 저장·로그 없음.
응답에 숙소 좌표·이름은 넣지 않는다(화면이 자동완성으로 이미 알고 있다).
경로 선(encodedPolyline)은 Google Routes 응답이라 화면에 그리기만 하고 저장하지 않는다.
"""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from shared.schemas.base import AIModel, CamelModel
from shared.schemas.common import NonEmptyStr

NonNegative = Annotated[int, Field(ge=0)]

MAX_DAYS = 7
MAX_SELECTED = 30

TravelMode = Literal["TRANSIT", "WALK", "DRIVE"]
# 영상의 방문 시간대 근거: 오픈 직후·아침 → 앞, 저녁·밤·노을 → 뒤
Slot = Literal["EARLY", "LATE"]
PlaceIdStr = Annotated[str, Field(min_length=1, max_length=300, pattern=r"^[A-Za-z0-9_-]+$")]


class RouteRequest(CamelModel):
    """POST /public/jobs/{jobId}/route, POST /jobs/{jobId}/route."""

    days: Annotated[int, Field(ge=1, le=MAX_DAYS)]
    # 하나면 모든 날 같은 숙소, 아니면 날짜마다 하나(days개)
    hotel_place_ids: Annotated[list[PlaceIdStr], Field(min_length=1, max_length=MAX_DAYS)]
    # 넣을 장소. 없으면 순위 상위부터 하루 상한(6곳)까지
    place_ids: Annotated[list[PlaceIdStr], Field(min_length=1, max_length=MAX_SELECTED)] | None = (
        None
    )
    travel_mode: TravelMode = "TRANSIT"

    @model_validator(mode="after")
    def _hotels_match_days(self) -> Self:
        if len(self.hotel_place_ids) not in (1, self.days):
            raise ValueError("hotelPlaceIds must have 1 or `days` items")
        return self

    def hotel_of_day(self, day: int) -> int:
        """0부터 센 날짜 → hotel_place_ids 위치."""
        return 0 if len(self.hotel_place_ids) == 1 else day


class RouteStop(CamelModel):
    place_id: NonEmptyStr
    name: NonEmptyStr
    area_group: str | None = None
    slot: Slot | None = None


class RouteLeg(CamelModel):
    """앞 지점 → 다음 지점. 첫 구간은 숙소에서, 마지막 구간은 숙소로(placeId null)."""

    from_place_id: str | None = None
    to_place_id: str | None = None
    duration_sec: NonNegative | None = None
    distance_m: NonNegative | None = None
    # True면 Google 경로가 없어 직선거리로 어림한 값
    estimated: bool = False
    # 실제로 받은 경로의 수단. 대중교통 경로가 없으면 도보·자동차일 수 있다. 어림이면 없음
    travel_mode: TravelMode | None = None
    encoded_polyline: str | None = None


class RouteDay(CamelModel):
    day: Annotated[int, Field(ge=1)]
    hotel_index: NonNegative
    areas: list[str] = Field(default_factory=list)  # 이 날 동네 순서
    stops: list[RouteStop] = Field(default_factory=list)
    legs: list[RouteLeg] = Field(default_factory=list)
    total_sec: NonNegative = 0
    summary: str | None = None  # Bedrock 설명(실패하면 없음)


class RouteResponse(CamelModel):
    job_id: NonEmptyStr
    travel_mode: TravelMode
    days: list[RouteDay]
    skipped_place_ids: list[str] = Field(default_factory=list)  # 상한·결과에 없음으로 뺀 장소
    far_place_ids: list[str] = Field(default_factory=list)  # 숙소에서 너무 멀어 뺀 장소


class RouteSummaryTask(CamelModel):
    """Bedrock에 보낼 하루. 동네 이름·장소 영상 표기·분류·시간대 근거뿐.

    숙소·좌표·Google 응답은 넣지 않는다.
    """

    day: Annotated[int, Field(ge=1)]
    areas: list[str]
    stops: list[dict[str, str]]  # {"name", "category", "slot"} 순서대로


class RouteSummaryItem(AIModel):
    day: int
    text: str | None = None


class RouteSummaries(AIModel):
    items: list[RouteSummaryItem]
