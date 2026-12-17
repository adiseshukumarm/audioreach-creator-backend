import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {access, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {Logger} from '@arc/core';
import type {CliRuntime} from '../../src/runtime.js';
import {cleanupConversion} from '../../src/cleanup.js';

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

describe('cleanupConversion', () => {
  let rootDirectory: string;
  let temporaryDirectory: string;
  let databaseFilePath: string;
  let publishedOutputPath: string;

  beforeEach(async () => {
    rootDirectory = await mkdtemp(path.join(tmpdir(), 'acdb-convert-cleanup-'));
    temporaryDirectory = path.join(rootDirectory, 'intermediate');
    databaseFilePath = path.join(rootDirectory, 'run.db');
    publishedOutputPath = path.join(rootDirectory, 'published.json');
    await mkdir(temporaryDirectory);
    await writeFile(databaseFilePath, 'database');
    await writeFile(databaseFilePath + '-wal', 'wal');
    await writeFile(databaseFilePath + '-shm', 'shm');
    await writeFile(databaseFilePath + '-journal', 'journal');
    await writeFile(publishedOutputPath, 'published');
  });

  afterEach(async () => {
    if (rootDirectory) {
      await rm(rootDirectory, {recursive: true, force: true});
    }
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

  it('closes the runtime before deleting the database and sidecars', async () => {
    const runtime: Pick<CliRuntime, 'close'> = {
      close: jest.fn(async () => {
        expect(await exists(databaseFilePath)).toBe(true);
      }),
    };

    await cleanupConversion(
      temporaryDirectory,
      runtime,
      databaseFilePath,
      false,
      createLogger(),
      undefined,
    );

    expect(runtime.close).toHaveBeenCalledTimes(1);
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      expect(await exists(databaseFilePath + suffix)).toBe(false);
    }
    expect(await exists(temporaryDirectory)).toBe(false);
    expect(await exists(publishedOutputPath)).toBe(true);
  });

  it('retains the database and records with debug mode after conversion failure', async () => {
    const conversionError = new Error('Conversion failed.');
    const runtime: Pick<CliRuntime, 'close'> = {close: jest.fn()};

    await cleanupConversion(
      temporaryDirectory,
      runtime,
      databaseFilePath,
      true,
      createLogger(),
      conversionError,
    );

    expect(runtime.close).toHaveBeenCalledTimes(1);
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      expect(await exists(databaseFilePath + suffix)).toBe(true);
    }
    expect(await exists(temporaryDirectory)).toBe(false);
  });

  it('preserves a possibly open database when runtime close fails', async () => {
    const runtime: Pick<CliRuntime, 'close'> = {
      close: jest.fn().mockRejectedValue(new Error('Close failed.')),
    };

    await expect(
      cleanupConversion(
        temporaryDirectory,
        runtime,
        databaseFilePath,
        false,
        createLogger(),
        undefined,
      ),
    ).rejects.toThrow('Runtime shutdown: Close failed.');

    expect(await exists(databaseFilePath)).toBe(true);
    expect(await exists(temporaryDirectory)).toBe(false);
    expect(await exists(publishedOutputPath)).toBe(true);
  });

  it('reports database removal errors and keeps published output', async () => {
    await rm(databaseFilePath);
    await mkdir(databaseFilePath);
    await writeFile(path.join(databaseFilePath, 'blocker'), 'keep');
    const runtime: Pick<CliRuntime, 'close'> = {close: jest.fn()};

    await expect(
      cleanupConversion(
        temporaryDirectory,
        runtime,
        databaseFilePath,
        false,
        createLogger(),
        undefined,
      ),
    ).rejects.toThrow('Conversion cleanup failed:');

    expect(await exists(publishedOutputPath)).toBe(true);
    expect(await exists(temporaryDirectory)).toBe(false);
  });
});
