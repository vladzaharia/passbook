// Reports decode count, pixels and time for a bulk of 50 prints sharing a template's art and logo.
// Nothing here asserts on time: run it by hand, against the Workers cpu_ms limit.

import { bulkScenes, embedBulk } from '../src/worker/modules/prints/pdf-images-bulk.ts';
import { makePng } from '../src/worker/modules/prints/pdf-png-fixtures.ts';

const sources = new Map([
  ['art', { id: 'art-etag', bytes: makePng({ width: 2000, height: 1260 }) }],
  ['logo', { id: 'logo-etag', bytes: makePng({ width: 600, height: 600 }) }],
]);
const start = performance.now();
const result = await embedBulk(bulkScenes(50), sources, { dpi: 300, art: new Set(['art']) });
const ms = Math.round(performance.now() - start);
console.log(
  `prints: 50 scenes, ${result.decodes} decodes, ${result.pixels} px, ${result.drawn} images drawn, ${ms} ms`,
);
