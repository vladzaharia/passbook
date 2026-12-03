import {
  Braces,
  Cable,
  CalendarClock,
  CreditCard,
  FileSpreadsheet,
  FileUp,
  type LucideIcon,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  TicketCheck,
  Webhook,
  Zap,
} from 'lucide-react';

/** Connector glyphs; unknown connectors use the connection icon. */
export const CONNECTOR_ICON: Record<string, LucideIcon> = {
  demo: Sparkles,
  'http-json': Braces,
  'webhook-push': Webhook,
  'csv-url': FileSpreadsheet,
  'file-upload': FileUp,
  calcom: CalendarClock,
  stripe: CreditCard,
  shopify: ShoppingBag,
  tickettailor: TicketCheck,
  woocommerce: ShoppingCart,
  zapier: Zap,
};
export const connectorIcon = (id: string): LucideIcon => CONNECTOR_ICON[id] ?? Cable;
