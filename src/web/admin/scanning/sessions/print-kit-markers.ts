import {
  Building2,
  Dumbbell,
  FerrisWheel,
  type LucideIcon,
  Martini,
  Presentation,
  School,
  Store,
  Tent,
  Ticket,
  UserRoundPlus,
} from 'lucide-react';

/** The outline marker beside each use type (spec §7.1), by the preset's `marker` name. */
export const MARKER_ICON: Record<string, LucideIcon> = {
  dumbbell: Dumbbell,
  ticket: Ticket,
  tent: Tent,
  martini: Martini,
  presentation: Presentation,
  'ferris-wheel': FerrisWheel,
  'building-2': Building2,
  school: School,
  'user-round-plus': UserRoundPlus,
  store: Store,
};
