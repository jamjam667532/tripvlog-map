"""한 줄 평 제안기(결정 0015). 실제 게이트웨이는 부르지 않는다."""

import json
from typing import Any

import pytest

from shared.clients.bedrock import GatewayChat
from shared.clients.errors import InvalidModelOutput
from shared.clients.highlight import GatewayHighlighter
from shared.schemas.highlight import HighlightTask
from tests.unit.clients.transport import RecordingTransport

TASK = HighlightTask(
    id="c1", name="가게", evidence_start_sec=1, quotes=["맛있어요"], quote_start_secs=[2]
)


def make(content: str) -> tuple[GatewayHighlighter, RecordingTransport]:
    reply: dict[str, Any] = {"choices": [{"message": {"content": content}}]}
    t = RecordingTransport(lambda req: (200, reply))
    return GatewayHighlighter(GatewayChat("m", api_key="k", base_url="https://g", transport=t)), t


def test_sends_only_name_and_quotes() -> None:
    h, t = make('{"items": [{"id": "c1", "quote_index": 0, "text": "맛있어요"}]}')
    assert h.propose([TASK])[0].text == "맛있어요"
    sent = json.loads(t.body()["messages"][1]["content"])
    assert sent == [{"id": "c1", "name": "가게", "quotes": ["맛있어요"]}]


def test_bad_output_is_retried_once_then_raises() -> None:
    h, t = make("not json")
    with pytest.raises(InvalidModelOutput):
        h.propose([TASK])
    assert len(t.requests) == 2
