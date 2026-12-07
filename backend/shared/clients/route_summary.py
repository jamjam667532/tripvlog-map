"""동선 날짜별 설명 (결정 0017). 학교 게이트웨이로 Bedrock 모델을 부른다.

입력은 동네 이름과 장소의 영상 표기·분류·시간대 근거뿐이다(숙소·좌표·Google 응답 없음).
동선은 규칙 코드가 이미 정했다. 모델은 설명만 하고, rules/route.accept_summary를 통과한 것만 쓴다.
"""

import json
from collections.abc import Sequence
from typing import Protocol

from pydantic import ValidationError

from shared.clients.ai_schema import ai_json_schema
from shared.clients.bedrock import MAX_ATTEMPTS, GatewayChat, message_text
from shared.clients.errors import InvalidModelOutput
from shared.clients.prompts import load_prompt
from shared.schemas.route import RouteSummaries, RouteSummaryItem, RouteSummaryTask


class RouteSummarizer(Protocol):
    def summarize(self, tasks: Sequence[RouteSummaryTask]) -> list[RouteSummaryItem]: ...


class GatewayRouteSummarizer:
    def __init__(self, chat: GatewayChat) -> None:
        self._chat = chat
        schema = json.dumps(ai_json_schema(RouteSummaries), ensure_ascii=False)
        self._system = (
            load_prompt("route")
            + "\n\n## 출력 JSON 스키마 (반드시 이 형식 그대로, JSON 하나만 출력)\n"
            + schema
        )

    def __repr__(self) -> str:
        return f"GatewayRouteSummarizer({self._chat!r})"

    def summarize(self, tasks: Sequence[RouteSummaryTask]) -> list[RouteSummaryItem]:
        body = [t.model_dump(mode="json") for t in tasks]
        user_text = json.dumps(body, ensure_ascii=False)
        for _ in range(MAX_ATTEMPTS):
            data = self._chat.complete(self._system, user_text)
            try:
                return RouteSummaries.model_validate(json.loads(message_text(data))).items
            except (KeyError, IndexError, json.JSONDecodeError, ValidationError, TypeError):
                continue
        raise InvalidModelOutput("llm-gateway", MAX_ATTEMPTS)
