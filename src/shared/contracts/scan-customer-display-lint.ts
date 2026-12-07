import type { z } from 'zod';
import {
  type VerdictWordSlot,
  verdictLineIssue,
  verdictSetIssue,
  verdictWordIssue,
} from '../verdict-words.ts';

/** Lint the words of a slot record; the issue lands on the field that broke it. */
export function lintVerdictWords(
  words: Partial<Record<VerdictWordSlot, string | undefined>>,
  ctx: z.RefinementCtx,
  path: (string | number)[] = [],
) {
  const present: Partial<Record<VerdictWordSlot, string>> = {};
  for (const [name, word] of Object.entries(words) as [VerdictWordSlot, string | undefined][]) {
    if (word === undefined) continue;
    present[name] = word;
    const issue = verdictWordIssue(word, name);
    if (issue) ctx.addIssue({ code: 'custom', path: [...path, name], message: issue });
  }
  const across = verdictSetIssue(present);
  if (across) ctx.addIssue({ code: 'custom', path, message: across });
}
/** The org's own sub line is a verdict word too: same rules, wider cap. */
export function lintSubLines(
  slots:
    | { [name in 'in' | 'out' | 'value']?: { sub?: { kind: string; text?: string } } }
    | undefined,
  ctx: z.RefinementCtx,
  path: (string | number)[],
) {
  for (const name of ['in', 'out', 'value'] as const) {
    const sub = slots?.[name]?.sub;
    if (sub?.kind !== 'text' || sub.text === undefined) continue;
    const issue = verdictLineIssue(sub.text, name);
    if (issue)
      ctx.addIssue({ code: 'custom', path: [...path, name, 'sub', 'text'], message: issue });
  }
}
