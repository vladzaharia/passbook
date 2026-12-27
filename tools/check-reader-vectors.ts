import { readFileSync } from 'node:fs';
import {
  type ReaderVectors,
  readerVectorMismatches,
} from '../src/shared/contracts/reader-vectors.ts';
import {
  type RecordReadVector,
  recordReadMismatches,
} from '../src/shared/tag-record-read-vectors.ts';
import {
  type TagReadVectors,
  tagReadVectorMismatches,
} from '../src/web/scan/input/reader/vectors.ts';

const records = JSON.parse(
  readFileSync('test/vectors/tag-record-read.json', 'utf8'),
) as RecordReadVector[];
const mismatches = recordReadMismatches(records);
if (mismatches.length > 0) throw new Error(mismatches.join('\n'));
const file = 'test/vectors/reader-allow-list.json';
const vectors = JSON.parse(readFileSync(file, 'utf8')) as ReaderVectors;
const bad = readerVectorMismatches(vectors);
if (bad.length > 0) {
  console.error(
    `check-reader-vectors: ${bad.length} vectors disagree with the matcher in ${file}:`,
  );
  for (const line of bad.slice(0, 20)) console.error(`  ${line}`);
  process.exit(1);
}
const readFile = 'test/vectors/tag-read.json';
const reads = JSON.parse(readFileSync(readFile, 'utf8')) as TagReadVectors;
const badReads = await tagReadVectorMismatches(reads);
if (badReads.length > 0) {
  console.error(
    `check-reader-vectors: ${badReads.length} read transcripts disagree in ${readFile}:`,
  );
  for (const line of badReads.slice(0, 20)) console.error(`  ${line}`);
  process.exit(1);
}
console.log(
  `check-reader-vectors: ok (${records.length} record frames, ${vectors.apdu.length} apdu, ${vectors.frames.length} frames, ${vectors.type4.length} type 4 sequences, ${vectors.versionSeq?.length ?? 0} version sequences, ${reads.reads.length} read transcripts)`,
);
