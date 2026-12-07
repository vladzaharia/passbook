import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { run } from '../../platform/db.ts';
import { type ClaimKit, claimKit, refusal } from './print-claims-test-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: [await (await import('./print-claims-design-fixtures.ts')).claimDesign()],
}));

let ck: ClaimKit;

beforeAll(async () => {
  ck = await claimKit();
});

const hrefOf = async (code: string) => {
  const body = PrintClaimSchema.parse(await (await ck.claim(code)).json());
  return body.buttons.find((b) => b.provider === 'apple')?.href ?? '';
};
const patchJson = (passId: string, patch: Record<string, unknown>) =>
  run(
    ck.kit.env.DB,
    'UPDATE pass_versions SET pass_json = json_patch(COALESCE(pass_json, ?), ?) WHERE pass_id = ?',
    ['{}', JSON.stringify(patch), passId],
  );

const ends: [string, (id: string) => Promise<unknown>][] = [
  ['voided', (id) => patchJson(id, { voided: true })],
  ['past its expiration date', (id) => patchJson(id, { expirationDate: '2000-01-01T00:00:00Z' })],
  ['removed', (id) => run(ck.kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [id])],
];

describe('the claim file', () => {
  it('serves an active pass', async () => {
    const { print } = await ck.printed();
    const res = await ck.get(await hrefOf(print.code));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('pkpass');
  });

  it.each(ends)('is refused for a pass that is %s', async (_name, end) => {
    const { pass, print } = await ck.printed();
    const href = await hrefOf(print.code);
    await end(pass.id);
    expect(await refusal(await ck.get(href))).toContain('PRINT_CLAIM_REFUSED');
  });
});
