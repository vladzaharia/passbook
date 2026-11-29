import { z } from 'zod';
import { FieldSchemas } from '@/shared/designer-ops/schema-fields.ts';
import { InputSchemas } from '@/shared/designer-ops/schema-inputs.ts';
import { LayoutSchemas } from '@/shared/designer-ops/schema-layout.ts';
import { ScanSchemas } from '@/shared/designer-ops/schema-scan.ts';
import { StampSchemas } from '@/shared/designer-ops/schema-stamps.ts';
import { WalletSchemas } from '@/shared/designer-ops/schema-wallets.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

/** One strict schema per op name. The mapped type fails to compile when an `Op` variant has none. */
export const OP_SCHEMAS = {
  ...LayoutSchemas,
  ...FieldSchemas,
  ...InputSchemas,
  ...StampSchemas,
  ...ScanSchemas,
  ...WalletSchemas,
} satisfies Record<Op['op'], z.ZodType>;

/** Every op, discriminated by `op`. */
export const OpSchema = z.discriminatedUnion('op', Object.values(OP_SCHEMAS) as never);

/** Ops by area, for tools whose strict mode rejects one large union. */
export const OP_AREAS = {
  layout: LayoutSchemas,
  fields: FieldSchemas,
  inputs: InputSchemas,
  stamps: StampSchemas,
  scan: ScanSchemas,
  wallets: WalletSchemas,
} as const;

const area = (group: Record<string, z.ZodType>) =>
  z.discriminatedUnion('op', Object.values(group) as never);

/** The same ops as `OpSchema`, one `oneOf` schema per area combined in a single `anyOf`. */
export const GroupedOpSchema = z.union([
  area(LayoutSchemas),
  area(FieldSchemas),
  area(InputSchemas),
  area(StampSchemas),
  area(ScanSchemas),
  area(WalletSchemas),
]);

export const OpListSchema = z.array(OpSchema);
