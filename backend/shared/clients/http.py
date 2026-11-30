"""작은 HTTP 전송 계층. 테스트에서는 transport를 바꿔 끼워 실제 호출을 막는다."""

import json
import re
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from shared.clients.errors import ExternalApiError


@dataclass(frozen=True)
class HttpRequest:
    method: str
    url: str
    headers: Mapping[str, str] = field(default_factory=dict)
    body: bytes | None = None


@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes


Transport = Callable[[HttpRequest, float], HttpResponse]


def urllib_transport(req: HttpRequest, timeout: float) -> HttpResponse:
    r = urllib.request.Request(req.url, data=req.body, headers=dict(req.headers), method=req.method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return HttpResponse(resp.status, resp.read())
    except urllib.error.HTTPError as e:
        return HttpResponse(e.code, e.read())


_REASON = re.compile(r"[A-Za-z_]{1,40}")


def error_reason(body: bytes | None) -> str:
    """Google 오류 본문의 이유 코드(예: accessNotConfigured)만 꺼낸다. 형식이 다르면 빈 문자열."""
    try:
        err = json.loads(body or b"{}").get("error", {})
        details = err.get("errors") or [{}]
        reason = details[0].get("reason") or err.get("status") or ""
    except (ValueError, AttributeError, TypeError, IndexError):
        return ""
    return reason if isinstance(reason, str) and _REASON.fullmatch(reason) else ""


def request_json(
    transport: Transport, service: str, req: HttpRequest, timeout: float
) -> dict[str, Any]:
    try:
        resp = transport(req, timeout)
    except OSError as e:
        raise ExternalApiError(service, None, type(e).__name__) from None
    if not 200 <= resp.status < 300:
        # 응답 본문에는 요청 URL(키 포함)이 되돌아올 수 있으므로 상태 코드와 이유 코드만 남긴다
        raise ExternalApiError(service, resp.status, error_reason(resp.body))
    data = json.loads(resp.body or b"{}")
    if not isinstance(data, dict):
        raise ExternalApiError(service, resp.status, "unexpected body")
    return data
