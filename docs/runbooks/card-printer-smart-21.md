---
tags: runbook, printing
---
# Card printer SMART-21

Set up an IDP SMART-21 for PassBook badges and cards, and calibrate it with the calibration card. Source: `research.md` in the print-cards work folder (SMART-21 user manual, Windows driver). Anything marked **UNCONFIRMED** has no source: check it on the real printer and write the answer back here. Nothing in this note has been run on a printer yet.

## 1. Install the driver

- Windows: IDP driver for SMART-21 from the IDP download board (https://www.idp-corp.com/index/bbs/board.php?bo_table=s4_1).
- macOS: IDP driver for SMART-21/31/51 (https://idp-corp.eu/index.php/download/printer-driver-for-card-printer-sign-printer-smart-21-smart-31-smart-51-for-macos/). That page lists v1.20.345 (Feb 2022). A newer v1.25.352 is **UNCONFIRMED**; use the newest one IDP offers.

Confirm the printer is visible to the system.

```sh name=list-printers confirm=no
lpstat -p -d
```

```text
printer SMART-21 is idle.  enabled since ...
```

## 2. Print the calibration card

Download it signed in as an admin or staff member who can print passes for your organisation (or with a key holding `passes:write`). Replace `<orgId>` with your organisation id. Open in the browser, save the PDF, open it in Acrobat or Preview, not the browser print view.

```text norun
https://passbook.mobile/api/v1/orgs/<orgId>/print-designs/calibration.pdf?size=cr80
https://passbook.mobile/api/v1/orgs/<orgId>/print-designs/calibration.pdf?size=cr80p
```

`cr80` is landscape (85.6 x 54 mm), `cr80p` is portrait (54 x 85.6 mm). Print both sizes once.

## 3. Driver settings

Set in the driver, not the app.

- Input/Output: Tray `CR-80`.
- Layout tab: direction horizontal for `cr80`, vertical for `cr80p`. This is the only portrait switch. The page and driver orientation must agree; how each app behaves on a mismatch is **UNCONFIRMED**.
- Advanced, Resin Black (K) Processing, Resin Extraction: `Black Dots` or `Black Object`. A browser or Acrobat is not IDP IDesigner, so the driver does not set this for you. Whether web-generated PDF text counts as text to the driver is **UNCONFIRMED**, so avoid `Black Text`.
- Printing tab: Print Side is not supported on SMART-21. Dither (K and KO ribbons only): Diffusion is the manual's pick for quality.
- Ribbon is read from its RF tag. No setting needed.

In the print dialog: scale 100% or Actual size; Fit to page, Shrink oversized pages and Fit to printable area off; paper size CR80 (do not trust the remembered size). Whether the IDP driver has a borderless auto-expansion setting is **UNCONFIRMED**; turn it off if present.

## 4. macOS presets

List the options the driver exposes. The page-size names are **UNCONFIRMED** until you see them here.

```sh name=driver-options confirm=no
lpoptions -p SMART-21 -l
```

```text
PageSize/Media Size: ...
```

Store the settings from section 3 as a print preset in the macOS print dialog, one for landscape and one for portrait. Setting defaults from the shell, once the names are known from the listing above:

```sh norun
lpoptions -p SMART-21 -o PageSize=<name from the listing>
```

## 5. Read the calibration card

- 3 mm outline: the safe zone. Keep text and codes inside it.
- Edge ticks (outer 1 mm, every 5 mm): count the ticks that reach each edge. Missing ticks mean the driver clips that edge. Over-bleed amount the driver clips and whether a hairline shows are **UNCONFIRMED**.
- Y End Position and Y Scale (Advanced): the manual says a 0.4 to 0.5 mm blank strip can appear at the trailing edge; raise Y Scale from the default until the ticks on that edge print. Position Processing offsets (-32 to 32) shift the colour, mono and overlay panels.
- Lanyard box, dashed, 25 x 13 mm at the hanging edge: keep content out of it. The real slot size varies by punch; the box is a recommendation, not a standard.
- QR symbols at 9, 10 and 12 dots per module (1 dot = 1/300 in = 0.085 mm): scan each with the phone that will be used at the door. Use the smallest size that scans every time and write it down. Each symbol is snapped to whole dots, so blur or uneven modules mean a scaling or driver problem.
- Black patch `#000000` and dark patch `#141414`: the black should print from the K resin panel (flat and matte) and the dark one on the colour panels. The exact RGB cutoff to K is **UNCONFIRMED**; if both look the same, nearly black goes to resin. Use exactly `#000000` for anything that must print from K, such as QR codes, Code 128 and small text.
- Card thickness the printer takes: the manual lists 0.38 to 1.0 mm, the product page 0.76 mm. **UNCONFIRMED** which is current.

## 6. Print a badge, one face at a time

SMART-21 is single-sided and has no flipper. Print the front, turn the card by hand, print the back.

Printing one face as its own PDF is not available yet; it waits on the per-face pass print output. Until then, send the badge PDF with the driver's page range set to one page per job (page-to-face mapping is **UNCONFIRMED**).

1. Print the front PDF.
2. Take the card from the output.
3. Turn it over and put it back in the tray.
4. Print the back PDF.

Test with the calibration card first (print it, flip it, print it again) to learn:

- Which axis to flip over, long or short side: **UNCONFIRMED**.
- Whether the back needs the driver's Flip setting (Printing tab, Back section): **UNCONFIRMED**.
- Front-to-back registration. The expected tolerance is about 1 mm and is not sourced. Keep codes 3 mm or more inside the edge and do not align contrast across the two sides.
- Page 1 and page 2 of one job map to Front and Back: **UNCONFIRMED**. Send one face per job.

## Unconfirmed, check on the printer

- Newest macOS driver version.
- Page-size names exposed by the driver.
- Portrait handling in each app.
- Borderless auto-expansion setting.
- RGB cutoff to the K panel; whether web PDF text counts as text.
- Over-bleed clipping and hairline edges.
- Card thickness limit.
- Flip axis, Flip setting, registration, page to face mapping.
