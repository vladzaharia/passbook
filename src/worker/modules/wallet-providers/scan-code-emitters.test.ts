import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { codeToolsOf, setupCodeKit } from '../passes/scan-code-test-fixtures.ts';
import { offerPassSnapshot } from './offers-snapshot.ts';
import { readPassVersionRange } from './repo-google-messages.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit({ inField: true }));
  tools = codeToolsOf(kit);
});

describe('change-message versions', () => {
  it('read without the placeholder', async () => {
    const { id } = await make();
    const code = await tools.realCode(id);
    const stored = await tools.storedJson(id);
    await run(
      kit.env.DB,
      `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
       SELECT pass_id, 2, template_version, personalization, pass_json, cause, created_at FROM pass_versions WHERE pass_id = ? AND version = 1`,
      [id],
    );
    const range = await readPassVersionRange(kit.env.DB, id, 1, 2);
    const out = JSON.stringify(range);
    expect(range).toHaveLength(2);
    expect(out).not.toContain(SCAN_CODE_SENTINEL);
    expect(out.includes(code)).toBe(false);
    expect(stored.includes(SCAN_CODE_SENTINEL)).toBe(true);
  });
});

describe('the offer snapshot', () => {
  it('opens the card JSON with the code and keeps the stored text for the fences', async () => {
    const { id } = await make();
    const code = await tools.realCode(id);
    const stored = await tools.storedJson(id);
    const snapshot = await offerPassSnapshot(kit.ctx, id);
    if (!snapshot) throw new Error('No snapshot');
    const opened = JSON.stringify(snapshot.passJson);
    expect(opened).toContain(`Code ${code}`);
    expect(opened).not.toContain(SCAN_CODE_SENTINEL);
    expect(snapshot.rawPassJson).toBe(stored);
    expect(snapshot.rawPassJson.includes(SCAN_CODE_SENTINEL)).toBe(true);
  });
});
