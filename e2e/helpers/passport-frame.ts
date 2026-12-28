import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

/** Synthetic TD3 lines, rendered using the test-only OCR-B font. */
export async function passportFrame(
  page: Page,
  issuer: 'USA' | 'CAN' | 'COD' | 'TON' = 'USA',
  nationality: typeof issuer | 'T0N' = issuer,
) {
  const font = (await readFile('test/support/ocr-b/fixture.ttf')).toString('base64');
  return page.evaluate(
    async ({ encoded, issuer, nationality }) => {
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const face = await new FontFace('TestOCRB', bytes).load();
      document.fonts.add(face);
      const top = `P<${issuer}SAMPLE<EXAMPLE<<TEST<PERSON<ALPHA<BETA<`;
      const bottom = `X123456785${nationality}0002299F31010121234567891234566`;
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 180;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Missing test canvas');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'black';
      ctx.font = '25px TestOCRB';
      const x = Math.round((canvas.width - ctx.measureText(top).width) / 2);
      ctx.fillText(top, x, 78);
      ctx.fillText(bottom, x, 115);
      document.fonts.delete(face);
      return canvas.toDataURL();
    },
    { encoded: font, issuer, nationality },
  );
}
