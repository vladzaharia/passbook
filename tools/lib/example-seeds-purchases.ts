import { IDS } from './example-world.ts';

const PURCHASE = {
  id: IDS.pass as string,
  addonId: 'extra-scanners',
  quantity: 1,
  status: 'active',
  renews: true,
  requiredBy: null,
  acceptedTotalMinor: 5800,
  startsAt: 1_796_112_000_000,
  startsOn: '2026-12-01',
  endsAt: null,
  endsOn: null,
};
const EVENT_PASS = {
  id: IDS.pass as string,
  orgId: IDS.org as string,
  size: 'M',
  status: 'pending',
  timeZone: 'America/Los_Angeles',
  onSaleFrom: '2026-12-01',
  templateIds: [IDS.template as string],
  doorDays: ['2026-12-12', '2026-12-13'],
  releasedDoorDays: [],
  feeMinor: 4900,
  acceptedTotalMinor: 4900,
  startsAt: null,
  endsAt: 1_797_000_000_000,
};

/** Add-on purchase and event pass answers: ids, kinds and sizes the sampler would fill with the bare field name. */
export const PURCHASE_SEEDS: Record<string, unknown> = {
  'billing.getOrgsByIdBillingAddons response': {
    orgId: IDS.org,
    planId: 'starter',
    includedIds: ['webhooks'],
    addons: [
      {
        id: 'extra-scanners',
        name: 'Extra scanners',
        kind: 'pack',
        iconKey: 'scanner',
        priceMinor: 1900,
        perUnit: false,
        needs: [],
        held: 1,
      },
    ],
    eventPassDefinition: 'event-pass',
  },
  'billing.postOrgsByIdBillingPurchasesPreview request': { addonId: 'extra-scanners', quantity: 1 },
  'billing.postOrgsByIdBillingPurchasesPreview response': {
    buys: [{ addonId: 'extra-scanners', quantity: 1, required: false }],
    lines: [
      {
        kind: 'addon',
        amountMinor: 1900,
        timing: 'advance',
        addonId: 'extra-scanners',
        quantity: 1,
      },
    ],
    totalMinor: 5800,
    deltaMinor: 1900,
    nudge: null,
    autoUpInstead: null,
  },
  'billing.postOrgsByIdBillingPurchases request': {
    addonId: 'extra-scanners',
    quantity: 1,
    acceptedTotalMinor: 5800,
  },
  'billing.postOrgsByIdBillingPurchases response': { purchases: [PURCHASE] },
  'billing.getOrgsByIdBillingPurchases response': { purchases: [PURCHASE] },
  'billing.deleteOrgsByIdBillingPurchasesByPid response': {
    purchases: [{ ...PURCHASE, endsAt: 1_798_790_400_000, endsOn: '2026-12-31' }],
  },
  'billing.postOrgsByIdBillingEventPasses request': {
    size: 'M',
    templateIds: [IDS.template],
    onSaleFrom: '2026-12-01',
    doorDays: ['2026-12-12', '2026-12-13'],
    acceptedTotalMinor: 4900,
  },
  'billing.postOrgsByIdBillingEventPasses response': EVENT_PASS,
  'billing.getOrgsByIdBillingEventPassesByPid response': EVENT_PASS,
  'billing.postPlatformOrgsByIdBillingEventPassesByPidStart response': {
    ...EVENT_PASS,
    status: 'active',
    startsAt: 1_796_112_000_000,
  },
};
