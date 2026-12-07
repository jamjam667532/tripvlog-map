"""DynamoDB 아이템 (spec §4). 모든 아이템은 이 모델로 쓰고 읽는다.

Google Places 응답의 이름·주소·카테고리는 어떤 아이템에도 두지 않는다(장소 ID와 임시 좌표만).
"""

from typing import Annotated, Literal

from pydantic import UUID4, AwareDatetime, Field, field_validator, model_validator

from shared.schemas.api import JobStatus, Preferences, Progress, VideoState
from shared.schemas.base import CamelModel
from shared.schemas.common import (
    Category,
    ChannelId,
    EpochSeconds,
    MatchStatus,
    NonEmptyStr,
    PlaceTag,
    Ratings,
    Style,
    TimeEvidence,
    TravelLabel,
    VideoId,
    VideoTimeRange,
    VisitStatus,
    truncate_evidence,
)

NonNegative = Annotated[int, Field(ge=0)]
Sha256Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


# ---------- Jobs ----------


class JobRequestSpec(Preferences):
    destination: NonEmptyStr


class VideoRef(CamelModel):
    video_id: VideoId
    channel_id: ChannelId
    analysis_version: NonEmptyStr
    state: VideoState = "PENDING"
    error: str | None = None
    replaces: VideoId | None = None  # 결정 0002-5: 실패 영상 대신 분석한 대체 영상이면 원래 videoId
    # 결정 0011: 로그인 작업에서 이 영상을 고른 관심사 이름(구독 채널 영상이면 "구독 채널")과 점수
    theme: str | None = None
    theme_score: Annotated[float, Field(ge=-1, le=2)] | None = None


class SpareVideo(CamelModel):
    """collect가 남겨 둔 예비 영상. 분석 실패 시 대체 후보(결정 0002-5)."""

    video_id: VideoId
    channel_id: ChannelId
    duration_sec: NonNegative  # 새로 분석할 때 짧은 영상부터(Gemini 비용은 길이에 비례)


class JobMetrics(CamelModel):
    elapsed_sec: NonNegative = 0
    gemini_tokens: NonNegative = 0
    bedrock_input_tokens: NonNegative = 0
    bedrock_output_tokens: NonNegative = 0
    places_calls: NonNegative = 0
    youtube_units: NonNegative = 0


class JobItem(CamelModel):
    job_id: UUID4
    request_id: UUID4
    user_id: NonEmptyStr | None = None
    guest_access_hash: Sha256Hex | None = None
    status: JobStatus
    request: JobRequestSpec
    video_refs: list[VideoRef] = Field(default_factory=list)
    spare_videos: list[SpareVideo] = Field(default_factory=list)
    progress: Progress = Field(default_factory=Progress)
    execution_arn: str | None = None
    result_s3_key: str | None = None
    live_result_s3_key: str | None = None  # 진행 중 중간 결과 (aggregate action=snapshot)
    metrics: JobMetrics = Field(default_factory=JobMetrics)
    created_at: AwareDatetime
    updated_at: AwareDatetime

    @model_validator(mode="after")
    def _single_owner(self) -> "JobItem":
        # 로그인 작업은 userId, 비로그인 작업은 guestAccessHash. 둘 중 정확히 하나.
        if (self.user_id is None) == (self.guest_access_hash is None):
            raise ValueError("exactly one of userId or guestAccessHash is required")
        return self

    @model_validator(mode="after")
    def _distinct_channels(self) -> "JobItem":
        # 분석 영상과 예비 영상 모두 채널당 1개
        channels = [r.channel_id for r in self.video_refs] + [
            s.channel_id for s in self.spare_videos
        ]
        if len(set(channels)) != len(channels):
            raise ValueError("videoRefs and spareVideos must come from different channels")
        return self

    @model_validator(mode="after")
    def _replacement_targets_failed(self) -> "JobItem":
        failed = {r.video_id for r in self.video_refs if r.state == "FAILED"}
        for ref in self.video_refs:
            if ref.replaces is not None and ref.replaces not in failed:
                raise ValueError("replaces must point to a FAILED video in videoRefs")
        return self


# ---------- VideoAnalysis ----------


class AnalysisUsage(CamelModel):
    gemini_tokens: NonNegative = 0
    bedrock_input_tokens: NonNegative = 0
    bedrock_output_tokens: NonNegative = 0


