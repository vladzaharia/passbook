import { describe, expect, it, vi } from 'vitest';
import {
  callCost,
  HIGHEST,
  MAX_HOPS,
  MAX_TOKENS,
  maxTokensFor,
  PRICES,
  priceOf,
  worstCase,
} from './pricing.ts';

describe('pricing', () => {
  it('prices Sonnet 5.5 per MTok: 2.00 in, 2.50 cache write, 0.10 cache read, 10.00 out', () => {
    expect(PRICES['claude-sonnet-5-5']).toEqual({
      input: 200,
      cacheWrite: 250,
      cacheRead: 10,
      output: 1000,
    });
    const cost = callCost('claude-sonnet-5-5', {
      input_tokens: 1_000_000,
      cache_creation_input_tokens: 1_000_000,
      cache_read_input_tokens: 1_000_000,
      output_tokens: 1_000_000,
    });
    expect(cost).toBe(2_000_000 + 2_500_000 + 100_000 + 10_000_000);
  });

  it('rounds a call up to a whole micro-USD and tolerates missing fields', () => {
    expect(callCost('claude-sonnet-5-5', { cache_read_input_tokens: 1 })).toBe(1);
    expect(callCost('claude-sonnet-5-5', { input_tokens: null })).toBe(0);
  });

  it('prices by the answering model: a fallback model costs its own rate', () => {
    const usage = { input_tokens: 1000, output_tokens: 1000 };
    expect(callCost('claude-opus-5-5', usage)).toBeGreaterThan(
      callCost('claude-sonnet-5-5', usage),
    );
  });

  it('prices an unknown model at the highest known rate and logs it', () => {
    const warn = vi.fn();
    const price = priceOf('claude-future-9', { warn });
    for (const known of Object.values(PRICES)) {
      expect(price.input).toBeGreaterThanOrEqual(known.input);
      expect(price.cacheWrite).toBeGreaterThanOrEqual(known.cacheWrite);
      expect(price.cacheRead).toBeGreaterThanOrEqual(known.cacheRead);
      expect(price.output).toBeGreaterThanOrEqual(known.output);
    }
    expect(warn).toHaveBeenCalledWith('ai.price.unknown_model', {
      code: 'AI_PRICE_UNKNOWN_MODEL',
      model: 'claude-future-9',
    });
    expect(callCost('claude-future-9', { output_tokens: 1000 }, { warn })).toBeGreaterThan(
      callCost('claude-sonnet-5-5', { output_tokens: 1000 }),
    );
  });

  it('does not log for a known model, nor treat prototype keys as known', () => {
    const warn = vi.fn();
    priceOf('claude-sonnet-5', { warn });
    expect(warn).not.toHaveBeenCalled();
    priceOf('constructor', { warn });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('iterations', () => {
  it('sums every attempt by its own model, a declined hop included', () => {
    const usage = {
      input_tokens: 1,
      output_tokens: 1,
      iterations: [
        { model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 500 },
        { model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 500 },
      ],
    };
    const sonnet = callCost('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 500 });
    const opus = callCost('claude-opus-5-5', { input_tokens: 1000, output_tokens: 500 });
    expect(callCost('claude-opus-5-5', usage)).toBe(sonnet + opus);
  });

  it('prices an iteration with no model by the answering model, and falls back to top-level usage', () => {
    const flat = { input_tokens: 1000, output_tokens: 500 };
    expect(callCost('claude-opus-5-5', { iterations: [flat] })).toBe(
      callCost('claude-opus-5-5', flat),
    );
    expect(callCost('claude-opus-5-5', { ...flat, iterations: [] })).toBe(
      callCost('claude-opus-5-5', flat),
    );
  });
});

describe('worst case and max_tokens', () => {
  const hops = MAX_HOPS;
  const perHop = (est: number, max: number) =>
    (est * HIGHEST.cacheWrite + max * HIGHEST.output) / 100;

  it('worst case prices every hop at the highest known rate', () => {
    expect(worstCase(10_000, 8000)).toBe(hops * perHop(10_000, 8000));
    expect(worstCase(10_000, 8000)).toBeGreaterThan(
      callCost('claude-sonnet-5-5', { cache_creation_input_tokens: 10_000, output_tokens: 8000 }),
    );
  });

  it('keeps 8,000 when the reservation is ample', () => {
    expect(maxTokensFor(1_000_000, 10_000)).toBe(MAX_TOKENS);
  });

  it('lowers max_tokens so the worst case fits the remaining reservation', () => {
    const tokens = maxTokensFor(500_000, 10_000);
    expect(tokens).toBe(4166);
    expect(worstCase(10_000, tokens as number)).toBeLessThanOrEqual(500_000);
    expect(worstCase(10_000, (tokens as number) + 1)).toBeGreaterThan(500_000);
  });

  it('stops (null) when fewer than 1,500 tokens fit, and allows exactly 1,500', () => {
    expect(maxTokensFor(299_999, 10_000)).toBeNull();
    expect(maxTokensFor(300_000, 10_000)).toBe(1500);
    expect(maxTokensFor(0, 0)).toBeNull();
    expect(maxTokensFor(10_000, 100_000)).toBeNull();
  });
});
