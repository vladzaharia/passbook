import { makeApiKey } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { enrollFixture } from '../scan/tags-enroll-test-fixtures.ts';

/** The fields of a write response and of an error body the tests read. */
export interface Body {
  id: string;
  code: string;
  state: string;
  tier: string;
  lock: string;
  refusal: string | null;
  payload: { type: string; value: string };
  password: { pwd: string; pack: string };
  previousPasswords?: { pwd: string; pack: string }[];
  tag: { id: string };
  binding: { scope: string; passId: string };
}

/** A tags-on org with staffed scanners, and the scanner write routes as short calls. */
export async function writeKit() {
  const f = await enrollFixture();
  let n = 0;
  const uidOf = () => `04${(0xa00000 + ++n * 17).toString(16).padStart(6, '0')}b1c2d3`;
  const ntag = (uid = uidOf(), over: object = {}) => ({
    uid,
    tech: 'a',
    type: 'type2',
    chip: 'NTAG215',
    ndefWritable: true,
    capacity: 492,
    source: 'native',
    ...over,
  });
  const idem = () => `idem-${++n}-abcdefgh`;
  type Scanner = { id: string; headers: Record<string, string> };
  /** A scanner with a signed-in staff member at a role. */
  const staffed = async (role: 'door' | 'desk' | 'manager') =>
    f.kit.scanner({
      templateIds: [f.tpl],
      staffId: (await f.kit.staff(role)).id,
      settings: { staffSignIn: true },
    });
  const db = () => f.kit.env.DB;
  const jobs = new Map<string, string>();
  /**
   * The live write job of a scanner for this pass, lock and scope: reused while it lives, else a new one (any
   * other live job of the scanner is cancelled first). Made by an `nfc:keys` key, as the Console does.
   */
  const jobFor = async (
    s: Scanner,
    passId: string,
    lock: 'none' | 'password' | 'permanent' = 'none',
    scope: 'pass' | 'user' = 'pass',
    kind: 'write' | 'spares' = 'write',
  ): Promise<string> => {
    const name = `${s.id}|${passId}|${lock}|${scope}|${kind}`;
    const known = jobs.get(name);
    const live = await first<{ id: string }>(
      db(),
      "SELECT id FROM nfc_tag_jobs WHERE scanner_id = ? AND state IN ('pending', 'active')",
      [s.id],
    );
    if (known && live?.id === known) return known;
    if (live)
      await run(
        db(),
        "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system' WHERE id = ?",
        [f.kit.clock.now(), live.id],
      );
    const creator = await makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes: ['nfc:keys'],
      mode: 'live',
      expiresAt: f.kit.clock.now() + 30 * 86_400_000,
    });
    const org = await first<{ access_revision: number }>(
      db(),
      'SELECT access_revision FROM orgs WHERE id = ?',
      [f.kit.org.id],
    );
    const id = f.kit.fx.ids.id();
    await run(
      db(),
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
         created_by_name, creator_epoch, pass_id, binding, lock, target_count, created_at)
       VALUES (?, ?, 'live', ?, 'pending', ?, 'api_key', ?, 'key', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        f.kit.org.id,
        kind,
        s.id,
        creator.id,
        JSON.stringify({
          kind: 'api_key',
          keyId: creator.id,
          scope: 'nfc:keys',
          orgAccessRevision: org?.access_revision ?? 1,
        }),
        kind === 'write' ? passId : null,
        kind === 'write' ? scope : null,
        lock,
        kind === 'write' ? 1 : 5,
        f.kit.clock.now(),
      ],
    );
    jobs.set(name, id);
    return id;
  };
  /** One tag presented to the scanner's job for `passId`; `over.lock` and `over.scope` shape the job. */
  const start = async (
    s: Scanner,
    passId: string,
    tag: object,
    over: { lock?: 'none' | 'password' | 'permanent'; scope?: 'pass' | 'user'; idem?: string } = {},
  ) =>
    f.kit.post(s.headers, `/tag-jobs/${await jobFor(s, passId, over.lock, over.scope)}/tags`, {
      idem: over.idem ?? idem(),
      read: tag,
    });
  const complete = (s: Scanner, id: string, readback: object, lockApplied = 'none') =>
    f.kit.post(s.headers, `/tags/writes/${id}/complete`, { readback, lockApplied });
  const abort = (s: Scanner, id: string) =>
    f.kit.post(s.headers, `/tags/writes/${id}/abort`, { reason: 'cancelled' });
  const j = async <T = Body>(r: Response) => (await r.json()) as T;
  return { f, db, uidOf, ntag, idem, staffed, jobFor, start, complete, abort, j };
}
