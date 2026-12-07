import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import type { ScanActor } from './guard.ts';
import {
  capacityStmt,
  heldGateCapacityStmt,
  heldGateHolderStmt,
} from './repo-act-gate-preflight.ts';
import { admissionFromMergedRow, admissionMergedStmt, admissionReads } from './repo-admission.ts';
import {
  boundFenceSql,
  FENCE_EXPRS,
  type FenceExpected,
  fenceExpected,
  type SpecFenceRow,
  specFenceHolds,
  specFenceSql,
} from './repo-pass-fence-predicates.ts';
import { readScanEffect } from './repo-scan-effect.ts';
import {
  readScanEffectsStmt,
  specEffectFromRows,
  specEffectScopes,
} from './repo-scan-effect-snapshots.ts';
import { boundPassRef, specPass } from './repo-spec-pass.ts';
import { codeOf, key, type ScanKit, setupScanKit } from './test-kit.ts';

/**
 * Each speculative form (the pass picked by SQL, the fence compared in JS, the merged reads) answers
 * exactly as its bound form does on the same rows. Nothing here is wired into the request path.
 */
let kit: ScanKit;
let templateId: string;
let actor: ScanActor;

beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Spec forms', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
  actor = { orgId: kit.org.id, mode: 'live' } as ScanActor;
});

interface PassRow {
  id: string;
  scan_code: string | null;
  barcode_hash: string;
  lookup_hash: string;
  serial: string | null;
  credential_generation: number;
  lifecycle_generation: number;
  template_version: string;
  mode: string;
}
const passRow = async (id: string) =>
  (await first<PassRow>(kit.env.DB, 'SELECT * FROM passes WHERE id=?', [id])) as PassRow;
const credentialInput = (p: PassRow) => ({
  scanCodeDigest: p.scan_code,
  barcodeHash: p.barcode_hash,
  lookupHash: p.lookup_hash,
  serial: p.serial,
});

/** A pass that has checked in at an event: it has a gate, a presence row and a holder. */
async function enteredPass() {
  const event = await kit.event({ templateIds: [templateId] });
  const scanner = await kit.scanner({ eventId: event.id, templateIds: [templateId] });
  const pass = await kit.scanPass(templateId);
  const response = await kit.post(scanner.headers, '/actions', {
    input: codeOf(pass),
    idempotencyKey: key(),
    clientTs: kit.clock.now(),
    actionId: 'check_in',
  });
  expect(response.status).toBe(200);
  return { event, scanner, pass };
}

describe('spec pass', () => {
  it('picks the pass a credential or an id names, and nothing for another organization or mode', async () => {
    const pass = await kit.scanPass(templateId);
    const row = await passRow(pass.id);
    for (const input of [{ passId: pass.id }, credentialInput(row)]) {
      const spec = specPass(actor, input);
      const picked = await first<{ id: string }>(
        kit.env.DB,
        `WITH ${spec.cte} SELECT id FROM spec_pass`,
        spec.params,
      );
      expect(picked?.id).toBe(pass.id);
      expect(spec.params.length).toBeLessThan(20);
      for (const other of [
        { ...actor, mode: 'test' },
        { ...actor, orgId: 'other-org' },
      ]) {
        const o = specPass(other as ScanActor, input);
        expect(
          await first(kit.env.DB, `WITH ${o.cte} SELECT id FROM spec_pass`, o.params),
        ).toBeNull();
      }
    }
  });
});

