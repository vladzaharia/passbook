import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(
  ['../../**/*.ts', '!../../**/*.test.ts', '!../../**/*fixtures.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;

/**
 * Everything that reveals a pass's link token or hands out its file or a wallet save. A linked staff
 * badge pass keeps its link for the stepped-up admin resend (docs: BL10), so each site below either
 * goes through `passLinkToken`/`passLinks` (pass-links.ts), calls `guardLinkedOutlet`, or has a
 * stated reason. A new site fails here until it is read and listed.
 */
const PATTERNS = {
  'reveal of a pass token': [/(?:revealToken|unsealToken)\(\s*[\w.]+\s*,\s*'pass'/g, null],
  'current pass bytes': [/(?<![\w.])currentPassBytes\(/g, 'currentPassBytes'],
  'pass file response': [/(?<![\w.])serveCurrentPassFile\(/g, 'serveCurrentPassFile'],
  'wallet offer': [/(?<![\w.])issueWalletOffer\(/g, 'issueWalletOffer'],
  'packaged pass objects': [/(?<![\w.])packagePassObjects\(/g, 'packagePassObjects'],
  'wallet offer list': [/(?<![\w.])listWalletOffers\(/g, 'listWalletOffers'],
  'resend audience': [/passLink(?:Token|s)\([^)]*'resend'/g, null],
  'pass signing': [/(?<![\w.])signPass\(/g, 'signPass'],
} as const;

type Kind = keyof typeof PATTERNS;
const ALLOWED: Record<string, Partial<Record<Kind, [count: number, reason: string]>>> = {
  'passes/pass-links.ts': { 'reveal of a pass token': [1, 'the one function'] },
  'public/download-pass.ts': {
    'pass file response': [1, 'guard: spends the link use (POST)'],
  },
  'public/routes.ts': {
    'wallet offer list': [1, 'page of the link holder; the save route spends the use'],
  },
  'public/service.ts': {
    'reveal of a pass token': [1, 'image URLs of the token page a holder already holds'],
  },
  'public/handoff-routes.ts': {
    'reveal of a pass token': [1, 'redirects to /p/<token>; the pass page spends the link use'],
  },
  'delivery/email.ts': {
    'resend audience': [1, 'only when the mail intent is the stepped-up admin resend'],
    'wallet offer list': [1, 'offers are dropped when the token is withheld'],
  },
  'delivery/email-attachment.ts': {
    'current pass bytes': [1, 'guard: withhold before the attachment'],
  },
  'passes/package-objects.ts': {
    'current pass bytes': [1, 'callers guard: bundle member list'],
  },
  'me/bundle.ts': { 'current pass bytes': [1, 'eligible() leaves linked passes out'] },
  'sandbox/service.ts': { 'current pass bytes': [1, 'developer org test passes only'] },
  'prints/claims.ts': {
    'wallet offer list': [1, 'offerable is null for a linked pass'],
    'reveal of a pass token': [1, 'offerable is null for a linked pass'],
    'wallet offer': [1, 'guard: Google save of a claimed print'],
  },
  'prints/routes-claims.ts': {
    'pass file response': [1, 'guard: print claim refuses linked'],
  },
  'wallet-providers/offers.ts': {
    'reveal of a pass token': [1, 'the offer is issued after the route guard'],
  },
  'wallet-providers/routes-offers.ts': {
    'wallet offer': [1, 'guard: spends the link use'],
  },
  'bundles/public-routes.ts': { 'pass file response': [1, 'guard: member file'] },
  'bundles/public-service.ts': {
    'reveal of a pass token': [1, 'member image URLs; linked members are left out'],
    'packaged pass objects': [1, 'linked members are left out of the archive'],
  },
  'bundles/wallet-links.ts': {
    'wallet offer list': [1, 'guard: a linked member returns no providers'],
    'reveal of a pass token': [2, 'guard: linked members are left out'],
    'wallet offer': [1, 'guard: linked members are left out'],
  },
  'bundles/deliver.ts': { 'reveal of a pass token': [1, 'first member image only'] },
  'me/service.ts': {
    'wallet offer list': [1, 'only offers on the withheld token; none for a linked pass'],
  },
  'passes/pass-service-delivery.ts': {
    'resend audience': [1, 'rotate link: org admin with a fresh step-up'],
  },
  'apple/variant.ts': {
    'pass signing': [1, 'device variant for a registered device; not a link outlet'],
  },
  'workbench/device-pass-build.ts': {
    'pass signing': [1, 'guard: refuses a linked pass (Test mode, step-up)'],
  },
  'passes/builder.ts': {
    'pass signing': [1, 'builds stored bytes; served only by the outlets here'],
  },
  'passes/timed-variant.ts': {
    'pass signing': [1, 'builds stored bytes; served only by the outlets here'],
  },
};

describe('every outlet of a pass link or file is listed', () => {
  const found: Record<string, Partial<Record<Kind, number>>> = {};
  for (const [path, text] of Object.entries(sources)) {
    for (const [kind, [pattern, fn]] of Object.entries(PATTERNS) as [
      Kind,
      readonly [RegExp, string | null],
    ][]) {
      const defined = fn ? (text.match(new RegExp(`function\\s+${fn}\\(`, 'g'))?.length ?? 0) : 0;
      const n = (text.match(pattern)?.length ?? 0) - defined;
      if (n > 0) {
        const key = path
          .replace(/^\.\.\/\.\.\//, 'worker:')
          .replace(/^\.\.\//, '')
          .replace(/^\.\//, 'passes/');
        found[key] = { ...found[key], [kind]: n };
      }
    }
  }

  it('has no site that is not in the list', () => {
    const counts = Object.fromEntries(
      Object.entries(ALLOWED).map(([path, kinds]) => [
        path,
        Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v?.[0]])),
      ]),
    );
    expect(found).toEqual(counts);
  });

  it('gives every listed site a reason', () => {
    for (const kinds of Object.values(ALLOWED))
      for (const entry of Object.values(kinds)) expect(entry?.[1].length).toBeGreaterThan(8);
  });
});
