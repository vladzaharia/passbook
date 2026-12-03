import { z } from 'zod';

export const CONNECTION_TABS = [
  'health',
  'mapping',
  'config',
  'settings',
  'webhook',
  'file',
  'zaps',
  'links',
  'outbound',
  'conflicts',
] as const;

export const connectionDetailSearchSchema = z.object({
  tab: z.enum(CONNECTION_TABS).optional().catch(undefined),
  /** The vendor sign-in's result, set by the callback's redirect. */
  oauth: z.enum(['connected', 'failed', 'refused', 'expired']).optional().catch(undefined),
});
export type ConnectionDetailSearch = z.infer<typeof connectionDetailSearchSchema>;
