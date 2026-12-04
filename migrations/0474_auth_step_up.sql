-- A step-up records who was signed in when it started (and how); the callback refuses another account.
ALTER TABLE oidc_flows ADD COLUMN step_up_user_id TEXT;
ALTER TABLE oidc_flows ADD COLUMN step_up_amr TEXT;
