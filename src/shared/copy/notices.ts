import type { z } from 'zod';
import type {
  IncidentComponentSchema,
  IncidentImpactSchema,
  IncidentStatusSchema,
} from '../contracts/status.ts';

/** Words for platform notices, shared by the console, the scanner and the public page. */
export const NOTICE_STATUS: Record<z.infer<typeof IncidentStatusSchema>, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

export const NOTICE_IMPACT: Record<z.infer<typeof IncidentImpactSchema>, string> = {
  notice: 'Notice',
  degraded: 'Degraded',
  outage: 'Outage',
};

export const NOTICE_COMPONENT: Record<z.infer<typeof IncidentComponentSchema>, string> = {
  api: 'API',
  apple_push: 'Apple push',
  email: 'Email',
  webhooks: 'Webhooks',
  google: 'Google Wallet',
  samsung: 'Samsung Wallet',
  scanning: 'Scanning',
};

export const NOTICE_AUDIENCE = { platform: 'Platform', org: 'Your org' } as const;

export const NOTICE_COPY = {
  title: 'Notices',
  empty: 'No notices',
  view: 'View',
  dismiss: 'Dismiss',
  close: 'Close',
  edited: 'Edited',
  showUpdates: 'Show updates',
  hideUpdates: 'Hide updates',
  updates: 'Updates',
} as const;

export const noticeUpdated = (time: string) => `Updated ${time}`;
export const noticeResolved = (time: string) => `Resolved ${time}`;
export const noticeMore = (n: number) => `+${n}`;

/** The console's Incidents page (platform admins). */
export const INCIDENT_COMPONENT_ALL = 'Whole service';
export const INCIDENT_AUDIENCE = {
  all: 'Everyone',
  orgs: (n: number) => (n === 1 ? '1 organization' : `${n} organizations`),
} as const;
export const INCIDENT_STATE = {
  open: 'Open',
  resolved: 'Resolved',
  withdrawn: 'Withdrawn',
} as const;
export const INCIDENT_SURFACE = {
  publicPage: 'Public status page',
  consoleBanner: 'Console banner',
  scanners: 'Scanners',
} as const;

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

/** The Incidents list and the Status page line. */
export const INCIDENT_PAGE = {
  title: 'Incidents',
  newIncident: 'New incident',
  open: 'Open',
  history: 'History',
  zone: 'Pacific time',
  search: 'Search incidents',
  loadMore: 'Load more',
  none: 'No incidents',
  clear: 'All clear',
  clearLine: 'No incidents open',
  firstTitle: 'No incidents yet',
  on: 'On',
  openCount: (n: number) => `${n} open`,
  statusLine: (n: number) => (n === 1 ? '1 incident open' : `${n} incidents open`),
  view: 'View incidents',
  updated: (time: string) => `Updated ${time}`,
  withdrawnBy: (who: string) => `Withdrawn by ${who}`,
} as const;

/** The New incident wizard. */
export const INCIDENT_WIZARD = {
  title: 'New incident',
  crumb: 'Incidents',
  open: 'Open incident',
  opened: 'Incident opened',
  blank: 'Start blank',
  blankLine: 'Empty incident',
  steps: {
    start: { title: 'Start from', heading: 'Start from' },
    incident: { title: 'Incident', heading: 'Incident details' },
    audience: { title: 'Audience', heading: 'Who sees it' },
    review: { title: 'Review', heading: 'Review' },
  },
  field: {
    title: 'Title',
    note: 'First update',
    component: 'Component',
    impact: 'Impact',
    status: 'Status',
    orgs: 'Organizations',
    search: 'Search organizations',
  },
  audienceTile: {
    all: 'Public page, all consoles',
    orgs: (n: number) => `${n} selected`,
  },
  error: {
    title: 'Add a title.',
    note: 'Add the first update.',
    orgs: 'Pick an organization.',
    tooMany: 'At most 50.',
  },
  hint: { incident: 'Add a title and update.', audience: 'Pick an organization.' },
  count: (n: number, max: number) => `${n} / ${max}`,
  noOrgs: 'No organizations',
  summary: {
    incident: (impact: string, component: string) => `${impact} • ${component}`,
  },
  review: {
    incident: 'Incident',
    update: 'First update',
    audience: 'Audience',
    surfaces: 'Where it will show',
    yes: 'Yes',
    no: 'No',
    line: (n: number) =>
      n === 0
        ? 'Opens now and shows on no surfaces.'
        : `Opens now and shows on ${n} surface${n === 1 ? '' : 's'}.`,
    why: {
      publicYes: 'Audience is everyone',
      publicNo: 'Audience is specific organizations',
      bannerAll: 'Shown to everyone',
      bannerOrgs: (n: number) => `Shown to ${n === 1 ? '1 organization' : `${n} organizations`}`,
      dismissible: 'Dismissible',
      pinned: 'Cannot be dismissed',
      scannersYes: (component: string) => `Component is ${component}`,
      scannersNo: 'Needs Scanning, or the whole service or API at Degraded or Outage',
    },
  },
  refused: {
    update: 'update',
    title: 'title',
    names: (where: string, name: string, only: string | null) =>
      `The ${where} names ${name}${only ? `, but only ${only} can see this incident` : ''}. Change the text or the audience.`,
    hint: 'Fix the update text',
  },
  preview: {
    label: 'Preview',
    banner: 'Console banner',
    page: 'Public status page',
    scanner: 'Scanner chip',
    notShown: 'Not shown',
    scanner_name: 'Scanner',
    online: 'Online',
    view: 'View',
  },
} as const;
