"""Resident, commissioned Test lane. No gate commands or ordinary reader fallback."""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import asdict, dataclass
from typing import Callable, Literal, Protocol

from ._lane_capture import HeldCard, Layout, read_once
from ._lane_journal import Journal
from ._ndef import StationError
from ._safe import log


@dataclass(frozen=True)
class Pairing:
    installation: str
    antenna: str
    reader: str
    generation: int
    session: str
    layout: Layout

    def context(self) -> bytes:
        return hashlib.sha256(json.dumps(asdict(self), sort_keys=True).encode()).digest()


@dataclass(frozen=True)
class Intent:
    operation: str
    encounter: str
    expires_ms: int
    signed: bytes

    def digest(self) -> bytes:
        context = json.dumps([self.operation, self.encounter, self.expires_ms]).encode()
        return hashlib.sha256(context + self.signed).digest()

    def key(self) -> str:
        return hashlib.sha256(self.operation.encode()).hexdigest()


@dataclass(frozen=True)
class Decision:
    operation: str
    encounter: str
    state: Literal["verified", "approved", "refused", "assistance", "pending", "cancelled"]
    reference: bytes


class LaneReader(Protocol):
    def connect_lane(self, pinned_slot: str) -> HeldCard: ...


class Sealer(Protocol):
    """Local device-bound cryptography. The network service only receives the sealed envelope."""

    def seal(self, pairing: Pairing, intent: Intent, uid: str, uri: str) -> bytes: ...


class Authority(Protocol):
    """Pinned service. Verify scope and signatures before returning a verdict or durable receipt."""

    def authorize(self, pairing: Pairing, intent: Intent) -> bool: ...
    def verify(self, intent: Intent, envelope: bytes) -> Decision: ...
    def admit(self, intent: Intent, verified: Decision) -> Decision: ...
    def recover(self, intent: Intent) -> Decision: ...
    def cancel(self, intent: Intent) -> Decision: ...


