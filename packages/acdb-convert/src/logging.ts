/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {traceDebugFunction, withFunctionTraceLogger} from '@arc/core';
import type {Logger} from '@arc/core';
import {
  AsyncLocalStorageLogContextProvider,
  ConsoleTransport,
  FileTransport,
  LoggerFactory,
  PinoLogService,
} from '@arc/logger';
import type {
  LogProducerIdentity,
  PinoTransportConfig,
  TransportConfig,
} from '@arc/logger';
import {getDatabasePath} from '@arc/api/dist/infrastructure-wrapper/database/database-path.js';
import {reserveCliRunFiles} from './run-files.js';

const CLI_SERVICE_NAME = 'acdb-convert';
const CONFIG_FILE_NAME = 'acdb-convert.config.json';
const DEFAULT_LOG_LEVEL = 'info';
const LOG_LEVELS = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
  'silent',
] as const;

type CliLogLevel = (typeof LOG_LEVELS)[number];

export function resolveCliLogLevel(
  configuredLevel: CliLogLevel,
  forceDebug: boolean,
): CliLogLevel {
  return traceDebugFunction(
    'resolveCliLogLevel',
    {configuredLevel, forceDebug},
    () => (forceDebug ? 'debug' : configuredLevel),
  );
}

interface CreateCliLoggingOptions {
  readonly forceDebug?: boolean;
}

const cliProducerIdentity: LogProducerIdentity = Object.freeze({
  serviceName: CLI_SERVICE_NAME,
  serviceInstanceId: randomUUID(),
});

const cliLogContext = new AsyncLocalStorageLogContextProvider();

async function readCliLogLevel(configPath: string): Promise<CliLogLevel> {
  return traceDebugFunction(
    'readCliLogLevel',
    {configPath},
    async () => {
      let configContents: string;
      try {
        configContents = await readFile(configPath, 'utf8');
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          return DEFAULT_LOG_LEVEL;
        }
        throw new Error(`Unable to read CLI configuration at ${configPath}.`, {
          cause: error,
        });
      }

      let config: unknown;
      try {
        config = JSON.parse(configContents) as unknown;
      } catch (error) {
        throw new Error(`Invalid JSON in CLI configuration at ${configPath}.`, {
          cause: error,
        });
      }

      if (
        typeof config !== 'object' ||
        config === null ||
        Array.isArray(config)
      ) {
        throw new Error(
          `Invalid CLI configuration at ${configPath}: expected a JSON object.`,
        );
      }

      const configuredLevel = (config as Record<string, unknown>)['logLevel'];
      if (configuredLevel === undefined) return DEFAULT_LOG_LEVEL;
      if (typeof configuredLevel !== 'string') {
        throw new Error(
          `Invalid "logLevel" in ${configPath}: expected one of ${LOG_LEVELS.join(', ')}.`,
        );
      }

      const normalizedLevel = configuredLevel.trim().toLowerCase();
      if (LOG_LEVELS.includes(normalizedLevel as CliLogLevel)) {
        return normalizedLevel as CliLogLevel;
      }
      throw new Error(
        `Invalid "logLevel" in ${configPath}: expected one of ${LOG_LEVELS.join(', ')}.`,
      );
    },
    bootstrapLogger,
  );
}

function formatLogRecord(serializedRecord: string): string {
  return traceDebugFunction(
    'formatLogRecord',
    {serializedRecord},
    () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(serializedRecord) as unknown;
      } catch {
        return ` ::  ::  ::  ::  :: ${formatTextField(serializedRecord.trim())}\n`;
      }

      if (typeof parsed !== 'object' || parsed === null) {
        return ` ::  ::  ::  ::  :: ${formatTextField(String(parsed))}\n`;
      }

      const record = parsed as Record<string, unknown>;
      const time = formatLocalLogTime(record['timestamp'], record['time']);
      const fields = [
        time,
        record['level'],
        record['tag'],
        record['component'],
        record['eventName'],
        record['description'] ?? record['msg'],
      ];
      const error = record['error'];
      const errorRecord =
        typeof error === 'object' && error !== null
          ? (error as Record<string, unknown>)
          : undefined;
      const errorLines = errorRecord
        ? [
            '',
            `\t${formatErrorField(errorRecord['message'])}`,
            `\t${formatErrorField(errorRecord['stack'])}`,
          ].join('\n')
        : '';
      return `${fields.map(formatTextField).join(' :: ')}${errorLines}\n`;
    },
    bootstrapLogger,
  );
}

function formatLocalLogTime(timestamp: unknown, fallbackTime: unknown): string {
  return traceDebugFunction(
    'formatLocalLogTime',
    {timestamp, fallbackTime},
    () => {
      const timestampDate =
        typeof timestamp === 'string' || typeof timestamp === 'number'
          ? new Date(timestamp)
          : undefined;
      const fallbackDate =
        typeof fallbackTime === 'number' ? new Date(fallbackTime) : undefined;
      const date =
        timestampDate && Number.isFinite(timestampDate.getTime())
          ? timestampDate
          : fallbackDate;
      if (!date || !Number.isFinite(date.getTime())) return '';

      const twoDigits = (value: number): string =>
        String(value).padStart(2, '0');
      const localDate =
        `${twoDigits(date.getDate())}-${twoDigits(date.getMonth() + 1)}-` +
        date.getFullYear();
      const localTime =
        `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}:` +
        `${twoDigits(date.getSeconds())}.` +
        String(date.getMilliseconds()).padStart(3, '0');
      return `${localDate} ${localTime}`;
    },
    bootstrapLogger,
  );
}

