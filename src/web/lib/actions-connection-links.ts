import {
  ArrowDownToLine,
  GitMerge,
  Link2,
  Link2Off,
  type LucideIcon,
  Pause,
  Plug,
  RotateCw,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Extra objects, conflicts, hooks and backfills of a connection. */
export const CONNECTION_LINK_ACTIONS = {
  'connection.link': a('Object linked to connection', Link2, 'success'),
  'connection.unlink': a('Object unlinked from connection', Link2Off, 'warning'),
  'connection.op_retry': a('Outbound operation retried', RotateCw, 'info'),
  'connection.conflict_resolve': a('Sync conflict resolved', GitMerge, 'info'),
  'connection.hooks.register': a('Upstream hook registered', Plug, 'success'),
  'connection.hooks.unregister': a('Upstream hook removed', Unplug, 'warning'),
  'connection.backfill': a('Connection backfill started', ArrowDownToLine, 'info'),
  'connection.outbound': a('Outbound sync changed', Send, 'info'),
  'zapier.hooks_disabled': a('Zapier hooks paused by plan', Pause, 'warning'),
  'webhook.endpoint_gone': a('Zapier hook removed by Zapier', Trash2, 'warning'),
};
