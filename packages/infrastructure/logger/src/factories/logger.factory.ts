/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {pino, multistream} from 'pino';
import type {DestinationStream, Logger} from 'pino';
import {LogLevel} from '@arc/core';
import type {LoggerConfig} from '../interfaces/logger-config.interface.js';

/** Writes each record's `level` as the matching `LogLevel`. */
const LOG_LEVEL_BY_PINO_LABEL: Readonly<Record<string, LogLevel>> = {
  trace: LogLevel.Verbose,
  debug: LogLevel.Debug,
  info: LogLevel.Info,
  warn: LogLevel.Warn,
  error: LogLevel.Error,
  fatal: LogLevel.Critical,
};

export class LoggerFactory {
  createLogger(config: LoggerConfig): Logger {
    const streams = config.transports.map(t => t.transport.create(t));
    const destination = multistream(streams);
    const flushableStreams = streams
      .map(({stream}) => stream as FlushableDestinationStream)
      .filter(
        (
          stream,
        ): stream is FlushableDestinationStream & {
          flush: (callback?: (error?: Error) => void) => void;
        } => typeof stream.flush === 'function',
      );

    // Pino's multistream exposes flushSync but not flush. PinoLogger.flush()
    // therefore reports completion immediately unless we flush each async
    // destination and wait for all callbacks here.
    Object.assign(destination, {
      flush(callback: (error?: Error) => void): void {
        if (flushableStreams.length === 0) {
          callback();
          return;
        }

        let pending = flushableStreams.length;
        let firstError: Error | undefined;
        const complete = (error?: Error): void => {
          if (error && firstError === undefined) firstError = error;
          pending -= 1;
          if (pending === 0) callback(firstError);
        };

        for (const stream of flushableStreams) {
          let completed = false;
          const onFlush = (error?: Error): void => {
            if (completed) return;
            completed = true;
            complete(error);
          };
          try {
            stream.flush(onFlush);
          } catch (error) {
            onFlush(error instanceof Error ? error : new Error(String(error)));
          }
        }
      },
    });

    return pino(
      {
        level: config.level,
        serializers: {
          error(error: unknown): unknown {
            if (error instanceof Error) {
              return {
                message: error.message,
                stack: error.stack,
              };
            }
            return error;
          },
        },
        formatters: {
          level(label: string): {level: string} {
            return {level: LOG_LEVEL_BY_PINO_LABEL[label] ?? label};
          },
        },
      },
      destination,
    );
  }
}

type FlushableDestinationStream = DestinationStream & {
  flush?: (callback?: (error?: Error) => void) => void;
};
