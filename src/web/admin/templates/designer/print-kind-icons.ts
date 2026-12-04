import {
  Columns2,
  Heading,
  Image,
  List,
  type LucideIcon,
  Minus,
  MoveVertical,
  QrCode,
  ScrollText,
  Stamp,
  StickyNote,
  Tag,
  Tags,
} from 'lucide-react';
import type { BlockKind } from '@/passkit/print/blocks/schema.ts';

export const KIND_ICON: Record<BlockKind, LucideIcon> = {
  heading: Heading,
  note: StickyNote,
  field: Tag,
  divider: Minus,
  list: List,
  columns: Columns2,
  chips: Tags,
  terms: ScrollText,
  spacer: MoveVertical,
  logo: Stamp,
  image: Image,
  code: QrCode,
};
