import { describe, expect, it } from 'vitest';
import { paperHash } from '../../worker/modules/prints/paper-hash.ts';
import { bakedSlugs } from './baked-fixtures.ts';
import { resolvePaper } from './paper.ts';
import { blueprintPass, SCAN_CODE } from './paper-blueprint-fixtures.ts';
import { paperContent } from './paper-content.ts';

/** Computed with the land/print-w2 implementation: a template with no design keys keeps its hash. */
// One `slug hash` row each: a quoted `'slug': 'hash'` pair reads as a credential to the secrets scan.
const GOLDEN: Record<string, string> = Object.fromEntries(
  `
  henrys-blue 2fe3d9a20b7c5ae6f17e19fc7586fb99e6ae1f2ac7c200eff22acaa26a14ab9b
  henrys-copper 2fe3d9a20b7c5ae6f17e19fc7586fb99e6ae1f2ac7c200eff22acaa26a14ab9b
  starter-access-card 07c6d35bb03edcb77f4e507e9e568a9f4f49aae1a48ad0f8f0b7a600b70d8084
  starter-boarding-pass 5a0430204caa19b72b47e3af77aab100f0a61f00de43d19850dd0a765e74693d
  starter-booking 1a6d2c075f87633e25a6fadb1bbc94a393d1ffcb3f441c9def44e923f5a99a48
  starter-coupon 4ab255cd80ee1b8d53a950b0b62c702ecc0d6abf8894333d70f68802c6d82583
  starter-credential df37e207d95adc6c2a01ad997a00310c2f9d577f675c11035b9dd261c5f62dc8
  starter-day-pass 867c6cad65887730af7579e6f8c42a93c077e88d691390c2a79c3480a2a3080b
  starter-event-ticket 4ec9a472e08e040c6884355207ccd21f763f6f667633ba100f10f6ef31317823
  starter-generic 3d90021c082bc047f911f3393444b37ee0d9db01e58a56fe84261d650778ebfc
  starter-guest-pass 9bee822554e07d0ccddeaf24d8875720fba5dd4c8f205db42c4fd2d09dd0f251
  starter-hotel-stay 16cd65aa9ca2ba593d1ee24cc49d47a76c72c5dcf000fc0dec3a00435f3a5900
  starter-id-card e7275b017578bf6f32b55dcc4bfb00b2b6dbbc8fbfefbc0686605e4ae83a2512
  starter-monthly-pass 01bd6d9c1f150b17ac4585ab448361efec92d985dcf956eda552514e844508ff
  starter-multi-day-pass 74cf76a507370ea593dcada5f5b7022d65dd7e8b9b79cfb9710371bb8f3eb571
  starter-pack cdc03997a3e9ee0a2eb3db2510b8bbd6bfd131bede6f91fd7e47ae62540a2aff
  starter-permit f93960729f1e115a5b58e3d3ed0dd8bfea5f7f672545e24444798594247956cc
  starter-pickup 25cf3218b2a56ed080dc185463359c23d268ed640b47021a291e8b36286ecf3a
  starter-poster-generic 3d90021c082bc047f911f3393444b37ee0d9db01e58a56fe84261d650778ebfc
  starter-poster-id 7a054a299080fe731ee6b274b502507eafb508249bfcaa5907ce1ec4e6c73a5e
  starter-staff-badge 0748be29fe538642440e61a2f34780075e42366ea5a5db7b1f56560216f866d1
  starter-stamp-card bbd0496a058c616bf8c563c02d4240f035aa2c4211f3af9434277e3a326574e3
  starter-store-card 71d12e938d5675f66446af10b96d99c27c2eb8668f141bb80df6702395b238b3
  starter-timed-ticket e2435937cfd9f7af655be9d280fadced813eca66a8b09041b38b0ed1141d777a
  starter-transit-ticket 03d3bac6670fb13e0227525425aa671f5fdd8d3085d72a8a83b839bf8791b3d2
  starter-visitor-pass eccd48bd22b17d44edbb9626bdfa3ffb48d22d6a229802c583115b53d1c13ee9
`
    .trim()
    .split('\n')
    .map((row) => row.trim().split(' ') as [string, string]),
);

describe('paper hash of every template', () => {
  it('covers every template in templates/', () => {
    expect(bakedSlugs().sort()).toEqual(Object.keys(GOLDEN).sort());
  });

  it.each(Object.entries(GOLDEN))('%s keeps its hash', async (slug, expected) => {
    const { passJson, manifest, personalization } = await blueprintPass(slug, {}, { strips: true });
    const design = resolvePaper(manifest.paper);
    const content = paperContent({
      passJson,
      manifest,
      personalization,
      design,
      scanCode: SCAN_CODE,
    });
    expect(content.bound).toBeUndefined();
    expect(content.back).toBeUndefined();
    expect(await paperHash({ design, content, files: {} } as never)).toBe(expected);
  });
});
