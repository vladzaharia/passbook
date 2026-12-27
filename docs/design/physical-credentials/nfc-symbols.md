# The E3 tap mark

**Use E3 Notch**, the selected Corner design. An open card outline, a short interior stroke and two outward arcs give it a readable silhouette in one ink. The mark means that a reader can ask for a tap. It conveys neither an assurance level nor a payment acceptance claim. Position a separate labeled reader cue over the **measured** antenna target. On the card the upper-right position helps recognition. Present the whole card.

![E3 Notch in a single color and two colors on both dark and light layouts, with a size comparison.](symbols/e3-notch.png)

## Artwork specification

| Property | Proposed rule |
| --- | --- |
| Master | `symbols/corner/e3-notch-mono.svg`. One unfilled `currentColor` path. View box 24 × 24. Stroke 2, round joins and caps. Centerlines stay between 2.5 and 21.5. Preserve the open upper-right gap and the lower-left bar. |
| Printed scale | Proof 6 mm on ID and ticket faces, 7 mm on a generic reverse and 16 mm on plain stock. At 6 mm the path is 0.50 mm wide. Protect an additional 1.5 mm outside that small box. Keep critical artwork at least 3 mm from the nominal edge, subject to the final die. |
| Color | One ink on a pass, colored panel or scanner. Dark on light, white on dark. Reserve the two-tone studies for review and larger neutral instructional surfaces. Keep the complete platform wordmark in its original colors when present. |
| Interface | Use the existing feature-mark conventions if adopted in software. Keep 24 px where possible. Use a text label below 16 px until a small variant is qualified. Label actionable targets “Tap card”. Hide repeated decorative marks from assistive technology. |
| Partner | One glyph on one face, usually at the top right. The issuer owns the rest of the artwork. A blank or issuer-only reverse keeps the [organization edition](card-art.md) free of other platform identification. |
| Risk | Never use E3 to distinguish Basic from TrueTag, grant access, promise NFC support on a phone or suggest that any payment terminal accepts the card. Keep `tag` and `truetag` for their existing operator meanings. |

The [feature brand guide](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/docs/design/brand-guide/feature-brands.md) and `assets/brands/brands.json` own the construction rules. The drawings here live solely in the design set. Before any software adoption, review placement with the brand owner, register a single mechanism where appropriate, generate through the normal catalog and test `src/web/ui/brand-mark.tsx:BrandMark` at small sizes. Keep a plain label if the glyph alone causes ambiguity.

## Exploration and down-selection

![Initial alternatives A through H in single ink and two tones.](symbols/dark.svg)

The first set compared a pocket, fan, field, hovering card, corner, face, ticket and slot. E kept a card silhouette without requiring a particular service or character. The next two studies are independent.

![Corner geometry. Eight treatments, from the original E1 to the stripe in E8.](symbols/corner/dark.svg)

**Corner.** E2 is the simplest. E3 retains the inner bar for recognition at small sizes. E4 trades alignment for motion. The extra card in E5 and fold in E6 require more space. E8 suggests a stripe. Use the same E3 geometry on both colors of stock.

![Independent Buddy study. A smile, wave, peek, nod, pals, fan, joyful eyes and a miniature wallet.](symbols/buddy/dark.svg)

**Buddy.** B2 emphasizes a tap and B8 most closely references the wallet silhouette. Both remain studies. B8 must never replace the platform logo. Use the actual Buddy artwork for expressive card faces. Keep the functional glyph consistent on those editions.

## Production checks

EMVCo licenses its [Contactless Indicator for non-payment uses](https://www.emvco.com/trademark-centre/contactless-indicator-for-non-payment-uses/) separately and reserves the Contactless Symbol for payment at the point of sale. The [NFC Forum branding program](https://nfc-forum.org/build/branding/) has its own marks and license terms. These drawings are proposed PassBook artwork. They have no clearance, license grant or certification by either body. Obtain trademark review, including confusion with third-party marks, before a production order. Use official licensed assets separately if an agreement requires them.

Test the physical print after lamination on both finishes in monochrome, bright light, dim light and glare. Compare 5, 6 and 8 mm proofs, 16 and 24 px on-screen and an unaided first tap. Record recognition, accidental attempts at payment terminals, time to present, wrong-side attempts and accessibility feedback. Reject a size that closes the open gap, merges the notch, loses the inner arc or causes repeated confusion. Retain the explicit instruction on the reader even if recognition is strong.
