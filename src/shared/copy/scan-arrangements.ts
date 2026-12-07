import { ARRANGEMENT_IDS, type ArrangementId } from '../contracts/scan-settings-presets.ts';

/** Arrangement ids the gallery names (`ARRANGEMENT_IDS`). Ids never change; natives read them. */
export const ARRANGEMENT_LABEL_IDS = ARRANGEMENT_IDS;
export type ArrangementLabelId = ArrangementId;

/** Gallery names by stored id: main, cover and plug-in screen, by use. */
export const ARRANGEMENT_LABELS: Readonly<Record<ArrangementLabelId, string>> = {
  auto: 'Automatic',
  split: 'Scan and look up',
  'operator-customer': 'Desk, guest on cover',
  'scanner-customer': 'Door, guest on cover',
  inside: 'Inner screen only',
  outside: 'Cover screen only',
  'main-external': 'Plug-in guest screen',
  'operator-external': 'Desk with plug-in guest screen',
  'scanner-external': 'Door with plug-in guest screen',
};

/** A label for any stored id; an id this build does not know reads as a neutral name. */
export const arrangementLabel = (id: string): string =>
  (ARRANGEMENT_LABELS as Readonly<Record<string, string>>)[id] ?? 'Preset';
