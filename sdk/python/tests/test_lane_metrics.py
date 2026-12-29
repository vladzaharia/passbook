import json

import pytest

from passbook.station import Sample, summarize


MS = 1_000_000
FAST = Sample("solo", "approved", 100 * MS, 200 * MS, 250 * MS)
SLOW = Sample("solo", "approved", 160 * MS, 330 * MS, 400 * MS)
MISSING = Sample("solo", "missed", reads=0)


def test_exact_deadlines_include_missing_arrivals_and_round_rank_up():
    report = summarize([FAST] * 9501 + [SLOW] * 400 + [MISSING] * 100)["solo"]
    assert report["deadline_assessment"] == {
        "status": "met",
        "targets": {
            stage: {"p95": True, "p99": True}
            for stage in ("release", "verified", "decision")
        },
    }
    assert report["release"]["missed_100ms"] == 500
    assert report["verified"]["missed_330ms"] == 100
    assert report["decision"]["missed_400ms"] == 100


def test_missing_milestones_fail_p99_even_when_observed_p99_is_fast():
    pending = Sample("solo", "pending", 100 * MS, 200 * MS, timed_out=True)
    report = summarize([FAST] * 9899 + [pending] * 101)["solo"]
    assert report["decision"]["p99_ns"] == 250 * MS
    assert report["decision"]["missed_400ms"] == 101
    assessment = report["deadline_assessment"]
    assert assessment["status"] == "missed"
    assert assessment["targets"]["decision"] == {"p95": True, "p99": False}
    assert assessment["targets"]["verified"] == {"p95": True, "p99": True}


def test_one_nanosecond_over_each_threshold_fails_that_target():
    late = Sample("solo", "approved", 100 * MS + 1, 200 * MS + 1, 250 * MS + 1)
    report = summarize([FAST] * 9499 + [late] * 501)["solo"]
    for target in report["deadline_assessment"]["targets"].values():
        assert target == {"p95": False, "p99": True}


def test_group_p99_rounds_up_at_one_nanosecond_over_the_limit():
    fast = Sample("group", "approved", 100 * MS, 200 * MS, 250 * MS)
    late = Sample("group", "approved", 160 * MS + 1, 330 * MS + 1, 400 * MS + 1)
    report = summarize([fast] * 9900 + [late] * 101)["group"]
    for target in report["deadline_assessment"]["targets"].values():
        assert target == {"p95": True, "p99": False}


def test_clock_uncertainty_only_adjusts_deadline_checks():
    report = summarize([FAST] * 9900 + [SLOW] * 100, uncertainty_ns=1)["solo"]
    assert report["decision"]["p99_ns"] == 250 * MS
    assert report["decision"]["max_ns"] == 400 * MS
    assert report["decision"]["missed_250ms"] == 10_000
    assert report["decision"]["missed_400ms"] == 100
    assert report["deadline_assessment"]["targets"]["decision"] == {"p95": False, "p99": True}


@pytest.mark.parametrize("uncertainty", [False, -1, 1.5, None])
def test_invalid_clock_uncertainty(uncertainty):
    with pytest.raises(ValueError):
        summarize([], uncertainty_ns=uncertainty)


def test_cohorts_have_independent_denominators():
    group = Sample("group", "approved", 1, 2, 3)
    outage = Sample("outage", "missed", reads=0)
    report = summarize([FAST] * 9999 + [group] * 10_000 + [outage] * 1000)
    assert report["solo"]["deadline_assessment"] == {"status": "insufficient"}
    assert report["group"]["deadline_assessment"]["status"] == "met"
    assert report["all"]["arrivals"] == 20_999
    assert report["all"]["release"]["missed_100ms"] == 1000
    assert "deadline_assessment" not in report["all"]
    assert "deadline_assessment" not in report["outage"]
    assert "qualif" not in json.dumps(report)


def test_timeouts_retaps_and_duplicate_reads_have_separate_counts():
    report = summarize([
        FAST,
        Sample("solo", "approved", 1, 2, 3, reads=2),
        Sample("solo", "pending", 1, 2, retaps=2),
        Sample("solo", "pending", timed_out=True),
        MISSING,
    ])["solo"]
    assert report["first_presentation"] == 1
    assert report["duplicate_reads"] == 1
    assert report["retaps"] == 2
    assert report["timeouts"] == 1
    assert report["missed_reads"] == 1


@pytest.mark.parametrize("fields", [
    {"reads": None}, {"reads": False}, {"queue_depth": None}, {"queue_depth": -1},
    {"retaps": -1}, {"retaps": 1.5}, {"timed_out": 1}, {"release": True},
    {"reads": 0, "release": 1}, {"decision": 1}, {"outcome": "missed"},
    {"outcome": "recovered", "decision": 1},
    {"outcome": "approved", "release": 1, "verified": 2, "decision": 3, "reads": 0},
    {"outcome": "approved", "release": 1, "verified": 2, "decision": 3, "timed_out": True},
])
def test_invalid_measurements_fail_closed(fields):
    with pytest.raises(ValueError):
        Sample(**{"population": "solo", "outcome": "pending", **fields})


def test_untrusted_labels_never_enter_reports_or_error_messages(caplog):
    private = "visitor-123"
    for args in ((private, "pending"), ("solo", private), ("solo", [private])):
        with pytest.raises(ValueError) as error:
            Sample(*args)
        assert private not in str(error.value)
    with pytest.raises(ValueError) as error:
        summarize([private])
    assert private not in str(error.value)
    assert private not in json.dumps(summarize([FAST]))
    assert not caplog.records
