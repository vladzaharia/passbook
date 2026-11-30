import { describe, expect, it } from 'vitest';
import { PRINT_ART_SLOTS } from '../../../passkit/template/paper-assets.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { previewImage } from './preview.ts';

describe('join preview images', () => {
  it('never serve print art', async () => {
    for (const slot of PRINT_ART_SLOTS)
      await expect(
        previewImage({} as ServiceContext, {} as never, {} as never, `${slot}.png`),
      ).rejects.toMatchObject({ code: 'ASSET_NOT_FOUND' });
  });
});
