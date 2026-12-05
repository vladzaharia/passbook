import type { FormKind, FormsData } from '../../../pass-forms/index.ts';

/** One accepted template and the forms its pass takes at the door. */
export interface AcceptedPass {
  id: string;
  name: string;
  forms: FormKind[];
  data: FormsData;
}

/** The template of the open record, as far as the scan or the card says. */
export interface CurrentTemplate {
  id?: string | undefined;
  name: string;
}

/** The stack's own id for the open record's template: by id, then by name; null when it is not accepted here. */
export function matchCurrent(
  passes: readonly AcceptedPass[],
  current: CurrentTemplate | null,
): string | null {
  if (!current) return null;
  const byId = current.id ? passes.find((p) => p.id === current.id) : undefined;
  const hit =
    byId ?? passes.find((p) => p.name.trim().toLowerCase() === current.name.trim().toLowerCase());
  return hit?.id ?? null;
}

/** The record's template first ("This pass"), the rest in the order the org lists them. */
export function orderStack(passes: readonly AcceptedPass[], thisId: string | null): AcceptedPass[] {
  const lead = passes.filter((p) => p.id === thisId);
  return [...lead, ...passes.filter((p) => p.id !== thisId)];
}

/** One step through the stack, wrapping at both ends. */
export function stepIndex(i: number, n: number, by: 1 | -1): number {
  return n === 0 ? 0 : (i + by + n) % n;
}

/** Keep the form the staff member was on when the next pass has it; otherwise its first. */
export function keepForm(pass: AcceptedPass | undefined, kind: FormKind): FormKind {
  return pass?.forms.includes(kind) ? kind : (pass?.forms[0] ?? 'wallet');
}
