import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { ConflictError } from '../../platform/errors.ts';

/** A square subpath in drawing units. */
const square = (x: number, y: number, s: number): string =>
  `M${x} ${y}L${x + s} ${y}L${x + s} ${y + s}L${x} ${y + s}Z`;

/**
 * The code with its three finder patterns cut out, so no camera can find it: the "won't scan" practice
 * code. The finders are XORed out of the symbol's even-odd path, so a reader of the PDF sees the same
 * damage the paper shows.
 */
export function unreadable(d: PaperDrawing): PaperDrawing {
  const [first, ...rest] = d.paths;
  if (d.kind !== 'qr' || !first || first.fillRule !== 'evenodd' || rest.length)
    throw new ConflictError('A practice code could not be drawn.');
  const m = d.symbol / d.modules;
  const far = d.symbol - 7 * m;
  const finder = (x: number, y: number) =>
    square(x, y, 7 * m) + square(x + m, y + m, 5 * m) + square(x + 2 * m, y + 2 * m, 3 * m);
  return {
    ...d,
    paths: [{ ...first, d: first.d + finder(0, 0) + finder(far, 0) + finder(0, far) }],
  };
}
