import { describe, expect, it } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { dropPrintPdfs } from './pdf-drop.ts';
import { bulkKey, bulkMarkerKey, pdfKey, printPrefix } from './pdf-store.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

const put = (bucket: R2Bucket, key: string) => bucket.put(key, '%PDF-x');
const keys = async (bucket: R2Bucket, org: string) =>
  (await bucket.list({ prefix: `prints/${org}/` })).objects.map((o) => o.key).sort();

describe('PDF key prefixes', () => {
  it('keeps every face and audience of a print under its prefix', () => {
    const prefix = printPrefix('o', 'p', 'x');
    for (const key of [
      pdfKey('o', 'p', 'x'),
      pdfKey('o', 'p', 'x', 'holder'),
      pdfKey('o', 'p', 'x', 'staff', 'back', 180),
    ])
      expect(key.startsWith(prefix)).toBe(true);
    expect(new Set([pdfKey('o', 'p', 'x'), pdfKey('o', 'p', 'x', 'staff', 'front')]).size).toBe(2);
    expect(bulkKey('o', 'job', 'pdf').startsWith('prints/o/bulk/job/')).toBe(true);
  });

  it('a void clears every face and turn of that print only', async () => {
    const { kit } = await pdfKit();
    const bucket = kit.env.BUCKET;
    const o = kit.org.id;
    for (const k of [
      pdfKey(o, 'p1', 'a'),
      pdfKey(o, 'p1', 'a', 'holder'),
      pdfKey(o, 'p1', 'a', 'staff', 'front'),
      pdfKey(o, 'p1', 'a', 'staff', 'back', 180),
      pdfKey(o, 'p1', 'b', 'staff', 'back'),
    ])
      await put(bucket, k);
    await dropPrintPdfs(jobCtxOf(kit), { orgId: o, id: 'p1' }, 'a');
    expect(await keys(bucket, o)).toEqual([pdfKey(o, 'p1', 'b', 'staff', 'back')]);
  });

  it('clears every bulk part holding the pass and keeps the job status', async () => {
    const { kit } = await pdfKit();
    const bucket = kit.env.BUCKET;
    const o = kit.org.id;
    const job = 'job-0123456789abcdef';
    await put(bucket, bulkMarkerKey(o, 'p1', job));
    await put(bucket, bulkKey(o, job, 'pdf'));
    await put(bucket, `prints/${o}/bulk/${job}/tickets.back.pdf`);
    await put(bucket, bulkKey(o, job, 'json'));
    await put(bucket, bulkKey(o, 'other-0123456789abcdef', 'pdf'));
    await dropPrintPdfs(jobCtxOf(kit), { orgId: o, id: 'p1' }, 'a');
    expect(await keys(bucket, o)).toEqual(
      [bulkKey(o, job, 'json'), bulkKey(o, 'other-0123456789abcdef', 'pdf')].sort(),
    );
  });
});
