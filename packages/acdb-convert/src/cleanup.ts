/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import type {Logger} from '@arc/core';
import {rm} from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import type {CliRuntime} from './runtime.js';

interface CleanupError {
  readonly label: string;
  readonly error: unknown;
}

export async function cleanupConversion(
  temporaryDirectory: string,
  runtime: Pick<CliRuntime, 'close'> | undefined,
  databaseFilePath: string,
  retainDatabase: boolean,
  logger: Logger,
  conversionError: unknown,
): Promise<void> {
  return traceDebugFunction(
    'cleanupConversion',
    {
      temporaryDirectory,
      runtime,
      databaseFilePath,
      retainDatabase,
      logger,
      conversionError,
    },
    async () => {
      const cleanupErrors: CleanupError[] = [];
      const cleanupStartedAt = performance.now();
      logger.logInfo({
        eventName: 'conversion.cleanup.started',
        component: 'acdb-convert',
        tag: 'conversion',
        description: 'Temporary conversion cleanup started.',
      });

      const attempt = async (
        label: string,
        action: () => Promise<void>,
      ): Promise<boolean> => {
        return traceDebugFunction(
          'cleanupConversion.attempt',
          {label, action},
          async () => {
            const stepStartedAt = performance.now();
            logger.logInfo({
              eventName: 'conversion.cleanup.step.started',
              component: 'acdb-convert',
              tag: 'conversion',
              description: `${label} started.`,
            });
            try {
              await action();
              logger.logInfo({
                eventName: 'conversion.cleanup.step.completed',
                component: 'acdb-convert',
                tag: 'conversion',
                description: `${label} completed in ${Math.round(performance.now() - stepStartedAt)}ms.`,
              });
              return true;
            } catch (error) {
              cleanupErrors.push({label, error});
              const normalizedError =
                error instanceof Error ? error : new Error(String(error));
              logger.logWarn({
                eventName: 'conversion.cleanup.failed',
                component: 'acdb-convert',
                tag: 'conversion',
                description: `${label} failed after ${Math.round(performance.now() - stepStartedAt)}ms: ${normalizedError.message}`,
                error: normalizedError,
              });
              return false;
            }
          },
        );
      };

      const runtimeClosed = runtime
        ? await attempt('Runtime shutdown', () => runtime.close())
        : true;

      if (retainDatabase) {
        logger.logInfo({
          eventName: 'conversion.cleanup.database.retained',
          component: 'acdb-convert',
          tag: 'conversion',
          description: `Retained runtime database: ${path.resolve(databaseFilePath)}`,
        });
      } else if (runtimeClosed) {
        await attempt('Runtime database removal', async () => {
          const databasePaths = [
            databaseFilePath + '-wal',
            databaseFilePath + '-shm',
            databaseFilePath + '-journal',
            databaseFilePath,
          ];
          const results = await Promise.allSettled(
            databasePaths.map(filePath => rm(filePath, {force: true})),
          );
          const failures = results.flatMap((result, index) =>
            result.status === 'rejected'
              ? [
                  new Error(`Unable to remove ${databasePaths[index]}.`, {
                    cause: result.reason,
                  }),
                ]
              : [],
          );
          if (failures.length > 0) {
            throw new AggregateError(
              failures,
              `Unable to remove runtime database ${path.resolve(databaseFilePath)}.`,
            );
          }
        });
      } else {
        logger.logWarn({
          eventName: 'conversion.cleanup.database.preserved',
          component: 'acdb-convert',
          tag: 'conversion',
          description: `Preserved runtime database because shutdown failed: ${path.resolve(databaseFilePath)}`,
        });
      }

      await attempt('Temporary file cleanup', () =>
        rm(temporaryDirectory, {recursive: true, force: true}),
      );

      logger.logInfo({
        eventName: 'conversion.cleanup.completed',
        component: 'acdb-convert',
        tag: 'conversion',
        description: `Temporary conversion cleanup finished in ${Math.round(performance.now() - cleanupStartedAt)}ms with ${cleanupErrors.length} failed step(s).`,
      });

      if (cleanupErrors.length > 0) {
        const messages = cleanupErrors
          .map(({label, error}) =>
            traceDebugFunction(
              'cleanupConversion.errorMessage',
              {label, error},
              () =>
                `${label}: ${error instanceof Error ? error.message : String(error)}`,
            ),
          )
          .join('; ');
        const conversionMessage =
          conversionError instanceof Error
            ? ` Original conversion error: ${conversionError.message}.`
            : '';
        throw new Error(
          `Conversion cleanup failed: ${messages}.${conversionMessage}`,
          {
            cause: new AggregateError(
              [
                ...(conversionError === undefined ? [] : [conversionError]),
                ...cleanupErrors.map(({error}) => error),
              ],
              'One or more conversion cleanup steps failed.',
            ),
          },
        );
      }
    },
  );
}
