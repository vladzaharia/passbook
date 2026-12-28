"""Station reports operate only on local numeric observation data."""

from __future__ import annotations

from io import StringIO
import json
import sys

import pytest

from passbook import cli
from passbook.station._lane_report import print_lane_report

HEADER = {
    "source": "fixture",
    "trial": "routine",
    "authority": "central",
    "arrivals": 1,
    "elapsed_ns": 2_000_000_000,
    "uncertainty_ns": 1,
    "authorized_units": 2,
    "crossings": 2,
    "duplicate_authorizations": 0,
    "unverified_successes": 0,
    "unauthorized_crossings": 0,
    "unexplained_gaps": 0,
}
ARRIVAL = {
    "ordinal": 1,
    "population": "group",
    "outcome": "approved",
    "reads": 1,
    "retaps": 0,
    "timed_out": False,
    "queue_depth": 2,
    "release": 99_999_999,
    "verified": 200_000_000,
    "decision": 250_000_000,
}


def lines(*rows):
    return "".join(json.dumps(row) + "\n" for row in rows)


def test_offline_station_report_uses_independent_crossings(monkeypatch, capsys):
    def unavailable(*args, **kwargs):
        pytest.fail("Reporting must not open a reader, credential store or client.")

    for symbol in ("pcsc_readers", "pick_reader", "station_key", "PassBook", "_keyring"):
        monkeypatch.setattr(cli, symbol, unavailable)
    monkeypatch.setattr(sys, "stdin", StringIO(lines(HEADER, ARRIVAL)))
    assert cli.main(["station", "report"]) == 0
    result = capsys.readouterr()
    assert not result.err
    report = json.loads(result.out)
    assert report["people_per_minute"] == 60
    assert report["integrity_flags"] == []
    assert report["trial"] == HEADER
    group = report["measurements"]["group"]
    assert group["arrivals"] == 1
    assert group["deadline_assessment"]["status"] == "insufficient"
    assert group["release"]["missed_100ms"] == 0
    assert group["verified"]["missed_200ms"] == 1
    assert group["decision"]["p99_ns"] == 250_000_000


@pytest.mark.parametrize(("milestone", "duration"), [
    ("release", ARRIVAL["release"]),
    ("verified", ARRIVAL["verified"]),
    ("decision", ARRIVAL["decision"]),
])
def test_trial_window_includes_clock_uncertainty(milestone, duration):
    arrival = ARRIVAL.copy()
    if milestone != "decision":
        arrival["outcome"] = "pending"
        del arrival["decision"]
    if milestone == "release":
        del arrival["verified"]
    header = HEADER | {"elapsed_ns": duration - 1, "uncertainty_ns": 1}
    out, err = StringIO(), StringIO()
    assert print_lane_report(StringIO(lines(header, arrival)), out, err) == 0
    group = json.loads(out.getvalue())["measurements"]["group"]
    assert group[milestone]["max_ns"] == duration
    if milestone != "decision":
        assert group["decision"]["missed_400ms"] == 1

    out = StringIO()
    header["uncertainty_ns"] = 0
    assert print_lane_report(StringIO(lines(header, arrival)), out, err) == 2
    assert not out.getvalue()


@pytest.mark.parametrize(("fields", "flag"), [
    ({"duplicate_authorizations": 1}, "duplicate_authorizations"),
    ({"unverified_successes": 1}, "unverified_successes"),
    ({"unauthorized_crossings": 1}, "unauthorized_crossings"),
    ({"unexplained_gaps": 1}, "unexplained_gaps"),
    ({"crossings": 3}, "crossings_exceed_authorizations"),
    ({"authorized_units": 0, "crossings": 0}, "missing_authorizations"),
])
def test_integrity_flag_preserves_the_measurement(fields, flag):
    out, err = StringIO(), StringIO()
    assert print_lane_report(StringIO(lines(HEADER | fields, ARRIVAL)), out, err) == 1
    assert json.loads(out.getvalue())["integrity_flags"] == [flag]
    assert not err.getvalue()


@pytest.mark.parametrize("raw", [
    "",
    lines(HEADER),
    lines(HEADER, ARRIVAL, ARRIVAL),
    lines(HEADER | {"arrivals": 2}, ARRIVAL, ARRIVAL),
    lines(HEADER | {"arrivals": False}, ARRIVAL),
    lines(HEADER | {"elapsed_ns": 0}, ARRIVAL),
    lines(HEADER | {"authority": "unrecognized"}, ARRIVAL),
    lines(HEADER | {"name": "private"}, ARRIVAL),
    lines(HEADER, ARRIVAL | {"camera": "private"}),
    lines(HEADER, ARRIVAL | {"reads": -1}),
    lines(HEADER, ARRIVAL | {"ordinal": True}),
    lines(HEADER, ARRIVAL | {"decision": 1 << 70}),
    lines(HEADER, ARRIVAL | {"verified": float("nan")}),
    lines(HEADER, {k: v for k, v in ARRIVAL.items() if k != "timed_out"}),
    lines(HEADER) + '{"ordinal":1,"ordinal":2,"name":"private"}',
    lines(HEADER, ARRIVAL).replace('"reads": 1', '"reads": 1, "reads": 1'),
    "private" * 200,
])
def test_bad_input_never_emits_a_partial_report_or_input_text(raw):
    out, err = StringIO(), StringIO()
    assert print_lane_report(StringIO(raw), out, err) == 2
    assert not out.getvalue()
    assert err.getvalue() == "Invalid lane trial. Check the header and numbered arrivals.\n"
