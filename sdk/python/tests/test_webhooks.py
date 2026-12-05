from __future__ import annotations

import hashlib
import hmac
import json
from pathlib import Path

import pytest

from passbook import WebhookSignatureError, verify_challenge, verify_webhook

VECTORS = json.loads((Path(__file__).parents[3] / "docs/api/webhook-vectors.json").read_text())["vectors"]


@pytest.mark.parametrize("v", VECTORS, ids=[v["id"] for v in VECTORS])
def test_vector(v):
    """The same golden vectors every receiver is checked against; `sdk` is what verify_webhook reports."""

    def run():
        return verify_webhook(v["body"], v["headers"], v["secrets"], now=v["now"])

    if v["sdk"] == "ok":
        event = run()
        assert event.id == json.loads(v["body"])["id"]
    else:
        with pytest.raises(WebhookSignatureError) as caught:
            run()
        assert caught.value.reason == v["sdk"]


def test_bytes_and_any_header_case_are_accepted():
    v = VECTORS[0]
    headers = {k.upper(): val for k, val in v["headers"].items()}
    assert verify_webhook(v["body"].encode(), headers, v["secrets"][0], now=v["now"]).type == "pass.updated"


def test_a_list_of_secrets_passes_when_any_matches():
    v = VECTORS[0]
    verify_webhook(v["body"], v["headers"], ["whsec_old", v["secrets"][0]], now=v["now"])


def test_the_event_is_typed_by_its_type():
    v = VECTORS[0]
    event = verify_webhook(v["body"], v["headers"], v["secrets"], now=v["now"])
    assert type(event).__name__ == "PassUpdatedEvent"


def _signed(body: str, secret: str = "whsec_x", ts: int = 1795153318):
    import hashlib
    import hmac

    sig = hmac.new(secret.encode(), f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
    return {"x-passbook-signature": f"v1={sig}", "x-passbook-timestamp": str(ts)}, ts + 1


def test_an_event_of_an_unknown_type_verifies_and_parses():
    body = json.dumps({"id": "e1", "type": "pass.teleported", "apiVersion": "2027-01-01", "extra": {"a": 1}})
    headers, now = _signed(body)
    event = verify_webhook(body, headers, "whsec_x", now=now)
    assert type(event).__name__ == "UnknownWebhookEvent"
    assert event.type == "pass.teleported" and event.extra == {"a": 1}


def test_a_known_type_with_a_newer_api_version_verifies_and_parses():
    current = json.loads(VECTORS[0]["body"])["apiVersion"]
    body = VECTORS[0]["body"].replace(f'"{current}"', '"2027-01-01"').replace('"mode":"test"', '"mode":"sandbox"')
    assert body != VECTORS[0]["body"]
    headers, now = _signed(body)
    event = verify_webhook(body, headers, "whsec_x", now=now)
    assert event.apiVersion == "2027-01-01"
    assert event.type == "pass.updated"


def test_a_signed_body_that_is_not_an_object_is_a_malformed_error_not_a_pydantic_one():
    headers, now = _signed("[1]")
    with pytest.raises(WebhookSignatureError) as caught:
        verify_webhook("[1]", headers, "whsec_x", now=now)
    assert caught.value.reason == "malformed"


def test_non_ascii_digits_in_the_timestamp_are_malformed():
    v = VECTORS[0]
    headers = {**v["headers"], "x-passbook-timestamp": "١٧٩٥١٥٣٣١٨"}
    with pytest.raises(WebhookSignatureError) as caught:
        verify_webhook(v["body"], headers, v["secrets"], now=v["now"])
    assert caught.value.reason == "malformed"


@pytest.mark.parametrize("secret", ["", [""], ["", ""], []])
def test_an_empty_secret_never_verifies(secret):
    v = VECTORS[0]
    ts = v["headers"]["x-passbook-timestamp"]
    forged = hmac.new(b"", f"{ts}.{v['body']}".encode(), hashlib.sha256).hexdigest()
    headers = {"x-passbook-timestamp": ts, "x-passbook-signature": f"v1={forged}"}
    with pytest.raises(WebhookSignatureError) as caught:
        verify_webhook(v["body"], headers, secret, now=v["now"])
    assert caught.value.reason == "no_secret"


def test_an_empty_previous_secret_is_dropped_not_trusted():
    v = VECTORS[0]
    ts = v["headers"]["x-passbook-timestamp"]
    forged = hmac.new(b"", f"{ts}.{v['body']}".encode(), hashlib.sha256).hexdigest()
    headers = {"x-passbook-timestamp": ts, "x-passbook-signature": f"v1={forged}"}
    with pytest.raises(WebhookSignatureError) as caught:
        verify_webhook(v["body"], headers, [v["secrets"][0], ""], now=v["now"])
    assert caught.value.reason == "mismatch"


CHALLENGE_BODY = '{"type":"webhook.verify","challenge":"chal123"}'
CHALLENGE_HEADERS = {"x-passbook-timestamp": "1780000000", "x-passbook-signature": "v1=96b93bbcf95ad84e780aee53af4d043267b9de49378e32432f9c07e95c57667b"}
CHALLENGE_ANSWER = "v1=743bfe67157b57a6fb3c92302fa36012fda2906144972a37bf85da104e30ef0b"


def test_verify_challenge_answers_a_signed_challenge():
    assert (
        verify_challenge(CHALLENGE_BODY, CHALLENGE_HEADERS, "whsec_test", now=1780000000) == CHALLENGE_ANSWER
    )


def test_verify_challenge_refuses_a_bad_signature_and_an_event():
    with pytest.raises(WebhookSignatureError) as caught:
        verify_challenge(CHALLENGE_BODY, CHALLENGE_HEADERS, "whsec_other", now=1780000000)
    assert caught.value.reason == "mismatch"
    v = VECTORS[0]
    with pytest.raises(WebhookSignatureError) as caught:
        verify_challenge(v["body"], v["headers"], v["secrets"][0], now=v["now"])
    assert caught.value.reason == "malformed"
