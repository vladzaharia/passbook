"""Synthetic PC/SC frames. The fake reader accepts no writes or key commands."""
from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest

from passbook.station import CardLost, StationError, read_tag
from passbook.station._card import _PcscCard
from passbook.station._records import capture_e105, capture_type2

VECTORS = json.loads((Path(__file__).resolve().parents[3] / "test/vectors/tag-record-read.json").read_text())
UID = "04aabbccddeeff"
URI = "https://passbook.mobile/t/abcdefghijklmnopqrstuv"
SUN = "https://passbook.mobile/t/k0000001?p=" + "1" * 32 + "&m=" + "2" * 16
E104 = bytes.fromhex("00A4000C02E10400")
E105 = bytes.fromhex("00A4000C02E105")


class FakeConnection:
    def __init__(self, message: bytes, *, file: bytes | None = None, free: bool = True):
        self.message = message
        self.file = file
        self.selected = b""
        self.commands: list[bytes] = []
        self.lost_at: int | None = None
        self.short_at: int | None = None
        descriptor = "0506E10500800083" if free else "0506E10500808283"
        self.cc = bytes.fromhex("001720002000FF0406E104010000FF" + descriptor)
        self.memory = bytes(12) + bytes.fromhex("E1103E0003") + bytes([len(message)]) + message + bytes(512)

    def getATR(self) -> list[int]:
        if self.file is not None:
            return list(bytes.fromhex("3B8180018080"))
        return list(bytes.fromhex("3B8F8001804F0CA0000003060300030000000068"))

    def transmit(self, raw: list[int]) -> tuple[list[int], int, int]:
        command = bytes(raw)
        self.commands.append(command)
        if len(self.commands) == self.lost_at:
            raise CardLost()
        if command == bytes.fromhex("FFCA000000"):
            answer = bytes.fromhex(UID)
        elif command[:3] == bytes.fromhex("FFB000"):
            start = command[3] * 4
            answer = self.memory[start:start + command[4]]
        elif command[:2] == bytes.fromhex("00A4"):
            self.selected = command
            answer = b""
        elif command[:2] == bytes.fromhex("00B0"):
            if self.selected == E104:
                source = len(self.message).to_bytes(2, "big") + self.message
            elif self.selected == E105:
                assert self.file is not None
                source = self.file
            else:
                assert self.selected == bytes.fromhex("00A4000C02E103")
                source = self.cc
            start = int.from_bytes(command[2:4], "big")
            answer = source[start:start + command[4]]
        else:
            pytest.fail("Unexpected command")
        if len(self.commands) == self.short_at:
            answer = answer[:-1]
        return list(answer), 0x90, 0


def card(connection: FakeConnection) -> _PcscCard:
    return _PcscCard(connection, (CardLost,))


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: v["name"])
def test_shared_capture_vectors(vector: dict[str, str]) -> None:
    raw = bytes.fromhex(vector["hex"])
    observed = capture_type2(raw) if vector["location"] == "type2" else capture_e105(raw)
    assert observed["state"] == vector["state"]
    if "payload" in vector:
        expected = base64.urlsafe_b64encode(bytes.fromhex(vector["payload"])).decode().rstrip("=")
        assert observed["bytes"] == expected
    else:
        assert "bytes" not in observed
    if vector["location"] == "type2":
        tag = read_tag(card(FakeConnection(raw)))
        assert tag["uid"] == UID and tag["tech"] == "a" and tag["type"] == "type2"
        if vector["name"] != "chunked URI":
            assert tag["ndef"] == {"type": "U", "value": URI}
            assert tag["record"] == observed
        assert tag.get("incomplete", False) is (vector["state"] not in ("present", "absent"))


def test_loss_before_completed_record_cannot_return_evidence() -> None:
    connection = FakeConnection(bytes.fromhex(VECTORS[1]["hex"]))
    connection.lost_at = 6
    held = card(connection)
    reply = read_tag(held)
    assert reply["incomplete"] and "record" not in reply
    with pytest.raises(CardLost):
        read_tag(held)
    assert len(connection.commands) == 6
    connection.lost_at = None
    assert read_tag(card(connection))["record"]["state"] == "present"


def type4(*, free: bool = True) -> FakeConnection:
    payload = b"\x04" + SUN[8:].encode()
    message = bytes([0xD1, 1, len(payload), 0x55]) + payload
    return FakeConnection(message, file=bytes.fromhex(VECTORS[13]["hex"]), free=free)


def test_explicit_qualified_e105_after_one_e104_read() -> None:
    connection = type4()
    tag = read_tag(card(connection), qualified_e105_uid=UID)
    assert tag["ndef"] == {"type": "U", "value": SUN}
    assert tag["record"] == capture_e105(connection.file or b"")
    assert tag["chip"] == "NTAG 424 DNA"
    assert connection.commands.count(E104) == 1
    assert connection.commands.count(E105) == 1
    assert connection.commands.index(E104) < connection.commands.index(E105)
    assert sum(c[4] for c in connection.commands[connection.commands.index(E105) + 1:]) == 128


def test_default_and_unsupported_layouts_do_not_probe_e105() -> None:
    regular = type4()
    assert "record" not in read_tag(card(regular))
    assert E105 not in regular.commands
    for connection, expected in [(type4(free=False), UID), (type4(), "04000000000000")]:
        tag = read_tag(card(connection), qualified_e105_uid=expected)
        assert tag["incomplete"] and E105 not in connection.commands
        assert tag["record"] == {"location": "e105", "state": "unsupported"}


def test_partial_issuer_file_retains_uri_without_signed_bytes() -> None:
    connection = type4()
    connection.short_at = 13
    tag = read_tag(card(connection), qualified_e105_uid=UID)
    assert tag["incomplete"] and tag["ndef"]["value"] == SUN
    assert tag["record"] == {"location": "e105", "state": "truncated"}


def test_unsupported_atr_sends_no_commands() -> None:
    connection = FakeConnection(b"")
    connection.getATR = lambda: [0x3B, 0x00]
    with pytest.raises(StationError):
        read_tag(card(connection))
    assert not connection.commands


def test_interrupted_station_never_reuses_a_lost_connection() -> None:
    connection = FakeConnection(bytes(16))
    connection.lost_at = 1
    held = card(connection)
    with pytest.raises(CardLost):
        held.transmit(bytes.fromhex("FFCA000000"))
    with pytest.raises(CardLost):
        held.transmit(bytes.fromhex("FFCA000000"))
    with pytest.raises(CardLost):
        held.begin_capture()
    assert len(connection.commands) == 1
