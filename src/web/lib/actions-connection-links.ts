import { Link2, Link2Off, type LucideIcon, RotateCw, Send } from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Extra objects bound to a connection. */
export const CONNECTION_LINK_ACTIONS = {
  'connection.link': a('Object linked to connection', Link2, 'success'),
  'connection.unlink': a('Object unlinked from connection', Link2Off, 'warning'),
  'connection.op_retry': a('Outbound operation retried', RotateCw, 'info'),
  'connection.outbound': a('Outbound sync changed', Send, 'info'),
};
