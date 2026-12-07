import { Badge } from '../badge.tsx';
import { SETTINGS_COPY } from './copy.ts';
import { SOURCE_LABEL, type Source } from './types.ts';

const TONE = {
  default: 'neutral',
  preset: 'neutral',
  setup: 'neutral',
  org: 'info',
  session: 'info',
  device: 'accent',
  template: 'neutral',
  unknown: 'neutral',
} as const;

/** Where a value comes from. One chip per group, never colour alone: the word is always there. */
export function SourceChip({
  source,
  label,
  edited = false,
}: {
  source: Source;
  /** Replaces the source word: "Preset: Door". */
  label?: string;
  /** A stamped preset the person has changed since. */
  edited?: boolean;
}) {
  const text = label ?? SOURCE_LABEL[source];
  return (
    <Badge tone={TONE[source]} data-source={source}>
      {text}
      {edited ? ` · ${SETTINGS_COPY.edited}` : ''}
    </Badge>
  );
}
