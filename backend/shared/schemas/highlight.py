"""카드 한 줄 평 (결정 0015). 영상별로 한 번 만들어 S3에 둔다."""

from typing import Annotated

from pydantic import Field

from shared.schemas.base import AIModel, CamelModel
from shared.schemas.common import NonEmptyStr, VideoId

Sec = Annotated[int, Field(ge=0)]


class HighlightTask(CamelModel):
    """Bedrock에 보낼 장소 하나. 이름과 영상 속 발화뿐이다(Places 응답 없음). 메모리 전용."""

    id: NonEmptyStr
    name: NonEmptyStr
    evidence_start_sec: Sec  # 근거 아이템과 잇는 값
    quotes: list[NonEmptyStr]
    quote_start_secs: list[Sec]


class HighlightProposal(AIModel):
    id: str
    quote_index: int | None = None
    text: str | None = None


class HighlightProposals(AIModel):
    items: list[HighlightProposal]


class VideoHighlight(CamelModel):
    """원문 대조를 통과한 한 줄. start_sec은 그 말이 나오는 재생 위치."""

    evidence_start_sec: Sec
    start_sec: Sec
    text: Annotated[str, Field(min_length=1, max_length=60)]


class VideoHighlights(CamelModel):
    video_id: VideoId
    items: list[VideoHighlight] = Field(default_factory=list)
