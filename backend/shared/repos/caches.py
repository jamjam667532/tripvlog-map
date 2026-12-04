"""CoordCache(Google 좌표 25일)와 YoutubeCache(검색·메타 25일, 일일 검색 횟수).

만료 판단은 읽을 때 expiresAt으로 한다. TTL 삭제는 늦을 수 있어 보조 수단이다.
"""

import hashlib
import json
from collections.abc import Collection, Mapping, Sequence
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from shared.repos.dynamo import batch_get, from_item, is_conditional_failure, to_item
from shared.schemas.items import (
    ChannelTasteCacheItem,
    CoordCacheItem,
    RouteQuotaItem,
    VideoEmbeddingCacheItem,
    YoutubeQuotaItem,
    YoutubeSearchCacheItem,
    YoutubeVideoCacheItem,
)
from shared.schemas.places import GeoPoint
from shared.schemas.taste import ChannelTasteLabel
from shared.schemas.youtube import VideoMeta

if TYPE_CHECKING:
    from mypy_boto3_dynamodb.service_resource import DynamoDBServiceResource, Table

DAY_SEC = 86_400


class CoordCacheRepo:
    def __init__(self, resource: "DynamoDBServiceResource", table_name: str) -> None:
        self._resource = resource
        self._table: Table = resource.Table(table_name)
        self._table_name = table_name

    def put(self, place_id: str, point: GeoPoint, *, now: int, ttl_days: int) -> None:
        item = CoordCacheItem(
            place_id=place_id, lat=point.lat, lng=point.lng, expires_at=now + ttl_days * DAY_SEC
        )
        self._table.put_item(Item=to_item(item))

    def get_many(self, place_ids: Collection[str], *, now: int) -> dict[str, CoordCacheItem]:
        if not place_ids:
            return {}
        keys = [{"placeId": p} for p in sorted(set(place_ids))]
        items = (
            CoordCacheItem.model_validate(i)
            for i in batch_get(self._resource, self._table_name, keys)
        )
        return {i.place_id: i for i in items if i.expires_at > now}


