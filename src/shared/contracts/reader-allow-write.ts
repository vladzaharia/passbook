/**
 * The `write` allow-list as data plus matchers over bytes, for Basic tags (NTAG21x and Ultralight Type 2,
 * NDEF Type 4). `reader-bridge.ts` adds them to the `read` list; Java and Swift copy the data with the
 * shared vectors in `reader-bridge-write.test.ts`.
 *
 * `write` = `read` plus: Type 2 `A2` WRITE to pages 4..`last` (user memory through the config pages, so
 * PWD, PACK and AUTH0 can be set; never the UID, lock-bytes or capability container pages 0..3), `1B`
 * PWD_AUTH, `FF D6` update binary of one page, and ISO `00 D6` update binary. Native code allows
 * `00 D6` only after it saw a `00 A4` select of the NDEF file (`E104`) on the same session.
 * Permanent lock bits are written by `A2` to the dynamic lock pages in range; the static lock bytes
 * (page 2) are out of range by design.
 */
export const TYPE2_WRITE_PAGES = { first: 0x04, last: 0xe6 } as const;
/** Type 2 command byte to exact length of command plus arguments, for writes. */
export const TYPE2_WRITE_LEN = { 162: 6, 27: 5 } as const;

const pageOk = (page: number | undefined): boolean =>
  page !== undefined && page >= TYPE2_WRITE_PAGES.first && page <= TYPE2_WRITE_PAGES.last;

/** One Type 2 write command (command byte first): `A2 page d0..d3` or `1B pwd0..pwd3`. */
export function type2WriteOk(cmd: number[]): boolean {
  const want = (TYPE2_WRITE_LEN as Record<number, number>)[cmd[0] ?? -1];
  if (want === undefined || cmd.length !== want) return false;
  return cmd[0] === 0x1b || pageOk(cmd[1]);
}

/** `FF D6 00 page 04 d0..d3` (PC/SC update binary of one 4-byte page) and ISO `00 D6 P1 P2 Lc data`. */
export function updateBinaryOk(b: number[]): boolean {
  const [cla, , p1, p2, lc] = b as [number, number, number, number, number | undefined];
  if (cla === 0xff) return b.length === 9 && p1 === 0x00 && lc === 0x04 && pageOk(p2);
  // P1 bit 8 set names a short file ID: only the selected file's offset is allowed.
  return (p1 & 0x80) === 0 && lc !== undefined && lc > 0 && b.length === 5 + lc;
}
