import { describe, expect, it } from 'vitest';
import { paperHash } from '../../worker/modules/prints/paper-hash.ts';
import { bakedSlugs } from './baked-fixtures.ts';
import { resolvePaper } from './paper.ts';
import { blueprintPass, SCAN_CODE } from './paper-blueprint-fixtures.ts';
import { paperContent } from './paper-content.ts';

/** Hash version 2 (print blocks): a template with no design keys keeps its hash until the next bump. */
// One `slug hash` row each: a quoted `'slug': 'hash'` pair reads as a credential to the secrets scan.
const GOLDEN: Record<string, string> = Object.fromEntries(
  `
  henrys-blue 21652e2dd30959bf66706c48005bf9974db77b89d686ecb3471e97decb3be21c
  henrys-copper 21652e2dd30959bf66706c48005bf9974db77b89d686ecb3471e97decb3be21c
  starter-access-card 758a7e45dc8d79c60ba768be0e30387958ad7d5a75c4f0624b3c43f0d0ee37e5
  starter-boarding-pass e0d8f06da4b4abc691b4452e82afb7ac70c1ca327620d121f6f7b671d47f94c2
  starter-booking 09baa32b8e4ac69f9f9d668700f64370fb352fb27ed16442e7d6c861a377097f
  starter-coupon 3b65e3d4c4e99921b86ec0dda8a6093da7ed92bc90c62457abbc212ab503f1b0
  starter-credential d41aa63274a8625b926b9710a6bf9dcbb11970359a0935db8deb9bfb5d24660a
  starter-day-pass 0da3d79606398917fd19870d67101167cf3c5f3c6815d03cec1b0fea16439fe1
  starter-event-ticket 525789cb9d0a1eb6026fee5bda472793b65b4daa116534d8ed9224d246afc626
  starter-generic 1fdd354b7b0735a3c12abe402b416b8991e987af403dbf3b84fd8325efd26757
  starter-guest-pass fa58a4b80194f1c3a19f57071c87e507daa70c32df9b7cfbbd398ca36ce02eea
  starter-hotel-stay 171ac6eace6e718824ad71b088d311b181e87368a7ea64f5d457876b59c636fa
  starter-id-card 9790964d7821b7ac5a5e5469a0ff5dd9811c8a5ac55dd2a6577a9b784d401728
  starter-monthly-pass cc7650ac2cd3f1ee27baf3145c1ee760bdb34dfcd8c207556de7324ff5481891
  starter-multi-day-pass 4391be44bee4ca36a38afefdab36fc5870a707d166d2686bb643956e56be8699
  starter-pack 373a10467671e10c6c8391f1dd50eef5aa9845b0bcbd3e4e14d9858fe2b88113
  starter-permit 5884f9bd07552f3a044bee7f8abeb0f4a8d6263a26ecf15e2a8cdd677f9a1f7a
  starter-pickup 7a355d0bd152b2b213515aaeb1c84426203d74a32be848ff910e168613282f55
  starter-poster-generic 1fdd354b7b0735a3c12abe402b416b8991e987af403dbf3b84fd8325efd26757
  starter-staff-badge c398927a7ca888ea8bdb0998acb2601d78b618262884bdc2b0fb040e8e36f8e3
  starter-stamp-card c0b766b6f444ac4e08c2a84511ed433cb1ce706b5663b05e6896f90c51247bb9
  starter-store-card d9e62267f043d7803439b434e830baca3222c782a00e604ddad25c69557bb809
  starter-timed-ticket 3797c365de7709a4bec6004dcd36e3c1ecc0301356fb0eba549f389d1870979d
  starter-transit-ticket 14aeb6ef56371a41e4626c3f6533e6f413a235e44969a2ff9b1f2c6af83d0d28
  starter-visitor-pass d88b85eccdd2d6ddad0e28445a88266abc1c8da5a21374d889773335a68b36f0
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
