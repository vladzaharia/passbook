import { describe, expect, it } from 'vitest';
import { withoutPrivateInput } from './pass-privacy.ts';

const schema = {
  properties: {
    name: { type: 'string' },
    mail: { type: 'string', format: 'email' },
    mobile: { type: 'string', 'x-widget': 'tel' },
    where: { type: 'string', 'x-widget': 'address' },
    secret: { type: 'string', 'x-widget': 'password' },
    deliveryAddress: { type: 'string' },
    guests: {
      type: 'array',
      items: { properties: { guest: { type: 'string' }, email: { type: 'string' } } },
    },
  },
};

describe('withoutPrivateInput', () => {
  it('drops contact, address and password inputs, nested ones included, and keeps the rest', () => {
    const input = {
      name: 'Ada',
      mail: 'a@example.com',
      mobile: '555-0100',
      where: '1 Main St',
      secret: 'hunter2',
      deliveryAddress: '2 Side St',
      guests: [{ guest: 'Bo', email: 'b@example.com' }],
    };
    expect(withoutPrivateInput(input, { inputs: schema, bindings: [] })).toEqual({
      name: 'Ada',
      guests: [{ guest: 'Bo' }],
    });
  });

  it('drops an input bound only to the barcode message, and keeps one that is shown too', () => {
    const inputs = {
      properties: {
        name: { type: 'string' },
        memberCode: { type: 'string' },
        tier: { type: 'string' },
      },
    };
    const bindings = [
      { to: { barcode: 0, prop: 'message' }, value: '{{memberCode}}' },
      { to: { barcode: 0, prop: 'message' }, value: '{{tier}}' },
      { to: { field: 0, prop: 'value' }, value: '{{tier}}' },
    ];
    const input = { name: 'Ada', memberCode: 'ABCD', tier: 'gold' };
    expect(withoutPrivateInput(input, { inputs, bindings } as never)).toEqual({
      name: 'Ada',
      tier: 'gold',
    });
  });

  it('withholds a field whose schema it cannot walk', () => {
    const inputs = {
      $defs: { mail: { type: 'string', format: 'email' } },
      properties: {
        name: { type: 'string' },
        a: { $ref: '#/$defs/mail' },
        b: { oneOf: [{ type: 'string', format: 'email' }] },
        c: { type: 'object', additionalProperties: { type: 'string', format: 'email' } },
      },
    };
    const input = { name: 'Ada', a: 'a@x.test', b: 'b@x.test', c: { k: 'c@x.test' } };
    expect(withoutPrivateInput(input, { inputs, bindings: [] } as never)).toEqual({ name: 'Ada' });
    expect(
      withoutPrivateInput(input, { inputs: { $ref: '#/$defs/x' }, bindings: [] } as never),
    ).toEqual({});
  });
});