describe('fence: one predicate list, two renderings', () => {
  const orgRevision = async () =>
    (await first<{ r: number }>(kit.env.DB, 'SELECT access_revision AS r FROM orgs WHERE id=?', [
      kit.org.id,
    ]))!.r;

  async function specRowOf(passId: string) {
    const specSql = specFenceSql(specPass(actor, credentialInput(await passRow(passId))));
    return first<SpecFenceRow>(kit.env.DB, specSql.sql, specSql.params);
  }

  async function forms(passId: string, expected: FenceExpected) {
    const bound = boundFenceSql(expected, true);
    const boundRow = await first<{ rules: string | null }>(kit.env.DB, bound.sql, bound.params);
    return { boundRow, specRow: await specRowOf(passId) };
  }

  const expectSame = (
    r: Awaited<ReturnType<typeof forms>>,
    expected: FenceExpected,
    accept: boolean,
  ) => {
    expect(r.boundRow !== null).toBe(accept);
    expect(r.specRow !== null && specFenceHolds(r.specRow, expected)).toBe(accept);
    if (accept) expect(r.specRow?.rules ?? null).toBe(r.boundRow?.rules ?? null);
  };

  it('accepts and rejects alike, for every slot and for the standing of the pass', async () => {
    const pass = await kit.scanPass(templateId);
    const row = await passRow(pass.id);
    // The release the pass is used under, read through the list's own expression.
    const release = ((await specRowOf(pass.id))?.f5 ?? null) as string | null;
    const expected = fenceExpected(
      {
        id: row.id,
        orgId: kit.org.id,
        mode: row.mode,
        credentialGeneration: row.credential_generation,
        lifecycleGeneration: row.lifecycle_generation,
        templateVersion: row.template_version,
      },
      release === null ? null : [release],
      await orgRevision(),
    );
    expectSame(await forms(pass.id, expected), expected, true);
    expect(FENCE_EXPRS).toHaveLength(expected.length);

    for (const i of expected.keys()) {
      const value = expected[i];
      if (value === undefined) continue;
      const wrong = [...expected];
      wrong[i] = typeof value === 'number' ? value + 1 : `${String(value)}-moved`;
      expectSame(await forms(pass.id, wrong), wrong, false);
    }
    // A slot that is null in the pass equals null (IS semantics), and a value is not null.
    const nullable = expected.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0);
    for (const i of nullable) {
      const wrong = [...expected];
      wrong[i] = 'x';
      expectSame(await forms(pass.id, wrong), wrong, false);
    }

    for (const [column, value] of [
      ['test_data_quarantined', 1],
      ['deleted_at', 1],
      ['status', 'voided'],
    ] as const) {
      await run(kit.env.DB, `UPDATE passes SET ${column}=? WHERE id=?`, [value, pass.id]);
      expectSame(await forms(pass.id, expected), expected, false);
      await run(
        kit.env.DB,
        `UPDATE passes SET ${column}=${column === 'status' ? "'active'" : column === 'deleted_at' ? 'NULL' : '0'} WHERE id=?`,
        [pass.id],
      );
    }
    // Quarantine, delete and void bump the generations: the restored pass fails the old fence in both forms.
    expectSame(await forms(pass.id, expected), expected, false);
  });

  it('rejects a spec pass that is not the expected one', async () => {
    const [a, b] = [await kit.scanPass(templateId), await kit.scanPass(templateId)];
    const rowA = await passRow(a.id);
    const expectedA = fenceExpected(
      {
        id: a.id,
        orgId: kit.org.id,
        mode: rowA.mode,
        credentialGeneration: rowA.credential_generation,
        lifecycleGeneration: rowA.lifecycle_generation,
        templateVersion: rowA.template_version,
      },
      null,
      await orgRevision(),
    );
    const specSql = specFenceSql(specPass(actor, credentialInput(await passRow(b.id))));
    const specRow = await first<SpecFenceRow>(kit.env.DB, specSql.sql, specSql.params);
    expect(specRow).not.toBeNull();
    expect(specFenceHolds(specRow as SpecFenceRow, expectedA)).toBe(false);
  });
});

describe('effect: gate, holder and presence in one statement', () => {
  it('parses the same rows as the separate reads, for the bound and the speculative pass', async () => {
    const { event, pass } = await enteredPass();
    const gateRow = (await first<{ action_id: string; scope: string }>(
      kit.env.DB,
      'SELECT action_id,scope FROM scan_gates WHERE pass_id=?',
      [pass.id],
    ))!;
    const presenceRow = (await first<{ scope: string }>(
      kit.env.DB,
      'SELECT scope FROM scan_presence WHERE pass_id=?',
      [pass.id],
    ))!;
    const gate = { passId: pass.id, actionId: gateRow.action_id, scope: gateRow.scope };
    const scopes = specEffectScopes([event.id, null], '2026-01-01');
    scopes.push(gate.scope, presenceRow.scope);
    const unique = [...new Set(scopes)];

    const observed = await readScanEffect(kit.env.DB, gate, presenceRow.scope);
    expect(observed.gateBefore).not.toBeNull();
    expect(observed.presenceBefore).not.toBeNull();
    const holder = (await heldGateHolderStmt(kit.env.DB, gate).all()).results;
    expect(holder).toHaveLength(1);

    const spec = specPass(actor, { passId: pass.id });
    for (const [ref, withSpec] of [
      [boundPassRef(pass.id), null],
      [spec.ref, spec],
    ] as const) {
      const { results } = await readScanEffectsStmt(kit.env.DB, ref, unique, withSpec).all();
      const picked = specEffectFromRows(results as never, gate, presenceRow.scope, unique);
      expect(picked?.observed).toEqual(observed);
      expect(picked?.holder).toEqual(holder);
      // A scope the read did not cover is a miss, not an absent row.
      expect(
        specEffectFromRows(results as never, { ...gate, scope: 'day:other' }, '', unique),
      ).toBeNull();
    }
  });

  it('reads an absent gate and presence as the valid empty state', async () => {
    const pass = await kit.scanPass(templateId);
    const gate = { passId: pass.id, actionId: 'check_in', scope: '' };
    const spec = specPass(actor, { passId: pass.id });
    const { results } = await readScanEffectsStmt(kit.env.DB, spec.ref, [''], spec).all();
    expect(results).toEqual([]);
    expect(specEffectFromRows(results as never, gate, '', [''])).toEqual({
      observed: await readScanEffect(kit.env.DB, gate, ''),
      holder: (await heldGateHolderStmt(kit.env.DB, gate).all()).results,
    });
  });

  it('never returns another pass', async () => {
    await enteredPass();
    const other = await kit.scanPass(templateId);
    const spec = specPass(actor, { passId: other.id });
    const { results } = await readScanEffectsStmt(
      kit.env.DB,
      spec.ref,
      ['', 'event:x'],
      spec,
    ).all();
    expect(results).toEqual([]);
  });
});

