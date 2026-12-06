import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { buildOpenApiDocument } from '../../platform/openapi-document.ts';
import {
  CANARY_NAMES,
  PRACTICE_CODES_FIELD,
  PRACTICE_CODES_ROUTE,
  withoutPracticeExemption,
} from './rolling-canary-names.ts';

type Json = Record<string, any>;
const build = (): Json =>
  JSON.parse(
    JSON.stringify(buildOpenApiDocument(createApp({ stores: fakeAuth().stores }))),
  ) as Json;

const responseOf = (doc: Json, path: string, method: string): Json =>
  doc.paths[path][method].responses['200'].content['application/json'];
const find = (text: string) => CANARY_NAMES.exec(text)?.[1];

describe('practice codes canary exemption', () => {
  it('the document has the route and the exempt field, and nothing else leaks', () => {
    const doc = build();
    expect(doc.paths[PRACTICE_CODES_ROUTE.path][PRACTICE_CODES_ROUTE.method]).toBeDefined();
    expect(find(JSON.stringify(doc))).toBe(PRACTICE_CODES_FIELD);
    expect(find(withoutPracticeExemption(doc))).toBeUndefined();
  });

  it('scanCode on the exempt route still fails the canary', () => {
    const doc = build();
    const item = responseOf(doc, PRACTICE_CODES_ROUTE.path, PRACTICE_CODES_ROUTE.method).schema
      .properties.personas.items;
    item.properties.scanCode = { type: 'string' };
    expect(find(withoutPracticeExemption(doc))).toBe('scanCode');
  });

  it('practiceCode on any other route still fails the canary', () => {
    const doc = build();
    const schema = responseOf(doc, '/api/v1/scan/practice-kit/sync', 'post').schema;
    schema.properties = { ...schema.properties, practiceCode: { type: 'string' } };
    expect(find(withoutPracticeExemption(doc))).toBe('practiceCode');
  });

  it('practiceCode in a schema the exempt route shares with another route still fails', () => {
    const doc = build();
    const exempt = responseOf(doc, PRACTICE_CODES_ROUTE.path, PRACTICE_CODES_ROUTE.method);
    doc.components.schemas.SharedCodes = exempt.schema;
    exempt.schema = { $ref: '#/components/schemas/SharedCodes' };
    responseOf(doc, '/api/v1/scan/practice-kit/sync', 'post').schema = {
      $ref: '#/components/schemas/SharedCodes',
    };
    expect(find(withoutPracticeExemption(doc))).toBe('practiceCode');
  });
});
