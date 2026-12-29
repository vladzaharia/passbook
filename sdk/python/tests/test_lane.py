"""Synthetic Test authority and field. No PC/SC service, card or network."""

from __future__ import annotations

import hashlib
import hmac
import os
from dataclasses import replace
from pathlib import Path

import pytest

from passbook.station import Decision, Intent, Journal, Lane, Layout, Pairing, Sample, StationError, summarize
from passbook.station._lane_capture import read_once

UID = bytes.fromhex("04010203040506")
IMAGE = bytes.fromhex("0055D101515504") + b"passbook.mobile/t/k0000001?p=" + b"1" * 32 + b"&m=" + b"A" * 16
COMMANDS = [
    bytes.fromhex(cmd) for cmd in ("FFCA000000", "00A4040007D276000085010100", "00A4000C02E104", "00B0000057")
]


class Card:
    def __init__(self, image=IMAGE, uid=UID):
        self.replies = [uid, b"", b"", image]
        self.commands = []
        self.closed = False

    def begin_capture(self):
        return bytes.fromhex("3B808001")

    def transmit(self, command):
        assert not self.closed
        assert command == COMMANDS[len(self.commands)]
        self.commands.append(command)
        return self.replies.pop(0) + b"\x90\x00"

    def close(self):
        self.closed = True


class Protection:
    """A fake device vault. The file holds only random references to context-bound memory."""

    def __init__(self):
        self.storage = {}

    def protect(self, context, value):
        ref = os.urandom(32)
        self.storage[ref] = (context, value)
        return ref

    def open(self, context, ciphertext):
        stored, value = self.storage[ciphertext]
        if context != stored:
            raise StationError("Wrong journal context.")
        return value


class Host:
    def __init__(self, directory: Path):
        self.path = directory / "lane.db"
        self.protection = Protection()
        self.pairing = Pairing("device", "slot", "reader", 1, "session", Layout("k0000001"))
        self.time_ms = 10_000
        self.ns = 0
        self.card = Card()
        self.events = []
        self.outcome = "approved"
        self.lost = None
        self.encounter_present = None
        self.last = None
        self.restart()

    def restart(self):
        if hasattr(self, "journal"):
            self.journal.close()
        self.journal = Journal(self.path, self.pairing.context(), self.protection)
        self.lane = Lane(
            self.pairing, self.journal, self, self, self.cue, self.events.append,
            lambda: self.time_ms, lambda: self.ns, encounter_present=self.encounter_present,
        )

    def sign(self, pairing, intent):
        return hmac.digest(b"synthetic-only", pairing.context() + intent.digest(), "sha256")

    def intent(self, operation="op"):
        unsigned = Intent(operation, "encounter", self.time_ms + 30_000, b"")
        return replace(unsigned, signed=self.sign(self.pairing, unsigned))

    def authorize(self, pairing, intent):
        return hmac.compare_digest(intent.signed, self.sign(pairing, replace(intent, signed=b"")))

    def cue(self):
        assert self.card.closed
        self.events.append("release")

    def seal(self, pairing, intent, uid, uri):
        assert uid == UID.hex() and uri == "https://" + IMAGE[7:].decode()
        assert self.events[-1] == "release"
        return hashlib.sha256(pairing.context() + intent.digest() + uid.encode() + uri.encode()).digest()

    def verify(self, intent, envelope):
        assert self.journal.current()[1:3] == ("submitted", envelope)
        self.events.append("verify")
        self.last = Decision(intent.operation, intent.encounter, "verified", b"verdict")
        if self.lost == "verify":
            raise ConnectionError
        return self.last

    def admit(self, intent, verified):
        assert verified == self.last
        assert self.journal.current()[1] == "verified"
        self.events.append("admit")
        self.last = Decision(intent.operation, intent.encounter, self.outcome, b"receipt")
        if self.lost == "admit":
            raise ConnectionError
        if self.lost == "removed":
            self.lane.removed()
        if self.lost == "late":
            self.ns += 1_000_000_000
        return self.last

    def cancel(self, intent):
        self.events.append("cancel")
        return Decision(intent.operation, intent.encounter, "cancelled", b"cancelled")

    def recover(self, intent):
        self.events.append("recover")
        return self.last

    def start(self):
        self.lane.removed()
        intent = self.intent()
        self.lane.arm(intent)
        return intent

    def connect_lane(self, pinned_slot):
        assert pinned_slot == self.pairing.reader
        return self.card

    def capture(self, single=True):
        return self.lane.capture(self, self.ns, single=single)


def test_fixed_trace_cue_and_latch(tmp_path):
    host = Host(tmp_path)
    host.start()
    assert host.capture() == "approved"
    assert host.card.commands == COMMANDS
    assert host.events == ["release", "verify", "admit", "approved"]
    assert list(host.lane.milestones_ns) == ["release", "verified", "decision"]
    with pytest.raises(StationError):
        host.capture()
    with pytest.raises(StationError):
        host.lane.arm(host.intent("other"))
    host.lane.removed()
    with pytest.raises(StationError):
        host.lane.arm(host.intent())
    host.lane.arm(host.intent("other"))
    assert UID not in host.path.read_bytes() and IMAGE not in host.path.read_bytes()


