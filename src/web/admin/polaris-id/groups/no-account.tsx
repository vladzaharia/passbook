import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';

/** A Polaris ID account with no PassBook user. The subject stays in the tooltip, never in the row text. */
export function NoAccount({ subject }: { subject: string }) {
  return <span title={subject}>{C.noAccount}</span>;
}
