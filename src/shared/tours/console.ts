import type { TourDefinition, TourStep } from './types.ts';

/** The first-run tour of the console, offered by the welcome dialog. */
export const tour: TourDefinition = {
  id: 'console',
  version: 1,
  title: 'Console',
  where: '',
  scope: 'org',
  offer: 'welcome',
  steps: [
    {
      target: 'scope-switcher',
      narrowTarget: 'nav-menu',
      kind: 'point',
      title: 'Your organization',
      body: 'Everything in the console belongs to it. Switch here.',
    },
    {
      target: 'nav-make',
      narrowTarget: 'nav-menu',
      kind: 'point',
      title: 'Make passes',
      body: 'A blueprint starts a design, a template holds it, passes go to people.',
    },
    {
      target: 'nav-reach',
      narrowTarget: 'nav-menu',
      kind: 'point',
      title: 'Reach and check',
      body: 'Message holders and scan passes at the door.',
    },
    {
      target: 'mode-switch',
      kind: 'point',
      title: 'Test first',
      body: 'Test passes and mail stay inside PassBook.',
    },
    {
      target: 'first-pass-tiles',
      kind: 'do',
      route: '',
      title: 'Start here',
      body: 'Pick a blueprint to make your first pass.',
    },
  ],
};

/** A sandbox has one mode, so it has no switch to show, and no reach to check (stops 1, 2 and 5). */
export const sandboxSkips: readonly string[] = ['mode-switch', 'nav-reach'];

/** Once the org has passes the First pass tiles are gone; the last stop points at the Tours button. */
export const fallbacks: Readonly<Record<string, TourStep>> = {
  'first-pass-tiles': {
    target: 'tours-button',
    narrowTarget: 'account-menu',
    kind: 'point',
    title: 'More tours',
    body: 'Each area has its own.',
  },
};
