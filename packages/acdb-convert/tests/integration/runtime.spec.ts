import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {Logger} from '@arc/core';
import {createCliRuntime} from '../../src/runtime.js';

describe('createCliRuntime', () => {
  let rootDirectory: string;
  let runtime: Awaited<ReturnType<typeof createCliRuntime>> | undefined;

  beforeEach(async () => {
    rootDirectory = await mkdtemp(path.join(tmpdir(), 'acdb-convert-runtime-'));
  });

  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
    await rm(rootDirectory, {recursive: true, force: true});
  });

  function createLogger(): Logger {
    return {
      logTrace: jest.fn(),
      logDebug: jest.fn(),
      logInfo: jest.fn(),
      logWarn: jest.fn(),
      logError: jest.fn(),
      logFatal: jest.fn(),
    } as unknown as Logger;
  }

  it('initializes the explicitly supplied SQLite database', async () => {
    const databasePath = path.join(rootDirectory, 'run.db');
    runtime = await createCliRuntime(createLogger(), databasePath);

    expect(runtime.dataSource.options.database).toBe(databasePath);

    await runtime.close();
    runtime = undefined;
  });

  it('rejects an unusable explicit path without falling back to the API database', async () => {
    const fileUsedAsDirectory = path.join(rootDirectory, 'not-a-directory');
    await writeFile(fileUsedAsDirectory, 'not a directory');
    const databasePath = path.join(fileUsedAsDirectory, 'run.db');

    const result = await createCliRuntime(createLogger(), databasePath).then(
      runtime => ({runtime, error: undefined}),
      (error: unknown) => ({runtime: undefined, error}),
    );
    if (result.runtime) {
      await result.runtime.close();
      throw new Error('Expected the explicit database path to fail.');
    }
    expect(result.error).toBeDefined();
    expect(
      typeof (result.error as {message?: unknown} | undefined)?.message,
    ).toBe('string');
  });
});
