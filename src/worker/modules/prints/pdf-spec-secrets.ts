import { lookupIsPublic } from '../../../passkit/template/paper.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { lookupValueOf } from '../passes/scan-code.ts';
import { stripQuadJson } from '../passes/scan-code-at-rest.ts';
import {
  guestInputOf,
  openStored,
  readStoredPassJson,
  scanCodeOf,
} from '../passes/stored-pass-json.ts';
import { passJsonAtVersion } from '../public/repo.ts';
import type { DoorSecrets } from './pdf-spec-input.ts';
import * as repo from './repo.ts';

export type { DoorSecrets };

export async function doorSecrets(ctx: ServiceContext, pass: Pass): Promise<DoorSecrets> {
  const [manifest, raw] = await Promise.all([
    repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion),
    passJsonAtVersion(ctx.env.DB, pass.id, pass.version),
  ]);
  // Opened, so the code is denied wherever the stored form held its placeholder.
  const scanCode = await scanCodeOf(ctx, pass);
  const passJson: PassJson | undefined = raw
    ? await openStored(ctx, pass, stripQuadJson(readStoredPassJson(raw)), scanCode)
    : undefined;
  const input = (manifest?.scan as { lookup?: { input?: unknown } } | undefined)?.lookup?.input;
  // The door's own reading of the value, so the guard and the door agree on what is a credential.
  const lookup =
    typeof input === 'string'
      ? lookupValueOf(await guestInputOf(ctx, pass), input)?.trim()
      : undefined;
  // A template that declares its lookup public prints it, and the alt text is often that value.
  const open = lookup !== undefined && manifest ? lookupIsPublic(manifest) : false;
  const barcodeMessages = [
    ...(passJson?.barcodes ?? []),
    ...(passJson?.barcode ? [passJson.barcode] : []),
  ]
    .flatMap((b) => [b.message, b.altText])
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .filter((v) => !(open && v.trim() === lookup));
  return { barcodeMessages, scanCode, ...(lookup && !open ? { lookup } : {}) };
}
