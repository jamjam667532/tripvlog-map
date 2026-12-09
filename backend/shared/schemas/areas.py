"""도시별 동네 중심지 목록 (결정 0018). 저장소의 data/areas.json을 검사한다.

사람이 만든 데이터라 Google 응답이 아니다(결과에 저장해도 된다).
"""

from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, RootModel, model_validator

from shared.schemas.common import NonEmptyStr


class Hub(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    name: NonEmptyStr  # 여행자가 쓰는 동네 이름(한국어)
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]


class CityAreas(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    aliases: list[NonEmptyStr] = Field(default_factory=list)  # 다른 표기(영어·현지어)
    hubs: Annotated[list[Hub], Field(min_length=1)]

    @model_validator(mode="after")
    def _unique_names(self) -> Self:
        names = [h.name for h in self.hubs]
        if len(names) != len(set(names)):
            raise ValueError("hub names must be unique within a city")
        return self


class AreasFile(RootModel[dict[NonEmptyStr, CityAreas]]):
    """도시 이름(한국어) → 중심지 목록."""