describe('admission: history and presence in one statement', () => {
  it('parses the same history and presence as the two reads, bound and speculative', async () => {
    const { event, pass } = await enteredPass();
    for (const eventId of [null, event.id]) {
      const separate = await admissionReads(kit.env.DB, kit.org.id, pass.id, eventId, null);
      expect(separate.history?.first_at).not.toBeNull();
      const spec = specPass(actor, { passId: pass.id });
      for (const [ref, withSpec] of [
        [boundPassRef(pass.id), null],
        [spec.ref, spec],
      ] as const) {
        const row = await admissionMergedStmt(
          kit.env.DB,
          kit.org.id,
          ref,
          eventId,
          false,
          withSpec,
        ).first<{ first_at: number | null; last_at: number | null; presence: string | null }>();
        const merged = admissionFromMergedRow(row);
        expect(merged.history).toEqual(separate.history);
        expect(merged.presence).toEqual(separate.presence);
        if (eventId) expect(merged.presence?.scope).toBe(`event:${eventId}`);
      }
    }
  });

  it('answers an untouched pass with empty history and no presence', async () => {
    const pass = await kit.scanPass(templateId);
    const separate = await admissionReads(kit.env.DB, kit.org.id, pass.id, null, null);
    const spec = specPass(actor, { passId: pass.id });
    const row = await admissionMergedStmt(
      kit.env.DB,
      kit.org.id,
      spec.ref,
      null,
      false,
      spec,
    ).first<{
      first_at: number | null;
      last_at: number | null;
      presence: string | null;
    }>();
    expect(admissionFromMergedRow(row)).toEqual({
      history: separate.history,
      presence: separate.presence,
    });
    expect(separate.presence).toBeNull();
  });
});

describe('capacity keyed by the speculative pass', () => {
  it('is full for the same passes as the bound read', async () => {
    const event = await kit.event({ templateIds: [templateId] });
    await run(kit.env.DB, 'UPDATE scan_events SET capacity=1 WHERE id=?', [event.id]);
    const scanner = await kit.scanner({ eventId: event.id });
    const [occupant, other] = [await kit.scanPass(templateId), await kit.scanPass(templateId)];
    const entered = await kit.post(scanner.headers, '/actions', {
      input: codeOf(occupant),
      idempotencyKey: key(),
      clientTs: kit.clock.now(),
      actionId: 'check_in',
    });
    expect(entered.status).toBe(200);
    for (const [pass, full] of [
      [other, 1],
      [occupant, 0],
    ] as const) {
      const gate = { passId: pass.id, actionId: 'check_in', scope: '' };
      const bound = await heldGateCapacityStmt(kit.env.DB, actor, gate, event.id).first<{
        full: number;
      }>();
      const spec = specPass(actor, { passId: pass.id });
      const speculative = await capacityStmt(kit.env.DB, actor, spec.ref, event.id, spec).first<{
        full: number;
      }>();
      expect(bound?.full).toBe(full);
      expect(speculative).toEqual(bound);
    }
    expect(await all(kit.env.DB, 'SELECT 1 FROM scan_events WHERE id=?', [event.id])).toHaveLength(
      1,
    );
  });
});
