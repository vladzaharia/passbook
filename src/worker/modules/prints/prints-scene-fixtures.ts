import { env } from 'cloudflare:test';
import { vi } from 'vitest';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { REAL_PRINT_CODE, SAMPLE_QUAD } from './pdf-render-fixtures.ts';
import type { renderSpecPdf } from './pdf-spec.ts';

export const NAME = 'fixture-signature';
export const paper = (extra: Partial<PaperDesign> = {}): PaperDesign => ({
  size: 'cr80',
  barcode: 'qr',
  fields: [],
  holder: true,
  ink: 'colour',
  fold: true,
  buddy: false,
  derived: false,
  design: NAME,
  ...extra,
});
export const content = (title: string): PaperContent =>
  ({
    brand: 'Harbour',
    ink: 'colour',
    colors: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' },
    bound: { 'role:title': title, 'role:terms': 'Valid for one entry.' },
  }) as unknown as PaperContent;
export { REAL_PRINT_CODE } from './pdf-render-fixtures.ts';
export const pass = {
  id: 'p1',
  orgId: 'o1',
  scanCodeDigest: 'SCAN-9F3K-77Q',
  serial: 'SER-1',
  authToken: 'a',
  downloadToken: 'd',
  webServiceUrl: 'https://x.test/w',
} as unknown as Pass;
export const sheet = (title: string, over: Partial<Parameters<typeof renderSpecPdf>[3]> = {}) => ({
  design: paper(),
  content: content(title),
  code: REAL_PRINT_CODE,
  quad: SAMPLE_QUAD,
  mark: 'none' as const,
  mode: 'live' as const,
  images: {},
  secrets: { scanCode: pass.scanCodeDigest, barcodeMessages: [] },
  ...over,
});
export const stub = () => {
  const warn = vi.fn();
  const error = vi.fn();
  return { ctx: { log: { warn, error } } as unknown as ServiceContext, warn, error };
};
export const opts = {
  assets: env.ASSETS,
  zone: 'Pacific/Auckland',
  face: 'all' as const,
  turn: 0 as const,
};
