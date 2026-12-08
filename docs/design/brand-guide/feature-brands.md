# Feature brands

Each feature that a person names has a brand: a name, a mark, a foil and a ticket icon. The family shares one construction, so a new feature looks like part of it. This page covers names, components, foils and Greenlight. [Surface lockup and motion](surface-lockup-and-motion.md) covers the rest. Parent: [brand guide](../brand-guide.md).

## Family

Data: `assets/brands/brands.json`. Kinds: mechanism (how something works), place (a screen or area), assistant.

| Id | Name | Kind | May appear | Never |
| --- | --- | --- | --- | --- |
| `livecode` | LiveCode | mechanism | Passes (mono), holder page, Scanner, Operator, Console | Marquee, Lobby |
| `truetag` | TrueTag | mechanism | Passes with NFC (mono), Scanner, Operator, tag lists in Console | Marquee, Lobby; a mark on the holder page (name only) |
| `tag` | Basic tag | mechanism (TrueTag's pair) | Scanner, Operator, Console tag lists | Passes, holder page |
| `quadcode` | QuadCode (copy says "pass code") | mechanism | Console door policy; name only in typed entry | A mark beside a code, on a pass or on the holder page |
| `passprint` | PassPrint | mechanism | Scanner, Operator, Console print designer | Passes, holder page |
| `badgein` | BadgeIn | mechanism | Staff sign-in, badge PIN setup, Console Staff | Passes |
| `greenlight` | Greenlight | mechanism | Staff surfaces only (below) | Holder page, Console (plain words) |
| `autoup` | AutoUp | mechanism | Console, on its toggle | Everywhere else |
| `montage` | Montage | place | Console, on its toggle | On the poster itself: the poster is the brand |
| `marquee` | Marquee | place | Console device lists | The Marquee screen itself (the org's brand leads) |
| `lobby` | Lobby | place | Console device lists; name only on the Lobby About screen | The Lobby screen otherwise |
| `rehearsal` | Rehearsal | place | Rehearsal home, guide bar; Scanner practice start | Operator, holder page |
| `askbuddy` | Ask Buddy | assistant | Console, as the Buddy itself | A logo; two Buddies in one view |

The brand id for the pass code stays `quadcode` in data and code. Copy says "pass code".

## Naming

| Rule | Examples |
| --- | --- |
| Mechanisms are coined compounds: two capitals, no space | LiveCode, TrueTag, PassPrint, BadgeIn, AutoUp |
| Exception: Greenlight is one real word for a mechanism | Greenlight |
| Places are single venue words | Lobby, Marquee, Montage, Rehearsal, Blueprints |
| The assistant is the mascot | Ask Buddy (no logo; the real Buddy, one per view) |
| The copyable NFC tier is "Basic tag"; "tag" covers both tiers | TrueTag, Basic tag, tag |
| Everything else is a plain label | Scanner, Operator, Monitor |

The pass code is text in two groups of four (`X7H5 X9JF`), JetBrains Mono 700, digits in the org's digit colour and letters in ink. An org colour under 4.5:1 on its surface falls back to ink. It never has a mark beside it. Use "Lobby screen" for the device in a sentence.

No trademark clearance has been done on any of these names.

## Mark, lockup, pill, ticket

Components: `src/web/ui/brand-mark.tsx`. Pass one brand's data, imported from `@/generated/brand-marks/<id>.ts`, never the all-brands index (`brand-mark-bundle.test.ts` enforces this for the entry bundles).

| Need | Component | Default size | Use |
| --- | --- | --- | --- |
| Glyph alone | `BrandMark` | 24 px | Lists, toggles, dense rows (never the sidebar) |
| Mark and name | `BrandLockup` | 24 px | Page and card headers, where the name is not already shown |
| Small mark and name on a tint | `BrandPill` | 24 px | Inline in lists and sleeves |
| Upright ticket icon | `BrandTicket` | 32 px | Plan inclusion rows, sleeves |

Props: `brand`, `size` (height in px), `mono`, `label`, `className`. Unlabelled marks and tickets are `aria-hidden`; a lockup or pill keeps its name readable.

- Mark grid: 24 units, centrelines inside 2.5 to 21.5, stroke 2, round caps and joins. Every mark reads at 16 px and has a small form (`small`) below 16 px; `BrandMark` switches by itself.
- Lockup: mark at `size`, name in Rubik 600 at 0.79 of `size`, gap 0.29 of `size`.
- Pill: height `size`, one background for every brand (`--brand-<id>-pill`: `#ECEEFB` light, `#1A1F38` dark). No per-brand pill colour.
- Ticket: one face treatment for all brands; the face is the foil's middle stop.
- Mono: one `currentColor` path. Use it on passes, on Scanner and Operator (muted ink, static) and on coloured panels. Colour marks and foils belong on Console, the holder page and docs.
- Do not stretch, outline, add shadows to or recolour a mark. The amber dot and ring track are LiveCode's alone. No mark reads as Wi-Fi, a target or a bullseye.

**The PassBook logo rule stands:** no monochrome logo variants of the PassBook logo. Feature marks are the exception: each has a mono form, mandatory on passes and on coloured panels.

### Add or change a brand

1. Edit the design manifest and build it; it writes `brands.json`, `foils.json` and `svg/`.
2. Copy the three into `assets/brands/`.
3. Run `npm run gen`. It writes `src/generated/brand-marks/<id>.ts`, `src/generated/brand-marks.ts` and `src/generated/brand-marks.css`.

Never hand-edit `assets/brands/*` or `src/generated/*`. SVG files per brand (mark, small, lockup, pill, ticket; light, dark, mono) are in `assets/brands/svg/<id>/`; use them for docs and decks.

## Foils

One foil per brand: three stops (`f1`, `f2`, `f3`) and one accent (`fa`), light and dark, each at least 3:1 within its theme. The middle stop is the anchor and the flat ticket face. A foil is a narrow run around one colour a person can name in one word. Gradient: `linear-gradient(115deg, f1, f2 55%, f3)`.

| Brand | Foil |
| --- | --- |
| LiveCode | violet, blue, teal (fixed; the only wide foil besides the PassBook master) |
| TrueTag, Basic tag | teal |
| Pass code | blue |
| PassPrint | red |
| BadgeIn | orange |
| Greenlight | grape with a lime accent (fixed) |
| AutoUp | green |
| Montage | hot pink |
| Marquee | purple |
| Lobby | azure |
| Rehearsal | orchid |
| Ask Buddy | PassBook master: teal, violet, gold (fixed) |

- Read foils from tokens: `--brand-<id>-f1`, `-f2`, `-f3`, `-fa`, `-pill`, set by `src/generated/brand-marks.css`. Marks paint from `--f1`, `--f2`, `--f3`, `--fa`, `--ink`, which `[data-brand]` sets.
- SSR pages and email use the theme tokens. Never hard-code a hex from a foil.
- Separation: faces sit at least 0.11 apart in OKLab in both themes, and Greenlight at least 0.08 from every other stop. The design build fails under the floor; this repo does not re-check it.
- Foil is light, never a page background, text or button fill.

## Greenlight

Greenlight is a second staff member approving a door action. It appears on staff surfaces only: the Scanner approval sheet and Operator. Holders and Console use plain words.

| Item | Rule |
| --- | --- |
| Mark | A grape lamp with three lime rays (Beam); each ray shows on its own in motion |
| Modes | BadgeIn, Remote, PIN. Pills read "BadgeIn", "Remote", "PIN"; long labels "BadgeIn", "Ask remotely", "Enter PIN". Each mode has its own icon (`greenlight-badge`, `greenlight-remote`, `greenlight-pin`) |
| Strings | "Needs a Greenlight", "Get a Greenlight", "Waiting for a Greenlight", "Greenlight from {name}" |
| Card | 3 px solid lime top border: `#6E8E00` light, `#B7EA00` dark |
| Audit log | "Approved by {name}" |
| Motion | On 460 ms, off 420 ms. CSS-only entrance for `/scan`: class `pb-gl-on` ([motion](surface-lockup-and-motion.md#motion)) |

On main, `src/web/scan/ui/call-manager.tsx` and `src/web/scan/operator/call-manager/call-manager.tsx` use the Greenlight mark.

## Placement

Rule of thumb: pass marks are mono in pass ink; Scanner and Operator marks are mono, muted and static so colour never competes with the verdict; colour and foil live on Console, the holder page and docs.

| Brand | Pass | Holder page | Scanner | Operator | Marquee | Lobby | Console |
| --- | --- | --- | --- | --- | --- | --- | --- |
| LiveCode | lockup, mono | lockup, colour | mark, 20 mono | mark, 16 mono | never | never | lockup 24; mark 20 in lists |
| TrueTag | mark, mono (NFC) | name only | mark, 20 mono | mark, 16 mono | never | never | pill in tag list |
| Basic tag | never | never | Tag mark, 20 mono | Tag mark, 16 mono | never | never | pill in tag list |
| Pass code | never | text only | name only | name only | never | never | mark, 20 in door policy |
| PassPrint | never | never | mark, 20 mono | mark, 16 mono | never | never | lockup in print designer |
| BadgeIn | never | lockup on PIN setup | lockup on sign-in | mark, 16 mono | never | never | mark, 20 in Staff |
| AutoUp | never | never | never | never | never | never | mark on its toggle |
| Montage | never | never | never | never | never | never | mark on its toggle |
| Marquee | never | never | never | never | never | never | mark in device lists |
| Lobby | never | never | never | never | never | name on About only | mark in device lists |
| Rehearsal | never | never | lockup on practice start | never | never | never | lockup on home; mark in nav |
| Greenlight | never | never | lockup, staff only | lockup, staff only | never | never | name only, plain words |
| Ask Buddy | never | never | never | never | never | never | the Buddy, one per view |

The table is the target. Shipped on main (from imports of `src/generated/brand-marks/<id>.ts`):

| Brand | Where |
| --- | --- |
| LiveCode | `src/web/admin/settings/live-code-preview.tsx`; plan inclusion rows |
| TrueTag, Basic tag | `src/web/admin/tags/enroll-result.tsx`; plan inclusion rows |
| PassPrint | `src/web/admin/templates/designer/print-outline-top.tsx`; plan inclusion rows |
| Marquee, Lobby | `src/web/admin/scanning/device-kind-brand.ts`; Marquee also in plan inclusion rows |
| BadgeIn | `src/web/admin/scanning/settings/scan-settings-tab.tsx`, `src/web/portal/badge-setup/step-code-pin.tsx` |
| Greenlight | the two call-manager files above |

The other brands have data and a gallery (`src/web/ui/brand-mark-story-main.tsx`) but no product placement yet.

## Settled

- The pass code's brand name is QuadCode; copy says "pass code".
- The Greenlight border is solid lime. The mark and the words carry the meaning, never colour alone.
- The Ask Buddy resting state is the "Ask Buddy" bubble.
- No feature icons in the sidebar.

No trademark clearance has been done on any name.
