import { z } from 'zod';
import { WALLET_ROLES, WALLET_TARGETS } from '@/passkit/wallets/vocab.ts';
import { DraftAssetSchema } from '@/shared/designer-ops/schema-common.ts';

const Role = z.enum(WALLET_ROLES);
const Target = z.enum(WALLET_TARGETS);
const RoleSource = z.union([
  z.literal(false),
  z.strictObject({ field: z.string() }),
  z.strictObject({ value: z.union([z.string(), z.strictObject({ const: z.json() })]) }),
]);

export const WalletSchemas = {
  'wallets-role': z.strictObject({
    op: z.literal('wallets-role'),
    role: Role,
    source: RoleSource.nullable(),
  }),
  'wallets-roles': z.strictObject({
    op: z.literal('wallets-roles'),
    sources: z.partialRecord(Role, RoleSource),
  }),
  'wallets-type': z.strictObject({
    op: z.literal('wallets-type'),
    target: Target,
    type: z.string().nullable(),
  }),
  'wallets-class-key': z.strictObject({
    op: z.literal('wallets-class-key'),
    expr: z.string().nullable(),
  }),
  'wallets-subtype': z.strictObject({
    op: z.literal('wallets-subtype'),
    subType: z.string().nullable(),
  }),
  'wallets-omit': z.strictObject({
    op: z.literal('wallets-omit'),
    target: Target,
    entry: z.string(),
    on: z.boolean(),
  }),
  'wallets-required': z.strictObject({
    op: z.literal('wallets-required'),
    id: z.string(),
    on: z.boolean(),
  }),
  'wallets-image': z.strictObject({
    op: z.literal('wallets-image'),
    target: Target,
    slot: z.string(),
    asset: DraftAssetSchema.nullable(),
  }),
} as const;
