"""Read one de-identified, independently counted Test lane trial. No device or API access."""

from __future__ import annotations

import json
from dataclasses import fields
from typing import TextIO

from ._lane_metrics import Sample, summarize

_LIMIT = 100_000
_COUNTERS = {
    "arrivals", "elapsed_ns", "uncertainty_ns", "authorized_units", "crossings",
    "duplicate_authorizations", "unverified_successes", "unauthorized_crossings", "unexplained_gaps",
}
_DIMENSIONS = {
    "source": ("fixture", "instrumented"),
    "authority": ("central", "venue"),
    "trial": ("routine", "peak", "soak", "interruption"),
}
_SAMPLE_KEYS = {field.name for field in fields(Sample)}
_REQUIRED = {"population", "outcome", "reads", "retaps", "timed_out", "queue_depth"}
_INTEGRITY = ("duplicate_authorizations", "unverified_successes", "unauthorized_crossings", "unexplained_gaps")


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate field.")
        result[key] = value
    return result


def _row(stream: TextIO) -> dict:
    line = stream.readline(1025)
    if not line or len(line) > 1024:
        raise ValueError("Missing or oversized row.")
    value = json.loads(line, object_pairs_hook=_unique)
    if type(value) is not dict:
        raise ValueError("Expected a row.")
    return value


def _count(value: object) -> bool:
    return type(value) is int and 0 <= value <= (1 << 63) - 1


def _trial(stream: TextIO) -> dict:
    trial = _row(stream)
    if (
        set(trial) != _COUNTERS | set(_DIMENSIONS)
        or any(trial[k] not in values for k, values in _DIMENSIONS.items())
        or any(not _count(trial[k]) for k in _COUNTERS)
        or not 1 <= trial["arrivals"] <= _LIMIT
        or not trial["elapsed_ns"]
        or trial["uncertainty_ns"] > trial["elapsed_ns"]
    ):
        raise ValueError("Invalid trial totals.")
    return trial


def _sample(stream: TextIO, index: int, window_ns: int) -> Sample:
    row = _row(stream)
    ordinal = row.pop("ordinal", None)
    if not _count(ordinal) or ordinal != index or not _REQUIRED <= set(row) <= _SAMPLE_KEYS:
        raise ValueError("Invalid arrival sequence or fields.")
    for key in set(row) - {"population", "outcome", "timed_out"}:
        if row[key] is not None and not _count(row[key]):
            raise ValueError("Invalid measurement.")
    sample = Sample(**row)
    for milestone in (sample.release, sample.verified, sample.decision):
        if milestone is not None and milestone > window_ns:
            raise ValueError("Milestone exceeds the trial window.")
    return sample


def lane_report(stream: TextIO) -> dict:
    """The source and independent sensor totals are declarations, never a device qualification."""
    trial = _trial(stream)
    window_ns = trial["elapsed_ns"] + trial["uncertainty_ns"]
    arrivals = [_sample(stream, index, window_ns) for index in range(1, trial["arrivals"] + 1)]
    if stream.read(1):
        raise ValueError("Unexpected trailing data.")
    summary = summarize(arrivals, uncertainty_ns=trial["uncertainty_ns"])
    flags = [name for name in _INTEGRITY if trial[name]]
    if trial["crossings"] > trial["authorized_units"]:
        flags.append("crossings_exceed_authorizations")
    if summary["all"]["outcomes"]["approved"] > trial["authorized_units"]:
        flags.append("missing_authorizations")
    return {
        "trial": trial,
        "people_per_minute": round(60_000_000_000 * trial["crossings"] / trial["elapsed_ns"], 3),
        "integrity_flags": flags,
        "measurements": summary,
    }


def print_lane_report(stream: TextIO, out: TextIO, errors: TextIO) -> int:
    try:
        result = lane_report(stream)
    except (OSError, RecursionError, TypeError, ValueError):
        # Even a parser failure can contain part of the input.
        print("Invalid lane trial. Check the header and numbered arrivals.", file=errors)
        return 2
    print(json.dumps(result, sort_keys=True, indent=2), file=out)
    return 1 if result["integrity_flags"] else 0
