/**
 * Arrangement ids the gallery names: the live `PRESETS` keys and the two S2 adds as data rows
 * (`operator-external`, `scanner-external`). Ids never change; natives read them.
 */
export const ARRANGEMENT_LABEL_IDS = [
  'auto',
  'split',
  'operator-customer',
  'scanner-customer',
  'inside',
  'outside',
  'main-external',
  'operator-external',
  'scanner-external',
] as const;
export type ArrangementLabelId = (typeof ARRANGEMENT_LABEL_IDS)[number];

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