class VideoAnalysisItem(CamelModel):
    video_id: VideoId
    analysis_version: NonEmptyStr
    status: Literal["ANALYZING", "DONE", "FAILED"]
    lock_owner: NonEmptyStr | None = None  # 선점한 jobId
    lease_until: EpochSeconds | None = None
    channel_id: ChannelId
    style_tag: Style | Literal["복합", "분류불가"] | None = None
    observation_s3_key: str | None = None
    interpretation_s3_key: str | None = None
    usage: AnalysisUsage = Field(default_factory=AnalysisUsage)
    analyzed_at: AwareDatetime | None = None
    last_checked_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def _state_fields(self) -> "VideoAnalysisItem":
        if self.status == "ANALYZING" and (self.lock_owner is None or self.lease_until is None):
            raise ValueError("ANALYZING requires lockOwner and leaseUntil")
        if self.status == "DONE" and (
            self.observation_s3_key is None or self.interpretation_s3_key is None
        ):
            raise ValueError("DONE requires observationS3Key and interpretationS3Key")
        return self


# ---------- Places ----------


class PlaceEvidenceItem(CamelModel):
    """Places 근거 아이템. sk = EVID#{channelId}#{videoId}#{analysisVersion}#{startSec}."""

    place_id: NonEmptyStr
    sk: NonEmptyStr
    video_id: VideoId
    channel_id: ChannelId
    analysis_version: NonEmptyStr
    evidence_key: NonEmptyStr  # {placeId}#{analysisVersion}#{startSec}
    visit_status: VisitStatus
    match_status: MatchStatus
    video_time_range: VideoTimeRange
    clue_types: list[Literal["SPEECH", "SCREEN_TEXT", "SCENE"]] = Field(default_factory=list)
    ratings: Ratings = Field(default_factory=Ratings)
    tags: list[PlaceTag] = Field(
        default_factory=list
    )  # Bedrock 장소 태그(v5부터, 예전 근거는 빈 목록)
    evidence_text: Annotated[str, Field(max_length=200)]
    visit_time_evidence: list[TimeEvidence] = Field(default_factory=list)

    _truncate = field_validator("evidence_text", mode="before")(truncate_evidence)

    @staticmethod
    def make_sk(channel_id: str, video_id: str, analysis_version: str, start_sec: int) -> str:
        return f"EVID#{channel_id}#{video_id}#{analysis_version}#{start_sec}"

    @staticmethod
    def make_evidence_key(place_id: str, analysis_version: str, start_sec: int) -> str:
        return f"{place_id}#{analysis_version}#{start_sec}"

    @model_validator(mode="after")
    def _keys_consistent(self) -> "PlaceEvidenceItem":
        start = self.video_time_range.start_sec
        if self.sk != self.make_sk(self.channel_id, self.video_id, self.analysis_version, start):
            raise ValueError("sk does not match channelId/videoId/analysisVersion/startSec")
        if self.evidence_key != self.make_evidence_key(self.place_id, self.analysis_version, start):
            raise ValueError("evidenceKey does not match placeId/analysisVersion/startSec")
        return self


class PlaceItem(CamelModel):
    """장소 아이템. 이름은 영상에서 관찰한 표기만 둔다(Google 응답 필드 저장 금지)."""

    place_id: NonEmptyStr
    sk: Literal["PLACE"] = "PLACE"
    destination: NonEmptyStr
    extracted_name: NonEmptyStr
    aliases: list[NonEmptyStr] = Field(default_factory=list)
    category_from_video: Category


# ---------- CoordCache / YoutubeCache ----------


class CoordCacheItem(CamelModel):
    """Google 좌표 임시 보관(25일). 이름·주소는 두지 않는다."""

    place_id: NonEmptyStr
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]
    expires_at: EpochSeconds


class YoutubeSearchCacheItem(CamelModel):
    """pk = SEARCH#{hash}, sk = RESULT. 저장 필드는 결정 0002-3."""

    pk: Annotated[str, Field(pattern=r"^SEARCH#[0-9a-f]{64}$")]
    sk: Literal["RESULT"] = "RESULT"
    video_ids: list[VideoId]
    expires_at: EpochSeconds


class VideoEmbeddingCacheItem(CamelModel):
    """pk = VIDEO#{videoId}, sk = EMBED#{model}. 영상 제목·설명의 임베딩 캐시(결정 0011, 25일)."""

    pk: Annotated[str, Field(pattern=r"^VIDEO#[A-Za-z0-9_-]{1,64}$")]
    sk: Annotated[str, Field(pattern=r"^EMBED#[A-Za-z0-9._:-]{1,80}$")]
    embedding: Annotated[list[float], Field(min_length=1)]
    expires_at: EpochSeconds


