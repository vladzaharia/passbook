-- Platform admin membership changes the breaker counts, per run and across runs (`breaker_admin`).
ALTER TABLE idp_breaker ADD COLUMN admin_changes INTEGER NOT NULL DEFAULT 0;
