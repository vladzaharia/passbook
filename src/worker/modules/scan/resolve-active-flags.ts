import { HIDDEN_STOP_LABEL } from '../../../passkit/template/scan-display/privacy.ts';
import { visibleSource } from './card-semantics.ts';
import { cardPrivacy } from './dto-projection.ts';
import type { ScanActor } from './guard.ts';
import type { Found } from './resolve.ts';

/**
 * The flags that are on for this pass (SA 4.1); a stop flag holds the check-in until confirmed.
 * For a scanner, a flag whose source or label it may not read is left out, except a stop flag:
 * it still holds the door, so it shows as a generic one rather than as no reason at all.
 */
export function activeFlags(found: Found, actor?: ScanActor): { label: string; stop: boolean }[] {
  if (found.inactive) return [];
  const privacy = actor ? cardPrivacy(found, actor) : null;
  const flags: { label: string; stop: boolean }[] = [];
  for (const f of found.scan.flags ?? []) {
    const value = found.pass.personalization[f.input];
    const on = f.equals
      ? f.equals.includes(String(value))
      : value !== undefined && value !== null && value !== '' && value !== false && value !== 0;
    if (!on) continue;
    const hidden =
      actor &&
      privacy &&
      (!visibleSource(found, actor, f.input, privacy) || !privacy.safe(f.label));
    const label = hidden ? HIDDEN_STOP_LABEL : f.label;
    if (hidden && f.stop !== true) continue;
    if (!flags.some((flag) => flag.label === label && flag.stop === (f.stop === true)))
      flags.push({ label, stop: f.stop === true });
  }
  return flags;
}

/** The labels of the stop flags on the pass, as the staff member saw them when they confirmed. */
export function stopLabels(found: Found, actor: ScanActor): string[] {
  return activeFlags(found, actor)
    .filter((flag) => flag.stop)
    .map((flag) => flag.label);
}
