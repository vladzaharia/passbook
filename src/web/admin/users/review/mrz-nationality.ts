export interface MrzBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// TD3 positions 11–13 abut two numeric fields. The line recognizer sometimes
// groups a letter with the digits. Never infer the letter from the country list.
function ink(image: ImageData, box: MrzBounds, column: number, threshold: number) {
  const pitch = box.width / 44;
  const left = Math.floor(box.x + (column + 0.2) * pitch);
  const right = Math.ceil(box.x + (column + 0.8) * pitch);
  let top = box.height;
  let bottom = -1;
  for (let y = 0; y < box.height; y++) {
    for (let x = left; x < right; x++) {
      const i = ((box.y + y) * image.width + x) * 4;
      const r = image.data[i];
      const g = image.data[i + 1];
      const b = image.data[i + 2];
      if (r === undefined || g === undefined || b === undefined || image.data[i + 3] !== 255)
        return null;
      if (r + g * 2 + b < threshold * 4) {
        top = Math.min(y, top);
        bottom = y;
        break;
      }
    }
  }
  return bottom - top + 1 >= box.height * 0.8 ? { top, bottom } : null;
}

// Use ink height only to veto ambiguous OCR, never to infer or emit a letter.
// Require two clear numeric zeros for comparison. Dates and check positions
// are numeric. Document numbers and optional data can themselves contain O.
function distinctFromZero(image: ImageData, box: MrzBounds, row: string, column: number) {
  if (
    ![box.x, box.y, box.width, box.height].every(Number.isInteger) ||
    box.height < 20 ||
    box.height > 120 ||
    box.y < 2 ||
    box.y + box.height + 2 > image.height
  )
    return false;
  const zeros = [9, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 27, 42, 43].filter(
    (i) => row[i + (row.length === 45 && i > 9 ? 1 : 0)] === '0',
  );
  if (zeros.length < 2) return false;
  for (const threshold of [80, 165]) {
    const glyph = ink(image, box, column, threshold);
    if (!glyph) return false;
    for (const i of zeros) {
      const zero = ink(image, box, i, threshold);
      if (
        !zero ||
        Math.abs(zero.bottom - glyph.bottom) > 1 ||
        glyph.top - zero.top < (threshold === 80 ? 2 : 1)
      )
        return false;
    }
  }
  return true;
}

// Even the full-line pass can mistake a printed zero for a letter.
export function conflictingZero(image: ImageData, box: MrzBounds, row: string) {
  return [10, 11, 12].some((i) => row[i] === 'O' && !distinctFromZero(image, box, row, i));
}

export function nationalityCrop(image: ImageData, box: MrzBounds, row: string): ImageData | null {
  const field = row.slice(10, 13);
  if (
    !/^[A-Z]*0[A-Z]*$/.test(field) ||
    row.length !== 44 ||
    !distinctFromZero(image, box, row, 10 + field.indexOf('0'))
  )
    return null;
  const pitch = box.width / 44;
  const x = box.x + Math.round(10 * pitch) - Math.round(pitch / 8);
  const width = Math.round(13 * pitch) - Math.round(10 * pitch);
  const height = box.height + 4;
  return scale(image, x, box.y - 2, width, height, 2, 2, 15);
}

export function splitLetter(image: ImageData, box: MrzBounds, row: string) {
  const i = row.slice(10, 14).indexOf('O0');
  if (i < 0 || !/^[A-Z]*O0[A-Z]*$/.test(row.slice(10, 14))) return null;
  const offset = 10 + i;
  if (
    !distinctFromZero(image, box, row, offset) ||
    Math.round(image.width * 1.5) * image.height > 2_000_000
  )
    return null;
  const page = scale(image, 0, 0, image.width, image.height, 1.5, 1, 0);
  return page ? { page, offset } : null;
}

function scale(
  image: ImageData,
  x: number,
  y: number,
  width: number,
  height: number,
  sx: number,
  sy: number,
  pad: number,
) {
  const source = new OffscreenCanvas(width, height);
  const target = new OffscreenCanvas(Math.round(width * sx) + pad * 2, height * sy + pad * 2);
  const original = source.getContext('2d');
  const scaled = target.getContext('2d');
  if (!original || !scaled) return null;
  try {
    original.putImageData(image, -x, -y);
    scaled.fillStyle = 'white';
    scaled.fillRect(0, 0, target.width, target.height);
    scaled.imageSmoothingQuality = 'high';
    scaled.drawImage(source, pad, pad, target.width - pad * 2, target.height - pad * 2);
    return scaled.getImageData(0, 0, target.width, target.height);
  } finally {
    original.clearRect(0, 0, width, height);
    scaled.clearRect(0, 0, target.width, target.height);
  }
}
