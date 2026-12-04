import type { MyPass } from './pass-view.ts';

export function passFixture(over: Partial<MyPass> = {}): MyPass {
  return {
    id: 'p1',
    title: 'Gym membership',
    subtitle: null,
    templateName: 'Membership',
    orgName: 'Henrys',
    orgId: 'o1',
    brand: null,
    status: 'active',
    presentationEligible: true,
    mode: 'live',
    modifiedAt: 1_700_000_000_000,
    voidedAt: null,
    removedAt: null,
    removalMessage: null,
    lastRefreshedAt: null,
    refreshRequestedAt: null,
    downloadUrl: '/p/abcdefghijklmnopqrst/pass.pkpass',
    pageUrl: '/p/abcdefghijklmnopqrst',
    walletOffers: [],
    walletIssuance: {},
    passJson: {
      organizationName: 'Henrys',
      description: 'Membership',
      generic: { primaryFields: [{ key: 'name', label: 'Member', value: 'Sam Smith' }] },
    },
    assetBaseUrl: '/p/abcdefghijklmnopqrst/assets',
    assetNames: ['icon.png'],
    tags: [],
    inWallet: false,
    readOnly: false,
    ...over,
  };
}
