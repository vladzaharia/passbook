import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePrintFonts } from './use-print-fonts.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'adoptedStyleSheets');
  Reflect.deleteProperty(document, 'fonts');
});

describe('usePrintFonts', () => {
  it('adopts the print faces and is ready once document.fonts.ready resolves', async () => {
    const replaceSync = vi.fn();
    vi.stubGlobal(
      'CSSStyleSheet',
      class {
        replaceSync = replaceSync;
      },
    );
    Object.defineProperty(document, 'adoptedStyleSheets', { value: [], writable: true });
    let resolve = () => {};
    Object.defineProperty(document, 'fonts', {
      value: {
        ready: new Promise<void>((r) => {
          resolve = r;
        }),
      },
      configurable: true,
    });
    const { result, unmount } = renderHook(() => usePrintFonts());
    expect(result.current).toEqual({ ready: false, inline: false });
    expect(replaceSync).toHaveBeenCalledWith(expect.stringContaining('@font-face'));
    resolve();
    await waitFor(() => expect(result.current.ready).toBe(true));
    unmount();
    expect(document.adoptedStyleSheets).toHaveLength(0);
  });

  it('asks for an inline style where a sheet cannot be adopted', () => {
    vi.stubGlobal('CSSStyleSheet', undefined);
    const { result } = renderHook(() => usePrintFonts());
    expect(result.current.inline).toBe(true);
  });
});
