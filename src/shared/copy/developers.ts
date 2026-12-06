import { SURFACE_WORDS } from './surfaces.ts';

/** Words on the developer portal. Terse: labels, not paragraphs. */
export const DEV_COPY = {
  brand: SURFACE_WORDS.developers,
  nav: [
    { key: 'quickstart', label: 'Quickstart' },
    { key: 'guides', label: 'Guides' },
    { key: 'reference', label: 'Reference' },
    { key: 'playground', label: 'Playground' },
  ],
  /** The one link to the other space, in the bar (design §1.5). */
  companion: { label: 'Workbench', back: 'Back to Workbench' },
  /** The left tree, the crumbs and the pager. The tree's groups follow the bar. */
  frame: {
    docs: 'Docs',
    crumbs: 'Breadcrumb',
    pager: 'Previous and next',
    previous: 'Previous',
    next: 'Next',
    getStarted: 'Get started',
    allGuides: 'All guides',
    overview: 'Overview',
    protocols: 'Protocols',
    parameters: 'Parameters',
    workbench: 'Workbench',
    more: 'More',
  },
  /** Workbench's pages: the left tree, the sibling row on tool pages. */
  workbench: [
    { key: 'console', label: 'Console' },
    { key: 'webhooks', label: 'Webhooks' },
    { key: 'logs', label: 'Logs' },
    { key: 'keys', label: 'Keys' },
  ],
  signIn: 'Sign in',
  skip: 'Skip to content',
  menu: 'Menu',
  sheet: {
    sandbox: 'Sandbox',
    keys: 'Keys',
    spaces: 'Spaces',
    signIn: 'Sign in',
  },
  home: {
    eyebrow: 'REST · TypeScript · Python · Go · Webhooks',
    title: 'Wallet passes from your code,',
    titleFoil: 'live as you type.',
    lede: 'Create Apple, Google and Samsung passes, change them, hear back through webhooks. Your sandbox renders every pass as a test preview; nothing is issued.',
    start: 'Start the quickstart',
    reference: 'API reference',
    install: 'npm i @passbook/sdk',
    tiles: [
      {
        key: 'quickstart',
        title: 'Quickstart',
        foot: '5 min',
      },
      {
        key: 'playground',
        title: 'Playground',
        foot: '',
      },
      {
        key: 'reference',
        title: 'API reference',
        foot: '',
      },
    ],
    sandbox: 'Your sandbox',
    openWorkbench: 'Open Workbench',
    sandboxCreate: 'Create sandbox',
    sandboxClosed: 'Sandbox closed',
    guides: 'Guides',
    changelog: 'Changelog',
  },
  reference: {
    title: 'API reference',
    lede: 'One page per operation, grouped by resource. The last segment is the SDK method name, such as /passes/create.',
    consoleOnly: 'Console only',
    consoleOnlyLine: 'Signed-in console sessions only. An API key cannot call these.',
    returns: 'Returns',
    errors: 'Errors',
    errorsLine: 'Each operation lists the codes it can return. Branch on code, not on the message.',
    allCodes: (n: number) => `All ${n} codes`,
    body: 'Body',
    onThisPage: 'On this page',
    copy: 'Copy',
    copyAs: 'Copy as',
    examples: 'Examples',
    sdk: 'SDK',
    sdkSoon: 'SDK coming soon',
    request: 'Request',
    tryIt: 'Run in Workbench',
    seeInLogs: 'See in Logs',
  },
  console: {
    title: 'Console',
    line: 'A new key or secret in a response shows in full.',
    signIn: 'Sign in to try',
    placeholder: 'Pick an operation after you sign in.',
  },
  footer: {
    changelog: 'Changelog',
    whatsNew: "What's new",
    openapi: 'OpenAPI',
    llms: 'llms.txt',
    status: 'Status',
  },
  slots: {
    guides: {
      title: 'Guides',
      meta: 'PassBook API guides.',
    },
  },
  notFound: {
    title: 'Page not found',
    home: 'Home',
  },
  guides: {
    title: 'Guides',
    openConsole: 'Run in Workbench',
    copyForAi: 'Copy for AI',
    markdown: 'Markdown',
    operations: 'Operations',
  },
} as const;

export { DEV_GUIDE_STEPS, DEV_GUIDES, type DevGuideStep } from './developers-guides.ts';
