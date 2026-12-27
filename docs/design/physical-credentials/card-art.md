# Physical card designs

Use **dark stock for registered cards** and **light stock for short-lived bearer tickets**. A registered card can keep its owner private. Add a name or portrait only when the holder and issuer need a visual ID. Supply an accessible sleeve or receipt and an explicit custody label on staff screens. The verifier reads the current assignment. Color, printed text and the [E3 tap mark](nfc-symbols.md) grant no rights.

## PassBook registered stock

![Standard. Open mark and word on ink with a printed color rule.](cards/standard.svg) ![Buddy. The complete character sits on a dark edge.](cards/buddy.svg)

**Standard** is the everyday issue. **Buddy** keeps the full dark-mode seated illustration, with its feet below the seam. Both leave the name, accounts and memberships off the card.

![Launch day. Overlapping dark-mode stickers, an upright wordmark pill and a straight lower-right edition label.](cards/launch.svg) ![Reverse shared by the three PassBook registered designs. Return and loss details with E3 above the account panel.](cards/reverse.svg)

**Launch day** layers 21 stickers. Characters wave, lean, run, look through a lens and peek over the edges. Their individual rotations leave two level anchors, the high-contrast PassBook lockup in the middle and the smaller Launch day pill at bottom right. Decorative crops stop at the die. Keep both pills whole.

## Registered ID and temporary tickets

![PassBook ID with a portrait, role and expiry.](cards/personal.png) ![Open house. Light bearer card admitting one with venue and start time.](cards/ticket.png)

**PassBook issue.** The photo edition is an optional private ID. The Open house card admits one person on the shown date. A desk can hand it to an attendee without opening a personal account. A holder who registers a new card can still choose Standard and keep their details private.

![Northline Ice Club. Member ID from the ID card blueprint.](cards/club-id.png) ![Northline Ice Club. Event ticket with section, row and seat.](cards/game.png)

**Same issuer, two different obligations.** The club member can recover a registered credential. The bearer can redeem Lower F12 once. Reading the ticket cannot reveal the purchaser, another seat or a profile through PassBook. E3 in the top right is the only PassBook identifier on either partner front. Use blank or issuer-only backs.

## Organization examples

![Arc Fitness. Blue monthly membership with a portrait and the moon artwork.](cards/gym.png) ![Grove Museum. Light timed ticket with the green entrance artwork.](cards/museum.png)

The monthly pass demonstrates a printed expiry. Choose a reusable, date-free member card if the club renews monthly. The museum's admission applies only to its timed window. Its receipt and issuer policy must specify the time zone, last entry and return terms.

![Northline operations credential from the staff badge blueprint.](cards/staff.png) ![Arc instructor ID from the access card blueprint.](cards/access.png)

Portrait stock uses the staff badge and access card blueprints. Keep the role legible at a glance. Rely on the controller's current access decision at the door. A printed role confers no authority to sign in to Scanner.

## Branding on the reverse

![Issuer-only reverse, with club contact instructions.](cards/club-back.svg) ![Optional co-branded edition. A separate PassBook panel appears below the club instructions.](cards/club-credit.svg)

Choose the **issuer-only** reverse with E3 on the front by default. Omit all PassBook names, URLs, characters, platform logos, app prompts and codes from both faces. The separate **co-branded** edition can credit PassBook in its own panel by agreement. Both proofs carry the ID blueprint's rosette and palette.

![Unlettered registered stock in dark ink.](cards/mark-dark.svg) ![Unlettered temporary bearer stock in light ink.](cards/mark-light.svg)

For plain stock, center E3 and leave the reverse blank. Supply the issuer, recovery limits, contact information, validity and terms at handover. Choose this option only when the issuer can meet physical disclosure and accessibility obligations. Avoid unlettered cards where two active items would be difficult for their owner to distinguish.

The organization names, events, dates, people and portrait in these proofs are synthetic. See [blueprint mapping and print authorization](physical-identity.md) for the sources of each face and the effect of custody on fulfillment.

## Artwork, manufacturing and acceptance

The vector stock studies use nominal ID-1 trim, **85.60 × 53.98 mm**. The vector artboard is 1,712 × 1,079.6 units at 20 units/mm. Raster proofs of the layout engine use its 54 mm rounded dimension. The 3.2 mm corner mask and 3 mm live-content inset are proofing choices. Use the manufacturer's die, registration, bleed and antenna drawings for production. [ISO/IEC 7810](https://www.iso.org/standard/70483.html) defines the physical format. [ICAO Doc 9303 part 5 §2.1](https://www.icao.int/sites/default/files/publications/DocSeries/9303_p5_cons_en.pdf#page=9) reproduces the nominal ID-1 dimensions. No travel document function is implied.

| Detail | Design control |
| --- | --- |
| Master art | Follow the [PassBook brand guide](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/docs/design/brand-guide.md). The open mark comes from `src/web/ui/layout/brand-mark.tsx` and `brand-mark.css`. Preserve the 20-unit mark, 8-unit gap, 16-unit Rubik Semibold word, half-mark clear space and theme colors. Type is converted to vector paths for portability. |
| Character | Use the [guide's rendered masters](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/docs/design/brand-guide/build.mjs) from `src/web/ui/art/wallet.tsx:WalletArt`. For the main Buddy, preserve the complete fan, feet, clasp and 96 × 72 proportions. Set the seat at 66 of 72 units and allow leg overhang. Launch stickers use stills of `src/web/ui/art/buddy-art.tsx:BuddyArt` and the scanner poses in `src/web/scan/buddy/{poses,sleep}.tsx`. Get brand sign-off for this special multi-character print, distinct from the single interactive Buddy. |
| Finishing | The teal, violet and gold detail is printed color. Avoid conductive inks, metal foils, magnetic stripes, punched slots and unapproved overlays in the default build. Match a signed physical color proof under indoor and daylight conditions. Check minimum line weight, type, stitch detail, corners and laminate scuffing. |
| Chip options | These fronts depict a contactless carrier. For a contact module request the exact cavity drawing, relocate the entire lockup or art, clear the module on both sides and proof a new edition. Do not print a fake chip, payment network mark, QR, UID, signature strip or identifier that can be confused with a payment number. |
| Rights and binding | Keep art revision, blank lot, program, printed side pair and internal carrier ID on the fulfillment record. No master keys, activation code or lookup capability travel to the printer. Map a replacement to the new carrier even if the artwork is identical. |
| Release | Verify domain control, the account suspension journey, issuer naming, partner permission, return handling and accessible alternate support before release. Use the actual stock, print process, antenna and finished laminate in [reader tests](testing.md). Compare read reliability and latency before and after printing. Quarantine mismatched fronts, duplicate stock, clipped text, finish defects and failed reads. |

The card face selects no protocol. The editions can share one [issuance process](enrollment.md) if their qualified stock is interchangeable. Price printing, finishing, personalization, rejects and distribution separately from [blank media](costs.md).
