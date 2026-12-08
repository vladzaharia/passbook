// Writes public/error-stills/<scene>-<light|dark>-<wide|mid|narrow>.png: each error scene's reduced-motion
// still (its rest pose, behind the card's place), for the stage before the scene loads, under reduced
// motion and when the scene's chunk fails. Part of `npm run gen`. Files are committed; a manifest holds
// a hash of assets/{scene-rig,error-scenes}/** and this file, and the browser only starts when that hash changes.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { SCENE_SLUGS } from '../src/web/ui/error-stage/scene-map.ts';

const root = resolve(import.meta.dirname, '..');
const src = join(root, 'assets/error-scenes');
const rigDir = join(root, 'assets/scene-rig');
const out = join(root, 'public/error-stills');
const SIZES = { wide: [1280, 800], mid: [820, 860], narrow: [390, 844] } as const;
const PAGE = { light: '#F6F8FF', dark: '#060912' } as const;
// This page has no CSP: a plain DOM writer stands in for ui/scene-rig/host.ts (same nodes, same styles).
const HOST = 'globalThis.ErrorStageHost={svg(el,m){el.innerHTML=m},css(el,c){el.style.cssText=c}};';

export function sourceHash(): string {
  const files = [
    join(rigDir, 'buddy-rig.js'),
    join(rigDir, 'props.js'),
    join(rigDir, 'scene-rig.css'),
    ...readdirSync(join(src, 'scenes')).map((f) => join(src, 'scenes', f)),
    import.meta.filename,
  ].sort();
  const h = createHash('sha256');
  for (const f of files) h.update(f.slice(root.length)).update(readFileSync(f));
  return h.digest('hex');
}

async function main() {
  const manifest = join(out, 'manifest.json');
  const hash = sourceHash();
  try {
    if (JSON.parse(readFileSync(manifest, 'utf8')).source === hash) return;
  } catch {
    // No manifest yet: generate.
  }
  mkdirSync(out, { recursive: true });
  const rig = readFileSync(join(rigDir, 'buddy-rig.js'), 'utf8');
  const props = readFileSync(join(rigDir, 'props.js'), 'utf8');
  const css = readFileSync(join(rigDir, 'scene-rig.css'), 'utf8');
  const browser = await chromium.launch();
  try {
    for (const slug of SCENE_SLUGS) {
      const scene = readFileSync(join(src, 'scenes', `${slug}.js`), 'utf8');
      for (const theme of ['light', 'dark'] as const) {
        for (const [size, [width, height]] of Object.entries(SIZES)) {
          const page = await browser.newPage({ viewport: { width, height } });
          await page.setContent(
            `<body style="margin:0;background:${PAGE[theme]}"><div id="st" style="position:fixed;inset:0"></div>`,
          );
          await page.addStyleTag({ content: css });
          await page.addScriptTag({ content: `${HOST}\n${rig}\n${props}\n${scene}` });
          await page.evaluate(
            ([s, t]) =>
              (
                globalThis as unknown as {
                  ErrorScenes: Record<
                    string,
                    { mount: (el: HTMLElement | null, o: object) => unknown }
                  >;
                }
              ).ErrorScenes[s as string]?.mount(document.getElementById('st'), {
                theme: t,
                reduced: true,
                seed: 7,
              }) ?? Promise.reject(new Error(`scene ${s} did not register`)),
            [slug, theme],
          );
          const png = await page.screenshot({ type: 'png' });
          await page.close();
          writeFileSync(
            join(out, `${slug}-${theme}-${size}.png`),
            await sharp(png).png({ palette: true, quality: 80, compressionLevel: 9 }).toBuffer(),
          );
        }
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(manifest, `${JSON.stringify({ source: hash }, null, 2)}\n`);
}

if (import.meta.main) await main();
