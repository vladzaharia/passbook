from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from typing import Any

from ..client import PassBook
from ._card import Card, CardLost
from ._safe import log
from ._ndef import (
    _SELECT_NDEF_APP, StationError, _expect, _sw, read_tag, read_url,
)

BASE = "/api/v1/nfc/tag-programs"
TRANSPORT = "usb"

_GET_VERSION = bytes.fromhex("9060000000")
_MORE = bytes.fromhex("90AF000000")
_READ_SIG = bytes.fromhex("903C00000100" "00")
_AUTH_FIRST_KEY0 = bytes.fromhex("9071000002000000")
_OK = (0x9100, 0x9000)
_HINT = re.compile(r"[0-9A-F]{4}")
_MAX_APDU_HEX = 522
_MAX_ANSWER = 258


@dataclass(frozen=True)
class ProgramResult:
    #: The last four characters of the tag the server keyed: all the output shows of it.
    hint: str
    #: The full UID, so the loop tells two tags with the same last four apart. Never printed.
    uid: str
    #: The server picked up a program an earlier hold left behind.
    resumed: bool


def _hexes(value: Any, step: str, *, low: int = 1, high: int = 32) -> list[str]:
    ok = isinstance(value, list) and low <= len(value) <= high
    if ok:
        try:
            for item in value:
                bytes.fromhex(item)
                if len(item) > _MAX_APDU_HEX:
                    ok = False
        except (TypeError, ValueError):
            ok = False
    if not ok:
        raise StationError(f"The relay sent a malformed {step}.")
    return value


class Relay:
    """The program verbs of `/api/v1/nfc/tag-programs`. Bodies and answers pass through; none is logged."""

    def __init__(self, client: PassBook) -> None:
        self._client = client

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        out = self._client._core.request("POST", f"{BASE}{path}", body=body)
        if not isinstance(out, dict):
            raise StationError("The relay answer was not an object.")
        return out

    def start(self, body: dict[str, Any]) -> dict[str, Any]:
        out = self._post("", body)
        if not isinstance(out.get("id"), str):
            raise StationError("The relay sent a malformed start.")
        _hexes(out.get("apdus"), "start", high=1)
        return out

    def step(self, path: str, responses: list[str]) -> dict[str, Any]:
        out = self._post(path, {"responses": responses})
        _hexes(out.get("apdus"), "step")
        return out

    def reauth(self, pid: str, responses: list[str]) -> list[str]:
        return _hexes(self._post(f"/{pid}/reauth", {"responses": responses}).get("apdus"), "reauth", high=1)

    def result(self, pid: str, responses: list[str], readback: dict[str, Any]) -> dict[str, Any]:
        return self._post(f"/{pid}/result", {"responses": responses, "readback": readback})

    def abort(self, pid: str, responses: list[str], why: str) -> None:
        self._post(f"/{pid}/abort", {"responses": responses, "why": why})


def _run_batch(card: Card, apdus: list[str], sink: list[str]) -> list[str]:
    """Runs a batch in order and stops at the first status word outside 9100 and 9000."""
    sink.clear()
    for apdu in apdus:
        answer = card.transmit(bytes.fromhex(apdu))
        if len(answer) > _MAX_ANSWER:
            raise StationError("The tag answer was too long.")
        sink.append(answer.hex())
        if _sw(answer) not in _OK:
            break
    return list(sink)


def program_tag(card: Card, relay: Relay, *, keyset_id: str | None = None) -> ProgramResult:
    """Keys the tag in the field. A tag lost or a Ctrl-C after the start leaves a program the server resumes."""
    _expect(card.transmit(_SELECT_NDEF_APP), "the NDEF app", 0x9000)
    hw = _expect(card.transmit(_GET_VERSION), "GetVersion", 0x91AF)
    sw = _expect(card.transmit(_MORE), "GetVersion", 0x91AF)
    prod = _expect(card.transmit(_MORE), "GetVersion", 0x9100)
    sig = _expect(card.transmit(_READ_SIG), "the signature read", 0x9100)
    auth1 = _expect(card.transmit(_AUTH_FIRST_KEY0), "authentication", 0x91AF)
    uid = prod[:7].hex()
    body: dict[str, Any] = {
        "uid": uid,
        "version": (hw + sw + prod).hex(),
        "sig": sig.hex(),
        "auth1": auth1.hex(),
        "purpose": "blank",
        "transport": TRANSPORT,
        "idem": f"station-{uuid.uuid4().hex}",
    }
    if keyset_id:
        body["keysetId"] = keyset_id
    started = relay.start(body)
    pid: str = started["id"]
    held: list[str] = []
    try:
        result = _drive(card, relay, pid, started["apdus"], held, uid)
    except BaseException as stop:
        # The program stays resumable: the server marks it interrupted and the next hold of the tag continues it.
        # The loop names the tag to hold again from this: the last four characters, all it ever shows.
        stop.uid = uid  # type: ignore[attr-defined]
        try:
            relay.abort(pid, held[:32], "lost" if isinstance(stop, CardLost) else "cancelled")
        except Exception:  # best effort: the server also expires an open program
            log.warning("program.abort_failed")
        raise
    return ProgramResult(hint=result, uid=uid, resumed=bool(started.get("resume")))


def _drive(card: Card, relay: Relay, pid: str, first: list[str], held: list[str], uid: str) -> str:
    responses = _run_batch(card, first, held)
    step = relay.step(f"/{pid}/auth", responses)
    nxt = step.get("next")
    for _ in range(3):
        if nxt != "reauth":
            break
        second = relay.reauth(pid, _run_batch(card, step["apdus"], held))
        step = relay.step(f"/{pid}/auth", _run_batch(card, second, held))
        nxt = step.get("next")
    if nxt == "probe":
        step = relay.step(f"/{pid}/probe", _run_batch(card, step["apdus"], held))
        nxt = step.get("next")
    if nxt != "script":
        raise StationError("The relay did not release the script.")
    script = _run_batch(card, step["apdus"], held)
    readback = {"tech": "isodep", "source": "reader", "uid": uid, "ndef": {"type": "U", "value": read_url(card)}}
    done = relay.result(pid, script, readback)
    tag = done.get("tag")
    if (
        done.get("state") != "programmed"
        or not isinstance(tag, dict)
        or not isinstance(tag.get("hint"), str)
        or not _HINT.fullmatch(tag["hint"])
    ):
        raise StationError("The relay did not confirm the tag.")
    return tag["hint"]
