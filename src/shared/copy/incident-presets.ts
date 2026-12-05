import type { z } from 'zod';
import type { IncidentComponentSchema, IncidentImpactSchema } from '../contracts/status.ts';

type Preset = {
  id: string;
  label: string;
  component: z.infer<typeof IncidentComponentSchema> | null;
  impact: z.infer<typeof IncidentImpactSchema>;
  title: string;
  /** The first update. */
  note: string;
};

/** Starting points for a new incident. Each fills the title, component, impact and first update. */
export const INCIDENT_PRESETS: readonly Preset[] = [
  {
    id: 'apple-push',
    label: 'Wallet pass updates delayed',
    component: 'apple_push',
    impact: 'degraded',
    title: 'Wallet pass updates delayed',
    note: 'Updates to Apple Wallet passes are reaching devices late. We are investigating.',
  },
  {
    id: 'google',
    label: 'Google Wallet updates delayed',
    component: 'google',
    impact: 'degraded',
    title: 'Google Wallet updates delayed',
    note: 'Updates to Google Wallet passes are arriving late. We are investigating.',
  },
  {
    id: 'samsung',
    label: 'Samsung Wallet updates delayed',
    component: 'samsung',
    impact: 'degraded',
    title: 'Samsung Wallet updates delayed',
    note: 'Updates to Samsung Wallet passes are arriving late. We are investigating.',
  },
  {
    id: 'email',
    label: 'Email delays',
    component: 'email',
    impact: 'degraded',
    title: 'Email delivery delayed',
    note: 'Emails are queued and arriving late. We are investigating.',
  },
  {
    id: 'webhooks',
    label: 'Webhooks delayed',
    component: 'webhooks',
    impact: 'degraded',
    title: 'Webhook deliveries delayed',
    note: 'Webhook deliveries are running behind. Events are kept and will be delivered.',
  },
  {
    id: 'scanning',
    label: 'Scanning degraded',
    component: 'scanning',
    impact: 'degraded',
    title: 'Scanner check-ins slow',
    note: 'Check-ins on some scanners are slow. We are investigating.',
  },
  {
    id: 'api',
    label: 'API outage',
    component: 'api',
    impact: 'outage',
    title: 'API requests failing',
    note: 'API requests are failing. We are investigating.',
  },
  {
    id: 'service',
    label: 'Service outage',
    component: null,
    impact: 'outage',
    title: 'PassBook is unavailable',
    note: 'PassBook is not responding. We are investigating.',
  },
  {
    id: 'notice',
    label: 'Plain notice',
    component: null,
    impact: 'notice',
    title: '',
    note: '',
  },
];
