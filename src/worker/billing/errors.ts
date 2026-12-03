import {
  ConflictError,
  NotFoundError,
  UnauthenticatedError,
  UnavailableError,
  UpstreamError,
} from '../platform/errors.ts';

/** Timeouts, 5xx and 429: the outbox retries with back-off. */
export class ProviderUnavailable extends UnavailableError {
  readonly causeKind?: string;
  constructor(
    message = 'The billing provider is unavailable. Try again later.',
    causeKind?: string,
  ) {
    super(message, 'BILLING_PROVIDER_UNAVAILABLE');
    if (causeKind) this.causeKind = causeKind;
  }
}

export type ProviderRejectReason = 'NO_PORTAL' | 'INVOICE_PAID' | 'CUSTOMER_GONE' | 'INVALID';

/** Permanent, and our input is wrong: the outbox row goes dead at once. */
export class ProviderRejected extends UpstreamError {
  override readonly reason: ProviderRejectReason;
  constructor(
    reason: ProviderRejectReason,
    message = 'The billing provider rejected the request.',
  ) {
    super(message, 'BILLING_PROVIDER_REJECTED');
    this.reason = reason;
  }
}

/** The remote state contradicts ours: dead at once, and a finding for the reconciler. */
export class ProviderConflict extends ConflictError {
  constructor(message = 'The billing provider holds a different record for this request.') {
    super(message, 'BILLING_PROVIDER_CONFLICT');
  }
}

export class WebhookSignatureInvalid extends UnauthenticatedError {
  constructor(message = 'The webhook signature is not valid.') {
    super(message, 'BILLING_WEBHOOK_SIGNATURE');
  }
}

export class BillingProviderNotFound extends NotFoundError {
  constructor(message = 'No such billing provider.') {
    super(message, 'BILLING_PROVIDER_NOT_FOUND');
  }
}
