-- Platform admin grants record whether PassBook put the person in the admin group (PM3): only a membership
-- PassBook added is taken away again. `added` on a revoked row is a group removal still owed; `removed` closes it.
ALTER TABLE platform_role_grants ADD COLUMN idp_group TEXT CHECK (idp_group IN ('added', 'removed'));
