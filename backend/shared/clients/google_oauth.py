"""[M8] Google 일회용 코드 → ID 토큰 + 액세스 토큰 (결정 0012).

브라우저(GIS 코드 클라이언트, popup)가 받은 코드를 Client secret으로 바꾼다.
ID 토큰은 토큰 엔드포인트에서 TLS로 직접 받으므로 서명 대신 TLS로 발급자를 확인하고
aud·iss·exp만 검사한다(OIDC Core 3.1.3.7). 토큰은 저장·로그하지 않는다.
"""

import base64
import json
import time
import urllib.parse
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

from shared.clients.http import HttpRequest, Transport, request_json, urllib_transport

TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = frozenset({"https://accounts.google.com", "accounts.google.com"})
YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.readonly"
POPUP_REDIRECT_URI = "postmessage"  # GIS 코드 클라이언트 popup 모드의 약속된 값


class InvalidIdToken(Exception):
    """aud·iss·exp가 맞지 않는 ID 토큰. 내용은 메시지에 넣지 않는다."""


@dataclass(frozen=True)
class OAuthGrant:
    sub: str
    id_token: str = field(repr=False)
    access_token: str = field(repr=False)
    scopes: frozenset[str] = frozenset()

    @property
    def youtube_granted(self) -> bool:
        return YOUTUBE_SCOPE in self.scopes


class OAuthExchanger(Protocol):
    def exchange(self, code: str) -> OAuthGrant: ...


def id_token_claims(id_token: str) -> dict[str, object]:
    try:
        payload = id_token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError) as e:
        raise InvalidIdToken("malformed id token") from e
    if not isinstance(data, dict):
        raise InvalidIdToken("malformed id token")
    return data


def check_claims(claims: dict[str, object], client_id: str, now: float) -> str:
    """aud·iss·exp를 확인하고 sub를 돌려준다."""
    sub, exp = claims.get("sub"), claims.get("exp")
    if claims.get("aud") != client_id:
        raise InvalidIdToken("audience mismatch")
    if claims.get("iss") not in ISSUERS:
        raise InvalidIdToken("issuer mismatch")
    if not isinstance(exp, int | float) or exp <= now:
        raise InvalidIdToken("expired")
    if not isinstance(sub, str) or not sub:
        raise InvalidIdToken("no subject")
    return sub


class GoogleOAuth:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        *,
        transport: Transport = urllib_transport,
        timeout: float = 10.0,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._client_id = client_id
        self._client_secret = client_secret
        self._transport = transport
        self._timeout = timeout
        self._clock = clock

    def __repr__(self) -> str:
        return "GoogleOAuth()"  # secret을 드러내지 않는다

    def exchange(self, code: str) -> OAuthGrant:
        body = urllib.parse.urlencode(
            {
                "code": code,
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                "redirect_uri": POPUP_REDIRECT_URI,
                "grant_type": "authorization_code",
            }
        ).encode()
        data = request_json(
            self._transport,
            "google_oauth",
            HttpRequest(
                "POST", TOKEN_URL, {"Content-Type": "application/x-www-form-urlencoded"}, body
            ),
            self._timeout,
        )
        # refresh_token이 와도 쓰지 않고 버린다(확정 결정 3)
        id_token, access_token = data.get("id_token"), data.get("access_token")
        if not isinstance(id_token, str) or not isinstance(access_token, str):
            raise InvalidIdToken("token response without id_token or access_token")
        sub = check_claims(id_token_claims(id_token), self._client_id, self._clock())
        scopes = frozenset(str(data.get("scope", "")).split())
        return OAuthGrant(sub=sub, id_token=id_token, access_token=access_token, scopes=scopes)
