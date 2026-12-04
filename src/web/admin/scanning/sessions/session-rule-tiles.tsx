import {
  ArrowLeftRight,
  CalendarDays,
  ListChecks,
  ScanLine,
  Infinity as Unlimited,
} from 'lucide-react';
import type { CheckInPolicy } from '@/shared/contracts/check-in.ts';
import { ChoiceGroup } from '@/web/ui/index.ts';

type Rule = 'inherit' | NonNullable<CheckInPolicy['mode']>;

const SECTIONS = [
  {
    options: [
      { value: 'single', label: 'One scan', line: 'One entry per pass', icon: ScanLine },
      { value: 'daily', label: 'Once per day', line: 'Resets each day', icon: CalendarDays },
      { value: 'unlimited', label: 'Unlimited scans', line: 'Every scan admits', icon: Unlimited },
      {
        value: 'in_out',
        label: 'In and out',
        line: 'Scans alternate in and out',
        icon: ArrowLeftRight,
      },
      {
        value: 'inherit',
        label: 'Use the pass’s rules',
        line: 'Each pass decides',
        icon: ListChecks,
      },
    ],
  },
] as const;

/** The check-in type as tiles: what one pass may do at this session's doors. */
export function SessionRuleTiles({
  rules,
  onChange,
}: {
  rules: CheckInPolicy;
  onChange: (rules: CheckInPolicy) => void;
}) {
  return (
    <ChoiceGroup<Rule>
      label="Check-in rule"
      idPrefix="session-rule"
      layout="tiles"
      sections={SECTIONS}
      value={rules.mode ?? 'inherit'}
      onChange={(mode) => {
        const next = { ...rules };
        if (mode === 'inherit') delete next.mode;
        else next.mode = mode;
        onChange(next);
      }}
    />
  );
}
