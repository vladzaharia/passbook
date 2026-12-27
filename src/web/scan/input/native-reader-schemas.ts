import { z } from 'zod';
import { TagReadSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import { TimeZoneSchema } from '../../../shared/contracts/scan-base.ts';

// Parse the envelope first. The app needs a receipt and a verdict even if
// signed evidence is malformed, and the UID must never survive on its own.
export function parseNativeTag(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const result = TagReadSchema.safeParse({ ...raw, source: 'native' });
  if (!result.success) return null;
  const tag = result.data;
  if (tag.uid) tag.uid = tag.uid.toLowerCase();
  return tag;
}

export const Scan = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('barcode'),
    id: z.string().min(1).max(100),
    value: z.string().min(1).max(2048),
    method: z.enum(['wedge', 'nfc']).optional(),
  }),
  z.object({
    source: z.literal('nfc-tag'),
    id: z.string().min(1).max(100),
    tag: z.unknown(),
  }),
  z.object({
    source: z.literal('apple-vas'),
    id: z.string().min(1).max(100),
    cryptogram: z.string().max(4096),
  }),
]);

export const CustomerDisplay = z.object({ supported: z.boolean(), available: z.boolean() });
/**
 * The `customerBranding` op. `branding` keeps exactly these three keys (released Android drops the op
 * for any other shape); the zone rides at the op's top level beside `sound`. Extra top-level keys read fine.
 */
export const CustomerZone = TimeZoneSchema;
export const CustomerBranding = z.strictObject({
  name: z.string().trim().min(1).max(120),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  logoSha: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});

export const CustomerBrandingOp = z.object({
  op: z.literal('customerBranding'),
  branding: CustomerBranding,
  sound: z.boolean().optional(),
  timeZone: CustomerZone.optional(),
});
