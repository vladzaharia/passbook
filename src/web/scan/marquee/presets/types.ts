import type { ReactNode } from 'react';
import type { LayerContent } from '../content.ts';

/** One preset: a layer class, whether it carries the brand header, and the body it draws for every slot. */
export interface PresetDef {
  cls: string;
  header: boolean;
  Body: (props: { c: LayerContent }) => ReactNode;
}
