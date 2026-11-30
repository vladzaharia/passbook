import {
  PRINT_ART_MAX_BYTES,
  PRINT_ART_MAX_PIXELS,
  printArtIssue,
} from '../../../../passkit/template/paper-assets.ts';
import type { AssetEntry, ValidationIssue } from '../../../../passkit/types.ts';
import { crc32, sha1Hex } from './hash.ts';
import { parsePng } from './png.ts';
import { walletArtAssets } from './wallet-art.ts';

/**
 * `print-*.png` art as version assets in the `source` slot: stored with the version, never shipped
 * in a pass. A file that is not a well-formed PNG is an error; one too small for 300 dpi at its
 * largest use is a PAPER_ART_RES warning.
 */
export async function printArtAssets(
  art: ReadonlyMap<string, Uint8Array>,
  files: Map<string, Uint8Array>,
  push: (issue: ValidationIssue) => void,
): Promise<Omit<AssetEntry, 'source'>[]> {
  const out: Omit<AssetEntry, 'source'>[] = [];
  for (const [path, bytes] of art) {
    const problem = (message: string) =>
      push({ severity: 'error', code: 'IMAGE_INVALID', message: `${path}: ${message}`, path });
    if (bytes.length > PRINT_ART_MAX_BYTES) {
      problem('The image is over 4 MB.');
      continue;
    }
    const png = parsePng(bytes, PRINT_ART_MAX_PIXELS);
    if ('error' in png) {
      problem(png.error);
      continue;
    }
    const low = printArtIssue(path, png.width, png.height);
    if (low) push(low);
    files.set(path, bytes);
    out.push({
      name: path,
      slot: 'source',
      scale: 1,
      size: bytes.length,
      sha1: await sha1Hex(bytes),
      crc32: crc32(bytes),
      width: png.width,
      height: png.height,
    });
  }
  return out;
}

/** The `wallets/**` and `print-*` art of a package as `source` assets. */
export async function sourceArtAssets(
  wallet: ReadonlyMap<string, Uint8Array>,
  print: ReadonlyMap<string, Uint8Array>,
  files: Map<string, Uint8Array>,
  push: (issue: ValidationIssue) => void,
): Promise<Omit<AssetEntry, 'source'>[]> {
  return [
    ...(await walletArtAssets(wallet, files, push)),
    ...(await printArtAssets(print, files, push)),
  ];
}