class ChannelTasteCacheItem(CamelModel):
    """pk = CHANNEL#{channelId}, sk = TASTE. 공개 채널의 취향 라벨 캐시(결정 0010).

    누가 구독했는지는 담지 않는다(사용자별 정보는 Users에만). 채널 이름·설명도 저장하지 않는다.
    같은 채널을 구독한 사람이 많아도 Bedrock은 채널당 한 번만 부른다.
    """

    pk: Annotated[str, Field(pattern=r"^CHANNEL#[A-Za-z0-9_-]{1,64}$")]
    sk: Literal["TASTE"] = "TASTE"
    travel: TravelLabel
    styles: Annotated[list[Style], Field(max_length=2)] = Field(default_factory=list)
    label_version: NonEmptyStr
    expires_at: EpochSeconds


class YoutubeVideoCacheItem(CamelModel):
    """pk = VIDEO#{videoId}, sk = META. 저장 필드는 결정 0002-3.

    조회수 등 지표는 점수에 쓰지 않으므로 두지 않는다. 제목·설명란은 스타일 태깅용.
    """

    pk: Annotated[str, Field(pattern=r"^VIDEO#[A-Za-z0-9_-]{1,64}$")]
    sk: Literal["META"] = "META"
    channel_id: ChannelId
    title: str
    channel_title: str = ""  # 결정 0008 2-3: 진행 화면 영상 카드(25일 캐시, 예전 항목은 빈 값)
    description: str = ""
    duration_sec: NonNegative
    privacy_status: Literal["public", "unlisted", "private"]
    published_at: AwareDatetime
    tags: list[str] = Field(default_factory=list)  # 결정 0011: 영상 임베딩용(25일 캐시)
    expires_at: EpochSeconds


class YoutubeQuotaItem(CamelModel):
    """pk = QUOTA#{YYYY-MM-DD}(UTC), sk = SEARCH. 일일 search.list 호출 수 (결정 0004-5)."""

    pk: Annotated[str, Field(pattern=r"^QUOTA#\d{4}-\d{2}-\d{2}$")]
    sk: Literal["SEARCH"] = "SEARCH"
    count: NonNegative
    expires_at: EpochSeconds


class RouteQuotaItem(CamelModel):
    """동선 요청 수 (결정 0017). pk = QUOTA#{YYYY-MM-DD}(UTC), sk = ROUTE 또는 ROUTE#{jobId}."""

    pk: Annotated[str, Field(pattern=r"^QUOTA#\d{4}-\d{2}-\d{2}$")]
    sk: Annotated[str, Field(pattern=r"^ROUTE(#[0-9a-f-]{36})?$")]
    count: NonNegative
    expires_at: EpochSeconds


# ---------- Users (2단계) ----------


class UserPreferences(Preferences):
    reference_channel_ids: list[ChannelId] = Field(default_factory=list)
    hidden_interests: list[str] = Field(default_factory=list)  # 사용자가 끈 관심사 이름(결정 0011)


class UserInterest(CamelModel):
    """구독·좋아요에서 뽑은 관심사(결정 0011). 유튜브 데이터라 YoutubeLink 안에 두고 함께 지운다."""

    label: Annotated[str, Field(min_length=1, max_length=20)]
    weight: Annotated[float, Field(ge=0, le=1)]
    search_terms: Annotated[list[NonEmptyStr], Field(min_length=1, max_length=3)]
    evidence_ids: Annotated[
        list[NonEmptyStr], Field(min_length=1)
    ]  # 채널·영상 ID만(제목은 저장 안 함)
    embedding: Annotated[list[float], Field(min_length=1)]


class YoutubeLink(CamelModel):
    """유튜브 API에서 온 데이터. 연결 해제·만료 시 이 속성만 REMOVE."""

    linked: bool
    synced_at: AwareDatetime
    resync_due_at: AwareDatetime
    travel_channel_ids: list[ChannelId] = Field(default_factory=list)
    liked_travel_video_ids: list[VideoId] = Field(default_factory=list)
    style_profile_candidate: dict[Style, Annotated[float, Field(ge=0, le=1)]] = Field(
        default_factory=dict
    )
    interests: list[UserInterest] = Field(default_factory=list)  # 결정 0011


class UserItem(CamelModel):
    user_id: NonEmptyStr  # google:<Google ID 토큰 sub> (결정 0007-2)
    preferences: UserPreferences = Field(default_factory=UserPreferences)
    youtube: YoutubeLink | None = None
