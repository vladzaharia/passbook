/** Why Create is off, or undefined when it is ready. */
export function notReadyReason(input: {
  sessionReady: boolean;
  grantsReady: boolean;
  orgId: string | undefined;
  canReadTemplates: boolean;
  ready: boolean;
}) {
  if (input.ready) return undefined;
  if (!input.sessionReady || !input.grantsReady)
    return 'Wait until your account and organization permissions are confirmed.';
  if (!input.orgId)
    return 'Choose an organization where you can issue passes, then review the pass before creating.';
  if (!input.canReadTemplates)
    return 'You need permission to view templates for this organization.';
  return 'The active release, mode, or version may have changed or is unavailable. Return to a previous step and review the current release before creating.';
}
