import { z } from 'zod';
import { IdSchema, ModeSchema } from './common.ts';

export const WalletProviderSchema = z.enum(['google', 'samsung']);
export type WalletProvider = z.infer<typeof WalletProviderSchema>;

/** Every account and every approval is isolated by organization, mode and provider. */
export const WalletProviderScopeSchema = z.strictObject({
  orgId: IdSchema,
  mode: ModeSchema,
  provider: WalletProviderSchema,
  brandId: IdSchema.nullable().default(null),
});
export type WalletProviderScope = z.input<typeof WalletProviderScopeSchema>;
export const ScopeNoBrand = WalletProviderScopeSchema.omit({ brandId: true });
