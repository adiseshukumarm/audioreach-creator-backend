/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {LogEntryBase} from './log-entry-base.js';

export const LogLevel = {
  Verbose: 'verbose',
  Debug: 'debug',
  Info: 'info',
  Warn: 'warn',
  Error: 'error',
  Critical: 'critical',
} as const;

export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

export const LogSource = {Server: 'Server'} as const;
export type LogSource = (typeof LogSource)[keyof typeof LogSource];

export interface LogData extends Omit<LogEntryBase, 'error' | 'source'> {
  /** Timestamp when the log event occurred; defaults to the current time */
  timestamp?: Date;
  /** Origin of the log entry; defaults to the server */
  source?: string;
  /** The caught error, or preformatted text when no Error object exists */
  error?: Error | string;
}

export interface Logger {
  logVerbose(data: LogData): void;
  logDebug(data: LogData): void;
  logInfo(data: LogData): void;
  logWarn(data: LogData): void;
  logError(data: LogData): void;
  logCritical(data: LogData): void;
}

let functionTraceLogger: Logger | undefined;

/**
 * Runs an operation with a logger available to nested function traces.
 * The logger is restored when synchronous work returns or asynchronous work
 * settles, so callers can nest traced operations safely.
 */
export function withFunctionTraceLogger<T>(
  logger: Logger | undefined,
  operation: () => T,
): T {
  const previousLogger = functionTraceLogger;
  functionTraceLogger = logger ?? previousLogger;
  const activeLogger = functionTraceLogger;

  return traceDebugFunction(
    'withFunctionTraceLogger',
    {hasLogger: logger !== undefined},
    () => {
      let result: T;
      try {
        result = operation();
      } catch (error) {
        functionTraceLogger = previousLogger;
        throw error;
      }

      if (
        typeof result === 'object' &&
        result !== null &&
        'then' in result &&
        typeof result.then === 'function'
      ) {
        return Promise.resolve(result).finally(() => {
          functionTraceLogger = previousLogger;
        }) as T;
      }

      functionTraceLogger = previousLogger;
      return result;
    },
    activeLogger,
  );
}

/**
 * Wraps a function body with structured entry/exit debug events. Binary and
 * collection values are represented with sizes and bounded previews so a
 * trace remains useful without copying entire files into the log.
 */
export function traceDebugFunction<T>(
  functionName: string,
  parameters: unknown,
  operation: () => T,
  loggerOverride?: Logger,
): T {
  const logger = loggerOverride ?? functionTraceLogger;
  const log = (phase: 'entry' | 'exit', value: unknown): void => {
    if (!logger) return;
    const event: LogData & {action: string} = {
      msg: `function_trace_${phase}`,
      action: `function_${phase}`,
      component: 'FunctionTrace',
      tag: 'debug-tracing',
      timestamp: new Date(),
      description: `${functionName} ${phase}: ${formatTraceValue(value)}`,
    };
    logger.logDebug(event);
  };

  log('entry', parameters);
  const logExit = (result: unknown): void => log('exit', {result});
  const logFailure = (error: unknown): void => {
    if (logger) {
      const failureEvent: LogData & {action: string} = {
        msg: 'function_trace_failed',
        action: 'function_error',
        component: 'FunctionTrace',
        tag: 'debug-tracing',
        timestamp: new Date(),
        description: `${functionName} exited with an error.`,
        error: error instanceof Error ? error : new Error(String(error)),
      };
      logger.logError(failureEvent);
    }
    logExit({error: error instanceof Error ? error.message : String(error)});
  };

  try {
    const result = operation();
    if (
      typeof result === 'object' &&
      result !== null &&
      'then' in result &&
      typeof result.then === 'function'
    ) {
      return Promise.resolve(result).then(
        value => {
          logExit(value);
          return value;
        },
        error => {
          logFailure(error);
          throw error;
        },
      ) as T;
    }
    logExit(result);
    return result;
  } catch (error) {
    logFailure(error);
    throw error;
  }
}

function formatTraceValue(value: unknown): string {
  const seen = new WeakSet<object>();
  const serialized = JSON.stringify(value, function (key, current: unknown) {
    const original = key ? this[key] : current;
    if (/(?:ids?)$/i.test(key) && Array.isArray(original)) {
      return original.map(value => formatTraceId(value));
    }
    if (/(?:ids?)$/i.test(key)) {
      const formattedId = formatTraceId(original);
      if (formattedId !== original) return formattedId;
    }
    if (original instanceof Uint8Array) {
      const preview = Array.from(original.subarray(0, 16), byte =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      return {
        type: original.constructor.name,
        byteLength: original.byteLength,
        previewHex: preview,
      };
    }
    if (original instanceof Map) {
      return {
        type: 'Map',
        size: original.size,
        entries: [...original.entries()].slice(0, 20),
      };
    }
    if (original instanceof Set) {
      return {
        type: 'Set',
        size: original.size,
        values: [...original].slice(0, 20),
      };
    }
    if (original instanceof Error) {
      return {
        name: original.name,
        message: original.message,
        stack: original.stack,
      };
    }
    if (typeof current === 'bigint') return current.toString();
    if (typeof current === 'string' && current.length > 2000) {
      return `${current.slice(0, 2000)}…[${current.length} characters]`;
    }
    if (Array.isArray(current) && current.length > 20) {
      return [...current.slice(0, 20), `…[${current.length - 20} more items]`];
    }
    if (typeof current === 'object' && current !== null) {
      if (seen.has(current)) return '[Circular]';
      seen.add(current);
    }
    return current;
  });
  return serialized ?? String(value);
}

function formatTraceId(value: unknown): unknown {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return `0x${value.toString(16).toUpperCase().padStart(8, '0')}`;
  }
  if (
    typeof value === 'string' &&
    (/^0x[\da-f]+$/i.test(value) || /^\d+$/.test(value))
  ) {
    const parsed = BigInt(value);
    return `0x${parsed.toString(16).toUpperCase().padStart(8, '0')}`;
  }
  return value;
}
