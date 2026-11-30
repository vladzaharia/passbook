import { useEffect, useState } from 'react';
import { faceFamily, faceWeight, PRINT_FACES, PRINT_FONT_CSS } from './scene-fonts.ts';

/**
 * Adopts the print `@font-face` rules (the app's CSP drops an inline `<style>`) and resolves
 * `ready` once `document.fonts.ready` does. `inline` is true where the browser cannot adopt a sheet.
 */
export function usePrintFonts(): { ready: boolean; inline: boolean } {
  const [ready, setReady] = useState(false);
  const [inline, setInline] = useState(false);
  useEffect(() => {
    let live = true;
    const done = () => {
      if (live) setReady(true);
    };
    let sheet: CSSStyleSheet | undefined;
    if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) {
      setInline(true);
    } else {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(PRINT_FONT_CSS);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    // Adopting a sheet starts no load until the next style recalc, and `fonts.ready` is already
    // resolved until then, so each face is asked for by name first.
    if (document.fonts?.load) {
      const loads = PRINT_FACES.map((f) =>
        document.fonts.load(`${faceWeight(f)} 1em "${faceFamily(f)}"`),
      );
      Promise.all(loads)
        .then(() => document.fonts.ready)
        .then(done, done);
    } else if (document.fonts?.ready) document.fonts.ready.then(done, done);
    else done();
    return () => {
      live = false;
      if (sheet)
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, []);
  return { ready, inline };
}