function formatErrorField(value: unknown): string {
  return traceDebugFunction(
    'formatErrorField',
    {value},
    () => {
      if (value === undefined || value === null) return '';
      const text =
        typeof value === 'string'
          ? value
          : (JSON.stringify(value) ?? String(value));
      return text.replace(/\r\n?/g, '\n').replace(/\n/g, '\n\t');
    },
    bootstrapLogger,
  );
}

function formatTextField(value: unknown): string {
  return traceDebugFunction(
    'formatTextField',
    {value},
    () => {
      if (value === undefined || value === null) return '';
      const text =
        typeof value === 'string'
          ? value
          : (JSON.stringify(value) ?? String(value));
      return text.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
    },
    bootstrapLogger,
  );
}

export interface CliLogging {
  readonly logger: Logger;
  readonly logFilePath: string;
  readonly databaseFilePath: string;
  flush(): Promise<void>;
}

const bootstrapLogger = new PinoLogService(
  new LoggerFactory().createLogger({
    level: 'info',
    transports: [{transport: new ConsoleTransport(), level: 'info'}],
  }),
  cliProducerIdentity,
  cliLogContext,
);

function formatTimestamp(date: Date): string {
  return traceDebugFunction(
    'formatTimestamp',
    {date},
    () => {
      const twoDigits = (value: number): string =>
        traceDebugFunction(
          'formatTimestamp.twoDigits',
          {value},
          () => String(value).padStart(2, '0'),
          bootstrapLogger,
        );
      const year = twoDigits(date.getFullYear() % 100);
      return `${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}${year}-${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())}`;
    },
    bootstrapLogger,
  );
}

export function createCliLogging(
  options: CreateCliLoggingOptions = {},
): Promise<CliLogging> {
  return traceDebugFunction(
    'createCliLogging',
    {options},
    () =>
      withFunctionTraceLogger(bootstrapLogger, () =>
        createCliLoggingInternal(options),
      ),
    bootstrapLogger,
  );
}

async function createCliLoggingInternal(
  options: CreateCliLoggingOptions,
): Promise<CliLogging> {
  return traceDebugFunction(
    'createCliLoggingInternal',
    {options},
    async () => {
      const startedAt = new Date();
      const timestamp = formatTimestamp(startedAt);
      const appDataDirectory = path.dirname(getDatabasePath('database.db'));
      const configPath = path.join(appDataDirectory, CONFIG_FILE_NAME);
      const configuredLogLevel = await readCliLogLevel(configPath);
      const logLevel = resolveCliLogLevel(
        configuredLogLevel,
        options.forceDebug ?? false,
      );
      const logRoot = path.join(appDataDirectory, 'logs', 'acdb-convert');
      const runFiles = await reserveCliRunFiles(logRoot, timestamp);

      const consoleTransport = new ConsoleTransport();
      const fileTransport = new FileTransport();
      const formattedConsoleTransport = {
        create(config: TransportConfig): PinoTransportConfig {
          const destination = consoleTransport.create(config);
          const flushableDestination =
            destination.stream as typeof destination.stream & {
              flushSync?: () => void;
            };
          const stream: PinoTransportConfig['stream'] & {
            flushSync(): void;
          } = {
            write(message: string) {
              destination.stream.write(formatLogRecord(message));
            },
            flushSync() {
              flushableDestination.flushSync?.();
            },
          };
          return {level: config.level, stream};
        },
      };
      const formattedFileTransport = {
        create(config: TransportConfig): PinoTransportConfig {
          const destination = fileTransport.create(config);
          const write = destination.stream.write.bind(destination.stream);
          destination.stream.write = (message: string) =>
            write(formatLogRecord(message));
          return destination;
        },
      };
      const filename = path.basename(runFiles.logFilePath);
      const pinoLogger = new LoggerFactory().createLogger({
        level: logLevel,
        transports: [
          {transport: formattedConsoleTransport, level: logLevel},
          {
            transport: formattedFileTransport,
            level: logLevel,
            options: {
              logsDir: logRoot,
              filename,
            },
          },
        ],
      });

      const logger = new PinoLogService(
        pinoLogger,
        cliProducerIdentity,
        cliLogContext,
      );
      logger.logInfo({
        eventName: 'cli.lifecycle.started',
        component: 'acdb-convert',
        tag: 'cli-lifecycle',
        description: `ACDB Converter CLI started (log level: ${logLevel})`,
        timestamp: startedAt,
      });

      const result: CliLogging = {
        logger,
        logFilePath: runFiles.logFilePath,
        databaseFilePath: runFiles.databaseFilePath,
        flush: () =>
          traceDebugFunction(
            'CliLogging.flush',
            {},
            () =>
              new Promise<void>((resolve, reject) =>
                traceDebugFunction(
                  'CliLogging.flush.promiseExecutor',
                  {
                    resolve: resolve.name || '[Promise resolve function]',
                    reject: reject.name || '[Promise reject function]',
                  },
                  () => {
                    pinoLogger.flush(error =>
                      traceDebugFunction(
                        'CliLogging.flush.callback',
                        {error},
                        () => (error ? reject(error) : resolve()),
                        bootstrapLogger,
                      ),
                    );
                  },
                  bootstrapLogger,
                ),
              ),
            bootstrapLogger,
          ),
      };

      return result;
    },
    bootstrapLogger,
  );
}
