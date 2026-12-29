"""Bounded read-only commands on one PC/SC connection."""
from __future__ import annotations

import re
from typing import Any

from .._errors import PassBookError
from ._card import Card, CardLost, ReadCard
from ._records import capture_e105, capture_type2

_NDEF_AID = bytes.fromhex("D2760000850101")
_SELECT_NDEF_APP = bytes([0x00, 0xA4, 0x04, 0x0C, len(_NDEF_AID), *_NDEF_AID, 0x00])
_SELECT_NDEF_FILE = bytes.fromhex("00A4000C02E10400")
_URI_PREFIXES = {0x00: "", 0x01: "http://www.", 0x02: "https://www.", 0x03: "http://", 0x04: "https://"}
_MAX_NDEF = 256


class StationError(PassBookError):
    """The tag or the relay did something unexpected. The message names the step, never a byte."""


def _sw(answer: bytes) -> int:
    if len(answer) < 2:
        raise StationError("The tag answer was too short.")
    return (answer[-2] << 8) | answer[-1]


def _expect(answer: bytes, step: str, *allowed: int) -> bytes:
    if _sw(answer) not in allowed:
        raise StationError(f"The tag refused {step}.")
    return answer[:-2]


def read_url(card: Card) -> str:
    """The tag's NDEF URL through the free ISO read: what the server checks as the first tap."""
    _expect(card.transmit(_SELECT_NDEF_FILE), "the NDEF file", 0x9000)
    file = _expect(card.transmit(bytes.fromhex("00B0000000")), "the NDEF read", 0x9000)
    if len(file) < 2:
        raise StationError("The NDEF file is empty.")
    total = 2 + ((file[0] << 8) | file[1])
    if total > _MAX_NDEF:
        raise StationError("The NDEF file is too long.")
    # Commissioning evidence must come from one dynamic read.
    if len(file) < total:
        raise StationError("The NDEF proof was incomplete.")
    message = file[2:total]
    if len(message) < 4 or message[0] != 0xD1 or len(message) != 3 + message[1] + message[2]:
        raise StationError("The NDEF record is incomplete.")
    return _uri(message)


def _uri(record: bytes) -> str:
    if len(record) < 5 or record[0] not in (0x91, 0xD1):
        raise StationError("The NDEF record is not a short URI record.")
    type_length, payload_length = record[1], record[2]
    body = record[3 + type_length : 3 + type_length + payload_length]
    if type_length != 1 or record[3] != 0x55 or len(body) != payload_length or not body or body[0] not in _URI_PREFIXES:
        raise StationError("The NDEF record is not a known URI.")
    try:
        value = _URI_PREFIXES[body[0]] + body[1:].decode("utf-8", "strict")
    except UnicodeDecodeError:
        raise StationError("The NDEF URI is invalid.") from None
    if not value or any(ord(c) < 32 or 127 <= ord(c) <= 159 or c in "\u2028\u2029" for c in value):
        raise StationError("The NDEF URI is invalid.")
    return value


def _read_exact(card: Card, apdu: bytes, length: int) -> bytes:
    data = _expect(card.transmit(apdu), "the record read", 0x9000)
    if len(data) != length:
        raise StationError("The record read was incomplete.")
    return data


def _type2(card: Card) -> bytes:
    head = _read_exact(card, bytes.fromhex("FFB0000010"), 16)
    if head[12] != 0xE1:
        return b""
    capacity = min(head[14] * 8, 1008)
    data = bytearray()

    def fill(end: int) -> None:
        if end > capacity:
            raise StationError("The Type 2 record exceeded its capacity.")
        while len(data) < end:
            page = 4 + len(data) // 4
            data.extend(_read_exact(card, bytes([0xFF, 0xB0, 0, page, 16]), 16))

    at = 0
    while at < capacity:
        fill(at + 1)
        tag = data[at]
        at += 1
        if tag == 0xFE:
            return b""
        if tag == 0:
            continue
        fill(at + 1)
        length = data[at]
        at += 1
        if length == 255:
            fill(at + 2)
            length = int.from_bytes(data[at:at + 2], "big")
            at += 2
        fill(at + length)
        if tag == 3:
            return bytes(data[at:at + length])
        at += length
    raise StationError("The Type 2 tag has no complete NDEF message.")


def _file(card: Card, start: int, length: int, chunk: int) -> bytes:
    data = bytearray()
    while len(data) < length:
        offset = start + len(data)
        take = min(chunk, length - len(data))
        data.extend(_read_exact(card, bytes([0, 0xB0, offset >> 8, offset & 255, take]), take))
    return bytes(data)


def _dynamic_uri(uri: str) -> bool:
    path, _, query = uri.partition("#")[0].partition("?")
    return bool(
        re.fullmatch(r"https?://[^/?#]+/t/[A-Za-z0-9_-]{1,64}", path)
        and re.search(r"(?:^|&)[pm]=", query)
    )


