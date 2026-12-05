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
  type Scanner = { headers: Record<string, string> };
  /** A scanner with a signed-in staff member at a role. */
  const staffed = async (role: 'door' | 'desk' | 'manager') =>
    f.kit.scanner({
      templateIds: [f.tpl],
      staffId: (await f.kit.staff(role)).id,
      settings: { staffSignIn: true },
    });
  const start = (s: Scanner, passId: string, tag: object, over: Record<string, unknown> = {}) =>
    f.kit.post(s.headers, '/tags/writes', {
      tag,
      lock: 'none',
      idem: idem(),
      bind: { passId, scope: 'pass' },
      ...over,
    });
  const complete = (s: Scanner, id: string, readback: object, lockApplied = 'none') =>
    f.kit.post(s.headers, `/tags/writes/${id}/complete`, { readback, lockApplied });
  const abort = (s: Scanner, id: string) =>
    f.kit.post(s.headers, `/tags/writes/${id}/abort`, { reason: 'cancelled' });
  const j = async <T = Body>(r: Response) => (await r.json()) as T;
  return { f, db: () => f.kit.env.DB, uidOf, ntag, idem, staffed, start, complete, abort, j };
}
