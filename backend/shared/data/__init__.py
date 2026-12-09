"""저장소에 함께 배포하는 정적 데이터(결정 0018)."""

import json
from functools import lru_cache
from pathlib import Path

from shared.schemas.areas import AreasFile, Hub

AREAS_PATH = Path(__file__).with_name("areas.json")


def _key(text: str) -> str:
    return "".join(text.split()).casefold()


@lru_cache(maxsize=1)
def _areas() -> dict[str, tuple[Hub, ...]]:
    data = AreasFile.model_validate(json.loads(AREAS_PATH.read_text(encoding="utf-8"))).root
    out: dict[str, tuple[Hub, ...]] = {}
    for city, areas in data.items():
        for name in (city, *areas.aliases):
            out[_key(name)] = tuple(areas.hubs)
    return out


def city_hubs(destination: str) -> tuple[Hub, ...]:
    """목적지의 동네 중심지. 목록이 없는 도시는 빈 튜플."""
    return _areas().get(_key(destination), ())
