import { IDS } from './example-world.ts';

/** One Look up record. `usedScanId` is the check-in it led to, so it must not repeat the record's own id. */
export const IDENTIFY_SEEDS: Record<string, unknown> = {
  'scans.getScansIdentifiesById response': {
    id: IDS.scan as string,
    at: 1_795_570_500_000,
    kind: 'identify',
    outcome: 'identified',
    reason: null,
    via: 'scan',
    method: 'camera',
    passId: IDS.pass as string,
    templateId: IDS.template as string,
    scannerId: IDS.scanner as string,
    scannerName: 'Front desk',
    usedScanId: '0193a1b2-7c00-7000-8000-000000000044',
    passTitle: 'Day pass',
    templateName: 'Day pass',
    staffId: IDS.staff as string,
    staffName: 'Sam Rivera',
    apiKeyId: null,
    helpRequestId: null,
  },
};
