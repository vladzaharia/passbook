import { persistTemplate } from '../../../../test/helpers/index.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { createPassRow } from './create.ts';
import { ICON_PNG, setupKit } from './pass-test-fixtures.ts';

/** A kit whose template puts the pass's scan code in its barcode, with an approved release. */
export async function setupCodeKit() {
  const kit = await setupKit();
  const base = kit.template;
  const resolved = kit.registry.add({
    id: 'tpl-code',
    orgId: kit.org.id,
    manifest: {
      ...base.manifest,
      name: 'Code template',
      bindings: [
        ...base.manifest.bindings,
        { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' },
      ],
    },
    passJson: {
      ...base.passJson,
      barcodes: [{ format: 'PKBarcodeFormatQR', message: 'x', messageEncoding: 'iso-8859-1' }],
    } as PassJson,
    assets: { 'icon.png': ICON_PNG },
  });
  await persistTemplate(kit.fx, resolved, { registry: kit.registry });
  const release = await approveAppleRelease(kit, {
    orgId: kit.org.id,
    mode: 'live',
    templateId: resolved.id,
    version: resolved.version,
  });
  const make = (input: Record<string, unknown> = {}) =>
    createPassRow(jobCtxOf(kit), {
      orgId: kit.org.id,
      templateId: release.templateId,
      templateVersion: release.version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      input: { memberName: 'Alex Morgan', ...input } as never,
      holderEmail: null,
      source: 'manual',
      mode: 'live',
      execution: { kind: 'system' },
      actor: { type: 'system', id: null },
    });
  return { kit, release, make };
}
