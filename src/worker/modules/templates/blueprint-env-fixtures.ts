/// <reference types="vite/client" />

import { makeEnv, TEST_NOW } from '../../../../test/helpers/index.ts';
import { renderStampFiles } from '../../../passkit/stamps/package.ts';
import type { StampsManifest } from '../../../passkit/types.ts';
import { ManualClock } from '../../platform/clock.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { crc32, sha1Hex } from './package/hash.ts';
import { generatedSource, syncBakedTemplates } from './sync.ts';
import { fakeAssets } from './testing.ts';

function decodeDataUrl(data: string): Uint8Array {
  if (!data.startsWith('data:') || !data.includes(';base64,'))
    throw new Error('Baked fixture is not an inlined asset.');
  return Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0));
}

/** The generated baked packages' files, as the Worker's static assets. */
async function bakedAssets() {
  const assets = fakeAssets();
  // Workerd has no filesystem; Vite embeds the source bytes used to build the baked index.
  const files = import.meta.glob<string>('../../../../templates/**/*.{png,strings}', {
    eager: true,
    query: '?url&inline',
    import: 'default',
  });
  const manifests = import.meta.glob<{ stamps?: StampsManifest }>(
    '../../../../templates/*/wallet.template.json',
    { eager: true, import: 'default' },
  );
  // The Stamp card's strips are drawn by `npm run gen` into public/ (not in git); draw them here.
  const drawn = new Map<string, Uint8Array>();
  for (const [file, manifest] of Object.entries(manifests)) {
    if (!manifest.stamps) continue;
    const slug = file.split('/').at(-2) as string;
    const prefix = `../../../../templates/${slug}/`;
    const inputs: Record<string, Uint8Array> = {};
    for (const [path, data] of Object.entries(files))
      if (path.startsWith(prefix)) inputs[path.slice(prefix.length)] = decodeDataUrl(data);
    for (const strip of renderStampFiles(manifest.stamps, inputs).strips)
      drawn.set(`${slug}/${strip.name}`, strip.bytes);
  }
  const bytesFor = (slug: string, name: string) => {
    const strip = drawn.get(`${slug}/${name}`);
    if (strip) return strip;
    const data = files[`../../../../templates/${slug}/${name}`];
    if (!data) throw new Error(`Missing baked fixture bytes: ${slug}/${name}`);
    return decodeDataUrl(data);
  };
  for (const t of generatedSource.templates) {
    for (const a of t.assets) {
      const bytes = bytesFor(t.slug, a.name);
      if (bytes.length !== a.size || (await sha1Hex(bytes)) !== a.sha1 || crc32(bytes) !== a.crc32)
        throw new Error(`Baked fixture does not match generated metadata: ${t.slug}/${a.name}`);
      assets.files.set(a.source.path, bytes);
    }
    for (const extra of t.extras) assets.files.set(extra.path, bytesFor(t.slug, extra.name));
  }
  return assets;
}

/**
 * A test env serving the generated baked packages as static assets, its clock, and `sync`, which
 * writes them to the database. No app, orgs or sessions: a test that only calls services skips them.
 * `sync` is separate because a baked org takes the slug `henrys`, so a test that makes its own
 * org of that name makes it first.
 */
export async function bakedEnv(): Promise<{
  env: AppEnv;
  clock: ManualClock;
  sync: () => Promise<void>;
}> {
  const clock = new ManualClock(TEST_NOW);
  const env = await makeEnv({ ASSETS: await bakedAssets() });
  return { env, clock, sync: () => syncBakedTemplates(createServiceContext(env, { clock })) };
}
