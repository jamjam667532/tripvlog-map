"""카드 한 줄 평 제안 (결정 0015). 학교 게이트웨이로 Bedrock 모델을 부른다.

입력은 장소 표기와 영상 속 발화뿐이다.
제안은 rules/highlight.accept_highlights가 원문과 대조한 뒤에만 쓴다.
"""

import json
from collections.abc import Sequence
from typing import Protocol

from pydantic import ValidationError

from shared.clients.ai_schema import ai_json_schema
from shared.clients.bedrock import MAX_ATTEMPTS, GatewayChat, message_text
from shared.clients.errors import InvalidModelOutput
from shared.clients.prompts import load_prompt
from shared.schemas.highlight import HighlightProposal, HighlightProposals, HighlightTask

HIGHLIGHT_VERSION = "h1"  # 프롬프트·검사 규칙이 바뀌면 올린다(해석 버전과 따로)


class Highlighter(Protocol):
    def propose(self, tasks: Sequence[HighlightTask]) -> list[HighlightProposal]: ...


class GatewayHighlighter:
    def __init__(self, chat: GatewayChat) -> None:
        self._chat = chat
        schema = json.dumps(ai_json_schema(HighlightProposals), ensure_ascii=False)
        self._system = (
            load_prompt("highlight")
            + "\n\n## 출력 JSON 스키마 (반드시 이 형식 그대로, JSON 하나만 출력)\n"
            + schema
        )

    def __repr__(self) -> str:
        return f"GatewayHighlighter({self._chat!r})"

    def propose(self, tasks: Sequence[HighlightTask]) -> list[HighlightProposal]:
        body = [{"id": t.id, "name": t.name, "quotes": t.quotes} for t in tasks]
        user_text = json.dumps(body, ensure_ascii=False)
        for _ in range(MAX_ATTEMPTS):
            data = self._chat.complete(self._system, user_text)
            try:
                return HighlightProposals.model_validate(json.loads(message_text(data))).items
            except (KeyError, IndexError, json.JSONDecodeError, ValidationError, TypeError):
                continue
        raise InvalidModelOutput("llm-gateway", MAX_ATTEMPTS)
