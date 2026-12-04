-- The all-methods day count in `reserve` filters on (phase, at); (method, phase, at) cannot serve it.
CREATE INDEX asc_calls_phase_at ON asc_calls (phase, at);
