import type { PassJson } from '../../../../passkit/types.ts';
import { normalize } from '../../../../shared/pass-view/index.ts';
import type { FormKind, FormsData } from '../../../pass-forms/index.ts';
import type { AcceptedPass } from './accepted-model.ts';

const FALLBACK_COLOR = '#1e3c78';
const HOLDER = 'Robin Practice';
/** What the preview shows when the device lists no template: the one a practice run names. */
export const SAMPLE_TEMPLATE = { id: 'sample-day-pass', name: 'Day pass' } as const;

const rgb = (hex: string): string => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) return 'rgb(30, 60, 120)';
  const n = Number.parseInt(m[1], 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** A neutral pass in the org's colour: the same holder and fields on every template, only the name changes. */
export function previewPassJson(template: string, org: { name: string; color: string }): PassJson {
  return {
    formatVersion: 1,
    passTypeIdentifier: 'pass.preview.local',
    teamIdentifier: 'PREVIEW000',
    serialNumber: 'PREVIEW-1',
    organizationName: org.name,
    description: template,
    logoText: org.name,
    backgroundColor: rgb(org.color),
    foregroundColor: 'rgb(255, 255, 255)',
    labelColor: 'rgb(220, 226, 240)',
    barcodes: [
      {
        format: 'PKBarcodeFormatQR',
        message: 'PREVIEW',
        messageEncoding: 'iso-8859-1',
        altText: 'PREVIEW',
      },
    ],
    generic: {
      headerFields: [{ key: 'kind', label: 'Pass', value: template }],
      primaryFields: [{ key: 'name', label: 'Holder', value: HOLDER }],
      secondaryFields: [],
      auxiliaryFields: [],
      backFields: [],
    },
  } as PassJson;
}

/** The preview of one accepted template. Card and Paper need print data a scanner does not hold, so they are absent. */
export function previewPass(
  template: { id: string; name: string },
  org: { name: string; color?: string | null | undefined },
  now: Date,
  timeZone: string,
): AcceptedPass {
  const color = org.color ?? FALLBACK_COLOR;
  const passJson = previewPassJson(template.name, { name: org.name, color });
  const data: FormsData = {
    org: { name: org.name, color },
    template: template.name,
    holder: HOLDER,
    passJson,
    view: normalize(passJson, { assets: {}, now, timeZone }),
    now,
    timeZone,
  };
  // Card and Paper stay off until SK22's feed says which print designs a template has; guessing one would
  // show a design the org may not have.
  const forms: FormKind[] = ['wallet', 'email', 'page'];
  return { id: template.id, name: template.name, forms, data };
}
