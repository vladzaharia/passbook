import { describe, expect, it } from 'vitest';
import { paperHash } from '../../worker/modules/prints/paper-hash.ts';
import { bakedSlugs } from './baked-fixtures.ts';
import { resolvePaper } from './paper.ts';
import { blueprintPass, SCAN_CODE } from './paper-blueprint-fixtures.ts';
import { paperContent } from './paper-content-static.ts';

/** Computed with the land/print-w2 implementation: a template with no design keys keeps its hash. */
// One `slug hash` row each: a quoted `'slug': 'hash'` pair reads as a credential to the secrets scan.
const GOLDEN: Record<string, string> = Object.fromEntries(
  `
  henrys-blue 2fe3d9a20b7c5ae6f17e19fc7586fb99e6ae1f2ac7c200eff22acaa26a14ab9b
  henrys-copper 2fe3d9a20b7c5ae6f17e19fc7586fb99e6ae1f2ac7c200eff22acaa26a14ab9b
  starter-access-card 18336ad23d9cf652d9260f1a03b2e4269bd300d3c446bbd4abaa092663ca2f10
  starter-boarding-pass 5a0430204caa19b72b47e3af77aab100f0a61f00de43d19850dd0a765e74693d
  starter-booking 1a6d2c075f87633e25a6fadb1bbc94a393d1ffcb3f441c9def44e923f5a99a48
  starter-coupon 31aaf483fa012723b269512d0b1e1a0746b02e7e3233b56c60ea3be466b362d9
  starter-credential f5e16f5d3e6704310200010d319fdc44c1b966da5327b0d66c5e3b06a2f7d160
  starter-day-pass 867c6cad65887730af7579e6f8c42a93c077e88d691390c2a79c3480a2a3080b
  starter-event-ticket 4ec9a472e08e040c6884355207ccd21f763f6f667633ba100f10f6ef31317823
  starter-generic 3d90021c082bc047f911f3393444b37ee0d9db01e58a56fe84261d650778ebfc
  starter-guest-pass 9bee822554e07d0ccddeaf24d8875720fba5dd4c8f205db42c4fd2d09dd0f251
  starter-hotel-stay 16cd65aa9ca2ba593d1ee24cc49d47a76c72c5dcf000fc0dec3a00435f3a5900
  starter-id-card 78145ee85076f232cb73378e58f3eacef63370a0352d1f467411f7475a5f27b2
  starter-monthly-pass fc244205cad35f66280fe33912a7312bc816dde6e5faf6d45e12adaef494a359
  starter-multi-day-pass 74cf76a507370ea593dcada5f5b7022d65dd7e8b9b79cfb9710371bb8f3eb571
  starter-pack 099001cb3a5f96b645e047dd18aaeb6c0ad978d352a71a80c70778e65b3baea2
  starter-permit 4588a53d712962c1c9c5aeeafba5bd425b8dde9345b0e6c2d076d052b41b502d
  starter-pickup 25cf3218b2a56ed080dc185463359c23d268ed640b47021a291e8b36286ecf3a
  starter-poster-generic 3d90021c082bc047f911f3393444b37ee0d9db01e58a56fe84261d650778ebfc
  starter-staff-badge 6695943784d5cd8dd83525a6b07bbca40b9ef8072484e04bf5d4460b9133bd9e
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
