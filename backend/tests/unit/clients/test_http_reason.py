"""오류 본문에서 이유 코드만 꺼낸다(키가 섞일 수 있는 나머지는 버린다)."""

import json

import pytest

from shared.clients.http import error_reason


def body(obj: object) -> bytes:
    return json.dumps(obj).encode()


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (body({"error": {"errors": [{"reason": "accessNotConfigured"}]}}), "accessNotConfigured"),
        (body({"error": {"status": "PERMISSION_DENIED"}}), "PERMISSION_DENIED"),
        (body({"error": {"errors": [{"reason": "https://x?key=AIza"}]}}), ""),  # 형식 다르면 버림
        (body({"error": "string"}), ""),
        (b"<html>", ""),
        (None, ""),
    ],
)
def test_error_reason(raw: bytes | None, expected: str) -> None:
    assert error_reason(raw) == expected
