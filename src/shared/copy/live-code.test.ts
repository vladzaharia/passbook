import { describe, expect, it } from 'vitest';
import { LIVE_CODE_COPY } from './live-code.ts';

describe('LIVE_CODE_COPY', () => {
  it('uses the human number alone as the barcode alt text', () => {
    expect(LIVE_CODE_COPY.altText('4821 9037')).toBe('4821 9037');
    expect(LIVE_CODE_COPY.altText('4821 9037')).not.toContain(LIVE_CODE_COPY.name);
  });
});
