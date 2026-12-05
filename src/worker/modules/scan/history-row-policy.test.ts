import { describe, expect, it } from 'vitest';
import { type HistoryRaw, policyCandidateOf } from './history-row.ts';

const ok = 1;
const raw = (release_class: string | null) =>
  ({
    passless_candidate: 0,
    pass_ok: ok,
    policy_extra_ok: ok,
    wallet_ok: ok,
    has_ledger: ok,
    has_recorded: ok,
    has_recorded_template: ok,
    lineage_ok: ok,
    approved_proof: ok,
    legacy_proof: ok,
    release_class,
  }) as unknown as HistoryRaw;

describe('policyCandidateOf release class', () => {
  it('reads the plain releaseClass only', () => {
    expect(policyCandidateOf(raw('approved'))).toBe(true);
    expect(policyCandidateOf(raw('legacy'))).toBe(true);
  });
  it('fails closed for a row with no plain releaseClass', () => {
    expect(policyCandidateOf(raw(null))).toBe(false);
  });
});
