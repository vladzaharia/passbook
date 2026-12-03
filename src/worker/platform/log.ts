import { redact } from '../../shared/redact.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogData = Record<string, unknown>;

export interface Logger {
  debug(event: string, data?: LogData): void;
  info(event: string, data?: LogData): void;
  warn(event: string, data?: LogData): void;
  error(event: string, data?: LogData): void;
  child(base: LogData): Logger;
}

export {
  PIN_KEY,
  redact,
  redactString,
  SENSITIVE_KEY,
  VALUE_PATTERNS,
} from '../../shared/redact.ts';

/** The `code` of an Error passed as `data.error`, so call sites need not repeat it. */
function codeOf(data: LogData | undefined): string | number | undefined {
  const code = (data?.error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' || typeof code === 'number' ? code : undefined;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogSink = (line: string, level: LogLevel) => void;

const consoleSink: LogSink = (line, level) => {
  // biome-ignore lint/suspicious/noConsole: the single place logs leave the process
  console[level === 'debug' ? 'log' : level](line);
};

export function createLogger(
  base: LogData = {},
  options: { level?: LogLevel; sink?: LogSink; now?: () => number } = {},
): Logger {
  const min = ORDER[options.level ?? 'info'];
  const sink = options.sink ?? consoleSink;
  const now = options.now ?? Date.now;
  const emit = (level: LogLevel, event: string, data?: LogData) => {
    if (ORDER[level] < min) return;
    const code = data?.code === undefined ? codeOf(data) : undefined;
    const line = JSON.stringify(
      redact(
        { level, event, at: now(), ...base, ...(code === undefined ? {} : { code }), ...data },
        0,
        { stack: level === 'error' },
      ),
    );
    sink(line, level);
  };
  return {
    debug: (event, data) => emit('debug', event, data),
    info: (event, data) => emit('info', event, data),
    warn: (event, data) => emit('warn', event, data),
    error: (event, data) => emit('error', event, data),
    child: (extra) => createLogger({ ...base, ...extra }, options),
  };
}

export const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => nullLogger,
};
