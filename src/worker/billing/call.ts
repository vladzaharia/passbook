import { AppError } from '../platform/errors.ts';
import type { Logger } from '../platform/log.ts';
import { ProviderUnavailable } from './errors.ts';
import type { BillingProviderDefinition } from './provider.ts';

/** Runs one provider call. Anything that is not an AppError becomes a retryable ProviderUnavailable, logged at error. */
export async function callProvider<T>(
  def: Pick<BillingProviderDefinition, 'id'>,
  log: Logger,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AppError) throw error;
    log.error('billing.provider_unclassified', {
      code: 'BILLING_PROVIDER_UNCLASSIFIED',
      provider: def.id,
      name: error instanceof Error ? error.name : typeof error,
    });
    throw new ProviderUnavailable('The billing provider call failed.', 'unclassified');
  }
}
