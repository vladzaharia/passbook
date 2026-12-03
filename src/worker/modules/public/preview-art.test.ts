import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeTemplate } from '../../../../test/helpers/index.ts';
import { TEST_PREVIEW_PATH } from '../../../shared/copy/developer.ts';
import { createApp } from '../../app.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { linksOf } from '../passes/pass-links-fixtures.ts';
import { type Kit, setupKit, TINY_PNG } from '../passes/pass-test-fixtures.ts';

const ORIGIN = 'https://passbook.mobile';
let kit: Kit;
let dev: { id: string };

beforeAll(async () => {
  kit = await setupKit({
    template: (id) => {
      const base = makeTemplate({ id });
      const resolved = base.registry.add({
        id,
        version: 'v1',
        manifest: base.resolved.manifest,
        passJson: base.resolved.passJson,
        assets: { 'icon.png': TINY_PNG, 'print-front.png': TINY_PNG },
      });
      return { resolved, registry: base.registry };
    },
  });
  dev = await makeOrg(kit.fx, { kind: 'developer', name: 'Dev Sandbox' });
});

const get = (path: string) =>
  createApp({ clock: kit.clock }).request(`${ORIGIN}${path}`, {}, kit.env);

describe('/preview/<link>/art/<name>', () => {
  it('serves the template print art under the link, and refuses everything else', async () => {
    const pass = await kit.pass({ orgId: dev.id, mode: 'test', holderEmail: 'dev@example.com' });
    const plain = await revealToken(kit.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
    const { downloadUrl } = await linksOf(kit.ctx, pass, plain);
    const base = new URL(downloadUrl).pathname;
    expect(base.startsWith(TEST_PREVIEW_PATH)).toBe(true);
    const ok = await get(`${base}/art/print-front.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('private, no-store');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await get(`${base}/art/icon.png`)).status).toBe(404);
    expect((await get(`${base}/art/print-back.png`)).status).toBe(404);
    expect((await get(`${TEST_PREVIEW_PATH}not-a-link/art/print-front.png`)).status).toBe(404);
    expect((await get(`${base}/assets/print-front.png`)).status).toBe(404);
  });
});
