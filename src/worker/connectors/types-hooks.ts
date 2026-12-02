/** A vendor webhook the connector registered for one connection. */
export interface ManagedHook {
  id: string;
  topic: string;
  /** Null when the vendor never expires it. */
  expiresAt: number | null;
}

/** What a vendor registration hands back. `signingSecret` is shown once by the vendor; the store keeps it as the webhook credential and nowhere else. */
export interface HookRegistration {
  hooks: ManagedHook[];
  signingSecret?: string;
}

/** Only for `inbound.webhook: 'managed'`: register and unregister are both required, renew is optional. */
export interface ConnectorHooks<Ctx> {
  registerWebhooks?(ctx: Ctx, url: string): Promise<HookRegistration>;
  renewWebhooks?(ctx: Ctx, hooks: readonly ManagedHook[]): Promise<HookRegistration>;
  unregisterWebhooks?(ctx: Ctx, hooks: readonly ManagedHook[]): Promise<void>;
}
