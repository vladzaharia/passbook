import type { AssistantBudget } from '@/shared/contracts/assistant.ts';
import { formatCalendarDate } from '@/web/lib/format.ts';

export const ALERTS = [
  { at: 50, action: 'Notify platform admins' },
  { at: 80, action: 'Notify platform admins' },
  { at: 100, action: 'Pause the assistant' },
] as const;

export type AssistantState = 'on' | 'off' | 'paused';

export const assistantState = (b: AssistantBudget): AssistantState =>
  b.killed ? 'off' : b.paused ? 'paused' : 'on';

/** Percent of the cap spent, 0-100; a zero cap reads as full. */
export const spentPercent = (b: AssistantBudget) =>
  b.budgetUsd > 0 ? Math.min(100, (b.spentUsd * 100) / b.budgetUsd) : 100;

/** "November" from a platform month (`YYYY-MM`). */
export const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(
    Date.parse(`${month}-01T12:00:00Z`),
  );

/** The first of the next platform month, as a calendar date ("Dec 1, 2026"). */
export function resetDate(month: string): string {
  const [y = 1970, m = 1] = month.split('-').map(Number);
  return formatCalendarDate(
    m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`,
  );
}
