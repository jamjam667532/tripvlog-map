"""find_model: ListBucket 없는 역할은 없는 키에 403을 받는다(나고야 전체 실패, 2026-12-01)."""

from typing import Any

import pytest
from botocore.exceptions import ClientError

from shared.repos.blobs import BlobStore
from shared.schemas.observation import ObservationResult


class _S3:
    def __init__(self, code: str) -> None:
        self._code = code

    def get_object(self, **_: Any) -> Any:
        raise ClientError({"Error": {"Code": self._code, "Message": "x"}}, "GetObject")


@pytest.mark.parametrize("code", ["NoSuchKey", "AccessDenied", "404", "403"])
def test_missing_or_forbidden_key_is_none(code: str) -> None:
    store = BlobStore(_S3(code), "bucket")  # type: ignore[arg-type]
    assert store.find_model("analysis/v/obs/observation.json", ObservationResult) is None


def test_other_errors_still_raise() -> None:
    store = BlobStore(_S3("InternalError"), "bucket")  # type: ignore[arg-type]
    with pytest.raises(ClientError):
        store.find_model("k", ObservationResult)
