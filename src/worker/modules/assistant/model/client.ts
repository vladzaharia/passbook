import type Anthropic from '@anthropic-ai/sdk';
import type { APIError } from '@anthropic-ai/sdk';
import type { AppEnv } from '../../../platform/env.ts';
import { AiUnavailableError } from '../../../platform/errors-ai.ts';
import type { Logger } from '../../../platform/log.ts';

export type Message = Anthropic.Beta.Messages.BetaMessage;
export type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** Waits before the first and second retry of a 429 or 529. */
export const RETRY_DELAYS_MS = [2000, 8000] as const;

export interface ModelClient {
  create(params: CreateParams): Promise<Message>;
}

export interface ModelClientOptions {
  /** Injected so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  log?: Pick<Logger, 'warn'>;
  /** Awaited before every attempt, so the caller can record the call before it is made. */
  beforeAttempt?: (n: number) => void | Promise<void>;
  /** Awaited after every attempt, success or failure, so the caller can record each one it paid for. */
  onAttempt?: (attempt: {
    n: number;
    status: number | null;
    message: Message | null;
  }) => void | Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** The SDK is about 1 MB, so it loads on the first model call, not at Worker startup. */
export const loadSdk = () => import('@anthropic-ai/sdk');
type Sdk = Awaited<ReturnType<typeof loadSdk>>;
let loadedSdk: Sdk | undefined;
/** True for an SDK API error. Synchronous: an APIError can only come from a call, so the SDK is loaded by then. */
export const isApiError = (error: unknown): error is APIError =>
  loadedSdk !== undefined && error instanceof loadedSdk.APIError;
const retryable = (error: unknown): error is APIError =>
  isApiError(error) && (error.status === 429 || error.status === 529);

/**
 * The SDK retries nothing (`maxRetries: 0`): this client retries 429 and 529 twice, at 2 s and 8 s,
 * because the loop must know about every call it paid for. `fetch` is looked up per call so the
 * Worker's global (and a test's stub) is used.
 */
export function createModelClient(
  env: Pick<AppEnv, 'ANTHROPIC_API_KEY'>,
  options: ModelClientOptions = {},
): ModelClient {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new AiUnavailableError();
  let loaded: Promise<Anthropic> | undefined;
  const load = () => {
    loaded ??= loadSdk().then((module) => {
      loadedSdk = module;
      return new module.default({
        apiKey,
        maxRetries: 0,
        fetch: (input, init) => globalThis.fetch(input, init),
      });
    });
    return loaded;
  };
  const sleep = options.sleep ?? defaultSleep;
  return {
    async create(params) {
      for (let attempt = 0; ; attempt++) {
        await options.beforeAttempt?.(attempt + 1);
        let message: Message;
        let sdk: Anthropic;
        try {
          sdk = await load();
        } catch {
          // A failed import is not cached: the next call imports again.
          loaded = undefined;
          await options.onAttempt?.({ n: attempt + 1, status: null, message: null });
          throw new AiUnavailableError();
        }
        try {
          message = await sdk.beta.messages.create(params);
        } catch (error) {
          await options.onAttempt?.({
            n: attempt + 1,
            status: isApiError(error) ? (error.status ?? null) : null,
            message: null,
          });
          const delay = RETRY_DELAYS_MS[attempt];
          if (delay === undefined || !retryable(error)) throw error;
          options.log?.warn('ai.model.retry', {
            code: 'AI_MODEL_RETRY',
            status: error.status,
            attempt: attempt + 1,
          });
          await sleep(delay);
          continue;
        }
        await options.onAttempt?.({ n: attempt + 1, status: 200, message });
        return message;
      }
    },
  };
}
