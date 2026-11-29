import { propsOf, readAccess } from '@/shared/designer-ops/access-model.ts';
import { type DesignDoc, isRecord } from '@/shared/designer-ops/doc.ts';

export function disableAccess(doc: DesignDoc): DesignDoc {
  const access = readAccess(doc);
  if (!access) return doc;
  const scan = isRecord(doc.manifest.scan) ? { ...doc.manifest.scan } : {};
  delete scan.access;
  const drop = new Set<string>([
    ...Object.values(access.input),
    ...(access.suspend ? [access.suspend.input] : []),
  ]);
  const props = Object.fromEntries(
    Object.entries(propsOf(doc.manifest)).filter(([k]) => !drop.has(k)),
  );
  const inputs = isRecord(doc.manifest.inputs) ? doc.manifest.inputs : {};
  const required = (Array.isArray(inputs.required) ? (inputs.required as string[]) : []).filter(
    (k) => !drop.has(k),
  );
  const { required: _r, ...rest } = inputs;
  const sample = Object.fromEntries(
    Object.entries(isRecord(doc.manifest.sample) ? doc.manifest.sample : {}).filter(
      ([k]) => !drop.has(k),
    ),
  );
  return {
    ...doc,
    manifest: {
      ...doc.manifest,
      scan,
      inputs: { ...rest, ...(required.length ? { required } : {}), properties: props },
      sample,
    },
  };
}