def _type4(card: Card, tag: dict[str, Any], qualified_uid: str | None) -> None:
    _expect(card.transmit(_SELECT_NDEF_APP), "the NDEF app", 0x9000)
    _expect(card.transmit(bytes.fromhex("00A4000C02E103")), "the capability container", 0x9000)
    cc = _file(card, 0, 15, 15)
    chunk = min(255, int.from_bytes(cc[3:5], "big"))
    if chunk < 15 or cc[7:11] != bytes.fromhex("0406E104") or cc[13] != 0:
        raise StationError("Unsupported NDEF layout.")
    if qualified_uid is not None:
        tag["record"] = {"location": "e105", "state": "unsupported"}
        if qualified_uid != tag["uid"] or len(qualified_uid) != 14:
            raise StationError("The issuer stock did not match the presented tag.")
        if cc[:2] != b"\x00\x17" or cc[11:15] != bytes.fromhex("010000FF"):
            raise StationError("Unsupported issuer file layout.")
        # Only a prequalified free 128-byte issuer file. Factory 82/83 is refused.
        if _file(card, 15, 8, chunk) != bytes.fromhex("0506E10500800083"):
            raise StationError("The issuer file is unavailable.")
    _expect(card.transmit(_SELECT_NDEF_FILE), "the NDEF file", 0x9000)
    size = int.from_bytes(_file(card, 0, 2, chunk), "big")
    if size > _MAX_NDEF - 2 or size + 2 > int.from_bytes(cc[11:13], "big"):
        raise StationError("The NDEF file is too long.")
    if qualified_uid is not None and size > chunk:
        raise StationError("The reader cannot capture the proof in one read.")
    message = _file(card, 2, size, chunk)
    if message:
        if message[0] != 0xD1 or len(message) < 4 or len(message) != 3 + message[1] + message[2]:
            raise StationError("Unsupported NDEF layout.")
        uri = _uri(message)
        # Static records can span responses. The mirrored fields must share one counter.
        if size > chunk and _dynamic_uri(uri):
            raise StationError("The dynamic record was split across reads.")
        tag["ndef"] = {"type": "U", "value": uri}
    if qualified_uid is None:
        return
    if not message or not re.fullmatch(
        r"https://passbook[.]mobile/t/[A-Za-z0-9_-]{1,64}[?]p=[0-9a-fA-F]{32}&m=[0-9a-fA-F]{16}",
        tag["ndef"]["value"],
    ):
        raise StationError("The issuer URI was incomplete.")
    _expect(card.transmit(bytes.fromhex("00A4000C02E105")), "the issuer file", 0x9000)
    tag["record"] = {"location": "e105", "state": "truncated"}
    tag["record"] = capture_e105(_file(card, 0, 128, chunk))
    tag["chip"] = "NTAG 424 DNA"


def read_tag(card: ReadCard, *, qualified_e105_uid: str | None = None) -> dict[str, Any]:
    """One hold, no authentication commands. E105 requires a separately qualified fixed UID."""
    atr = card.begin_capture()
    type2 = atr.startswith(bytes.fromhex("3B8F8001804F0C")) and atr[7:15] in (
        bytes.fromhex("A000000306030003"), bytes.fromhex("A00000030603003A"),
    )
    type4 = (len(atr) >= 4 and atr[0] == 0x3B and atr[1] & 0xF0 == 0x80
             and atr[2:4] == b"\x80\x01" and bytes.fromhex("A000000306") not in atr)
    if type2 == type4 or (type2 and qualified_e105_uid is not None):
        raise StationError("Unsupported card technology.")
    uid = _expect(card.transmit(bytes.fromhex("FFCA000000")), "the tag ID", 0x9000)
    if len(uid) not in (4, 7, 10) or (len(uid) == 4 and uid[0] == 8):
        raise StationError("The tag has no stable ID.")
    tag: dict[str, Any] = {"source": "reader", "uid": uid.hex(), "tech": "a" if type2 else "isodep",
                           "type": "type2" if type2 else "type4"}
    try:
        if type2:
            message = _type2(card)
            capture = capture_type2(message)
            if message:
                tag["ndef"] = {"type": "U", "value": _uri(message)}
            if capture["state"] == "present" and not re.fullmatch(
                r"https://passbook[.]mobile/t/[A-Za-z0-9_-]{22}", tag["ndef"]["value"]
            ):
                capture = {"location": "type2", "state": "malformed"}
            tag["record"] = capture
        else:
            _type4(card, tag, qualified_e105_uid)
    except (StationError, CardLost):
        tag["incomplete"] = True
        if qualified_e105_uid is not None and "record" not in tag:
            tag["record"] = {"location": "e105", "state": "truncated"}
    if tag.get("record", {}).get("state") not in (None, "present", "absent"):
        tag["incomplete"] = True
    return tag
