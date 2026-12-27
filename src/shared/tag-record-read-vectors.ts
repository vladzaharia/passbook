import { hexToBytes, recordToBase64Url } from './tag-record.ts';
import { captureE105, captureType2 } from './tag-record-capture.ts';

export interface RecordReadVector {
  name: string;
  location: string;
  hex: string;
  state: string;
  payload?: string;
}
export function recordReadMismatches(vectors: readonly RecordReadVector[]): string[] {
  const bad: string[] = [];
  for (const v of vectors) {
    if (!['type2', 'e105'].includes(v.location)) throw new Error('Unknown reader vector location');
    const result = (v.location === 'type2' ? captureType2 : captureE105)(hexToBytes(v.hex));
    if (
      v.state !== result.state ||
      v.location !== result.location ||
      (result.state === 'present' ? result.bytes : undefined) !==
        (v.payload ? recordToBase64Url(hexToBytes(v.payload)) : undefined)
    )
      bad.push(`${v.name}: wanted ${v.state}, received ${result.state}`);
  }
  return bad;
}
