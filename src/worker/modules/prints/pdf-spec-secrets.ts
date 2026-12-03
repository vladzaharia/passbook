import { lookupIsPublic } from '../../../passkit/template/paper.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseStoredPassJson } from '../passes/detail.ts';
import type { Pass } from '../passes/repo-map.ts';
import { passJsonAtVersion } from '../public/repo.ts';
import type { DoorSecrets } from './pdf-spec-input.ts';
import * as repo from './repo.ts';

export type { DoorSecrets };

/** A credential's text form: a string or a finite number as plain digits. A boolean is never a credential. */
export function credentialText(value: unknown): string | undefined {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' && Number.isFinite(value)
        ? value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })
        : '';
  return text.trim() === '' ? undefined : text.trim();
}

export async function doorSecrets(ctx: ServiceContext, pass: Pass): Promise<DoorSecrets> {
  const [manifest, raw] = await Promise.all([
    repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion),
    passJsonAtVersion(ctx.env.DB, pass.id, pass.version),
  ]);
  const passJson: PassJson | undefined = raw ? parseStoredPassJson(raw) : undefined;
  const input = (manifest?.scan as { lookup?: { input?: unknown } } | undefined)?.lookup?.input;
  const value = typeof input === 'string' ? pass.personalization[input] : undefined;
  const lookup = credentialText(value);
  // A template that declares its lookup public prints it, and the alt text is often that value.
  const open = lookup !== undefined && manifest ? lookupIsPublic(manifest) : false;
  const barcodeMessages = [
    ...(passJson?.barcodes ?? []),
    ...(passJson?.barcode ? [passJson.barcode] : []),
  ]
    .flatMap((b) => [b.message, b.altText])
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .filter((v) => !(open && v.trim() === lookup));
  return { barcodeMessages, ...(lookup && !open ? { lookup } : {}) };
}
