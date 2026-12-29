export function barcode(iin: number, version: number, ...blocks: string[]) {
  return barcodeWithJurisdiction(iin, version, '00', ...blocks);
}

export function barcodeWithJurisdiction(
  iin: number,
  version: number,
  jurisdiction: string,
  ...blocks: string[]
) {
  const header =
    '@\n\x1e\rANSI ' +
    iin +
    String(version).padStart(2, '0') +
    (version === 1 ? '' : jurisdiction) +
    String(blocks.length).padStart(2, '0');
  let offset = header.length + 10 * blocks.length;
  const descriptors = blocks.map((block) => {
    const length = block.length + 1;
    const descriptor =
      block.slice(0, 2) + String(offset).padStart(4, '0') + String(length).padStart(4, '0');
    offset += length;
    return descriptor;
  });
  const value = `${header + descriptors.join('') + blocks.join('\r')}\r`;
  return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

export const usa =
  'DLDAQSAMPLE\nDCSHOLDER\nDACUSER\nDADNONE\nDBB02292000\nDBD01012020\nDBA01012030\nDCGUSA\nDAJWA';
