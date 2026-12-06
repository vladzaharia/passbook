import { persistTemplate } from '../../../../test/helpers/index.ts';
import { stageLegacyScanCode } from '../../../../test/helpers/legacy-scan-code.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { revealedCode } from '../scan/scan-code-test-fixtures.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { createPassRow } from './create.ts';
import { ICON_PNG, type Kit, setupKit } from './pass-test-fixtures.ts';
import type { IssuedPass } from './repo-map.ts';
import { getPass } from './repo-read-pass.ts';
import { scanCodeOf } from './stored-pass-json.ts';

/**
 * A kit whose template puts the pass's scan code in its barcode, with an approved release. With `inField`
 * the code is bound into a field too, the shape of a template that prints the code as text.
 */
export async function setupCodeKit(options: { inField?: boolean } = {}) {
  const kit = await setupKit();
  const base = kit.template;
  const resolved = kit.registry.add({
    id: options.inField ? 'tpl-code-field' : 'tpl-code',
    orgId: kit.org.id,
    manifest: {
      ...base.manifest,
      name: 'Code template',
      bindings: [
        ...base.manifest.bindings,
        { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' },
        ...(options.inField
          ? [{ to: { field: 'code' }, value: 'Code {{pass.scanCode}}' } as const]
          : []),
      ],
    },
    passJson: {
      ...base.passJson,
      ...(options.inField
        ? {
            generic: {
              primaryFields: [{ key: 'name', label: 'Member', value: '' }],
              secondaryFields: [{ key: 'code', label: 'Code', value: '' }],
            },
          }
        : {}),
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
  const make = async (input: Record<string, unknown> = {}): Promise<IssuedPass> => {
    const created = await createPassRow(jobCtxOf(kit), {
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
    return { ...created, scanCode: await revealedCode(kit, created.id, kit.org.id) };
  };
  return { kit, release, make };
}

/** The four settings of the two scan-code switches. */
export const AT_REST_STATES = [
  { name: 'redact off', redact: false },
  { name: 'redact on', redact: true },
] as const;

/** Reads of a made pass for a test: its stored JSON, its real code from the seal, and the pass row. */
export function codeToolsOf(kit: Kit) {
  const passOf = async (id: string) => {
    const pass = await getPass(kit.env.DB, id);
    if (!pass) throw new Error('Missing pass');
    return pass;
  };
  return {
    passOf,
    /** Sets the column directly, past the guard that keeps it to the credential flows (this kit's database only). */
    setColumn: async (id: string, value: string | null) => {
      await stageLegacyScanCode(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
        value,
        id,
      ]);
    },
    /** Deletes the seal row and leaves the column (the digest) in place. */
    dropSeal: async (id: string) => {
      await run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [id]);
    },
    storedJson: async (id: string) =>
      (
        await first<{ pass_json: string }>(
          kit.env.DB,
          'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
          [id],
        )
      )?.pass_json ?? '',
    realCode: async (id: string) => {
      const pass = await passOf(id);
      const code = await scanCodeOf(kit, pass);
      if (!code) throw new Error('No code');
      return code;
    },
  };
}
