import { beforeAll, expect, it } from 'vitest';
import { makeJoinLink } from '../../../../test/helpers/join.ts';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { isHolderSuppressed, suppressHolder } from '../holders/repo-suppressions.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { joinTemplate } from './join-test-fixtures.ts';

let kit: Kit;

beforeAll(async () => {
  kit = await setupKit({ template: (id) => joinTemplate(id) });
});

it('a public join create keeps an erased holder suppressed', async () => {
  const who = `join-${kit.org.id.slice(-6)}@example.test`;
  await suppressHolder(jobCtxOf(kit), kit.org.id, who, null);
  const link = await makeJoinLink(kit.fx, { orgId: kit.org.id, templateId: kit.template.id });
  await run(kit.env.DB, 'UPDATE join_links SET ask_email = 1 WHERE id = ?', [link.id]);
  const release = kit.liveRelease;
  if (!release) throw new Error('release');
  await createPassRow(kit.ctx, {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: release.version,
    input: { memberName: 'Joined Guest' },
    holderEmail: who,
    source: 'manual',
    mode: 'live',
    execution: { kind: 'join', linkId: link.id, generation: link.generation, orgDailyCap: 1000 },
    actor: { type: 'system', id: `join:${link.id}` },
  });
  expect(await isHolderSuppressed(kit.env, kit.org.id, who)).toBe(true);
});
