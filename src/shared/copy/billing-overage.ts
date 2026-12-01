import { formatMinor } from '../catalog/format.ts';

/** Words of the overage alert mail and the plan notice. */
export const OVERAGE_COPY = {
  alertSubject: (org: string, percent: number) =>
    percent >= 100
      ? `${org} reached its overage cap`
      : `${org} is at ${percent}% of its overage cap`,
  alertTitle: (percent: number) =>
    percent >= 100 ? 'Overage cap reached' : `${percent}% of the cap`,
  alertBody: (extrasMinor: number, capMinor: number, percent: number) =>
    percent >= 100
      ? `Extras this month reached ${formatMinor(capMinor)}. New passes are paused until you raise the cap or the month ends. Passes already issued keep working.`
      : `Extras this month are ${formatMinor(extrasMinor)} of the ${formatMinor(capMinor)} cap. At the cap new passes pause.`,
  alertAction: 'Review the cap',
  noticeAt: (percent: number, capMinor: number) =>
    `${percent}% of the ${formatMinor(capMinor)} overage cap used.`,
  noticePaused: 'Overage cap reached. New passes are paused.',
  noticeAction: 'Raise the cap',
} as const;
