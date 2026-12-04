// Renders one print design from the product's own sample and worst-case content, so a design author
// never writes a throwaway render script whose sample data drifts. Per size, face, content and ink it
// writes an SVG (fonts embedded) and a 300 dpi PNG, a contact sheet, and a table of the door code's
// decode, module size, quiet zone and what fitting did. Exit 1 on a decode FAIL, a clipped box or a code drawn on another ground than declared.
//   npx tsx tools/render-print-design.ts --design swiss --out <dir>      (or `node` on Node 22.18+)
// Needs Playwright's Chromium.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { runnerImport } from 'vite';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { buildPrintDesigns } from './gen-print-designs.ts';
import { decodePng } from './lib/png.ts';
import {
  combos,
  exitCode,
  formatTable,
  type PageReport,
  parseArgs,
  photoRef,
  reportRows,
} from './lib/render-print-design.ts';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
type Engine = typeof import('./lib/render-print-engine.ts');

const args = parseArgs(process.argv.slice(2));
if (readFileSync(resolve(root, 'src/generated/print-designs.ts'), 'utf8') !== buildPrintDesigns()) {
  console.error(
    'src/generated/print-designs.ts is stale against the design JSON. Run `npm run gen` and render again.',
  );
  process.exit(1);
}
const engine = (
  await runnerImport<Engine>(resolve(root, 'tools/lib/render-print-engine.ts'), {
    configFile: false,
    root,
    logLevel: 'error',
    resolve: { alias: { '@': resolve(root, 'src') } },
  })
).module;

const design = engine.findDesign(args.design);
const list = combos(args, engine.designFaces(design));
if (list.length === 0) throw new Error('nothing to render for those arguments');

/** The @font-face rules of the faces a page uses, with the font files inlined. */
const fontCss = (faces: Set<string>): string => {
  const rules = engine.PRINT_FONT_CSS.split('@font-face').slice(1);
  const kerning = '.pb-print-text{font-kerning:none}';
  return rules
    .map((r) => r.replace(kerning, ''))
    .filter((r) => [...faces].some((f) => r.includes(`/fonts/pdf/${f}.ttf`)))
    .map((r) => {
      const file = /\/fonts\/pdf\/([^"]+\.ttf)/.exec(r)?.[1] ?? '';
      const b64 = readFileSync(resolve(root, 'public/fonts/pdf', file)).toString('base64');
      return `@font-face${r.replace(/url\("[^"]+"\)/, `url("data:font/ttf;base64,${b64}")`)}`;
    })
    .concat(kerning)
    .join('');
};

const out = resolve(args.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await prepareZXingModule({
  overrides: {
    wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))
      .buffer as ArrayBuffer,
  },
  fireImmediately: true,
});

const photo = args.photo ? photoRef(args.photo, readFileSync(resolve(args.photo))) : undefined;
const scenes = new Map<string, ReturnType<typeof engine.sceneFor>>();
const reports: PageReport[] = [];
const cells: { name: string; png: Buffer }[] = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const c of list) {
    const key = `${c.size}|${c.run}|${c.content}|${c.ink}`;
    let scene = scenes.get(key);
    if (!scene) {
      scene = engine.sceneFor(
        design,
        c,
        args.accent,
        { holder: args.holder, type: args.type },
        photo !== undefined,
      );
      scenes.set(key, scene);
    }
    const index = scene.pages.findIndex((p) => p.face === c.face);
    const p = scene.pages[index];
    if (!p) throw new Error(`${c.name}: the engine drew no ${c.face} page`);
    const svg = engine.pageSvg(
      scene,
      index,
      `${design.name} ${c.name}`,
      fontCss(engine.usedFaces(scene, index)),
      photo,
    );
    writeFileSync(resolve(out, `${c.name}.svg`), svg);
    // One CSS pixel per print dot, so a module of whole dots is whole pixels.
    const w = Math.round((p.wMm / 25.4) * 300);
    const h = Math.round((p.hMm / 25.4) * 300);
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(
      `<html><body style="margin:0;background:#fff">${svg.replace(/width="[^"]*mm" height="[^"]*mm"/, `width="${w}" height="${h}"`)}</body></html>`,
    );
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: h } });
    writeFileSync(resolve(out, `${c.name}.png`), png);
    cells.push({ name: c.name, png });
    const report = engine.measure(scene, index, c.name);
    report.declared = engine.declaredGround(design, c.size, c.face);
    if (report.hasCode) {
      const img = decodePng(png);
      const hits = await readBarcodes(
        {
          data: new Uint8ClampedArray(img.data),
          width: img.width,
          height: img.height,
          colorSpace: 'srgb',
        },
        { tryHarder: true, maxNumberOfSymbols: 1 },
      );
      const text = hits[0]?.text;
      report.decoded = text === engine.SAMPLE_CODE ? text : null;
    }
    reports.push(report);
  }
  const sheet = `<html><body style="margin:0;padding:24px;background:#e8e8e8;font:24px sans-serif"><div style="display:flex;flex-wrap:wrap;gap:24px">${cells
    .map(
      (c) =>
        `<figure style="margin:0"><img style="display:block;max-width:560px;max-height:560px" src="data:image/png;base64,${c.png.toString('base64')}"><figcaption>${c.name}</figcaption></figure>`,
    )
    .join('')}</div></body></html>`;
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.setContent(sheet);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  writeFileSync(resolve(out, 'contact-sheet.png'), await page.screenshot({ fullPage: true }));
} finally {
  await browser.close();
}

console.log(formatTable(reportRows(reports)));
process.exitCode = exitCode(reports);
