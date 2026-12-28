"""A queued field edge and a revoked operation must never trigger another read."""

import pytest
from test_lane import Host

from passbook.station import Decision, StationError


@pytest.mark.parametrize("delayed_journal", [False, True])
def test_stale_edge_never_connects(tmp_path, delayed_journal):
    host = Host(tmp_path)
    host.start()
    if delayed_journal:
        advance = host.journal.advance

        def slow_write(*args):
            advance(*args)
            host.ns = 1_000_000_000

        host.journal.advance = slow_write
    else:
        host.ns = 1_000_000_000

    def connect(slot):
        pytest.fail("A stale edge must never activate the reader.")

    host.connect_lane = connect
    assert host.lane.capture(host, 0, single=True) == "recovered"
    assert host.events == ["cancel"]
    assert not host.lane.milestones_ns


@pytest.mark.parametrize(("stage", "events"), [
    ("armed", []),
    ("capturing", []),
    ("submitted", ["release"]),
    ("verified", ["release", "verify"]),
    ("committed", ["release", "verify", "admit"]),
])
@pytest.mark.parametrize("unavailable", [False, True])
def test_revocation_latches_status_only(tmp_path, stage, events, unavailable):
    host = Host(tmp_path)
    authorize = host.authorize

    def access(pairing, intent):
        current = host.journal.current()
        if current and (current[1] == stage or (stage == "committed" and "admit" in host.events)):
            if unavailable:
                raise ConnectionError
            return False
        return authorize(pairing, intent)

    host.authorize = access
    intent = host.start()
    assert host.capture() == "pending"
    pending = host.journal.current()
    assert pending[1] == ("verified" if stage == "committed" else stage)
    assert host.events == events
    assert bool(host.card.commands) == ("release" in events)
    host.restart()
    host.lane.removed()
    assert host.lane.recover(intent) == "pending"
    assert host.lane.recover(intent, cancel=True) == "pending"
    assert host.journal.current() == pending
    with pytest.raises(StationError):
        host.capture()
    with pytest.raises(StationError):
        host.lane.arm(host.intent("other"))
    assert host.events == events

    if stage == "committed":
        host.authorize = authorize
        assert host.lane.recover(intent) == "recovered"
        assert host.events == events + ["recover"]


@pytest.mark.parametrize("stage", ["armed", "capturing", "submitted"])
@pytest.mark.parametrize("cancel", [False, True])
def test_recovery_requires_journaled_verification_before_approval(tmp_path, stage, cancel):
    host = Host(tmp_path)
    intent = host.start()
    if stage == "capturing":
        def interrupted(slot):
            raise ConnectionError

        host.connect_lane = interrupted
        assert host.capture() == "pending"
    if stage == "submitted":
        host.lost = "verify"
        assert host.capture() == "pending"
    pending = host.journal.current()
    assert pending[1] == stage
    prior_commands = list(host.card.commands)
    host.restart()
    host.lane.removed()
    real_cancel = host.cancel
    host.last = Decision(intent.operation, intent.encounter, "approved", b"receipt")
    host.cancel = host.recover
    with pytest.raises(StationError, match="lacks a verified proof"):
        host.lane.recover(intent, cancel=cancel)
    assert host.journal.current() == pending
    assert "admit" not in host.events and "approved" not in host.events
    with pytest.raises(StationError):
        host.lane.arm(host.intent("other"))
    host.cancel = real_cancel
    assert host.lane.recover(intent, cancel=True) == "recovered"
    assert host.journal.current() is None
    assert host.card.commands == prior_commands
    host.journal.close()
