import {
  CalendarCheck,
  CreditCard,
  type LucideIcon,
  Repeat,
  Send,
  ShoppingBag,
  ShoppingCart,
  Ticket,
  Users,
  Webhook,
} from 'lucide-react';
import type { z } from 'zod';
import type {
  ConnectorCategory,
  ConnectorInfoSchema,
  RecipeId,
} from '@/shared/contracts/connections.ts';
import { connectorIcon } from '../../lib/connector-icons.ts';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** The tiles' groups: the server's categories, and the one PassBook adds for sending out. */
export type TileCategory = ConnectorCategory | 'outbound';

/** The tile that sets up an endpoint PassBook posts to; it is not a stored connection. */
export const OUTBOUND = 'outbound';

export const GROUPS: readonly { id: TileCategory; label: string }[] = [
  { id: 'files', label: 'Files and sheets' },
  { id: 'apis', label: 'APIs' },
  { id: 'commerce', label: 'Commerce' },
  { id: 'bookings', label: 'Bookings and tickets' },
  { id: 'outbound', label: 'Send from PassBook' },
  { id: 'try', label: 'Try it' },
];

export interface ConnectorTile {
  /** The recipe id for a sender, else the connector type. */
  key: string;
  type: string;
  /** Set on a sender tile: the webhook connector with this recipe fixed. */
  recipe?: RecipeId;
  label: string;
  line: string;
  category: TileCategory;
  icon: LucideIcon;
  /** Search terms beyond the label and group. */
  keywords: string;
  /** One badge per declared capability, in the picker's fixed order. */
  badges: CapabilityBadge[];
  /** The plan does not include it: picking it opens `Included from {plan}`. */
  locked?: boolean;
}

export type CapabilityBadge =
  | 'List'
  | 'Fetch'
  | 'Delta'
  | 'Upload'
  | 'Webhook'
  | 'Managed webhook'
  | 'Two-way'
  | 'Outbound'
  | 'OAuth';

/** The declared capabilities as badges: a declaration, never a guess. */
export function capabilityBadges(caps: Connector['capabilities']): CapabilityBadge[] {
  const out: CapabilityBadge[] = [];
  if (caps.read?.list) out.push('List');
  if (caps.read?.fetch) out.push('Fetch');
  if (caps.read?.delta) out.push('Delta');
  if (caps.read?.upload || caps.upload) out.push('Upload');
  if (caps.inbound?.webhook === 'manual') out.push('Webhook');
  if (caps.inbound?.webhook === 'managed') out.push('Managed webhook');
  const writes = Object.values(caps.write?.objects ?? {}).some((ops) => ops.length > 0);
  if (writes && (caps.read?.list || caps.read?.fetch || caps.read?.delta)) out.push('Two-way');
  if ((caps.outbound?.events ?? []).length > 0) out.push('Outbound');
  if (caps.auth === 'oauth2') out.push('OAuth');
  return out;
}

export const categoryLabel = (id: TileCategory): string =>
  GROUPS.find((g) => g.id === id)?.label ?? '';

/** Senders (recipes); the connectors' own glyphs come from `connectorIcon`. */
const ICON: Record<string, LucideIcon> = {
  'shopify-orders': ShoppingBag,
  'shopify-customers': Users,
  'stripe-subscriptions': Repeat,
  'stripe-payments': CreditCard,
  'woocommerce-orders': ShoppingCart,
  'calcom-bookings': CalendarCheck,
  'tickettailor-tickets': Ticket,
};

/** The glyph of a sender, from its tile. */
export const senderIcon = (id: string): LucideIcon => ICON[id] ?? Webhook;

const KEYWORDS: Record<string, string> = {
  'file-upload': 'excel xlsx csv json ndjson spreadsheet',
  'csv-url': 'csv sheets google spreadsheet link',
  'http-json': 'api rest json http',
  'webhook-push': 'webhook push http',
  demo: 'sample fake test try',
};

/** The tile a connection's connector and sender pick: a sender's id, else the type. */
export const tileKey = (type: string | undefined, recipe: string | undefined): string =>
  (recipe && recipe !== 'custom' ? recipe : type) ?? '';

/** One tile per connector and per sender the plan allows, grouped and ordered. */
export function buildTiles(connectors: readonly Connector[]): ConnectorTile[] {
  const out: (ConnectorTile & { order: number })[] = [];
  // A vendor's own connector (Shopify) lists the recipes Custom webhook lists: the guided sender
  // tiles cover them, so the vendor connector adds no second row for the same events.
  const generic = connectors.find((c) => c.type === 'webhook-push');
  const guided = new Set(
    generic?.entitled === false
      ? []
      : (generic?.recipes.filter((r) => r.entitled !== false).map((r) => r.id) ?? []),
  );
  for (const c of connectors) {
    if (
      c.type !== 'webhook-push' &&
      c.recipes.length > 0 &&
      c.recipes.every((r) => guided.has(r.id))
    )
      continue;
    if (c.entitled !== false || c.recipes.length === 0) {
      out.push({
        key: c.type,
        type: c.type,
        label: c.displayName,
        line: c.description,
        category: c.category,
        order: c.order,
        icon: ICON[c.type] ?? connectorIcon(c.type),
        keywords: KEYWORDS[c.type] ?? '',
        badges: capabilityBadges(c.capabilities),
        ...(c.entitled === false ? { locked: true } : {}),
      });
    }
    c.recipes.forEach((r, i) => {
      if (r.entitled === false) return;
      out.push({
        key: r.id,
        type: c.type,
        recipe: r.id,
        label: r.label,
        line: 'Webhook',
        category: r.category,
        order: 100 + i,
        icon: senderIcon(r.id),
        keywords: `webhook ${r.id.replace(/-/g, ' ')}`,
        badges: ['Webhook'],
      });
    });
  }
  out.push({
    key: OUTBOUND,
    type: OUTBOUND,
    label: 'Send to your server',
    line: 'Webhook out',
    category: 'outbound',
    order: 0,
    icon: Send,
    keywords: 'webhook endpoint outbound send events server notify',
    badges: ['Outbound'],
  });
  const rank = (t: ConnectorTile) => GROUPS.findIndex((g) => g.id === t.category);
  return out.sort((a, b) => rank(a) - rank(b) || a.order - b.order).map(({ order: _, ...t }) => t);
}

/** Every word must match the label, group, fact line or keywords. */
export function matchTiles(tiles: readonly ConnectorTile[], query: string): ConnectorTile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...tiles];
  return tiles.filter((t) => {
    const hay =
      `${t.label} ${categoryLabel(t.category)} ${t.line} ${t.keywords} ${t.badges.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
