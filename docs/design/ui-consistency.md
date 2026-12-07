# UI consistency

Rules for the admin console, portal, public pass page, SSR auth pages and emails. Tokens come from
`@polaris-key/brand` plus the Wallet overrides in `src/web/styles/wallet.css`. Reference data:
`node tools/seed-demo.ts`. A rule here beats a one-off in a page; change the kit, not the page.
Behaviour and Apple rules: [ux-principles.md](ux-principles.md). Motion:
[motion-and-expression.md](motion-and-expression.md).

## Tokens

| Role | Token / utility | Use |
| --- | --- | --- |
| Page | `surface-page` | App background, SSR pages, public page |
| Raised | `surface-raised` | Cards, sidebar, table header; editable fields in light. Top bars use the page surface |
| Sunken | `surface-sunken` | Code, art slots, read-only and disabled fields in light. Never an editable field in light |
| Overlay | `surface-overlay` | Dialogs, menus, sheets, save and wizard bars |
| Lines | `border` (dividers), `border-strong` (controls, art strokes) | Never raw greys |
| Text | `fg-strong` titles, `fg` body and values, `fg-muted` labels and meta, `fg-subtle` placeholders (`--wl-placeholder`, 4.5:1 or more; "optional" goes in the label) | Dark `fg-muted` ≈ #8f98ad: 4.5–7:1 on raised, so labels separate from values |
| Accent | `accent` (#2dd4bf dark, #0f766e light) | Selection and the one primary action per view. Never origin, role or health |
| States | `success`, `warning`, `danger`, `info` + `-subtle`/`-border` | `success` only for healthy or working; `info` is blue (not Polaris violet, not foil) |
| Screen tones | `--pk-tone-ok`, `-heads-up`, `-refused`, `-system` + `-wash`; slate `--pk-slate-bg`, `-line`, `-fg` | Verdicts and states. Wash is the tone over the page, 10 % light and 14 % dark. System is slate, never `info`. `styles/tone-contrast.test.ts` holds text at 4.5:1 and glyph at 3:1 in both themes |

- No hex values in components. Exception: pass art (pass.json colours).
- One source for the SPA, SSR pages and emails. `npm run gen` compiles the SPA's tokens, kit
  controls (Button, Input, Label, Callout), fonts and holder CSS into `src/generated/ssr-*.css`
  and `resolved-tokens.ts` (`tools/build-ssr-{tokens,kit,holder}.ts`); SSR pages inline them and
  emails use the resolved values. `tools/ssr-parity.test.ts` and `tools/ssr-holder.test.ts` fail
  on drift. SSR icons come from `iconHtml(Icon)` (`ssr/icon.ts`), the SPA's Lucide markup. Words
  shared with SSR live in `src/shared/copy/*` (`states`, `holder`, `sign-in`).
- Fields: white (`surface-raised`) in light with `border-strong`; hover darkens the border.
- Neutral pills: a hover tint over raised, lighter than the card in dark. Light `success-subtle`
  reads green (hue 120–160, saturation ≥25 %). Every subtle fill reads tinted, border ≥3:1.

## Spacing

4px base. Allowed steps: 1, 2, 3, 4, 6, 8 (4–32px).

| Gap | Value |
| --- | --- |
| Label to control | 2 (8px) |
| Control to help or error | 1 (4px) |
| Controls in a row, pills, button groups | 2 (8px) |
| Fields in a form | 4 (16px) |
| Card padding | header 48 px (`min-h-12 px-4`), body `p-4` |
| List rows | `py-3`, first `pt-0`, last `pb-0`, dividers between |
| Group heading in a form | 6 (24px) above, hairline |
| Between cards / sections | 6 (24px) |
| Page header to content | 6 (24px) |
| Gutters | One `--wl-gutter` for the top bar and main: 1rem (<640), 1.5rem (≥640), plus the safe area. Main: `pt-6`, bottom `max(1.5rem, inset)` |

No margin hacks (`mt-[…]`) to align controls; use the kit patterns below.

## Control heights

| Size | Fine pointer | Coarse pointer (touch) | Use |
| --- | --- | --- | --- |
| `sm` | 32 (`h-8`) | 44 (`h-11`) | Card-header actions, row actions, list footers: fits the 48 px card header and table row |
| `md` | 36 (`h-9`) | 44 (`h-11`) | Default: inputs, selects, combobox, search, page actions, toolbars, dialogs |
| `badge` | 40 (`h-10`) | 44 (`h-11`) | Buttons and icon buttons beside the Add to Apple Wallet badge, the art's height |
| `lg` | 44 (`h-11`) | 44 | Not beside the badge (use `badge`) |

- Text is 14 px at every size, 44 px tall on touch. Badges (`Badge`, status pills) are `min-h-6`,
  `text-xs`, `size-3.5` icons. Icon buttons follow the same table (`sm` 32, `md` 36, `badge` 40,
  44 on touch).
- One segmented control size: 36 (44 on touch), 14 px text. The SSR side toggle (`.pc-seg`) and
  the kit `SegmentedControl` (`.wl-seg`) share `pass-card/stage-seg.css`.
- A segment that is off but still open (`hint`) is a hatched tile with a quieter label and its
  reason in the tooltip and description; no icon. Chosen, it looks like any choice. A channel
  PassBook, the plan or the organization stops has no preview tab at all; only a template or pass
  off is a tab.
- Everything in one row shares one height. Fields are always `md`.
- Under `pointer: coarse`: tabs, menu items, nav links and icon buttons are at least 44 px; inline
  text links get padding to a 44 px hit height.
- Text inputs, selects and textareas are 16 px under `pointer: coarse` (iOS zooms below that);
  14 px on fine pointers. Never `maximum-scale`.
- Buttons use `min-height`, so a label can wrap to two lines at large text sizes.
- Top bar: ghost icon buttons; search is a field at ≥1280 and an icon button below. The shortcut
  hint reads `⌘K` on Apple platforms, `Ctrl K` elsewhere, and hides when the only pointer is coarse.
- SSR pages use the kit's classes, so they match the app: same heights (36, 44 on touch), 14 px
  text, `md` radius. Emails: a 44 px link block, the Button's 14/500 type and `md` radius; beside
  the badge, the badge's 143 × 44 box at `lg`.
- Every screen, customer pages included, uses this scale. The one larger thing is the sign-in
  wordmark (`Wordmark size="lg"`, 20 px).

## Layout

- One `AppShell` frames every page (admin, portal, `/login`, error and not-found pages). Sticky top
  bar, 56 px with its border, on the page surface (not raised); the offline bar sits in the same
  sticky block and pushes the page down; then `main`. `width`: `holder` `max-w-5xl`, `console`
  `max-w-7xl`. Admin adds the sidebar, 15rem at ≥1024 (sheet below); its background and border
  belong to the grid column, so they span the full page height.
- Test mode is the top bar, not a strip: `Menubar tone="test"` (admin, only where the Live/Test switch
  shows) re-tones fill, border and switch track from the warning tokens (`ui/layout/mode.css`). The
  Test segment's description says where emails go, and `ModeAnnouncer` speaks each change. A
  sandbox, always Test, keeps the plain bar.
- One `Menubar` (`ui/layout/menubar.tsx`) in admin, portal and the developer site (rendered at
  build time there; `generated/menubar-kit.css` carries its classes). Left: the mark and the
  space's own nav (the developer sections; the console's sidebar carries the mark from lg). Right:
  search, the space's controls (Test mode only in an organization's console), then the account
  menu. Never a link to another space in the bar: the account menu switches.
- A space may carry one companion link: the developer site and the Workbench link each other. No
  other cross-space links in a bar.
