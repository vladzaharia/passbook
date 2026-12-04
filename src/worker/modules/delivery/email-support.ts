import { platformSupportEmail } from '../../platform/support.ts';

/** The org's support; PassBook's own when the org has none. */
export function emailSupport(
  env: object,
  settings: { 'support.email'?: string | undefined; 'support.url'?: string | undefined },
  branding: { supportEmail?: string | null; supportUrl?: string | null },
) {
  const supportEmail = settings['support.email'] ?? branding.supportEmail;
  const supportUrl = settings['support.url'] ?? branding.supportUrl;
  return supportEmail || supportUrl
    ? { supportEmail, supportUrl }
    : { supportEmail: platformSupportEmail(env), supportUrl: null };
}
