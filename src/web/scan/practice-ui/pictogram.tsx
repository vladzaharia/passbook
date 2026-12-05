import {
  Activity,
  CalendarClock,
  CalendarX,
  CircleHelp,
  CloudOff,
  Copy,
  Hash,
  IdCard,
  LogIn,
  LogOut,
  Pointer,
  RectangleEllipsis,
  RectangleHorizontal,
  ScanLine,
  Search,
  ShieldCheck,
  ShieldUser,
  Signpost,
  Siren,
  Smartphone,
  TicketX,
  Undo2,
  UserRoundSearch,
  UsersRound,
  WalletCards,
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';

type Glyph = ComponentType<SVGProps<SVGSVGElement> & { size?: number }>;

const LUCIDE: Record<string, Glyph> = {
  'scan-line': ScanLine,
  pointer: Pointer,
  search: Search,
  'user-round-search': UserRoundSearch,
  hash: Hash,
  'undo-2': Undo2,
  'log-in': LogIn,
  'log-out': LogOut,
  'users-round': UsersRound,
  'group-one-pass': UsersRound,
  signpost: Signpost,
  'calendar-x': CalendarX,
  'calendar-clock': CalendarClock,
  'scan-tilt': Smartphone,
  'shield-user': ShieldUser,
  'shield-check': ShieldCheck,
  'rectangle-ellipsis': RectangleEllipsis,
  screenshot: Copy,
  'cloud-off': CloudOff,
  voided: TicketX,
  'id-card-lanyard': IdCard,
  card: RectangleHorizontal,
  activity: Activity,
  siren: Siren,
  'wallet-cards': WalletCards,
};

/** The four verdict shapes (screen set): colour is never the only channel. */
const SHAPES: Record<string, { d: string; mark: string }> = {
  'verdict-in': { d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z', mark: 'm7.5 12 3 3 6-6' },
  'verdict-decide': { d: 'M12 2.5 22 20H2Z', mark: 'M12 9v5m0 3v.01' },
  'verdict-no': { d: 'M8 2h8l6 6v8l-6 6H8l-6-6V8Z', mark: 'm9 9 6 6m0-6-6 6' },
  'verdict-hold': {
    d: 'M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Z',
    mark: 'M10 8v8m4-8v8',
  },
};

/** One adapter for the training pictograms (spec §5): custom shapes for the verdicts, lucide for the rest. */
/** `outline` draws a verdict shape as a line icon: a filled shape means a verdict only (§5.1), so step instructions use it. */
export function Pictogram({
  name,
  size = 20,
  outline = false,
}: {
  name: string;
  size?: number;
  outline?: boolean;
}) {
  const shape = SHAPES[name];
  if (shape)
    return (
      <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} data-pictogram={name}>
        <path
          d={shape.d}
          fill={outline ? 'none' : 'currentColor'}
          stroke={outline ? 'currentColor' : undefined}
          strokeWidth={outline ? 2 : undefined}
          strokeLinejoin="round"
        />
        <path
          d={shape.mark}
          fill="none"
          stroke={outline ? 'currentColor' : 'var(--scan-coach-on, #0b1220)'}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  const Icon = LUCIDE[name] ?? CircleHelp;
  return <Icon aria-hidden size={size} data-pictogram={name} />;
}
