import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVENT_MANIFEST, EVENT_PASS } from '../../../passkit/template/paper-fixtures.ts';
import type { PreviewSource } from '../../channel-previews/types.ts';
import LivePaper from './live-paper.tsx';

vi.mock('../../../generated/print-designs.ts', async (original) => {
  const real = await original<typeof import('../../../generated/print-designs.ts')>();
  const { SIGNATURE } = await import('../../../passkit/print/layout-fixtures.ts');
  const { drawable } = await import('../../../worker/modules/prints/prints-scene-design.ts');
  return { ...real, PRINT_DESIGNS: [drawable(SIGNATURE)] };
});
afterEach(cleanup);

const source = (paper: Record<string, unknown>): PreviewSource => ({
  passJson: EVENT_PASS as unknown as Record<string, unknown>,
  assetBaseUrl: 'https://wallet.test/assets/',
  assetNames: [],
  manifest: { ...EVENT_MANIFEST, paper } as unknown as Record<string, unknown>,
  assets: [],
  input: {},
  timeZone: 'America/Los_Angeles',
});

describe('the playground paper preview', () => {
  it('draws a spec design through the SVG pen', async () => {
    const { container } = render(
      <LivePaper
        source={source({ schema: 1, size: 'cr80', barcode: 'qr', design: 'fixture-signature' })}
      />,
    );
    await waitFor(() =>
      expect(container.querySelector('[data-scene] svg[data-face]')).not.toBeNull(),
    );
    expect(container.querySelector('[data-scene] svg')?.getAttribute('viewBox')).toMatch(/^0 0 /);
  });

  it('keeps the ticket for a paper block with no design', async () => {
    const { container } = render(
      <LivePaper source={source({ schema: 1, size: 'cr80', barcode: 'qr' })} />,
    );
    await waitFor(() => expect(container.querySelector('.pg-paper')).not.toBeNull());
    expect(container.querySelector('[data-scene]')).toBeNull();
  });
});
