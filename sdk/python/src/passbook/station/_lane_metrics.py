"""Local Test lane summaries. Only allowlisted populations, outcomes, durations and counts."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

_TARGETS = {"release": (100, 160), "verified": (200, 330), "decision": (250, 400)}
_MIN_ARRIVALS = 10_000
_POPULATIONS = frozenset(("solo", "group", "negative", "exception", "outage", "cold", "recovery"))
_OUTCOMES = frozenset(("approved", "refused", "assistance", "pending", "recovered", "missed"))


@dataclass(frozen=True)
class Sample:
    """One arrival. Milestones are nanoseconds from first stable detection.

    Reads count reader captures within that presentation. Retaps count additional physical
    presentations. A timeout records an observed expiry, independent of latency targets.
    """

    population: str
    outcome: str
    release: int | None = None
    verified: int | None = None
    decision: int | None = None
    polling: int | None = None
    pending_age: int | None = None
    headway: int | None = None
    queue_depth: int = 0
    reads: int = 1
    retaps: int = 0
    timed_out: bool = False

    def __post_init__(self):
        if (type(self.population) is not str or self.population not in _POPULATIONS
                or type(self.outcome) is not str or self.outcome not in _OUTCOMES):
            raise ValueError("Invalid lane classification.")
        if type(self.timed_out) is not bool or any(
            type(count) is not int or count < 0 for count in (self.queue_depth, self.reads, self.retaps)
        ):
            raise ValueError("Invalid lane counter.")
        for value in (self.release, self.verified, self.decision, self.polling, self.pending_age,
                      self.headway):
            if value is not None and (type(value) is not int or value < 0):
                raise ValueError("Invalid lane measurement.")
        stages = [n for n in (self.release, self.verified, self.decision) if n is not None]
        if sorted(stages) != stages or (self.verified is not None and self.release is None):
            raise ValueError("Invalid lane milestone order.")
        if self.outcome == "approved" and len(stages) != 3:
            raise ValueError("An approval needs all three milestones.")
        if self.outcome == "missed" and self.reads != 0:
            raise ValueError("A missed presentation cannot have a read.")
        if self.reads == 0 and (stages or self.outcome in ("approved", "refused")):
            raise ValueError("A read is required for a milestone or decision.")
        if self.outcome in ("pending", "recovered") and self.decision is not None:
            raise ValueError("An unresolved presentation cannot have a visible decision.")
        if self.timed_out and (self.decision is not None or self.outcome in ("approved", "refused")):
            raise ValueError("A timed-out presentation cannot have a decision.")


def _rank(count: int, percentile: int) -> int:
    return (count * percentile + 99) // 100


def _distribution(values: list[int]) -> dict:
    if not values:
        return {"count": 0}
    ordered = sorted(values)
    return {
        "count": len(ordered),
        **{f"p{p}_ns": ordered[_rank(len(ordered), p) - 1] for p in (50, 95, 99)},
        "max_ns": ordered[-1],
    }


def _assessment(summary: dict) -> dict:
    arrivals = summary["arrivals"]
    if arrivals < _MIN_ARRIVALS:
        return {"status": "insufficient"}
    targets = {
        stage: {
            f"p{p}": arrivals - summary[stage][f"missed_{limit}ms"] >= _rank(arrivals, p)
            for p, limit in zip((95, 99), limits)
        }
        for stage, limits in _TARGETS.items()
    }
    met = all(all(stage.values()) for stage in targets.values())
    return {"status": "met" if met else "missed", "targets": targets}


def _group(samples: list[Sample], uncertainty_ns: int) -> dict:
    result = {
        "arrivals": len(samples),
        "missed_reads": sum(item.reads == 0 for item in samples),
        "duplicate_reads": sum(item.reads > 1 for item in samples),
        "timeouts": sum(item.timed_out for item in samples),
        "retaps": sum(item.retaps for item in samples),
        "first_presentation": sum(
            item.reads == 1 and item.retaps == 0 and item.outcome in ("approved", "refused")
            for item in samples
        ),
        "outcomes": {outcome: sum(item.outcome == outcome for item in samples) for outcome in sorted(_OUTCOMES)},
        "max_queue_depth": max((item.queue_depth for item in samples), default=0),
    }
    for stage in (*_TARGETS, "polling", "pending_age", "headway"):
        values = [value for sample in samples if (value := getattr(sample, stage)) is not None]
        distribution = _distribution(values)
        if stage in _TARGETS:
            for limit in _TARGETS[stage]:
                # Count every missing milestone, including missed detections and lost replies.
                deadline = limit * 1_000_000 - uncertainty_ns
                distribution[f"missed_{limit}ms"] = len(samples) - sum(v <= deadline for v in values)
        result[stage] = distribution
    return result


def summarize(samples: Iterable[Sample], *, uncertainty_ns: int = 0) -> dict:
    """Supply one configuration and authority per report.

    Apply clock uncertainty to deadline checks only. Percentiles describe measured
    durations. Only solo and group receive separate deadline assessments.
    """
    if type(uncertainty_ns) is not int or uncertainty_ns < 0:
        raise ValueError("Invalid lane clock uncertainty.")
    items = list(samples)
    if any(type(item) is not Sample for item in items):
        raise ValueError("Invalid lane sample.")
    report = {"all": _group(items, uncertainty_ns)}
    for name in sorted(_POPULATIONS):
        cohort = [sample for sample in items if sample.population == name]
        if not cohort:
            continue
        report[name] = _group(cohort, uncertainty_ns)
        if name in ("solo", "group"):
            report[name]["deadline_assessment"] = _assessment(report[name])
    return report
