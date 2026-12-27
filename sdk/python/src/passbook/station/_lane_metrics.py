"""Local Test lane summaries. Only allowlisted populations, outcomes, durations and counts."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

_TARGETS = {"release": (100, 160), "verified": (200, 330), "decision": (250, 400)}
_POPULATIONS = frozenset(("solo", "group", "negative", "exception", "outage", "cold", "recovery"))
_OUTCOMES = frozenset(("approved", "refused", "assistance", "pending", "recovered", "missed"))


@dataclass(frozen=True)
class Sample:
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

    def __post_init__(self):
        if self.population not in _POPULATIONS or self.outcome not in _OUTCOMES:
            raise ValueError("Invalid lane classification.")
        for value in (self.release, self.verified, self.decision, self.polling, self.pending_age,
                      self.headway, self.queue_depth, self.reads):
            if value is not None and (type(value) is not int or value < 0):
                raise ValueError("Invalid lane measurement.")
        stages = [n for n in (self.release, self.verified, self.decision) if n is not None]
        if sorted(stages) != stages or (self.verified is not None and self.release is None):
            raise ValueError("Invalid lane milestone order.")
        if self.outcome == "approved" and len(stages) != 3:
            raise ValueError("An approval needs all three milestones.")


def _distribution(values: list[int]) -> dict:
    if not values:
        return {"count": 0}
    ordered = sorted(values)
    return {
        "count": len(ordered),
        **{f"p{p}_ns": ordered[(len(ordered) * p + 99) // 100 - 1] for p in (50, 95, 99)},
        "max_ns": ordered[-1],
    }


def _group(samples: list[Sample]) -> dict:
    result = {
        "arrivals": len(samples),
        "missed_reads": sum(item.reads == 0 for item in samples),
        "duplicate_reads": sum(item.reads > 1 for item in samples),
        "first_presentation": sum(item.reads == 1 and item.outcome in ("approved", "refused") for item in samples),
        "outcomes": {outcome: sum(item.outcome == outcome for item in samples) for outcome in sorted(_OUTCOMES)},
        "max_queue_depth": max((item.queue_depth for item in samples), default=0),
    }
    for stage in (*_TARGETS, "polling", "pending_age", "headway"):
        values = [value for sample in samples if (value := getattr(sample, stage)) is not None]
        distribution = _distribution(values)
        if stage in _TARGETS:
            for limit in _TARGETS[stage]:
                # Count every missing milestone, including missed detections and lost replies.
                distribution[f"missed_{limit}ms"] = len(samples) - sum(v <= limit * 1_000_000 for v in values)
        result[stage] = distribution
    return result


def summarize(samples: Iterable[Sample]) -> dict:
    """Benchmarks describe the supplied data only. No result confers device qualification."""
    items = list(samples)
    return {
        "all": _group(items),
        **{name: _group([s for s in items if s.population == name]) for name in sorted(_POPULATIONS)
           if any(s.population == name for s in items)},
    }