class Lane:
    """One owner processes watcher edges. A restarted owner can only resolve the previous operation."""

    def __init__(
        self, pairing: Pairing, journal: Journal, sealer: Sealer, authority: Authority,
        cue: Callable[[], None], render: Callable[[str], None],
        now_ms: Callable[[], int], monotonic_ns: Callable[[], int] = time.monotonic_ns,
        *, encounter_present: Callable[[str], bool] | None = None,
    ) -> None:
        if pairing.generation < 1 or not all((pairing.installation, pairing.antenna, pairing.reader, pairing.session)):
            raise StationError("The lane is unpaired.")
        journal.check_pairing(pairing.context())
        self._pairing = pairing
        self._journal = journal
        self._sealer = sealer
        self._authority = authority
        self._cue = cue
        self._render = render
        self._now = now_ms
        self._clock = monotonic_ns
        self._encounter_present = encounter_present
        self._released = False
        self._intent: Intent | None = None
        self._cleared = False
        self._held = False
        self._recovery = journal.current() is not None
        self._started: int | None = None
        self.milestones_ns: dict[str, int] = {}

    def _advance(self, intent: Intent, prior: str | None, stage: str, value: bytes) -> None:
        self._journal.advance(intent.key(), prior, stage, value, intent.digest())

    def arm(self, intent: Intent) -> None:
        if not self._cleared or self._held or self._recovery or self._journal.current():
            raise StationError("Resolve the previous encounter.")
        if not intent.operation or not intent.encounter or not 0 < intent.expires_ms - self._now() <= 30_000:
            raise StationError("The lane intent is invalid.")
        self._pairing.layout.prefix()
        if self._authority.authorize(self._pairing, intent) is not True:
            raise StationError("The lane intent was refused.")
        self._advance(intent, None, "armed", intent.signed)
        self._intent = intent
        self._released = False
        self._cleared = False
        self.milestones_ns = {}
        self._started = None

    def removed(self) -> None:
        """A trusted empty RF field, independent of the controller's current visitor."""
        self._cleared = True
        self._held = False
        current = self._journal.current()
        if current and current[1] == "closed":
            self._journal.retire(current[0])
            self._intent = None
            self._recovery = False

    def _mark(self, name: str) -> None:
        if self._started is not None:
            self.milestones_ns[name] = self._clock() - self._started

    def _live(self, intent: Intent) -> bool:
        if self._recovery or not self._intent or self._intent.encounter != intent.encounter:
            return False
        if not self._held and (not self._released or self._encounter_present is None):
            return False
        # Only the lane controller can attest that the same visitor remains after the cue.
        if self._encounter_present is not None:
            try:
                if self._encounter_present(intent.encounter) is not True:
                    return False
            except Exception:
                log.warning("lane.encounter_unavailable")
                return False
        return self._now() < intent.expires_ms

    def _authorized(self, intent: Intent) -> bool:
        try:
            if self._authority.authorize(self._pairing, intent) is True:
                return True
        except Exception:
            log.warning("lane.authorization_unavailable")
        self._recovery = True
        return False

    def _ready(self, intent: Intent, detected_ns: int) -> bool:
        return self._live(intent) and 0 <= self._clock() - detected_ns < 1_000_000_000

    def capture(self, reader: LaneReader, detected_ns: int, *, single: bool) -> str:
        """The watcher must observe one stable field and supply its timestamp before activation."""
        intent = self._intent
        if self._held or self._recovery or not intent or self._started is not None:
            raise StationError("The lane is not armed.")
        if not self._authorized(intent):
            return "pending"
        self._held = True
        self._cleared = False
        self._started = detected_ns
        if not single or detected_ns < 0 or not self._ready(intent, detected_ns):
            return self.cancel()
        self._advance(intent, "armed", "capturing", intent.signed)
        try:
            if not self._authorized(intent):
                return "pending"
            if not self._ready(intent, detected_ns):
                return self.cancel()
            uid, uri = read_once(reader.connect_lane(self._pairing.reader), self._pairing.layout)
            if not self._ready(intent, detected_ns):
                return self.cancel()
            self._cue()
            self._released = True
            self._mark("release")
            if not self._ready(intent, detected_ns):
                return self.cancel()
            envelope = self._sealer.seal(self._pairing, intent, uid, uri)
            self._advance(intent, "capturing", "submitted", envelope)
            if not self._authorized(intent):
                return "pending"
            if not self._ready(intent, detected_ns):
                return self.cancel()
            verdict = self._authority.verify(intent, envelope)
            self._check(intent, verdict)
            if verdict.state != "verified":
                return self._finish(intent, verdict, "submitted")
            self._mark("verified")
            self._advance(intent, "submitted", "verified", verdict.reference)
            if not self._authorized(intent):
                return "pending"
            if not self._ready(intent, detected_ns):
                return self.cancel()
            decision = self._authority.admit(intent, verdict)
            return self._finish(intent, decision, "verified")
        except Exception:
            # An uncertain call may already have committed. Preserve the journal and never resubmit.
            log.warning("lane.recovery_required")
            self._recovery = True
            return "pending"

    def _check(self, intent: Intent, result: Decision) -> None:
        if result.operation != intent.operation or result.encounter != intent.encounter or not result.reference:
            raise StationError("The lane response changed.")
        if result.state not in ("verified", "approved", "refused", "assistance", "pending", "cancelled"):
            raise StationError("The lane response changed.")

    def _finish(self, intent: Intent, result: Decision, prior: str) -> str:
        self._check(intent, result)
        if result.state in ("pending", "verified") or not self._authorized(intent):
            self._recovery = True
            return "pending"
        # A lost reply can hide an admission only after the proof was durably verified.
        if result.state == "approved" and prior != "verified":
            raise StationError("The admission lacks a verified proof.")
        self._advance(intent, prior, "closed", result.reference)
        visible = self._live(intent) and self._clock() - (self._started or 0) < 1_000_000_000
        if visible:
            self._render(result.state)
            self._mark("decision")
        else:
            self._recovery = True
        if self._cleared:
            self.removed()
        return result.state if visible else "recovered"

    def cancel(self) -> str:
        if not self._intent:
            raise StationError("No lane intent is armed.")
        return self.recover(self._intent, cancel=True)

    def recover(self, intent: Intent, *, cancel: bool = False) -> str:
        current = self._journal.current()
        if not current or current[0] != intent.key() or current[3] != intent.digest():
            raise StationError("The pending encounter changed.")
        self._recovery = True
        if not self._authorized(intent):
            return "pending"
        if current[1] == "closed":
            return "closed"
        if current[1] in ("armed", "capturing") and current[2] != intent.signed:
            raise StationError("The pending encounter changed.")
        result = self._authority.cancel(intent) if cancel else self._authority.recover(intent)
        return self._finish(intent, result, current[1])
