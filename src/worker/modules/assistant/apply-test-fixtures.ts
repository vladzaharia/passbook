import { persistTemplate } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { ICON_PNG, type Kit } from '../passes/pass-test-fixtures.ts';

/** An org-owned template at v1 that the ops route can edit, and the draft proposing a rename of it. */
export async function seedEditableTemplate(kit: Kit, id: string) {
  const resolved = kit.registry.add({
    id,
    version: 'v1',
    orgId: kit.org.id,
    manifest: kit.template.manifest,
    passJson: kit.template.passJson,
    assets: { 'icon.png': ICON_PNG },
  });
  await persistTemplate(kit.fx, resolved, { registry: kit.registry });
  await run(kit.env.DB, `UPDATE templates SET head_version = 'v1' WHERE id = ?`, [id]);
  return {
    id,
    proposal: JSON.stringify({
      base: { templateId: id, version: 'v1' },
      ops: [{ op: 'meta', name: 'Renamed by the assistant' }],
    }),
  };
}