@pytest.mark.parametrize("image", [
    IMAGE[:-1], IMAGE + b"\x00", b"\x00\x56" + IMAGE[2:], IMAGE[:2] + b"\x91" + IMAGE[3:],
    IMAGE.replace(b"passbook", b"elsehere"), IMAGE.replace(b"k0000001", b"k0000002"),
    IMAGE.replace(b"&m=", b"&p="), IMAGE[:-1] + b"z",
])
def test_invalid_layout_closes_without_a_second_read(image):
    card = Card(image)
    with pytest.raises(StationError):
        read_once(card, Layout("k0000001"))
    assert card.closed and card.commands == COMMANDS


@pytest.mark.parametrize("uid", [b"\x08\x00\x00\x00", UID[:-1], UID + b"\x01"])
def test_invalid_uid_never_reaches_the_file(uid):
    card = Card(uid=uid)
    with pytest.raises(StationError):
        read_once(card, Layout("k0000001"))
    assert card.closed and card.commands == COMMANDS[:1]


@pytest.mark.parametrize("stage", ["verify", "admit"])
def test_restart_never_reads_or_admits_twice(tmp_path, stage):
    host = Host(tmp_path)
    intent = host.start()
    host.lost = stage
    assert host.capture() == "pending"
    host.restart()
    host.lane.removed()
    with pytest.raises(StationError):
        host.lane.arm(host.intent("other"))
    with pytest.raises(StationError):
        host.lane.recover(replace(intent, encounter="other"))
    if stage == "verify":
        assert host.lane.recover(intent) == "pending"
        assert host.lane.recover(intent, cancel=True) == "recovered"
    else:
        assert host.lane.recover(intent) == "recovered"
    assert host.events.count("verify") == 1
    assert host.events.count("admit") == int(stage == "admit")
    assert "approved" not in host.events
    host.lane.arm(host.intent("other"))


@pytest.mark.parametrize("reason", ["removed", "late"])
def test_never_render_late_decision(tmp_path, reason):
    host = Host(tmp_path)
    host.start()
    host.lost = reason
    assert host.capture() == "recovered"
    assert "approved" not in host.events


def test_two_cards_expiry_and_generation(tmp_path):
    host = Host(tmp_path)
    intent = host.start()
    assert host.capture(single=False) == "recovered"
    assert host.card.commands == []
    host.lane.removed()
    next_intent = host.intent("next")
    wrong = replace(next_intent, signed=host.sign(replace(host.pairing, generation=2), next_intent))
    with pytest.raises(StationError):
        host.lane.arm(wrong)
    host.lane.arm(next_intent)
    host.time_ms = intent.expires_ms
    assert host.capture() == "recovered"
    assert host.card.commands == []
    assert host.events == ["cancel", "cancel"]


def test_summary_counts_missing_milestones_in_every_deadline_denominator():
    samples = [
        Sample("solo", "approved", 10, 20, 30),
        Sample("solo", "pending", 10, 20, pending_age=100),
        Sample("outage", "missed", reads=0),
        Sample("negative", "refused", 10, 20, 30, reads=2),
    ]
    report = summarize(samples)
    assert report["all"]["arrivals"] == 4
    assert report["all"]["decision"]["missed_250ms"] == 2
    assert report["all"]["duplicate_reads"] == 1
    assert report["all"]["missed_reads"] == 1
    assert report["solo"]["verified"]["count"] == 2
    assert report["solo"]["decision"]["count"] == 1
    assert report["outage"]["release"]["missed_100ms"] == 1
    with pytest.raises(ValueError):
        Sample("arbitrary user data", "pending")
    with pytest.raises(ValueError):
        Sample("solo", "approved", 100, 20, 30)


def test_trusted_visitor_can_remove_card_at_the_cue(tmp_path):
    host = Host(tmp_path)
    host.encounter_present = lambda encounter: encounter == "encounter"
    release = host.cue

    def remove_at_cue():
        release()
        host.lane.removed()

    host.cue = remove_at_cue
    host.restart()
    host.start()
    assert host.capture() == "approved"
    assert host.events == ["release", "verify", "admit", "approved"]
    assert host.card.commands == COMMANDS
    assert host.journal.current() is None


@pytest.mark.parametrize("change", ["visitor", "sensor", "unknown"])
@pytest.mark.parametrize("removed", [False, True])
def test_current_visitor_is_checked_again_after_the_authority_returns(tmp_path, change, removed):
    host = Host(tmp_path)

    def present(encounter):
        if "admit" in host.events:
            if change == "sensor":
                raise OSError("private")
            if change == "unknown":
                return None
            return False
        return encounter == "encounter"

    host.encounter_present = present
    host.restart()
    host.start()
    host.lost = "removed" if removed else None
    assert host.capture() == "recovered"
    assert host.events == ["release", "verify", "admit"]
    assert "decision" not in host.lane.milestones_ns


def test_field_loss_before_capture_is_not_a_release(tmp_path):
    host = Host(tmp_path)
    host.encounter_present = lambda encounter: True
    host.restart()
    host.start()
    connect = host.connect_lane

    def early(slot):
        host.lane.removed()
        return connect(slot)

    host.connect_lane = early
    assert host.capture() == "recovered"
    assert host.events == ["cancel"]
    assert not host.lane.milestones_ns
