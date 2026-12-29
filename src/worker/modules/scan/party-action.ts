import { scanOf } from '../../../shared/scan-defaults.ts';
import type { ScanActor } from './actor.ts';
import { profileDeviceOf } from './profile-scanner.ts';
import type { Found } from './resolve.ts';

export function partyDevice(actor: ScanActor) {
  const event = actor.event ?? (actor.events?.length === 1 ? actor.events[0]?.event : null);
  return (
    actor.mode === 'test' &&
    event?.unitAdmission &&
    actor.staff &&
    !actor.entryTemplateIds?.length &&
    ['desk', 'manager'].includes(actor.role ?? '') &&
    actor.settings.direction !== 'out' &&
    profileDeviceOf(actor)
  );
}

/** A party asks for an admission. Both releases must agree on one unambiguous action. */
export function partyAction(found: Found) {
  const [action, other] = found.scan.actions.filter((item) => item.kind === 'check_in');
  if (!action || other) return;
  for (const template of [found.template, found.activePolicy]) {
    const actions = scanOf(template.manifest).actions;
    if (
      actions.some(
        (item) =>
          (item.kind === 'check_in' && item.id !== action.id) ||
          (item.id === 'check_in' && item.kind !== 'check_in'),
      )
    )
      return;
  }
  return action;
}
