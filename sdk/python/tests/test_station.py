"""The station against a fake PC/SC card and a fake relay, both replaying the ntag424/sim transcripts."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path

import httpx
import pytest

from passbook import PassBook
from passbook import cli
from passbook.station import CardLost, Relay, StationError, program_tag
from passbook.station._loop import run
from passbook.station._safe import scrub

from conftest import problem

FIXTURES = Path(__file__).parent / "fixtures"
HEX = re.compile(r"(?i)(?:[0-9a-f]{2}){4,}")
PATHS = {"start": "", "auth": "/auth", "reauth": "/reauth", "probe": "/probe", "result": "/result"}


class Transcript:
    """Plays one fixture: the card side answers in order, the relay side checks what the station sent."""

    def __init__(self, name: str) -> None:
        data = json.loads((FIXTURES / f"{name}.json").read_text())
        self.hint: str = data["hint"]
        self.events: list[dict] = data["events"]
        self.at = 0
        self.aborts: list[dict] = []
        self.requests: list[httpx.Request] = []

    def _next(self, kinds: tuple[str, ...]) -> dict:
        while self.events[self.at]["t"] == "reattach" and "reattach" not in kinds:
            self.at += 1
        event = self.events[self.at]
        assert event["t"] in kinds, f"expected {kinds}, the transcript has {event['t']}"
        self.at += 1
        return event

    def reattach(self) -> None:
        assert self._next(("reattach",))["t"] == "reattach"

    def card(self) -> "FakeCard":
        return FakeCard(self)

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        body = json.loads(request.content)
        if request.url.path.endswith("/abort"):
            self.aborts.append(body)
            return httpx.Response(200, json={"state": "interrupted"})
        event = self._next(("server",))
        op = request.url.path.removeprefix("/api/v1/nfc/tag-programs")
        assert op.removeprefix("/program-1") == PATHS[event["op"]]
        want = event["request"]
        if event["op"] == "start":
            assert body["transport"] == "usb" and body["purpose"] == "blank"
            for key in ("uid", "version", "sig", "auth1"):
                assert body[key] == want[key]
        else:
            assert body["responses"] == want["responses"]
            if "readback" in want:
                assert body["readback"] == want["readback"]
        return httpx.Response(200, json=event["response"])


class FakeCard:
    def __init__(self, transcript: Transcript) -> None:
        self.t = transcript

    def transmit(self, apdu: bytes) -> bytes:
        event = self.t._next(("card", "lost"))
        assert apdu.hex() == event["apdu"]
        if event["t"] == "lost":
            raise CardLost()
        return bytes.fromhex(event["response"])


def relay_for(transcript: Transcript) -> Relay:
    pb = PassBook(api_key="pb_live_key", http_client=httpx.Client(transport=httpx.MockTransport(transcript.handler)))
    return Relay(pb)


def test_happy_path() -> None:
    t = Transcript("program-happy")
    result = program_tag(t.card(), relay_for(t))
    assert (result.hint, result.resumed) == (t.hint, False)
    assert t.at == len(t.events)
    assert all(r.headers["authorization"] == "Bearer pb_live_key" for r in t.requests)


def test_card_pulled_then_resumed() -> None:
    t = Transcript("program-tear")
    relay = relay_for(t)
    with pytest.raises(CardLost):
        program_tag(t.card(), relay)
    assert [a["why"] for a in t.aborts] == ["lost"]
    t.reattach()
    result = program_tag(t.card(), relay)
    assert (result.hint, result.resumed) == (t.hint, True)
    assert t.at == len(t.events)


def test_server_error_is_surfaced_by_code() -> None:
    t = Transcript("program-happy")
    pb = PassBook(
        api_key="pb_live_key",
        http_client=httpx.Client(transport=httpx.MockTransport(lambda r: problem(409, "TAG_NOT_BLANK"))),
    )
    with pytest.raises(Exception) as caught:
        program_tag(t.card(), Relay(pb))
    assert getattr(caught.value, "code", None) == "TAG_NOT_BLANK"


def test_card_that_is_not_a_424_stops_before_the_relay() -> None:
    class Plain:
        def transmit(self, apdu: bytes) -> bytes:
            return bytes.fromhex("6a82")

    called: list[str] = []
    pb = PassBook(
        api_key="pb_live_key",
        http_client=httpx.Client(transport=httpx.MockTransport(lambda r: called.append(r.url.path) or httpx.Response(500))),
    )
    with pytest.raises(StationError):
        program_tag(Plain(), Relay(pb))
    assert called == []


class FakeReader:
    name = "Fake reader"

    def __init__(self, transcript: Transcript, tears: bool = False) -> None:
        self.t = transcript
        self.tears = tears
        self.holds = 0

    def connect(self):
        self.holds += 1
        if self.tears and self.holds == 2:
            self.t.reattach()
        return self.t.card()

    def present(self) -> bool:
        return False


def test_loop_resumes_after_a_pulled_tag_and_logs_no_bytes(caplog, capsys) -> None:
    t = Transcript("program-tear")
    lines: list[str] = []
    with caplog.at_level(logging.DEBUG):
        code = run(FakeReader(t, tears=True), relay_for(t), count=1, out=lines.append, sleep=lambda s: None)
    assert code == 0
    assert any(line.startswith("lost") for line in lines)
    assert lines[-1].startswith("ok") and "resumed" in lines[-1]
    shown = "\n".join(lines) + capsys.readouterr().out + capsys.readouterr().err
    logged = "\n".join(f"{r.getMessage()} {r.args} {r.exc_text}" for r in caplog.records)
    for text in (shown, logged):
        assert not HEX.search(text.replace(t.hint, ""))
        assert "http" not in text


def test_loop_failure_prints_the_code_only(caplog) -> None:
    t = Transcript("program-happy")
    pb = PassBook(
        api_key="pb_live_key",
        http_client=httpx.Client(transport=httpx.MockTransport(lambda r: problem(409, "TAG_NOT_BLANK"))),
    )
    lines: list[str] = []
    with caplog.at_level(logging.DEBUG):
        code = run(FakeReader(t), Relay(pb), count=1, out=lines.append, sleep=lambda s: None)
    # One tag, one failure: the single hold repeats until the streak limit, so the loop ends nonzero.
    assert code == 1
    assert any(line.startswith("fail  TAG_NOT_BLANK") for line in lines)
    assert not HEX.search("\n".join(lines))


def test_scrub_removes_hex_and_urls() -> None:
    out = scrub("bad 0123456789abcdef at https://passbook.mobile/t/k0 ok 91af")
    assert "0123" not in out and "https" not in out and "91af" in out


def test_malformed_relay_answer_never_echoes_bytes(caplog) -> None:
    t = Transcript("program-happy")
    secret = "90af0000200390602b00116fa97e48aa"
    pb = PassBook(
        api_key="pb_live_key",
        http_client=httpx.Client(
            transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"id": "p", "apdus": [secret, "zz"]}))
        ),
    )
    with caplog.at_level(logging.DEBUG), pytest.raises(StationError) as caught:
        program_tag(t.card(), Relay(pb))
    assert not HEX.search(str(caught.value))
    assert secret not in "\n".join(r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("url", ["http://example.com", "http://localhost.evil.com", "ftp://localhost", "https://u:p@x.com", "https://x.com/?a=1"])
def test_base_url_refused(url: str) -> None:
    with pytest.raises(Exception):
        cli.base_url(url)


@pytest.mark.parametrize("url", ["https://passbook.mobile", "http://localhost:5173", "http://127.0.0.1:8787/", "http://[::1]:8787"])
def test_base_url_allowed(url: str) -> None:
    assert cli.base_url(url) == url.rstrip("/")


def test_main_refuses_plain_http_before_any_request(monkeypatch, capsys) -> None:
    monkeypatch.setattr(cli, "pick_reader", lambda s: pytest.fail("reader picked"))
    assert cli.main(["station", "program", "--base-url", "http://example.com"]) == 1
    assert "https" in capsys.readouterr().err


def test_pulled_tag_never_held_again_exits_nonzero_and_names_it() -> None:
    t = Transcript("program-tear")
    relay = relay_for(t)

    class Once(FakeReader):
        def connect(self):
            self.holds += 1
            if self.holds > 1:
                raise KeyboardInterrupt
            return self.t.card()

    lines: list[str] = []
    code = run(Once(t), relay, out=lines.append, sleep=lambda s: None)
    assert code == 1
    assert any(line.startswith("lost  6180") for line in lines)
    assert lines[-1].startswith("Interrupted, not finished: 6180")


def test_ctrl_c_mid_program_names_the_tag() -> None:
    t = Transcript("program-happy")

    class Interrupt:
        def __init__(self) -> None:
            self.n = 0

        def transmit(self, apdu: bytes) -> bytes:
            self.n += 1
            if self.n > 6:
                raise KeyboardInterrupt
            return FakeCard(t).transmit(apdu)

    class R(FakeReader):
        def connect(self):
            return Interrupt()

    lines: list[str] = []
    assert run(R(t), relay_for(t), out=lines.append, sleep=lambda s: None) == 1
    assert any("Hold 6180 again" in line for line in lines)


def test_bad_hint_and_oversize_are_refused() -> None:
    from passbook.station._relay import _hexes

    with pytest.raises(StationError):
        _hexes(["aa" * 262], "x")
    t = Transcript("program-happy")
    done = json.loads(json.dumps(t.events[-1]["response"]))
    done["tag"]["hint"] = "\x1b[31m"
    t.events[-1]["response"] = done
    with pytest.raises(StationError):
        program_tag(t.card(), relay_for(t))


def test_ndef_read_is_bounded() -> None:
    from passbook.station._relay import read_url

    class Empty:
        def __init__(self) -> None:
            self.n = 0

        def transmit(self, apdu: bytes) -> bytes:
            self.n += 1
            return bytes.fromhex("9000") if self.n == 1 else (bytes.fromhex("0040") + b"\x00" * 2 + bytes.fromhex("9000") if self.n == 2 else bytes.fromhex("9000"))

    with pytest.raises(StationError):
        read_url(Empty())


def test_failure_after_start_is_listed_as_unfinished() -> None:
    t = Transcript("program-happy")
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/abort"):
            return httpx.Response(200, json={"state": "interrupted"})
        if request.url.path.endswith("tag-programs"):
            return httpx.Response(200, json=t._next(("server",))["response"])
        return problem(409, "TAG_PROGRAM_FAILED")

    pb = PassBook(api_key="pb_live_key", http_client=httpx.Client(transport=httpx.MockTransport(handler)))

    class Reader(FakeReader):
        def connect(self):
            self.holds += 1
            if self.holds > 1:
                raise KeyboardInterrupt
            return self.t.card()

    lines: list[str] = []
    assert run(Reader(t), Relay(pb), out=lines.append, sleep=lambda s: None) == 1
    assert any(line.startswith("fail  TAG_PROGRAM_FAILED") for line in lines), lines
    assert lines[-1].startswith("Interrupted, not finished: 6180")


def test_unfinished_tags_with_the_same_last_four_do_not_collide() -> None:
    uids = ["04aaaaaaaaaa6180", "04bbbbbbbbbb6180"]
    held = iter(uids)

    class Gone(CardLost):
        pass

    def fake_program(card, relay, keyset_id=None):
        error = CardLost()
        error.uid = next(held)  # type: ignore[attr-defined]
        raise error

    import passbook.station._loop as loop

    original = loop.program_tag
    loop.program_tag = fake_program
    try:
        class R:
            name = "r"
            n = 0

            def connect(self):
                self.n += 1
                if self.n > 2:
                    raise KeyboardInterrupt
                return object()

            def present(self):
                return False

        lines: list[str] = []
        assert run(R(), None, out=lines.append, sleep=lambda s: None) == 1  # type: ignore[arg-type]
    finally:
        loop.program_tag = original
    assert sum(line.startswith("lost  6180") for line in lines) == 2
