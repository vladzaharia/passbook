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
    expect(withoutPrivateInput(input, schema)).toEqual({ name: 'Ada', guests: [{ guest: 'Bo' }] });
  });
});
