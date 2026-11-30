-- Progress of an assistant run, written by the workflow loop (`recordPhase`): the phase, a short plain
-- detail (a blueprint name, an issue count) and the model's latest interim text. No user text beyond the
-- model's own interim sentence; purged with the run's other text.
ALTER TABLE ai_runs ADD COLUMN phase TEXT CHECK (phase IN ('reading', 'choosing', 'drafting', 'checking', 'making', 'ready'));
ALTER TABLE ai_runs ADD COLUMN phase_detail TEXT;
ALTER TABLE ai_runs ADD COLUMN interim_text TEXT;