def search_hash(params: Mapping[str, Any]) -> str:
    """검색 조건 전체(목적지·검색어·정렬·페이지·언어·기간)를 정규화해 해시한다."""
    canonical = json.dumps(params, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


class YoutubeCacheRepo:
    def __init__(self, resource: "DynamoDBServiceResource", table_name: str) -> None:
        self._resource = resource
        self._table: Table = resource.Table(table_name)
        self._table_name = table_name

    def get_search(self, digest: str, *, now: int) -> list[str] | None:
        resp = self._table.get_item(Key={"pk": f"SEARCH#{digest}", "sk": "RESULT"})
        raw = resp.get("Item")
        if raw is None:
            return None
        item = YoutubeSearchCacheItem.model_validate(from_item(raw))
        return list(item.video_ids) if item.expires_at > now else None

    def put_search(self, digest: str, video_ids: Sequence[str], *, now: int, ttl_days: int) -> None:
        item = YoutubeSearchCacheItem(
            pk=f"SEARCH#{digest}", video_ids=list(video_ids), expires_at=now + ttl_days * DAY_SEC
        )
        self._table.put_item(Item=to_item(item))

    def get_videos(self, video_ids: Collection[str], *, now: int) -> dict[str, VideoMeta]:
        if not video_ids:
            return {}
        keys = [{"pk": f"VIDEO#{v}", "sk": "META"} for v in sorted(set(video_ids))]
        found: dict[str, VideoMeta] = {}
        for raw in batch_get(self._resource, self._table_name, keys):
            item = YoutubeVideoCacheItem.model_validate(raw)
            if item.expires_at <= now:
                continue
            video_id = item.pk.removeprefix("VIDEO#")
            found[video_id] = VideoMeta(
                video_id=video_id,
                channel_id=item.channel_id,
                title=item.title,
                channel_title=item.channel_title,
                description=item.description,
                duration_sec=item.duration_sec,
                privacy_status=item.privacy_status,
                published_at=item.published_at,
                tags=list(item.tags),
            )
        return found

    def put_video(self, meta: VideoMeta, *, now: int, ttl_days: int) -> None:
        item = YoutubeVideoCacheItem(
            pk=f"VIDEO#{meta.video_id}",
            channel_id=meta.channel_id,
            title=meta.title,
            channel_title=meta.channel_title,
            description=meta.description,
            duration_sec=meta.duration_sec,
            privacy_status=meta.privacy_status,
            published_at=meta.published_at,
            tags=list(meta.tags),
            expires_at=now + ttl_days * DAY_SEC,
        )
        self._table.put_item(Item=to_item(item))

    def get_embeddings(
        self, video_ids: Collection[str], *, model: str, now: int
    ) -> dict[str, list[float]]:
        """영상 임베딩 캐시(결정 0011). 만료됐거나 모델이 다르면 없는 것으로 본다."""
        if not video_ids:
            return {}
        keys = [{"pk": f"VIDEO#{v}", "sk": f"EMBED#{model}"} for v in sorted(set(video_ids))]
        found: dict[str, list[float]] = {}
        for raw in batch_get(self._resource, self._table_name, keys):
            item = VideoEmbeddingCacheItem.model_validate(from_item(raw))
            if item.expires_at > now:
                found[item.pk.removeprefix("VIDEO#")] = list(item.embedding)
        return found

    def put_embedding(
        self, video_id: str, vector: Sequence[float], *, model: str, now: int, ttl_days: int
    ) -> None:
        item = VideoEmbeddingCacheItem(
            pk=f"VIDEO#{video_id}",
            sk=f"EMBED#{model}",
            embedding=list(vector),
            expires_at=now + ttl_days * DAY_SEC,
        )
        self._table.put_item(Item=to_item(item))

    def get_channel_tastes(
        self, channel_ids: Collection[str], *, version: str, now: int
    ) -> dict[str, ChannelTasteLabel]:
        """채널 라벨 캐시(결정 0010). 만료됐거나 라벨 버전이 다르면 없는 것으로 본다."""
        if not channel_ids:
            return {}
        keys = [{"pk": f"CHANNEL#{c}", "sk": "TASTE"} for c in sorted(set(channel_ids))]
        found: dict[str, ChannelTasteLabel] = {}
        for raw in batch_get(self._resource, self._table_name, keys):
            item = ChannelTasteCacheItem.model_validate(raw)
            if item.expires_at > now and item.label_version == version:
                channel_id = item.pk.removeprefix("CHANNEL#")
                found[channel_id] = ChannelTasteLabel(
                    channel_id=channel_id, travel=item.travel, styles=item.styles
                )
        return found

    def put_channel_taste(
        self, label: ChannelTasteLabel, *, version: str, now: int, ttl_days: int
    ) -> None:
        # 근거 문장(채널 설명 원문)은 저장하지 않는다
        item = ChannelTasteCacheItem(
            pk=f"CHANNEL#{label.channel_id}",
            travel=label.travel,
            styles=label.styles,
            label_version=version,
            expires_at=now + ttl_days * DAY_SEC,
        )
        self._table.put_item(Item=to_item(item))

    def _take(self, pk: str, sk: str, *, limit: int, now: int) -> dict[str, Any] | None:
        """카운터 1을 더한다. 상한에 닿았으면 None."""
        try:
            resp = self._table.update_item(
                Key={"pk": pk, "sk": sk},
                UpdateExpression="ADD #c :one SET expiresAt = :exp",
                ConditionExpression="attribute_not_exists(#c) OR #c < :limit",
                ExpressionAttributeNames={"#c": "count"},
                ExpressionAttributeValues={":one": 1, ":limit": limit, ":exp": now + 2 * DAY_SEC},
                ReturnValues="ALL_NEW",
            )
        except ClientError as e:
            if is_conditional_failure(e):
                return None
            raise
        item: dict[str, Any] = from_item(resp["Attributes"])
        return item

    def take_search_quota(self, day: str, *, limit: int, now: int) -> bool:
        """오늘(UTC) search.list 호출 1회를 쓴다. 상한에 닿았으면 False(캐시만 쓴다)."""
        item = self._take(f"QUOTA#{day}", "SEARCH", limit=limit, now=now)
        if item is None:
            return False
        YoutubeQuotaItem.model_validate(item)
        return True

    def take_route_quota(
        self, day: str, job_id: str, *, per_job: int, per_day: int, now: int
    ) -> bool:
        """동선 요청 1회를 쓴다(결정 0017). 작업별·하루 전체 상한 중 하나라도 닿으면 False.

        작업별 카운터를 먼저 올린다. 전체 상한에서 막히면 작업별 1회는 돌려받지 않는다(보수적).
        """
        for sk, limit in ((f"ROUTE#{job_id}", per_job), ("ROUTE", per_day)):
            item = self._take(f"QUOTA#{day}", sk, limit=limit, now=now)
            if item is None:
                return False
            RouteQuotaItem.model_validate(item)
        return True
