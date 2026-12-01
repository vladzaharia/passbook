/** A scanning session row with its org's name; its own module so the guard batch imports no cycle. */
export const SESSION_SELECT = `SELECT s.*,o.name AS org_name FROM scanning_sessions s JOIN orgs o ON o.id=s.org_id`;
