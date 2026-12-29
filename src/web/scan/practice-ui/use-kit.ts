import { useEffect, useMemo, useState } from 'react';
import type { z } from 'zod';
import type { PracticeKitSchema } from '../../../shared/contracts/scan-practice-kit.ts';
import { PERSONA_IDS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import { ScanApiError } from '../api/errors.ts';
import type { PracticeApi } from '../practice/api.ts';
import { logPracticeCode } from '../practice/log.ts';
import type { PracticeKit } from './kit.ts';

const NO_CODES: PracticeKit['codes'] = {};
const isPersona = (id: string): id is PersonaId => (PERSONA_IDS as readonly string[]).includes(id);

/** The kit of one person: the shared passes and their own, by digest. No code is in the sync. */
function kitOf(res: z.infer<typeof PracticeKitSchema>, staffId: string): PracticeKit | null {
  if (!Array.isArray(res?.passes)) return null;
  const digests: Record<string, PersonaId> = {};
  const passIds: Partial<Record<PersonaId, string>> = {};
  for (const p of res.passes) {
    if (!isPersona(p.personaId) || (p.staffId !== null && p.staffId !== staffId)) continue;
    if (p.codeDigest) digests[p.codeDigest] = p.personaId;
    // Their own pass wins over the shared one.
    if (p.staffId !== null || !passIds[p.personaId]) passIds[p.personaId] = p.passId;
  }
  return { codes: {}, salt: res.codeSalt, digests, passIds, reads: new Map() };
}

/** The practice kit of a Test session's signed-in person: digests and the salt, no code. */
export function useKit(
  calls: PracticeApi,
  test: boolean,
  staffId: string | undefined,
): PracticeKit | null {
  const [kit, setKit] = useState<PracticeKit | null>(null);
  useEffect(() => {
    setKit(null);
    if (!test || !staffId) return;
    let live = true;
    calls
      .syncKit()
      .then((res) => live && setKit(kitOf(res, staffId)))
      .catch((error: unknown) => {
        // A Test session can run without a training kit.
        if (
          error instanceof ScanApiError &&
          error.status === 404 &&
          error.code === 'PRACTICE_KIT_NOT_FOUND'
        ) {
          return;
        }
        logPracticeCode('scan.practice_kit_failed');
      });
    return () => {
      live = false;
    };
  }, [calls, test, staffId]);
  return kit;
}

/**
 * The kit with the codes of the No printout sheet. They are fetched from `GET /practice-kit/codes`
 * when `open` turns on, and live in this state alone: never in the offline store, a cache or a log.
 * They are dropped when `keep` ends (the round is over) and when the layer unmounts.
 */
export function useKitCodes(
  calls: PracticeApi,
  kit: PracticeKit | null,
  open: boolean,
  keep: boolean,
): PracticeKit | null {
  // The codes belong to the kit they were fetched for: another kit (Switch staff) shows none.
  const [held, setHeld] = useState<{ of: PracticeKit | null; codes: PracticeKit['codes'] }>({
    of: null,
    codes: {},
  });
  useEffect(() => {
    if (!open || !kit) return;
    let live = true;
    calls
      .getKitCodes()
      .then((res) => {
        if (!live) return;
        const next: PracticeKit['codes'] = {};
        for (const c of res.personas)
          if (isPersona(c.personaId)) next[c.personaId] = c.practiceCode;
        setHeld({ of: kit, codes: next });
      })
      .catch(() => {
        if (live) setHeld({ of: null, codes: {} });
        logPracticeCode('scan.practice_codes_failed');
      });
    return () => {
      live = false;
    };
  }, [calls, open, kit]);
  useEffect(() => {
    if (!open && !keep) setHeld({ of: null, codes: {} });
  }, [open, keep]);
  const codes = held.of === kit ? held.codes : NO_CODES;
  return useMemo(() => (kit ? { ...kit, codes } : null), [kit, codes]);
}
