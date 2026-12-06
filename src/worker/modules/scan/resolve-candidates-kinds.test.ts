import { afterEach, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { countD1 } from '../../../../test/helpers/count-d1.ts';
import { installKeysetTestEnv } from '../../../../test/helpers/credential-keyset.ts';
import { withKitDatabase } from '../passes/pass-test-fixtures.ts';
import { printCodeOf } from '../prints/codes.ts';
import { scannerActor, withRole } from './actor.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import { getScanner } from './repo-device.ts';
import { readScannerScope } from './repo-scope.ts';
import { planCandidateReads } from './resolve-candidates.ts';
import { makeLegacyScanPass, proofedScanActor, setupScanKit } from './test-kit.ts';

const makeEnv = installKeysetTestEnv();

const CANONICAL = 'MFRGGZDFMZTWQ2LKNNWG23TPOB'.slice(0, 26);
const HEX64 = 'a'.repeat(64);
const HEX32 = 'b'.repeat(32);

async function fixture() {
  const env = await makeEnv();
  const kit = await withKitDatabase(env.DB, setupScanKit);
  const templateId = await kit.scanTemplate('Resolve candidate kinds', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const template = await kit.registry.resolve(templateId);
  const pass = await makeLegacyScanPass(kit.fx, { orgId: kit.org.id, template });
  const scanner = await kit.scanner({ templateIds: [templateId] });
  const row = await getScanner(kit.env.DB, scanner.id);
  if (!row?.csrfSecret) throw new Error('Missing scanner authority');
  const scope = await readScannerScope(kit.env.DB, row, null);
  const actor = await proofedScanActor(
    kit.ctx,
    withRole(scannerActor(kit.ctx, row, 'live', 'cookie', scope), null),
    { keysetPolicy: 'defer' },
  );
  return { kit, pass, actor };
}

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();

afterEach(() => setAtRest());

async function plansOf() {
  const { kit, pass, actor } = await fixture();
  const printCode = await printCodeOf(kit.env, {
    id: 'print-1',
    passId: pass.id,
    orgId: actor.orgId,
    mode: actor.mode,
  });
  const rolling = `PBR1G${CANONICAL}12345678`;
  const reads: [string, string, 'manual' | 'camera'][] = [
    ['canonical code', CANONICAL, 'camera'],
    ['canonical code, manual', CANONICAL, 'manual'],
    [
      'spaced and hyphenated',
      `${CANONICAL.slice(0, 4)} ${CANONICAL.slice(4, 8)}-${CANONICAL.slice(8)}`,
      'camera',
    ],
    ['lower case', CANONICAL.toLowerCase(), 'camera'],
    ['wedge suffix', `${CANONICAL}\r\n`, 'camera'],
    ['member number', 'M-100234', 'camera'],
    ['member number, manual', 'M-100234', 'manual'],
    ['print code', printCode, 'camera'],
    ['print code, manual', printCode, 'manual'],
    ['rolling code', rolling, 'camera'],
    ['manual serial', 'SER-0001', 'manual'],
    ['64 hex', HEX64, 'camera'],
    ['32 hex', HEX32, 'camera'],
    ['junk', '!!??**', 'camera'],
    ['empty', '', 'camera'],
    ['26 characters outside base32', '1'.repeat(26), 'camera'],
  ];
  const byId = { passId: pass.id, method: 'manual' as const };
  const idRefs = await credentialTombstoneRefsForInput(
    kit.ctx,
    actor.orgId,
    actor.mode,
    byId,
    true,
    'defer',
  );
  const idPlan = await planCandidateReads(kit.ctx, actor, byId, idRefs);
  const idResults = await kit.env.DB.batch(idPlan.stmts);
  const [idRow] = idResults[idPlan.clearIndex + 1]?.results ?? [];
  if (!idRow) throw new Error('The pass read returned no row');
  const hitResult = { results: [idRow], success: true, meta: {} } as unknown as D1Result;
  const emptyResult = { results: [], success: true, meta: {} } as unknown as D1Result;
  const plans: Record<string, unknown> = {};
  for (const [name, code, method] of reads) {
    const input = { code, method };
    const refs = await credentialTombstoneRefsForInput(
      kit.ctx,
      actor.orgId,
      actor.mode,
      input,
      true,
      'defer',
    );
    const counted = countD1(kit.env.DB);
    const ctx = { ...kit.ctx, env: { ...kit.env, DB: counted.db } };
    const plan = await planCandidateReads(ctx, actor, input, refs);
    // The batch run records each statement's SQL in order.
    counted.reset();
    if (plan.stmts.length) await ctx.env.DB.batch(plan.stmts);
    const sql = counted.tripLog()[0] ?? [];
    // matchKinds is read back through `finish`: each read in turn answers with the pass.
    const matched: (string | undefined)[] = [];
    const first = plan.clearIndex + 1;
    const lastRead = plan.rolling ? plan.stmts.length - 1 : plan.stmts.length;
    for (let k = first; k < lastRead; k++) {
      const results = plan.stmts.map((_, i) =>
        i === plan.clearIndex
          ? ({ ...emptyResult, results: [{ x: 1 }] } as D1Result)
          : i === k
            ? hitResult
            : emptyResult,
      );
      const finished = plan.finish(results);
      matched.push(finished?.[0]?.matchedBy ?? (finished === null ? 'null' : 'none'));
    }
    plans[name] = {
      count: plan.stmts.length,
      sql: sql.map(normalize),
      matched,
      rolling: !!plan.rolling,
    };
  }
  return plans;
}

it('plans the same statements and match kinds for every kind of read', async () => {
  expect(await plansOf()).toMatchSnapshot();
});

it('plans the same statements and match kinds with the switches on', async () => {
  const off = await plansOf();
  setAtRest({ column: true, redact: true });
  expect(await plansOf()).toEqual(off);
});
