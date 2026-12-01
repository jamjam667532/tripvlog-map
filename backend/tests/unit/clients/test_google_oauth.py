"""[M8] 코드 교환(결정 0012). 실제 Google은 부르지 않는다."""

import base64
import json
import urllib.parse

import pytest

from shared.clients.errors import ExternalApiError
from shared.clients.google_oauth import YOUTUBE_SCOPE, GoogleOAuth, InvalidIdToken
from tests.unit.clients.transport import RecordingTransport

CLIENT = "client-123.apps.googleusercontent.com"
NOW = 1_800_000_000


def jwt(**claims: object) -> str:
    def part(obj: object) -> str:
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")

    base = {"aud": CLIENT, "iss": "https://accounts.google.com", "exp": NOW + 3600, "sub": "42"}
    return f"{part({'alg': 'RS256'})}.{part({**base, **claims})}.sig"


def oauth(status: int, body: object) -> tuple[GoogleOAuth, RecordingTransport]:
    t = RecordingTransport(lambda req: (status, body))
    return GoogleOAuth(CLIENT, "secret-xyz", transport=t, clock=lambda: NOW), t


def test_exchange_sends_code_with_popup_redirect_and_reads_sub_and_scopes() -> None:
    o, t = oauth(
        200,
        {
            "id_token": jwt(),
            "access_token": "ya29.a",
            "refresh_token": "1//r",
            "scope": f"openid email {YOUTUBE_SCOPE}",
        },
    )
    grant = o.exchange("4/code")
    sent = urllib.parse.parse_qs(t.requests[0].body.decode())  # type: ignore[union-attr]
    assert sent["code"] == ["4/code"] and sent["redirect_uri"] == ["postmessage"]
    assert sent["grant_type"] == ["authorization_code"] and sent["client_id"] == [CLIENT]
    assert grant.sub == "42" and grant.access_token == "ya29.a" and grant.youtube_granted
    # 토큰·secret이 repr에 나오지 않는다(로그 안전)
    assert "ya29" not in repr(grant) and "secret" not in repr(o)


def test_youtube_not_granted_when_user_unchecked_it() -> None:
    o, _ = oauth(200, {"id_token": jwt(), "access_token": "a", "scope": "openid email profile"})
    assert not o.exchange("c").youtube_granted


@pytest.mark.parametrize(
    "claims",
    [{"aud": "other-client"}, {"iss": "https://evil.example"}, {"exp": NOW - 1}, {"sub": ""}],
)
def test_bad_id_token_is_rejected(claims: dict[str, object]) -> None:
    o, _ = oauth(200, {"id_token": jwt(**claims), "access_token": "a"})
    with pytest.raises(InvalidIdToken):
        o.exchange("c")


def test_issuer_without_scheme_is_accepted() -> None:
    o, _ = oauth(200, {"id_token": jwt(iss="accounts.google.com"), "access_token": "a"})
    assert o.exchange("c").sub == "42"


def test_rejected_code_keeps_reason_only() -> None:
    o, _ = oauth(400, {"error": "invalid_grant", "error_description": "Bad Request"})
    with pytest.raises(ExternalApiError) as e:
        o.exchange("used-code")
    assert e.value.status == 400
