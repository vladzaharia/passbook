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
  openCount: (n: number, more = false) => `${n}${more ? '+' : ''} open`,
  statusLine: (n: number, more = false) =>
    n === 1 && !more ? '1 incident open' : `${n}${more ? '+' : ''} incidents open`,
  view: 'View incidents',
  updated: (time: string) => `Updated ${time}`,
  withdrawnBy: (who: string) => `Withdrawn by ${who}`,
  lastResolved: (time: string) => `Last incident resolved ${time}`,
  loadingOpen: 'Loading open incidents',
  openAria: 'Open incidents',
  historyCaption: 'Incident history',
  shownOn: 'Shown on',
  noSurfaces: 'None',
  any: 'All',
  organizations: 'Organizations',
  withdrawn: 'Withdrawn',
  lasted: (span: string) => `Lasted ${span}`,
  columns: {
    impact: 'Impact',
    incident: 'Incident',
    status: 'Status',
    component: 'Component',
    audience: 'Audience',
    updated: 'Updated',
  },
  filters: { state: 'State', impact: 'Impact', component: 'Component', audience: 'Audience' },
} as const;

/** One incident's page (platform admins). */
export const INCIDENT_DETAIL = {
  crumb: 'Incident',
  resolve: 'Resolve',
  editTitle: 'Edit title',
  updatesTitle: 'Updates',
  showAll: (n: number) => `Show all ${n} updates`,
  showFewer: 'Show fewer',
  surfacesTitle: 'Where it shows',
  factsTitle: 'Facts',
  yes: 'Yes',
  no: 'No',
  notShown: 'Not shown',
  loading: 'Loading incident',
  post: {
    title: 'Post update',
    status: 'Status',
    impact: 'Impact',
    text: 'Text',
    count: (n: number) => `${n} / 600`,
    updates: (n: number) => `${n} / 50 updates`,
    /** The aria-label of an update's Edit button. */
    editUpdate: (status: string) => `Edit ${status.toLowerCase()} update`,
    over: (n: number) =>
      `Text is ${n} ${n === 1 ? 'character' : 'characters'} over the limit. Shorten it.`,
    posted: 'Update posted',
  },
  resolveDialog: {
    title: 'Resolve incident',
    text: 'Closing text',
    submit: 'Resolve incident',
    warning: 'A resolved incident cannot be reopened.',
    prefill: 'Resolved.',
    done: 'Incident resolved',
  },
  titleDialog: { title: 'Edit title', field: 'Title', submit: 'Save', done: 'Title saved' },
  updateDialog: { title: 'Edit update', field: 'Text', submit: 'Save', done: 'Update saved' },
  edit: 'Edit',
  orgsDialog: {
    title: 'Edit organizations',
    submit: 'Save',
    done: 'Organizations saved',
    atLeastOne: 'Choose at least one organization.',
  },
  facts: {
    started: 'Started',
    duration: 'Duration so far',
    lasted: 'Duration',
    openedBy: 'Opened by',
    component: 'Component',
    audience: 'Audience',
    resolved: 'Resolved',
    titleUntil: 'Title editable until',
    withdrawn: 'Withdrawn',
  },
  withdraw: {
    title: 'Withdraw incident',
    line: 'Removes it from every surface. Cannot be undone.',
    button: 'Withdraw incident',
    confirmTitle: 'Withdraw incident?',
    confirmBody: (title: string) => `${title} comes off every surface. This cannot be undone.`,
    confirm: 'Withdraw',
    done: 'Incident withdrawn',
  },
  banner: {
    resolved: (time: string, titleOpen: boolean) =>
      `Resolved ${time}. Cannot be reopened.${titleOpen ? ' Title editable for 24 h.' : ''}`,
    withdrawn: (time: string) => `Withdrawn ${time}. Read only.`,
  },
  reason: {
    audienceAll: 'Audience is Everyone',
    historyAll: 'Listed in history. Audience is Everyone',
    audienceOrgs: (n: number) => `Audience is ${INCIDENT_AUDIENCE.orgs(n)}`,
    withdrawn: 'Withdrawn',
    resolved: 'Resolved',
    resolvedOld: 'Resolved over 14 days ago',
    shownAll: 'Shown to everyone',
    shownOrgs: (n: number) => `Shown to ${INCIDENT_AUDIENCE.orgs(n)}`,
    dismissible: 'Dismissible',
    pinned: 'Cannot be dismissed',
    scanning: (component: string) => `Component is ${component}`,
    scanningImpact: (component: string, impact: string) =>
      `Component is ${component} and impact is ${impact}`,
    /** From `SCANNER_NOTICE_RULE`: the components at any impact, the components at these impacts. */
    notScanning: (any: string, serious: string, impacts: string) =>
      `Needs ${any}, or ${serious} at ${impacts}`,
  },
  preview: { scanner: 'Scanner', online: 'Online', updatedWord: 'Updated' },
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
    orgsLabel: 'Specific organizations',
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
      bannerOrgs: (n: number) => `Shown to ${INCIDENT_AUDIENCE.orgs(n)}`,
      dismissible: 'Dismissible',
      pinned: 'Cannot be dismissed',
      scannersYes: (component: string) => `Component is ${component}`,
      /** From `SCANNER_NOTICE_RULE`: the components at any impact, the components at these impacts. */
      scannersNo: (any: string, serious: string, impacts: string) =>
        `Needs ${any}, or ${serious} at ${impacts}`,
    },
  },
  refused: {
    /** The hint under the step list, by the field the server refused. */
    hint: { title: 'Fix the title', note: 'Fix the update text' },
  },
  preview: {
    label: 'Preview',
    banner: 'Console banner',
    page: 'Public status page',
    scanner: 'Scanner chip',
  },
} as const;
