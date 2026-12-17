/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {randomUUID} from 'node:crypto';
import {access, mkdir, open, rm} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import path from 'node:path';

export interface CliRunFiles {
  readonly logFilePath: string;
  readonly databaseFilePath: string;
}

function hasCode(error: unknown, code: string): boolean {
  return traceDebugFunction('hasCode', {error, code}, () => {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === code
    );
  });
}

async function exists(filePath: string): Promise<boolean> {
  return traceDebugFunction('exists', {filePath}, async () => {
    try {
      await access(filePath);
      return true;
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return false;
      throw error;
    }
  });
}

export async function reserveCliRunFiles(
  logDirectory: string,
  timestamp: string,
): Promise<CliRunFiles> {
  return traceDebugFunction(
    'reserveCliRunFiles',
    {logDirectory, timestamp},
    async () => {
      await mkdir(logDirectory, {recursive: true});

      for (let attempt = 0; attempt < 10; attempt += 1) {
        const suffix = attempt === 0 ? '' : '-' + randomUUID();
        const basename = 'acdb-convert-log-' + timestamp + suffix;
        const logFilePath = path.join(logDirectory, basename + '.log');
        const databaseFilePath = path.join(logDirectory, basename + '.db');

        if ((await exists(logFilePath)) || (await exists(databaseFilePath))) {
          continue;
        }

        let handle: FileHandle;
        try {
          handle = await open(logFilePath, 'wx');
        } catch (error) {
          if (hasCode(error, 'EEXIST')) continue;
          throw error;
        }

        try {
          await handle.close();
        } catch (error) {
          await rm(logFilePath, {force: true}).catch(() => undefined);
          throw error;
        }

        if (await exists(databaseFilePath)) {
          await rm(logFilePath, {force: true});
          continue;
        }

        return {logFilePath, databaseFilePath};
      }

      throw new Error(
        'Unable to reserve a unique acdb-convert log/database path pair.',
      );
    },
  );
}
