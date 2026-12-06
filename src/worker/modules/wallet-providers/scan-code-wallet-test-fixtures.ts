import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import type { TestTemplate } from '../../../../test/helpers/index.ts';
import { InMemoryTemplateRegistry } from '../../../passkit/template/in-memory-registry.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { ICON_PNG, type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import type { AT_REST_STATES } from '../passes/scan-code-test-fixtures.ts';

/** The provider test template with the scan code in its barcode and in a field, as a template that prints it does. */
function codeTemplate(id: string): TestTemplate {
  const registry = new InMemoryTemplateRegistry();
  const resolved = registry.add({
    id,
    manifest: {
      schema: 1,
      name: 'Provider code template',
      inputs: {
        type: 'object',
        required: ['memberName'],
        properties: { memberName: { type: 'string', minLength: 1 } },
      },
      sample: { memberName: 'Alex Morgan' },
      bindings: [
        { to: { field: 'name' }, value: '{{memberName}}' },
        { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' },
      ],
      display: { title: '{{memberName}}' },
      wallets: { schema: 1, google: {}, samsung: {} },
    },
    passJson: {
      formatVersion: 1,
      passTypeIdentifier: 'placeholder',
      teamIdentifier: 'placeholder',
      serialNumber: 'placeholder',
      organizationName: 'placeholder',
      description: 'Test pass',
      generic: { primaryFields: [{ key: 'name', label: 'Member', value: '' }] },
      barcodes: [{ format: 'PKBarcodeFormatQR', message: 'x', messageEncoding: 'iso-8859-1' }],
    },
    assets: { 'icon.png': ICON_PNG },
  });
  const icon = resolved.assets.find((asset) => asset.name === 'icon.png');
  if (!icon) throw new Error('Provider fixture icon is missing.');
  icon.slot = 'icon';
  return { resolved, registry };
}

/** A reviewed Apple source whose pass was made under the given scan-code switches (call setAtRest() after the test). */
export async function codeSource(
  state: (typeof AT_REST_STATES)[number],
  db: D1Database,
): Promise<{
  kit: Kit;
  apple: Awaited<ReturnType<typeof approveAppleRelease>>;
  pass: Awaited<ReturnType<Kit['pass']>>;
}> {
  const kit = await setupKit({ db, template: codeTemplate });
  kit.env.KEK_V1 = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
  const apple = await approveAppleRelease(kit);
  setAtRest({ column: state.column, redact: state.redact });
  const pass = await kit.pass({});
  return { kit, apple, pass };
}
