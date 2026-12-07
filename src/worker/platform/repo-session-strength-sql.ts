import { STRONG_AMR } from '../../shared/sign-in.ts';

/**
 * The SQL backstop of the sign-in rule: a session grants console authority only when it is strong
 * (`oidc`, `breakglass`) or an email session inside the grace window, whatever route guard let it in.
 *
 * Import this, `strongForOrgSql` and `consoleSessionSql` only from the files `check:rules` lists
 * (`tools/check-session-sql.ts`): each site names the org its session proves, or why none.
 */
export const STRONG_AMR_SQL = `(${STRONG_AMR.map((amr) => `'${amr}'`).join(', ')})`;

/**
 * Strong in the org `orgCol` names (a column or placeholder of the row being acted on): a strong session,
 * or an org sign-on session scoped to that same org. `org_sso` is never added to `STRONG_AMR`, which would
 * drop the scope. `alias` is a `sessions` row.
 */
export const strongForOrgSql = (alias: string, orgCol: string): string =>
  `(${alias}.amr IN ${STRONG_AMR_SQL} OR (${alias}.amr = 'org_sso' AND ${alias}.scope_org_id = ${orgCol}))`;

/**
 * `alias` is a `sessions` row. `now` is the placeholder for the time in ms. `orgCol` is the org the
 * session acts in: an org sign-on session counts only there.
 * Grace: the user is in `console_email_grace` and `auth.consoleEmailUntil` has not passed.
 */
export const consoleSessionSql = (alias: string, now: string, orgCol: string): string =>
  `(${strongForOrgSql(alias, orgCol)} OR (${alias}.amr = 'magic_link'
    AND EXISTS (SELECT 1 FROM console_email_grace g WHERE g.user_id = ${alias}.user_id)
    AND ${now} < COALESCE((SELECT json_extract(st.value, '$') FROM settings st
      WHERE st.scope = 'platform' AND st.key = 'auth.consoleEmailUntil'), 0)))`;
