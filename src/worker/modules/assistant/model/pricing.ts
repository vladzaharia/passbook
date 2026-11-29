import type { Logger } from '../../../platform/log.ts';

/** Prices in 1/100 micro-USD per token (= cents per MTok), so every cost is an integer sum. */
export interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface Usage {
  input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  output_tokens?: number | null;
  /** One entry per model attempt (a declined hop, a fallback hop, a tool-loop pass); each is billed. */
  iterations?: ReadonlyArray<Usage & { model?: string | null }> | null;
}

export const MODEL = 'claude-sonnet-5-5';
export const MAX_TOKENS = 8000;
export const MIN_MAX_TOKENS = 1500;
/** Models one request can run through: the requested one plus the server-side fallback chain. */
export const MAX_HOPS = 3;

export const PRICES: Readonly<Record<string, Price>> = {
  'claude-sonnet-5-5': { input: 200, cacheWrite: 250, cacheRead: 10, output: 1000 },
  'claude-sonnet-5': { input: 200, cacheWrite: 250, cacheRead: 20, output: 1000 },
  'claude-opus-5-5': { input: 400, cacheWrite: 500, cacheRead: 20, output: 2000 },
  'claude-opus-5': { input: 500, cacheWrite: 625, cacheRead: 50, output: 2500 },
  'claude-opus-4-8': { input: 500, cacheWrite: 625, cacheRead: 50, output: 2500 },
};

export const HIGHEST: Price = {
  input: Math.max(...Object.values(PRICES).map((p) => p.input)),
  cacheWrite: Math.max(...Object.values(PRICES).map((p) => p.cacheWrite)),
  cacheRead: Math.max(...Object.values(PRICES).map((p) => p.cacheRead)),
  output: Math.max(...Object.values(PRICES).map((p) => p.output)),
};

/** The price for a response `model` id; an unknown id costs the highest known rate and is logged. */
export function priceOf(model: string, log?: Pick<Logger, 'warn'>): Price {
  const known = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (known) return known;
  log?.warn('ai.price.unknown_model', { code: 'AI_PRICE_UNKNOWN_MODEL', model });
  return HIGHEST;
}

const flatCost = (p: Price, usage: Usage) =>
  (usage.input_tokens ?? 0) * p.input +
  (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite +
  (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
  (usage.output_tokens ?? 0) * p.output;

/**
 * Cost of one call in micro-USD (integer, rounded up). With `usage.iterations` every attempt is
 * priced by its own model (a declined hop is billed too); otherwise the top-level usage is priced
 * by the model that answered.
 */
export function callCost(model: string, usage: Usage, log?: Pick<Logger, 'warn'>): number {
  const parts = usage.iterations?.length ? usage.iterations : [{ ...usage, model }];
  let hundredths = 0;
  for (const part of parts) hundredths += flatCost(priceOf(part.model ?? model, log), part);
  return Math.ceil(hundredths / 100);
}

/** Most one call can cost: every hop at the highest known rate, all input at cache-write plus all `maxTokens` of output. */
export function worstCase(estInput: number, maxTokens: number): number {
  const perHop = estInput * HIGHEST.cacheWrite + maxTokens * HIGHEST.output;
  return Math.ceil((MAX_HOPS * perHop) / 100);
}

/**
 * `max_tokens` for the next call: 8,000, lowered so the worst case fits the remaining reservation.
 * Null when fewer than 1,500 fit: the run stops before the call.
 */
export function maxTokensFor(remainingMicro: number, estInput: number): number | null {
  const fit = Math.floor(
    (remainingMicro * 100 - MAX_HOPS * estInput * HIGHEST.cacheWrite) / (MAX_HOPS * HIGHEST.output),
  );
  const tokens = Math.min(MAX_TOKENS, fit);
  return tokens < MIN_MAX_TOKENS ? null : tokens;
}
