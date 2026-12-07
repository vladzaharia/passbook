import {
  Building2,
  Code2,
  Compass,
  DoorOpen,
  FileText,
  Handshake,
  Layers,
  type LucideIcon,
  MessageSquare,
  Plug,
  Printer,
  ScanLine,
  Ticket,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  passes: Ticket,
  templates: Layers,
  print: Printer,
  'scan-screen': ScanLine,
  door: DoorOpen,
  lobby: Handshake,
  messages: MessageSquare,
  connections: Plug,
  org: Building2,
  api: Code2,
  platform: FileText,
};

/** The icon of a path's `art` key; the compass for one not drawn yet. */
export const pathIcon = (art: string): LucideIcon => ICONS[art] ?? Compass;
