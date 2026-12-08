import { describe, expect, it } from 'vitest';
import { exprOf, sourceOfExpr } from './bindings.ts';
import { SourceSchema } from './schema-common.ts';

describe('quadCode source', () => {
  it('round-trips through the expression', () => {
    expect(sourceOfExpr('{{pass.quadCode}}')).toEqual({ kind: 'quadCode' });
    expect(exprOf({ kind: 'quadCode' })).toBe('{{pass.quadCode}}');
    expect(SourceSchema.parse({ kind: 'quadCode' })).toEqual({ kind: 'quadCode' });
  });
});
