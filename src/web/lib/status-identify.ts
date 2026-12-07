import { CircleCheck, CircleDashed } from 'lucide-react';

/** Look up: what a look up found. */
export const IDENTIFY_STATUS = {
  identify_found: { label: 'Found', tone: 'info', icon: CircleCheck },
  identify_none: { label: 'No match', tone: 'neutral', icon: CircleDashed },
} as const;
