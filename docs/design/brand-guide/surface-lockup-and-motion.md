# Surface lockup and motion

Parent: [brand guide](../brand-guide.md). Feature brands: [feature brands](feature-brands.md).

## Surface lockup

Where a person works in PassBook's product, the header is the Rule: the logo mark, "PassBook", a foil bar, and the surface word in small capitals. Elsewhere it is the bare wordmark. Nothing else: no grey rule, no pipe ("PassBook | Console").

| Surface | Word | Source |
| --- | --- | --- |
| Console | CONSOLE | `SURFACE_WORDS.console` |
| Workbench | WORKBENCH | `SURFACE_WORDS.workbench` |
| Developers | DEVELOPERS | `SURFACE_WORDS.developers` |
| Status | STATUS | `SURFACE_WORDS.status` |
| Scanner | SCANNER (stacked form) | Component supports it (`stack`); not in `SURFACE_WORDS` yet |

Words live in `src/shared/copy/surfaces.ts`. The component is `SurfaceLockup` (`src/web/ui/layout/surface-lockup.tsx`); `Wordmark` wraps it for headers.

Metrics, with S the cap size of "PassBook":

| Part | Rule |
| --- | --- |
| Mark | 1.25 S, then 0.5 S gap |
| Name | "PassBook", Rubik 600 |
| Bar | 0.125 S wide, 0.875 S high, master foil (teal, violet, gold), 0.625 S before it |
| Word | Rubik 600 at 0.6875 S, capitals, 0.1 em tracking, muted text color, 0.5 S after the bar |

| Form | Use |
| --- | --- |
| Default | Headers |
| Compact (`tight` on `Wordmark`) | Phone top bar: below 26 rem the name "PassBook" drops from view; mark, bar and word stay |
| Mono (`mono`) | One color (`currentColor`), solid bar: prints, stamps, one-ink places |
| Stack (`stack`) | Mark at 2 S above the name, bar and word on a third line: splash, store, print |
| Static (`StaticSurfaceLockup`, `surfaceLockupHtml`) | SSR pages and email: plain markup, no hooks, no motion. The page needs `LOCKUP_CSS` (`src/worker/ssr/theme.ts`) |

Switching surfaces sends the old word back into the bar and brings the new one out: 671 ms (240 out, 431 in). To or from the bare wordmark: 360 ms and 591 ms. Reduced motion cross-fades.

Tab title: `<page> · PassBook <Surface>`, for example `Settings · PassBook Console`. Inside a Console scope the scope sits between page and product: `Settings · Northwind · PassBook Console`. Pages outside a surface use `<page> · PassBook`. Source: `useDocumentTitle` in `src/web/lib/route-focus.tsx`.

## Motion

Engine: `src/web/lib/brand-motion/`, one lazy chunk. Hooks and components: `src/web/ui/use-brand-motion.ts`, `src/web/ui/brand-mark-motion.tsx`. Constants: `src/web/lib/brand-timing.ts`.

| Rule | Value |
| --- | --- |
| Feature mark | In, one signature, out. Signature plays once, on entrance, hover or a state change; at most 480 ms |
| Looping | Only LiveCode loops in the product. Marketing may loop |
| PassBook logo | In is Clasp then a wink; out is Clasp reversed |
| Buddy in | Inflate |
| Buddy out | Tuck, 280 ms, for every close |
| Snap | The dust-away goodbye. Only on sign-out or hiding Ask Buddy for the session, at most once per session (`src/web/ui/brand-exit.ts`) |
| Dust and particles | The Buddy's alone. Marks and props fade or retract |
| Properties | Transform, opacity and dash offset only |
| Reduced motion | Show the rest pose (Greenlight lit) |
| Greenlight | On 460 ms: lamp and core 0-200, rays 160-300, 240-380, 320-460. Off 420 ms, rays out in reverse, then the lamp |

Chunk boundaries (enforced by `src/web/ui/brand-mark-bundle.test.ts`):

- The Console entry never imports the motion chunk; marks load through the hook, lazily.
- `BrandMark`, `BrandLockup`, `BrandPill` and `BrandTicket` are still. Motion variants live in `brand-mark-motion.tsx`.
- `/scan` (Scanner, Operator, Lobby, Marquee) never loads the motion or scene chunks, even lazily.

For `/scan`, Greenlight enters with CSS only: put `pb-gl-on` on the mark or any ancestor when it appears. Removing and re-adding the class replays it. Only translate, scale and opacity animate; reduced motion shows the mark lit. Rule: `src/web/ui/brand-mark-greenlight.css`.

Generic motion rules (timing tiers, reduced motion, one signature per screen) stay in the [brand guide](../brand-guide.md#illustration-and-motion).