- The Workbench (`/workbench`, `workbench/shell/`) is its own chrome on the same kit: `AppShell`
  with its sidebar from 1024 and the nav sheet below, `Menubar`, `UserMenu`, `OperationTray` and
  `CommandPalette`. Its own parts: the mark (the buddy's face and "Workbench"), the context
  switcher, the grouped nav with attention meta, the area button below 1024, tool heads with
  glyph tiles (`ToolPage`) and one announcement queue. An org's Test tones the bar as admin's
  Test does; a sandbox keeps the plain bar. The shell never remounts when the context changes.
  Its tray is `ActivityTray` given the token's operations client and a filter to the context's
  Test operations (none without a context); `ToolHostProvider` always pins a tool scope, a
  refusing client where there is no context. Signed out there is one Sign in (the sidebar card
  or the stage state), never one in the bar too.
- The account menu (`ui/layout/account-menu.tsx`): name and email; the spaces the session can use,
  current one checked (My passes, Account, Admin, Workbench, Developers); a space's own items
  (the Workbench's Keyboard shortcuts); Theme; Sign out. Signed out: Sign
  in in its place. `shared/spaces.ts` `canUseSpace` is the one rule: Admin and Developers need a
  Polaris ID sign-in; an email link opens only My passes and Account, and Admin shows it
  `Sign in with Polaris ID`. Developers is another document: a full page load.
- **Every admin page uses the full main width.** Width is capped per block (form grids, prose,
  dialogs), never per page: no page-level `max-w-*`. Header actions end at the main content's
  right edge on every page.

| Page | Layout |
| --- | --- |
| List, Settings | Full main width |
| Detail with pass preview (pass, template) | ≥1024: preview column + tabs (16rem to 1279, 20rem from 1280). 640–1023: horizontal summary card (pass 180px, holder, quick actions; the header carries status and version) above the tabs. <640: compact row (64px still, title, `Show pass` opens the stage in a bottom sheet); after a create or a void the stage replaces the row, so the mint, sparks, wave and tear play in view |
| Detail (org, user, identity, connection, status) | `TwoPane`: main column + 20rem aside at ≥1280 (summary, counts, danger actions); stacked below |
| Wizard (new pass, new connection) | Full width, Stepper on top, same width on every step; aside (live preview or summary) at ≥1024; `WizardBar` sticky at the bottom |
| Upload template | Full width; drop zone and fields left, checklist and report right at ≥1024 |
| Dialogs | `sm` 384 confirms, `md` 512 forms, `lg` 768 uploads and editors, `xl` 896 multi-step dialogs with a side rail (`WizardDialog` only; full screen <640); bottom sheets <640 |
| Portal | `max-w-5xl`; My passes 1 / 2 / 3 columns (<640 / ≥640 / ≥1024); pass detail two columns at ≥1024, the pass sticky at the left; account fills the width, two columns at ≥1024 (identity and emails, sessions) |
| Login and SSR auth pages | `max-w-sm` card, centred |
| Public pass page | `max-w-5xl` like the portal; the portal's header and pass view (`HolderHeading`, `HolderPassView`): one column, two at ≥1024 (pass left; right: notice, the one lead card, the other ways as a quiet list, the details, help). No section labels, one card per job, no card flip (the details list is the one details) |

- `FormGrid` (container query on its own width): 1 column; 2 at ≥40rem; 3 short fields at
  ≥64rem. Long fields (textarea, URL, JSON, lists) span all columns. With an aside the grid drops
  to one column by itself.
- Prose, help and descriptions: at most 65ch.
- No page-level horizontal scroll at any width (`scrollWidth == clientWidth`). Wide content
  scrolls in its own container; every grid and flex ancestor gets `min-w-0`.
- Reflow at 200 % zoom on a 390 pt phone (195 CSS px): no horizontal scroll, key-value pairs
  stack, card-header actions wrap below the title, the pass stage scales to its container.
- Safe areas: `viewport-fit=cover` is set, so the top bar, main gutters, sheets, toasts, save and
  wizard bars and bottom sheets pad with `env(safe-area-inset-*)` (kit `px-safe`, `pb-safe`).

## Page header

1. Breadcrumbs on detail, new and upload pages only.
2. `h1` `text-2xl font-semibold`. A description only when it adds a fact, status or instruction the
   title and page do not; one line, no paragraphs. Users and orgs show a 40px `EntityAvatar` left
   of the `h1`.
3. Meta row under the title: status pills, then version or connector, `text-sm fg-muted`. Links
   such as `Audit log` sit here, not as header buttons.
4. Actions right of the title: at most three visible (one primary or the main state change, then
   outline buttons), the rest in `More`. Delete, rotate, download and copy go in `More`. If `More`
   would hold one item, show it as a button.
5. Below 640: actions sit in one row under the title; overflow goes to `More`. Never two rows.
6. `More` is the kit `MoreMenu`; row-action menus are ghost `IconButton`s. Every menu item has an
   icon; destructive items come last, in `danger`.
7. Create actions lead with a Lucide icon: `Plus` for New/Add, `Upload` for Upload.

## Sections and cards

- No subtitles that restate a heading: a muted line under a page, card, section, dialog or tile title
  stays only if it carries a number, status, date, consequence or instruction. When in doubt, remove it.
- Card: `rounded-lg border bg-surface-raised shadow-elevation-1` (`CARD_SURFACE`; a table on its
  own uses it too); title `text-sm font-semibold`. The header is 48 px with or without actions.
  Card-header actions are ghost `sm` buttons with a trailing `ChevronRight` (internal) or
  `ArrowUpRight` (external); no underlined links.
- Pick one per page: all sections are cards, or all are `h2` (`text-base font-semibold`) with setting
  rows (Settings page only).
- No box in a box: a table or empty state inside a card uses the card border.
- Key-value lists: label `fg-muted` (normal weight), value `fg`; the label stacks over the value
  when the container is under 22rem. Mono only for ids, hashes, slugs, pointers, JSON.
- Empty value: `—`.

### Rows and inline adds (R2, R3)

One kit `ListRow` for every row list (emails, sessions, devices, image overrides, mappings,
health items):

| Part | Rule |
| --- | --- |
| Row | `flex items-center gap-3 min-h-11 py-3`, first `pt-0`, last `pb-0`, inset dividers |
| Leading | 16px icon or 24px `EntityAvatar`, `shrink-0` |
| Body | `min-w-0 flex-1`; title `text-sm fg-strong` truncates while its pills stay visible (`shrink-0`); in a list under 24rem a pill that does not fit drops under the title; meta `text-xs fg-muted` below, wrapping up to three lines |
| Trailing | `ml-auto shrink-0`, right-aligned, vertically centred, never wraps. Holds a pill or the actions |

- Row actions: one safe action is a ghost `sm` button with an icon; one destructive action is a
  ghost `Trash2` icon button; two or more go in a ghost `…` menu.
- Sessions (`SessionList`, portal and admin): leading device icon, title from the user agent
  (`Chrome on macOS`), meta `Last active … · Signed in …`. Trailing: the `This device` pill, or
  `Revoke` (ghost, `LogOut`). The pill sits exactly where `Revoke` sits on other rows.
- Emails (`EmailList`, portal and admin): title is the address plus `Primary` / `Not verified`
  pills; trailing actions. The add row is the list's last row, with the same divider and `py-3`.
  An empty list is one muted line, then the add row.
- `InlineAddField`: label above; input and button in one row (`grid-cols-[minmax(0,1fr)_auto]`),
  both the same height; help or error below the input only, so the button never moves.

## Tables

- Header `h-10`, rows `py-2` (≥44px), `text-sm`, one line per cell; second line `text-xs fg-muted`.
  Row heights within a table vary by at most 4px.
- Text left; numbers right with `tabular-nums`; pills left; row actions right (ghost `size-8`).
- Row title: `RowLink`, strong text that turns teal and underlines on hover (voided rows muted and
  struck through). The row is the target and teal stays for actions, so titles are not teal at
  rest. A count that opens a filtered list: `CountLink` (teal; zero is muted text). A link in a
  meta row (`Audit log`): `MetaLink` (muted, icon first).
- First column grows; meta columns (template, org, dates) `whitespace-nowrap`, truncate with a
  `title`.
- A state that every row would repeat (holder state) is an icon with a tooltip, not a pill.
- Dates: one formatter, `Oct 31, 2026, 6:17 PM`. No seconds, no numeric `10/31/2026`.
- Footer: `<n> <noun>` left, plus the scope (`19 passes in Northwind`); `Load more` (`sm` outline)
  right. Same component on every list: `LoadMore query={infiniteQuery}` pages by cursor, announces
  the new count, keeps focus at the list end and offers `Try again` when a page fails.
- No sort controls; lists use the server order.
- Below 768: stacked rows (title link, secondary line, pills, one key meta value). Wide record
  tables (runs, delivery) scroll inside their container with a 32px edge fade.
- Sticky header only when the table has its own `max-h`.

## Filters

- The top-bar scope switcher is the only org control. No page-level Org select. The scope is the
  path (`/admin/platform/...`, `/admin/o/$orgId/...`, `useAdminScope()`, `useOrgScope()`); never a
  search param. Pages without an org scope live under `/admin/platform` and the switcher hides.
- One toolbar row above the table: search (`w-64` at ≥640), then selects that always read
  `Label: value` (`Status: Voided`) and get an `accent-subtle` fill when set, then `Clear`.
- Below 1280: the first two filters inline, the rest in `Filters (n)` with `Clear` in its footer.
  Below 640: search full width, filters in a two-column grid.
- Dates: one range control, `Date: any`. Entities: `EntityPicker` comboboxes. Never raw id inputs.
- A truly empty list hides the toolbar.

## Forms

- Label above the control (`text-sm font-medium fg`), help `text-xs fg-muted` below, error
  `text-xs danger` replaces help and sets the danger border. Errors use `aria-describedby`, not
  `role=alert`.
- What must be filled in, two conventions, set by `FieldConventionProvider`. Default `required`:
  `*` right after the label text in `danger` (hidden when the control is read-only or disabled).
  `optional`: no mark on required fields, a muted "Optional" at the end of the label row on the rest
  (`FormField optional`). Wizards default to `required`; a wizard that marks its optional fields
  passes `convention="optional"` on `WizardDialog` or `WizardFrame`, and only then. Do not hand-draw
  a star.
- A term the person may not know gets an `InfoTip label` beside the label (`FormField info`), never
  inside it: a toggletip that opens on click, tap, Enter or Space and announces its text.
- Read-only and disabled text fields never look editable: no fill in dark, sunken in light
  (`--wl-field-readonly`), `border` instead of `border-strong`, muted text.
- Errors appear on submit, not while typing into a fresh form; after that they follow the value,
  so a fix clears its message on the same keystroke.
- Blocked submit: focus and scroll to the first invalid field and announce one polite summary
  (`2 fields need attention`).
- Every form gets this from the kit: `useFormErrors(found)` spread on `Form` (`{...check.form}
  onValid`), fields read `check.errors`. A Save or Next outside the form submits it by id
  (`SaveBar formId`, `Wizard formId`). `InlineAddField validate` does the same for one field.
- Fields sit in a `FormGrid`. Fixed widths only for number + unit (`w-28`, unit inside the field,
  no spin buttons) and colour (swatch + `w-40` hex).
- Group headings (`FieldGroup`): `text-sm font-semibold fg-strong`, 24px above, hairline. Hidden
  when it repeats its only field's label.
- Booleans: `SwitchRow` for persisted settings (label and help left, switch right, help `xs`
  muted, controls flush right). `Checkbox` in wizards, dialogs and other forms. One kind per form.
- Date-time: `DateTimeField` shows `Nov 15, 2026, 4:08 AM` and a timezone select reading
  `Los Angeles (PT)` (stores the IANA id). `No date` / `Never expires` hides the controls.
- Examples are placeholders (`x-placeholder`); a default is a real value or nothing.
- Page forms save through `SaveBar` (fixed bottom, offset by the sidebar at ≥1024, Discard
  outline + Save primary). Dialog forms use footer buttons. No inline Save buttons on pages.
- One page, one bar: a page with two or more forms wraps them in `SaveBarGroup`. Save submits
  every dirty form top to bottom, Discard resets them all, the route guard asks once and success
  says `Saved` once (`useSavedToast` for a form's own message). A refused form takes focus while
  the others save; a failed one stays dirty. `onValid` resolves `SaveResult` for this.

### Wizards

- Kit `Wizard`: `Stepper` on top (numbered circles joined by a hairline; done steps show a check
  and are clickable, state kept). Below 640: `Step 2 of 5 · Template` and a 2px progress bar.
- `WizardBar` sticky at the bottom: `Cancel` (ghost, left), `Back` (outline) and `Next` /
  `Create` (primary) right. Cancel only navigates; the page's `useUnsavedChangesGuard` asks once.
- A step change scrolls to the top and focuses the step heading.
- The scope prefills the org; a step with one choice is skipped.
- Choices are `OptionTile`s or `ChoiceGroup layout="tiles"`. A tile stacks the icon above the name
  (`layout="stack"`, default; `row` puts them side by side), the name wraps to two lines, the
  description clamps at three. Chips, tags and gate reasons go in `extra` (`OptionTile extra`,
  `ChoiceOption extra`), outside the clamp, never in `description`. Tiles in a grid are one height
  per row (the face fills its cell; `ChoiceGroup` sets `auto-rows-fr` from 26rem). The check mark
  appears only on the chosen tile of a one-of group; an any-of tile keeps an empty box.
  Enter or double-click advances.
- Review is a key-value summary with an `Edit` link per section.

#### Wizard dialogs (`WizardDialog`, `useWizard`)

One kit family in `ui/wizard/*` and `ui/step-marker.tsx`; the New API key dialog is the reference
adopter.

- Frame: `xl` dialog, constant title. A frame 43.5rem wide or more (a container query on the
  dialog body, not the viewport) shows the rail: markers down the side, what was chosen under a
  done step. Narrower: `Step 2 of 4 · Access` over a 2px bar. Full screen under 640. From 640 the
  dialog has one height (40rem, less on a short viewport): the body scrolls inside it, the footer
  never moves between steps, and the rail column runs the full height behind a hairline.
- Step: rail title is a noun; the heading is an instruction of four words or fewer, no period; the
  hint on a blocked Next is four words or fewer with a period. Finish label is a verb and a noun.
- `useWizard().commit()` is for a tile's `onCommit` (pick and move on in one event): it advances
  after the render the pick causes. `next` there reads the previous pick, so never pass `next` to
  `onCommit`.
- Next is never hard-disabled for an incomplete step: `aria-disabled`, focusable, hint as its
  description. A press (or Enter) shows the step's errors, focuses the first and announces the
  count, or the hint when no field is at fault. `disabled` is for busy only. There is no hidden
  submit button: the footer's primary is the form's default button, and Enter cannot send twice.
- The step that finishes answers for every step. If an earlier step has turned invalid, Create
  refuses, jumps to the first one and shows its errors. A forward jump (rail, `go`) from a step
  with errors is refused the same way.
- A passed step stays done. After `Edit` from Review the primary reads `Review` and goes straight
  back while every later step is still valid.
- A step change scrolls the dialog body to the top and focuses the heading.
- Server errors: field errors jump to the earliest step that owns a field (`fieldStep`) and mark
  it invalid. A field no step owns, or one the step draws no control for, shows as one line at the
  foot of the step. Typing in the form clears the server errors of the fields the step owns (and of
  the input's `name`); call `clearServer(field)` only from a custom control that fires no input event.
- `SectionHead` heads a block inside a step: icon, title and a short fact in `meta` ("12 inside now"), with an optional switch. At most three per step.
- Review (`WizardReview`) comes before the finish, with a note only for a consequence; a section
  takes `edit: false` when the scope fixes it. A reveal (secret, link, QR) is the `result`
  (`{ title, icon, body }`): the dialog narrows to `md`, takes the title, drops the X, focuses the
  title and ignores Esc and outside clicks. Both shells use `ResultDialogContent`.
- Edit mode (`mode: 'edit'`): every step is reachable, Save is blocked with `No changes.` until
  `dirty`, and a blocked hint names the step that owns the error ("Limits: Fix the IPs."). `notice`
  puts a warning Callout at the top of the step.
- `onClose` runs each time the dialog closes, however it closed (Cancel, X, Esc, a Done button, the
  parent). The wizard resets as the dialog opens again, so the closing frames keep their step.
- `FormDialog` is the shell for one-form dialogs (`sm`, `md`, `lg`; never `xl`): Cancel and the
  primary in the footer, field errors under their fields, one line for the rest, `onClose` and a
  reset on close. It takes the same `result` and `notice`.

#### Wizard page (`WizardFrame`)

`ui/wizard/wizard-frame.tsx`: the dialog's frame in a page body, on the same `useWizard` model and
`wizard-stepper.tsx`.

- The page's `h1` is the constant `title`; the step heading is an `h2` under it. The rail shows from
  a 43.5rem frame (a container query, not the viewport); narrower it is `Step 2 of 4 · Access` over
  the 2px bar.
- `breadcrumbs` (Passes › New) lead above the `h1`; `badge` sits under it as the object's state.
  `convention` is as on the dialog. The step body is at least 32rem tall from the rail breakpoint.
- Cancel, Back and Next sit in a row under the step, after a hairline. Cancel only navigates; the
  page guards unsaved input.
- The review step (`review: { step, sections, onEdit }`) renders `WizardReview` in place of the
  children.
- A `result` ends the frame: a `DoneView` `md` under a centred title, or the key reveal. The steps
  and the form are gone.

## Status pills

Icon + Title Case text, always from `src/web/lib/status.ts`. Never render a raw enum.

| Tone | Meaning | Examples |
| --- | --- | --- |
| success | Healthy or working | Active, Verified, Healthy, Sent, Complete, Claimed, All good |
| warning | Needs attention soon | Degraded, Expiring, Partial, No recent run |
| danger | Broken | Failing, Failed, Errored |
| info | Neutral fact | Configured, Processing, Running |
| accent | Selection or primary | Primary, This device, Default, Showing |
| neutral | Inactive, origin, role | Voided, Not claimed, No holder, Revoked, Disabled, Unknown, Built-in, Uploaded, Admin, User, scopes |

- On/off values render as text (`On`/`Off`), not pills.
- Running and processing icons spin (they carry state, also under reduced motion).
- `This device` shows the device's icon; `Showing` an eye; `Default` a badge check.
- Error codes: show the sentence from the code map; the code only in details and drawers, in
  `font-mono text-xs fg-muted`.
- Audit and activity show labels (`Signed in`), never `auth.sign_in`, outside the audit drawer.

## Entity identity (R1)

One entity, one glyph, one illustration, one motion verb, from `src/web/lib/entities.ts`. Nav,
palette, breadcrumbs, empty states, audit, activity, timelines, pickers and status rows read it.

| Entity | Icon | Art | Verb |
| --- | --- | --- | --- |
| Pass | `Ticket` | `passes` | Deal and fan |
| Template | `LayoutTemplate` | `template` | Assemble |
| Connection | `Cable`; connectors `FlaskConical` (Demo), `Braces` (HTTP JSON), `Webhook` | `plugs` | Connect |
| User | `User`, initials avatar | `people` | Rise |
| Organization | `Building2`, monogram on the org accent | `building` | Light up |
| Apple identity | `FileBadge` | `certificate` | Stamp |
| API key | `KeyRound` (keys only) | `key` | Turn |
| Audit log | `ScrollText` | `log` | Scroll |
| Activity | `Milestone` | `activity` | Dots pop |
| Status component | `Activity` | `pulse` | Pulse travels |
| Workflow run | `Workflow` | `runs` | Hop |
| Device | `Smartphone` | `phone` | Receive |
| Delivery | `Send` (push), `Mail` (email) | `envelope` | Open |
| Image | `Image` | `frames` | Slide |
| Version | `History` | `layers` | Stack |
| Mapping | `ArrowRightLeft` | `mapping` | Draw |
| Search, filtered | `SearchX` | `lens` (overlay) | Search |
| Not found | — | `torn` | Tear |
| Forbidden | — | `lock` | Lock |
| Error, offline load | — | `unplugged` | Drop |
| Holder pages | — | `wallet` (mascot) | Fill |

Action icons (`src/web/lib/action-icons.ts`):

| Action | Icon |
| --- | --- |
| Pull from source, Sync now, Refresh (portal), Reload list | `RefreshCw` |
| Update devices | `Send` |
| Send or resend email | `Mail` |
| Test connection | `Zap` |
| Recheck, Check APNs | `Stethoscope` |
| Rotate link or secret | `RotateCw` |
| Void / Unvoid | `Ban` / `Undo2` |
| Delete, Remove | `Trash2` |
| Revoke session, Sign out | `LogOut` |
| Download / Upload / Open public page | `Download` / `Upload` / `ExternalLink` |
| New, Add / Duplicate / Edit | `Plus` / `Copy` / `Pencil` |
| Theme | `Monitor`, `Sun`, `Moon` |

## Empty, loading, error

- `StateView` (`ui/state-view.tsx`) is the one renderer of empty, filtered, failed, not found, no
  access and loading: buddy and prop, title, at most one line, one action, an optional link. Sizes
  `inline` (card or row), `panel`, `stage`, `hosted`; `data-state`, `data-size`, `data-tone` on
  `data-testid="state-view"`. Failed is slate and the only state with Try again; forbidden is
  slate; the rest are neutral. Loading is a `Checking…` band. It fades in, 120 ms under reduced
  motion. `artLoader` loads the art on demand (scan keeps StateArt out of its entry).
  `EmptyState`, `FilteredEmpty`, `DetailNotFound`, `ErrorState` and `NoAccessState` are adapters
  over it until their importers move; `ui/kit-retired.test.ts` lists the importers still to move
  and fails on a new one.
- `EmptyState` requires `art`. Page level: bordered panel, 96×72 art, title `text-sm font-medium`,
  one action. Inside a card: `inline` (no border, 64×48 art, one line). Navigation actions are
  outline; only create is primary.
- Filtered: the entity art dimmed with the lens over it, `No <things> match`, `Clear filters`.
- No organization: `/admin` and every org-scoped page render the one `OrgChooser`
  (`ui/layout/org-chooser.tsx`), never an empty state of their own. A raised band with the title
  (and `Find an organization` past six), the buddy (M) on its foil edge, then the organizations as
  badges: the org's hue band and mark, the name, your roles, `Last used` first. Choosing one opens
  the same section there, else the first its roles open. Platform admins also get a Platform card.
  Arrow keys move through the grid; Down from the filter enters it, Enter opens the first match.
  Developer sandboxes are not offered. In a tab, `inline` (an h2, no buddy).
- Truly empty list: the empty state holds the only primary; the header create turns outline and
  the toolbar hides.
- One state language in the SPA and on SSR pages (`StateArt`, `ui/art/state-art.tsx`); ways back
  are outline buttons:

  | State | Buddy and prop | Title, way back |
  | --- | --- | --- |
  | Route not found | lost, peeks through the lens | `Page not found`; `Go to My passes` / `Go to Overview` (+ `Search` in admin) |
  | Entity not found | sad, mends the torn pass | `{Entity} not found`; `Back to {plural}` |
  | Forbidden | sad, tugs the lock | `You do not have access`; `Sign in as someone else` |
  | Error | sad, plugs the cable | `Something went wrong`, one sentence, Retry |
  | Expired link or pass | the gold pass droops | `Link expired`; `Go to My passes` |
  | Rate limit | sad, the hourglass | `Too many requests`, when to retry |

  Never a red box. The words are in `src/shared/copy/states.ts` (`STATE_COPY`, `notFoundTitle`,
  `backTo`).
- Detail pages: `detailError(query, { entity, to, back?, header? })` renders the failed load: 404
  is `DetailNotFound` under the page's header (breadcrumbs, `<title>`), other errors `ErrorState`
  with Retry, and a 403 is thrown to the route's error page (`RouteError`, Forbidden). Page code
  never imports `ui/layout/error-pages.tsx` (it would pull the shell out of the entry chunk).
- Error: `ErrorState` is a slate StateView (no red tile) with the `unplugged` art, one
  sentence (what happened, what to do), Retry (outline). The request id hides under `Details` in
  `xs` muted mono. Unreadable responses: `Could not read the response. Reload.` Inside a card it is
  `inline`.
- Offline: a slim `Offline` bar under the top bar; paused actions read `Waiting for connection`;
  a page that cannot load shows `Could not load this page. Check your connection.` with Reload.
  The shell stays.
- Loading: `Skeleton` in the final shape and height (no layout shift); it appears after 150 ms.
  `Spinner` only inside buttons and polling rows. A refetch keeps the old rows, adds a 2px
  loading rail and `aria-busy`.
- Worker HTML routes never return problem+json to a browser: the SSR error page renders instead.

## Feedback

- **Toasts** (`toast` from `ui/toaster.tsx`; no direct `sonner` import):

  | Call | Use |
  | --- | --- |
  | `toast.success(msg)`, `.info(msg)` | A confirmation, 4 s |
  | `toast.sent(msg)` | A holder was emailed: the buddy posts its pass |
  | `toast.error(error, 'Could not {verb}')` | A failed action: the title names it, the line under it is the error's sentence. Stays until dismissed |
  | `toast.undo(msg, onUndo)` | A reversible change; a failed undo is its own error toast |
  | `toast.action(msg, { label, onClick })` | One follow-up (`View run`) |
  | `toast.dismiss(id)` | The offer no longer applies |

  Toasts never cover the form in use or the SaveBar. From 1024 px they sit bottom right above the
  SaveBar (`--wl-bottom-bar`); below 1024 px, where the page is one column, they sit under the top
  bar, so they clear a bottom sheet and the controls at the foot of the screen. The scanner
  screens keep the bottom. Success wears
  the buddy's face, unless a page buddy is in view (one buddy per view, `ui/art/presence.ts`):
  then a check.
- **Copy**: `CopyButton` for a value on screen, `copyText(value, what)` (`lib/clipboard.ts`) from
  a menu item (toast `Link copied`). The check resets after 1.5 s. Never `navigator.clipboard`.
- **Confirms** (`lib/confirms.ts`): `deleteConfirm(entity, name)`, `voidConfirm(count)`,
  `archiveConfirm`, `clearHolderConfirm`, `removeEmailConfirm(email, self)`, `revokeSessionsConfirm`,
  `revokeKeyConfirm`
  give every dialog for one act the same title (`Delete {name}?`), verb, and consequence line,
  plus `This cannot be undone.` when it cannot. Blast radius decides typing: type the name only
  when the act cannot be undone and takes more than the item (org, pass, connection). Template and
  identity deletes and API key revokes are plain: revoking a leaked key stays one click.
- Done checks on buttons use `Button done`, not hand-rolled icons.

## Create and delete flows

- A create flow marks what it made (`markCreated`) and opens the new page, replacing itself in
  history. The page leads, once, with a `CreatedCallout` (`Pass created`, next steps as small
  buttons, dismissible). A reload or second visit does not show it.
- A delete navigates to the list with `replace`, so Back does not return to a missing page.
- A list with no remaining items shows the truly-empty state.

## Progress

A long action the server or the browser runs shows what it is doing, live. One kit, `ui/operation/index.ts`, in admin, the holder portal and the developer site; nothing in it imports a space.

- **Panel.** `OperationProgress operation framing='plain'|'card' zone onStop onRetry onClose onBackground next doneNote`. It shows the exact current step with its count (`Removing Test passes · 4 of 12`), elapsed time, the buddy and a `StepList`. In a dialog it is the body; in a card it takes the card. States: queued, running, waiting, done, failed (Retry first after the list, `Details` with code, id, attempt and start time in the org zone), stopped.
- **Words.** The API says `succeeded` and `cancelled`; people read Done and Stopped (`OPERATION_STATUS`, `lib/status-operations.ts`). A button that closes a dialog is Close; Stop ends work and what was done stays done.
- **Sources.** Server: `useOperation(id)` polls with backoff (1 s, 2 s, 5 s; a hidden tab 30 s; 304 on an unchanged revision); a start mutation calls `trackOperation(op)` with its 202 body. Browser-run flows: `useLocalOperation(def)` returns the same `Operation` and a driver (`step`, `progress`, `wait`, `fail`, `finish`, `retry`). Try on my phone, the tag request, photo import, channel reset, the import check and the scanner's offline rows (`OperationRow`, `elapsed={false}` for a standing state) run on it; none keeps its own step list.
- **Tray.** `OperationTray` goes in the top bar's `controls` slot. Hidden when nothing runs and nothing is unseen; a popover from 640 px, a bottom sheet below. An end the person did not watch becomes a toast (View, or Retry on a failure); none while that operation's panel is on screen. Mounted by `ActivityTray` (`ui/layout/activity-tray.tsx`, lazy, signed-in only) in the admin and portal bars with `lib/operations-client.ts` (CSRF, 401, step-up); on the developer site by the `operations` island (`developers/shell/operations.ts`, sheet `generated/operations-kit.css`). The open sheet is `?op=<id>` (`replaceState`, other params kept); a reload restores it, an unknown id closes it.
- **Live region.** One polite region per panel says a step starting, a wait and the end. Never a count or a tick.
- **Steps.** `StepList` takes `meta` (`4 of 12`, `By Dec 2`), `group` headings and draws the tick of a step that finishes while it is on screen. `StepMarker` has `waiting`: a dashed clock with the word "waiting".
- **Motion.** The buddy's `busy` scene loops while an operation runs and stops at its end; reduced motion holds the rest pose and the working spinner keeps turning. `RunBar` (the foil bar with the buddy riding it) is the kit's; `admin/passes/run-kit.tsx` re-exports it as `RunProgress`.
- **Holder portal.** Refresh, Send it again, I lost my phone and Remove start `holder.*` operations (starter audience: read only by the session that started them, never by an org member or a key). `HolderOperationsProvider` (in `PortalLayout`) follows each start and draws the sheet; a refresh opens it only on a failure. A holder reaches no stop or retry route, so the sheet's Retry starts the kind's page action again (a lost phone that failed after the code was replaced sends the pass again instead). Lost phone needs an email-link session under 10 minutes old; otherwise the portal mails a link that lands back on the pass. Signing in on another device reads none of them.
- **Story page.** `npx vite --config tools/dev/operation-story/vite.config.ts`, then `/tools/dev/operation-story/?state=running` (states in `STORY_STATES`).

## Tabbed detail pages

- The active tab lives in the URL as `?tab=<id>` (`passDetailSearchSchema` in
  `admin/passes/search.ts`, `validateSearch` in `routes/admin/passes/$passId.tsx`).
- Changing tab replaces history. An invalid or missing tab falls back to the default.
- Below 640, five or more tabs render as a select (`Section: Fields`); otherwise a scrolling
  strip with a 32px edge fade and chevrons.
- Pass detail tabs: Fields, Holder, Delivery (with devices), Images, Versions, Connection, Activity.

## Dialogs and drawers

- Sizes as in Layout. Form dialogs are `md`.
- Header title (+ optional one-line description); X close except on alert dialogs and destructive
  confirms. Footer right: Cancel outline, then the action (primary, or danger with the verb:
  `Void`, `Delete`).
- One title size on every overlay: dialogs, confirms, sheets and drawers are `text-base
  font-semibold` (`OVERLAY_TITLE`).
- A form dialog with input passes `dirty`: Esc, an outside click and X ask `Discard unsaved
  changes?` (the same confirm as a blocked route change); Cancel discards without asking.
- Confirms name the consequence and, for many records, the count (`Void 12 passes?`).
- Typed confirms (`TypedConfirmDialog`): the title (≤24 characters), the slug, else `delete`;
  case-insensitive; a check appears when it matches.
- Secrets shown once (`SecretReveal`): labelled fields, masked with Show, copy buttons in their
  own column, `I saved the secret` gates Done.
- Focus: a field marked `data-autofocus`, else the dialog itself, never Cancel. Opened by pointer,
  nothing shows a ring. Focus returns to the opener (or the menu trigger) on close.
- Below 640: dialogs and confirms are bottom sheets (full width, actions stacked with the primary
  on top, 44px, safe-area padding); `MoreMenu` and row menus open as an action sheet. Every bottom
  sheet dims the screen behind it with the dialog scrim.
- Sheets: left for navigation (drag to close on touch), right for record detail (`w-96` at ≥640,
  full width minus 16px below).

### Sheets and fact badges (U-K6)

- `Sheet` takes `size` (`sm`, `md`, `lg`): a side panel is `w-72`, `w-96`, `w-[45rem]` (`md` and
  `lg` are full width minus 16px below 640; left `lg` is `w-96`); a bottom sheet is at most 50dvh,
  at most 88dvh, or 88dvh tall. Bottom sheets show a grip handle over the header.
- `header` replaces the visible title; the title stays for screen readers.
- `guard` is for a secret not yet copied: Esc and an outside tap do not close, the X is gone and
  `onBlocked` hears the attempt.
- Facts about a thing are `Badge`s (`ui/badge-facts.tsx`), not status pills: `EnvBadge` (mono),
  `SdkBadge` (text, info), `PlanBadge` (plan icon, accent) and `TestBadge` (flask, warning).
- `PALETTE_CLASS` in `command-palette.tsx` is the palette's markup; the developer search island
  renders it and `src/generated/search-kit.css` is built from it by `npm run gen`.

## Typography

| Role | Class |
| --- | --- |
| Page title | `text-2xl font-semibold tracking-[-0.015em]` |
| Section heading (no card) | `text-base font-semibold` |
| Card title | `text-sm font-semibold` |
| Overlay title (dialog, confirm, sheet, drawer) | `text-base font-semibold` |
| Form group heading | `text-sm font-semibold fg-strong` |
| Field label | `text-sm font-medium fg` |
| Body, table cells, values | `text-sm` |
| Meta, help, secondary lines | `text-xs fg-muted`; always below the title, never larger than meta |
| Stat value | `CountUp`, `text-3xl font-semibold tabular-nums` |
| Code, ids, hashes, JSON | `font-mono text-xs`; JSON tinted by token (keys, strings, numbers) |

Brand sans everywhere, including SSR pages (served font, system fallback). Every page uses this one
scale. Customer pages set `font: -apple-system-body` on iOS only (`-webkit-touch-callout`), so the
iOS text size applies; macOS Safari would read it as 13 px. Emails use
the system stack.

## Icons, focus, motion

- Lucide, `size-4` in buttons, nav and menus; `size-3.5` in pills; `size-5` inside a `size-9`
  `EntityIcon` tile. Icon-only buttons use `IconButton` (label + tooltip).
- Focus: 2px `--pk-focus` outline, offset 2 (buttons), 1 (fields). Shown for keyboard focus only.
  Route changes focus the `h1`. After a mouse or touch interaction (`html[data-modality=pointer]`)
  buttons and controls show no ring, including in dialogs opened from menus and on the restored
  opener; the next key press brings it back. Text fields keep theirs.
- Motion: follow [motion-and-expression.md](motion-and-expression.md). Three speeds: chrome
  80–280 ms, art 400–600 ms once, signature moments 480–900 ms. Only transform and opacity
  animate. No ambient loops. Reduced motion removes movement and keeps short fades and spinners.

## Passes and expression

- Every pass renders through `PassCardStage`: glow in the pass colour (plus a rim in dark), tilt
  and highlight on fine pointers, press tilt on touch, 3D flip between faces, deal in on arrival,
  mint on new content. Thumbnails are `still`.
- Truthful: real colours, Wallet's field limits per style, one line per front field with an
  ellipsis, a barcode that is never clipped, front links as plain text, labels at least 11px. See
  ux-principles.md "Truthful previews".
- Wallet previews (playground, channel panes, designer card): `FacePair` shows front and back side by side when its container is 27.5rem wide, else one face with a `Front` / `Back` toggle (`label` names it where several share a page, "Apple side"). `FitBox` scales a printed page whole.
- Pass detail (`PassPreviewPanel`) is the remaining exception: it keeps the `Front` / `Details` toggle (`SegmentedControl`). Target toggle: `iOS 27` /
  `iOS 26 and earlier`, only when the faces differ.
- Teal is the only interactive accent. The foil gradient is reserved for the mint sweep, art hero
  edges, celebration sparks, the login cards and the sign-in card and email top edge.
- Dark raised surfaces get a 1 px lit top edge (`--wl-edge`); the primary button glows on hover and
  keyboard focus.

## Kit reference

Everything is exported from `src/web/ui/index.ts`; registries and hooks live in `src/web/lib/`.

| Need | Use |
| --- | --- |
| Entity glyph, art, label, plural | `ENTITY[kind]` (`lib/entities.ts`); `connectorIcon(id)`, `DELIVERY_ICON` |
| Action glyph | `ACTION_ICON.refresh`, `.rotate`, `.void`, `.delete`, `.signOut`… (`lib/action-icons.ts`); `THEME_ICON` |
| Audit or activity line | `actionOf(code)` → `{ label, icon, tone }`; `actionLabel(code)` |
| Org roles: picker, chip, summary | `RolePicker`, `OrgRolePicker`, `RoleChip`, `RoleSummary` (`ui/roles/index.ts`, not in `ui/index.ts`) |
| Status | `StatusPill status icon?`; `StatusIcon` for a state every row repeats (tooltip carries the hint) |
| Empty | `EmptyState art title action? description? variant? inline? heading? surface?` (`surface="stage"`: the Workbench's dot-grid canvas); `FilteredEmpty entity onClear`; `DetailNotFound entity to back? heading?`; `NoAccessState title description? actions? heading?` (a place not open here: the lock on the stage, never a 403 page) |
| Error | `ErrorState error? title? onRetry? retryLabel? inline?` (Retry spins `RefreshCw`; a failed retry shakes); `detailError(query, { entity, to, back?, header? })` for detail pages |
| Feedback | `toast.success/info/sent/error(error, 'Could not …')/undo/action/dismiss`; `copyText(value, what)`; `CopyButton`; the confirm helpers in `lib/confirms.ts` |
| Lists | `DataTable … loading fetching filtered empty emptyFiltered toolbar footer` (rows carry `data-row-id`, new rows `data-new`); `FilterBar search filters onClear` (`DATE_RANGES`, `rangeStart`); `LoadMore query={infiniteQuery} shown noun={['pass','passes']} scoped`; queries use `listQuery({...})`; `RowLink to params inactive?`, `CountLink count noun? icon? to search`, `MetaLink to icon?` |
| Rows | `ListRows` + `ListRow leading title pills meta trailing rowId isNew` (the trailing control drops under the body below a 16rem list); `RowActions label actions` |
| Account rows | `EmailList`, `SessionList`, `InlineAddField` (presentational; the page owns mutations) |
| Layout | `TwoPane aside asideFrom='xl'\|'lg' stickyAside`; `FormGrid` + `FormSpan full`; `FieldGroup title onlyFieldLabel` |
| Forms | `useFormErrors(found)` + `Form id {...check.form} onValid` (errors on submit, then live; blocked submit: focus, scroll, one polite summary); `FormField label required\|optional info error help` (`FieldConventionProvider`); `NumberField unit`; `DateTimeField clearLabel defaultZone` |
| Choices | `SegmentedControl label options value onValueChange tone="warn" marked` (warn tone and a dot on the saved value while the pick is weaker than saved); `NumberStepper label value min max unit` (small bounded counts, tapped rather than typed; `NumberField` for anything wider); `CredentialChip kind struck` (below the level: muted, label struck, listed apart from the qualifying chips); `OptionTile` (`layout`, `extra`; Enter or double-click commits); `ChoiceGroup label sections` (option `disabled` takes the reason, `extra` the chips); `Combobox options` (option `icon meta full`; `multiple`, `create`, `onSearch loading`); `EntityPicker kind` (on `Combobox`); `InfoTip label` |
| Wizards | Page: `Wizard steps current onStep aside onCancel onBack onNext formId nextLabel busy`; the page owns `useUnsavedChangesGuard`. Dialog: `useWizard({ steps, errors, hints, fieldStep, onFinish, open })` + `WizardDialog wizard title finishLabel result`; `WizardReview sections onEdit note`; `WizardResult title icon`; `StepMarker` / `StepList`; `FormDialog title onSubmit submitLabel check` |
| Confirms | `ConfirmDialog`; `DiscardDialog` (unsaved changes); `Dialog dirty`; `TypedConfirmDialog word={confirmWord({ title, slug })}`; `SecretReveal fields onDone` |
| Notes | `Callout tone title items actions` |
| Identity | `EntityAvatar kind id name accent size`; `EntityChip kind id name to`; `EntityIcon kind` |
| Next steps | `Checklist title steps onDismiss`; `Celebrate when` (milestones only) |
| Progress | `OperationProgress`, `OperationTray`, `OperationRow`, `OperationSheet`, `useOperation`, `useLocalOperation`, `trackOperation`, `RunBar` (`ui/operation/index.ts`); `StepList items[meta, group]` |
| Loading | `Skeleton`, `SkeletonRows`, `SkeletonDetail`, `SkeletonKeyValue`, `SkeletonTimeline`, `SkeletonChartCard`, `SkeletonTileGrid`; `Handoff loading skeleton`; `LoadingRail`; `PendingNote` (polling rows only) |
| Buttons | `Button size='sm'\|'md'\|'badge'\|'lg' busy='spin'\|'pulse'\|'bob' done={value} undo paused`; `IconButton size='sm'\|'md'\|'badge'`; `mutationButton(m)` spreads `loading`/`paused`; `SaveBar dirty saving paused formId?`; `SaveBarGroup` around a page's forms; a control under 44 px grows to a real 44 px box under `pointer-coarse` (`size-11`, `min-h-11`): the box itself, not a `::before` hit area |
| Cards | `Card`, `CardHeader title actions`, `CardLink to\|href` |
| Badge | `AppleWalletBadge href label? locale? onClick?` (the black art on every ground) |
| Pass toggles | `PassSideToggle` (`Front` / `Details`); `PassTargetToggle` (`iOS 27` / `iOS 26 and earlier`), shown only when `usePassFacesDiffer(passJson)` |
| Motion hooks | `useArrivalMode`, `useInsertHighlight(ids)`, `removeWithTransition(update)` (`lib/motion.ts`) |
| Offline | `useOnline()` (`lib/online.ts`); the shells mount `OfflineBanner`; an unloaded route chunk offline renders the route error inside the shell (`lib/offline-routes.ts`) |
| Org scope | the path names it: `useAdminScope()`, `useOrgScope()` (`lib/org-filter.tsx`); `switchTarget`/`withOrg` (`lib/scope.ts`); no `orgId` search param; `OrgChooser next? title? inline?` when a page has none |
| Shell | `AppShell bar sidebar? width holder` (`ui/layout/app-shell.tsx`); `UserMenu` (the one account menu); `useDocumentTitle` (`lib/route-focus.tsx`) |
| Theme | `useTheme()`; `THEME_OPTIONS` (menu and palette), `THEME_ICON`; `readPref`/`writePref` (`lib/theme.tsx`) |
| Palette | `usePalette()?.open()` opens the admin palette (null outside the shell) |

## Light and dark

- Both themes from the same tokens; dark is the default. Check every page in both.
- One theme setting for every page. The account menu (the same on every page) offers System /
  Light / Dark, below the spaces (My passes, Account, Admin, Workbench, Developers), the current one checked.
  The choice is saved in the `wallet-theme` cookie (`system|light|dark`, 1 year, read by
  `/theme-init.js` before first paint). SSR pages (`/p`, auth, error) read the cookie, stamp
  `data-theme` and one matching `theme-color`; without a choice they follow the system
  (`color-scheme: light dark`, `theme-color` per scheme).
- Pass art ignores the theme. Emails ship both schemes (dark via `prefers-color-scheme`).

## Breakpoints

| Width | Rules |
| --- | --- |
| <640 (phone, 390) | Sheet nav; actions one row + `More`; stacked list rows; filter grid; bottom-sheet dialogs and menus; tabs >5 as a select; compact pass row |
| 640–1023 (tablet portrait, 768) | Sheet nav; search field `w-64`; tables show title + 2–3 key columns; horizontal pass summary card |
| 1024–1279 (tablet landscape) | Sidebar visible; wizard and upload asides; two filters inline + `Filters (n)`; tables hide low-value columns |
| ≥1280 | Full layouts: detail asides, pass preview column, three-column short fields |

## Customer side

- **Badge**: the kit `AppleWalletBadge` everywhere (`/p`, portal tiles and detail, Add all,
  email). Rules in ux-principles.md "Add to Apple Wallet badge".
- **Device rule** (`src/shared/device.ts`, portal and `/p`): iPhone, iPod and Mac can add with
  the badge. Wherever this is not the phone (Mac included) the add QR leads: it encodes the pass's
  `/p` page, so the iPhone that scans it opens the page in Safari and adds with the badge there (a
  Mac's own add needs Safari and iCloud's Wallet sync; the scan needs neither). A Mac gets the
  badge beside the QR; elsewhere (iPad, Android, Windows) the scan is the only way, so the pass
  page, the bundle's lead and the tiles show no badge and no line (tiles lead with Show QR). The
  email keeps the badge everywhere, with `Open this page on your phone to add the pass to your
  wallet.` where it cannot add; an in-app web view on a device that can, `Open in Safari…`.
- **Bundle page** (`/b`): the pass page's lead (`AddBlock`, no heading over it), then each pass's
  card (no flip) with its way to add and a native `Details` disclosure holding `PassDetails`.
- **Portal tiles**: two rows of the list grid (subgrid): the pass (stage, the link into it, named
  by it), then one action row, so a row of tiles lines them up. The tile repeats nothing the card
  says (name, org, fields, Active, its Voided stamp); it keeps what the card does not: `Test`,
  `In Wallet` (in place of the badge). The row leads with this device's way, as the pass
  page: the badge where it adds (iPhone, Mac), `Show QR` on a computer, else `View pass`; then
  `Refresh` and `More` (Show QR on a Mac, Remove) as badge-sized outline icon buttons. No page
  action (the nav has Account). `Add N passes` sits above the grid with no card or title, only on a
  device that adds, with Apple's line in an app's web view. Tile radius 18 px (the pass's ~14).
  Show QR opens `Add to Apple
  Wallet` over the pass's name with the pass page's scan (`portal/add/scan.tsx`): the buddy on the
  QR's tile, `Scan with your iPhone camera.` beside it, under it in the bottom sheet.
- **Portal pass detail** and **`/p`** are one header and one view (`portal/holder-heading.tsx`,
  `portal/holder-pass-view.tsx`; `/p` renders them to static markup with the same CSS, `npm run
  gen`).
  - Header: the pass's icon (44 px, app-icon corner), the org's name over what the pass is (the
    h1: the pass `description` `{Org} {kind}` split at the org, `Membership`; the holder's name
    stays a field), then `Voided` or `Expired` as a pill and `Updated Nov 1`. The breadcrumb and
    the tab title are the whole description. Actions at the right: `Refresh` and `More` (Copy
    link, Open public page in a new tab, Remove); `/p` has one quiet link, `Open in My passes`
    (sign-in first).
  - Body: the card left, sticky from 1024 (no Front/Details flip: the details list is the one
    details); right, the voided or expired notice (voided names the org's support: `Contact
    <org>`), the lead, the other ways, the details card, the org's help. Under 1024 the iPhone's
    lead comes before the pass, so the badge is on the first screen; the other ways and the
    details follow the pass.
  - Lead (`portal/add/`, `portal/wallet-choice.tsx`): one raised card for the way that fits this
    device (`shared/wallet-choice.ts`), the buddy (S) on its top edge at the end on a short foil
    ledge, clear of any code, looking at the badge or button when it is pointed at. Off the phone
    (Mac, Windows, iPad) the QR on a white tile, one hairline, no frame, and one line beside it:
    `Scan with your iPhone camera.`; a Mac adds `Or on this Mac` and the badge under a hairline
    (on `/p` and `/b` the server cannot tell a Mac from an iPad: that row starts hidden and a
    nonced script, `MAC_REVEAL_SCRIPT` from `shared/device.ts` `isDesktopMac`, shows it on a Mac),
    elsewhere no badge (it would download a file nothing opens). A phone's lead is one control with
    no card: the iPhone's badge, on Android Google or Samsung's badge, else `Show barcode`
    (primary), paper only `Print`; the buddy stands beside it. In Apple Wallet
    already: `In Apple Wallet` beside the happy buddy and `Show QR` (`Add to this iPhone`).
    Voided or expired: no lead; the buddy sits on the notice, sad.
  - Other ways: one unlabelled list under the lead (`aria-label` Other ways), hairlines between
    rows, each a whole link with icon and chevron: `Show barcode`, the other wallets' badges side
    by side, Apple's line on Android (`For Apple Wallet, open this page on an iPhone.`), `Print`,
    and on `/p` `Email me this pass again` (the portal has it in More). Rows rise one after
    another after the card.
  - Details: one card (`portal/pass-details.tsx`) drawing the card's own back sections
    (`pass-card/back.tsx` BackSections): featured actions, upcoming events, additional info, the
    back fields with their links, the face's overflow; then Expires. Nothing the face shows, none
    when the back is empty, an sr-only `Details` h2 for the outline. No status pill: the card stamps
    Voided and Expired, the notice says it.
  - The badge has no padding of its own: the gaps are its clear space. No `.pkpass` download.
- **Portal details**: format values by the pass field's date/number style; never ISO strings.
  Labels in sentence case.
- **Org first**: `/p` and the pass email lead with the pass's icon and the org's name, and show
  the pass's logo on the pass, never the PassBook mark. The portal header shows the full PassBook
  wordmark on every page.
- **Pass email** (`email/pass.ts` in the shared shell): the band is `/p`'s bar, the pass's icon
  (24 px, `md`) and the org's name, which wraps beside the icon; the buddy only when the org opts
  in, at M, so names up to about 20 characters stay on one line at 390 px. The card: the title, the
  pass drawn small in its colours (its logo at most 36 px tall, then its logoText unless the org's
  logo has the name; a `line` edge where its colour would melt into the card, and in dark
  clients), then the badge and `Open your pass` as one pair: the badge's 143 × 44 box, `lg`
  corners (the step nearest the art's), 12 px apart, left on the text edge. Side by side where the
  column fits both (390 up), stacked below. Inline blocks wrap without media queries (Gmail).
  Images come from `/p/:token/assets` with fixed boxes; the icon and logo answer
  `Cross-Origin-Resource-Policy: cross-origin` so webmail can show them.
- **Outlook** (Word-rendered): nothing depends on flex, `max-width`, `border-radius`, gradients or
  inline blocks. Conditional comments give it a 480 px ghost table around the column, the pair as
  two 143 px cells with a 12 px one between (the inline blocks are hidden from it), and the foil as
  a solid 2 px row of its first colour; corners are square. `pass.test.ts` resolves the comments
  as Word does and checks what is left.
- **Pass email preview** (org page `Pass email` card): the Worker renders the real email
  (`GET /api/v1/orgs/:id/email-preview`) into a frame that runs no script. It follows the page's
  unsaved buddy at once and the support email and URL once typing settles (400 ms; a value Save
  would refuse keeps the last email). The art is what the org's next pass carries: its uploads,
  else the icon and logo of the template its passes use most (else its first, else the generic
  starter), through admin routes, never a holder's link. Laid out at 390 px (up to 512 where the
  column allows) and scaled to fit, so the 22rem aside never squeezes it.
- Sign-in, magic-link confirm, link expired, no access, break-glass: one "hosted" shell shared by
  `/login` and the worker pages. See below.

## State screens on SSR pages (U-D1)

Dead links, refusals, throttles and ended passes render the app's own StateView at `hosted` size (`src/worker/ssr/state-view.tsx`); the pass and bundle pages use it inline. The page's action is the one outline button.

| State | StateView | Art |
| --- | --- | --- |
| not found | `not-found` | lost wallet, peek |
| no access | `no-access` | lock, tug |
| failed (5xx) | `failed` | unplugged, plug |
| throttled (429, join limits) | `failed` | wallet with the hourglass, sad |
| ended (voided, expired, removed) | `ENDED_STATE` | drooping gold pass |

- The ended props live once in `src/shared/state-presets.ts`: the SSR ended page, the pass page's `EndedCard`, the bundle page and My passes read them. Never restate them.
- The ended card says the title, then `Ask {org} for a new pass.`; the org's contact stays in the Help block of the same page, not in the card.
- Action HTML is slotted in after render at the last sentinel, so text from an org name cannot take its place.
- `state-view.test.ts` compares each state's SSR markup with the SPA render of independently written props.

## Sign-in pages (owner reference)

The owner's model is Polaris Key's hosted sign-in: `docs/design/references/polaris-sign-in.png`.
Source: `../polaris-key/docs/design/mockups/screens/identity/identity.{sign-in,device-code,device-code-states}.html`
and the `.hosted*` rules in `../polaris-key/docs/design/mockups/kit/mockup.css` (search `.hosted {`).
Same brand tokens; Wallet keeps its own wordmark and teal.

| Part | Rule |
| --- | --- |
| Brand | One band above the card: the wordmark (20 px, the 24 px face) at the left, the face's ink on the card's text inset and centred on the mascot's face |
| Scene | The wallet mascot sits on the card's top edge at the right of the band, its pocket on the right text inset, its cards peeking over (motion-and-expression.md, Signature moment 8) |
| Card | One raised card, large radius, generous padding; body, then a footer split off by a divider. Two faces: sign-in and code |
| Title | `h1` names the task ("Sign in", "Enter the code"); at most one short lede ("Check ada@… for a code.") |
| Fields | Label above; full-width input. The 6-digit code is one large mono field, centred and letter-spaced, grouped `123 456`, `autocomplete="one-time-code"` |
| Errors | A callout at the top of the card body (danger border, icon, one sentence: what happened and what to do); field errors under the field |
| Trust | At most one `hosted-note` (shield icon, muted) before the action where it prevents a mistake |
| Action | Email first: full-width primary `Email me a sign-in link →`; in an installed app (standalone display mode) `Email me a code →`, since a link would open in the browser. Polaris ID outline below an "or" divider. The code face: `Sign in`, `Resend code` (30 s), `Use a different email` |
| Footer | Lock icon plus one line on what signing in does |
| Motion | "The wallet fills" (motion-and-expression.md, Signature moment 8), reduced-motion safe |

The trust and footer lines are the only explanatory text allowed on these pages: one line each.

- Landing: `homeFor(roles, next)` (`src/shared/next.ts`) for every way in (email link, code,
  Polaris ID, break-glass, an already signed-in `/login`): a safe `next`, else `/admin` for admins
  and My passes for holders. Every way back from an SSR page (error, expired, no access) links
  `/login?next=…`; `next` survives a plain sign-out. A switch through Polaris ID's end-session
  loses the query, so logout keeps `next` in the short-lived `wallet-next` cookie and `/login`
  reads it once.
- `/login?reason=expired` (a session that ended mid-use) shows one line above the form.
- Link flows: an email link opens a confirm page (SSR, no script) so scanners cannot use it. An
  add-email link asks the right account: the requester confirms, a signed-out browser gets `Sign
  in to confirm`, another account gets `Switch account`. A dead link says what it was for. Success
  lands on `/account?verified=<email>`, which toasts `Email added` and drops the parameter.
- `POST /auth/logout?all=1` ends every session; `Sign out everywhere` is on the Sessions card
  only, the account menu owns `Sign out`.

- Public pass page: the app shell's bar (56 px with its border, sticky) with the org's icon and
  name; the portal's header and pass view (deals in, flips with a no-script `Details` toggle,
  tilts on fine pointers through `/pass-tilt.js`, dips in CSS when the badge is pressed; the
  buddy's scene plays once on load and `/buddy-replay.js` replays it on a click).
  A dead link uses the hosted card (`Link expired`, outline `Go to My passes`).
- Emails match the hosted card: the card's colours, `xl` radius and foil top edge, the kit
  button's type and radius, tokens from `npm run gen`. The sign-in email carries the seated buddy
  cut in two slices at the card seam (top in the header band, legs over the foil; static PNGs,
  `public/email/`); the pass email is the org's, with no buddy unless the org opts in
  (`email.buddy`, org page `Pass email` card with a sample). Fluid container `width:100%;
  max-width:480px`; 2 px foil line (its first colour where gradients do not draw) over the header bar. One title line. The pass
  email shows the pass (title and two or three key fields) before the badge, then `Open your
  pass` and `Open this page on your phone to add the pass to your wallet.`. The sign-in code is a letter-spaced chip,
  not a field; asked from the installed app (`prefer: 'code'`) the email is `Your sign-in code`:
  the chip first, large and full width, then `Or open this link` and an outline `Sign in`. Buttons 44px. Footer note `12px`. Nothing wider than 320px. No animation.
