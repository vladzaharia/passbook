import { describe, expect, it } from 'vitest';
import { sessionHeaders } from './demo-client.ts';

describe('demo client headers', () => {
  const cookies = new Map([['sid', 'abc']]);

  it('sends no origin or cookie with a bearer key', () => {
    const h = sessionHeaders('http://localhost:5173', cookies, 'tok', {
      authorization: 'Bearer k',
    });
    expect(h).toEqual({ authorization: 'Bearer k' });
  });

  it('keeps origin, cookie and csrf for session calls', () => {
    const h = sessionHeaders('http://localhost:5173', cookies, 'tok', {});
    expect(h).toEqual({
      origin: 'http://localhost:5173',
      cookie: 'sid=abc',
      'x-csrf-token': 'tok',
    });
  });
});
