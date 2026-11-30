import type { Addon, PlanId } from './types.ts';

const at = (priceMinor: number, ...plans: PlanId[]): Addon['plans'] =>
  Object.fromEntries(plans.map((p) => [p, { priceMinor }]));

const door = (a: Pick<Addon, 'id' | 'name' | 'iconKey' | 'plans'> & Partial<Addon>): Addon => ({
  kind: 'feature',
  grants: [],
  includedFrom: null,
  requires: [],
  discountable: true,
  sellable: true,
  listed: true,
  perUnit: false,
  ...a,
});

/** Door and screen add-ons: each is offered on every paid plan below the plan that includes it (Appendix B). */
export const ADDONS_DOOR_V1: readonly Addon[] = [
  door({
    id: 'desk-approvals',
    name: 'Desk console and approvals',
    grants: [
      { key: 'scanning.desk', set: 1 },
      { key: 'scanning.approvals', set: 1 },
    ],
    includedFrom: 'standard',
    iconKey: 'desk-console',
    plans: at(2900, 'starter'),
  }),
  door({
    id: 'customer-screen',
    name: 'Customer-facing screen',
    grants: [{ key: 'scanning.display', set: 1 }],
    includedFrom: 'standard',
    iconKey: 'customer-facing-screen',
    plans: at(1900, 'starter'),
  }),
  door({
    id: 'self-check-in',
    name: 'Self check-in kiosk',
    grants: [{ key: 'scanning.selfCheckIn', set: 1 }],
    includedFrom: 'standard',
    iconKey: 'self-check-in-kiosk',
    plans: at(3900, 'starter'),
    sellable: false,
    listed: false,
  }),
  door({
    id: 'capacity-rules',
    name: 'Entry rules: capacity and auto tap-out',
    grants: [{ key: 'scanning.rules', set: 'capacity' }],
    includedFrom: 'business',
    iconKey: 'entry-rules-capacity-and-auto-tap-out',
    plans: at(1900, 'starter', 'standard'),
  }),
  door({
    id: 'staff-views',
    name: 'Design what staff see',
    grants: [{ key: 'scanning.displayCustom', set: 1 }],
    includedFrom: 'business',
    iconKey: 'design-what-staff-see-for-each-pass',
    plans: at(1900, 'starter', 'standard'),
  }),
  door({
    id: 'kiosk-walk-ins',
    name: 'Kiosk walk-ins and waivers',
    grants: [{ key: 'scanning.kioskWalkIn', set: 1 }],
    includedFrom: 'business',
    requires: ['scanning.selfCheckIn'],
    iconKey: 'kiosk-walk-ins-and-waivers',
    plans: at(2900, 'starter', 'standard'),
    sellable: false,
    listed: false,
  }),
];
