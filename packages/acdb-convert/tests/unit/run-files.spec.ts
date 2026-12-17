import {afterEach, beforeEach, describe, expect, it} from '@jest/globals';
import {access, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {reserveCliRunFiles} from '../../src/run-files.js';

const timestamp = '121626-113432';

describe('reserveCliRunFiles', () => {
  let logDirectory: string;

  beforeEach(async () => {
    logDirectory = await mkdtemp(path.join(tmpdir(), 'acdb-convert-run-files-'));
  });

  afterEach(async () => {
    await rm(logDirectory, {recursive: true, force: true});
  });

  it('creates paired paths with matching basenames and reserves the log', async () => {
    const files = await reserveCliRunFiles(logDirectory, timestamp);

    expect(files.logFilePath).toBe(
      path.join(logDirectory, 'acdb-convert-log-121626-113432.log'),
    );
    expect(path.dirname(files.databaseFilePath)).toBe(logDirectory);
    expect(path.basename(files.logFilePath).replace(/\.log$/, '.db')).toBe(
      path.basename(files.databaseFilePath),
    );
    await expect(access(files.logFilePath)).resolves.toBeUndefined();
  });

  it.each(['.log', '.db'])('uses a shared suffix when the %s path exists', async extension => {
    const existingPath = path.join(
      logDirectory,
      'acdb-convert-log-121626-113432' + extension,
    );
    await writeFile(existingPath, 'occupied');

    const files = await reserveCliRunFiles(logDirectory, timestamp);

    expect(files.logFilePath).not.toBe(
      path.join(logDirectory, 'acdb-convert-log-121626-113432.log'),
    );
    expect(path.basename(files.logFilePath).replace(/\.log$/, '.db')).toBe(
      path.basename(files.databaseFilePath),
    );
    await expect(access(files.logFilePath)).resolves.toBeUndefined();
  });

  it('allocates distinct pairs when calls race on the same timestamp', async () => {
    const pairs = await Promise.all(
      Array.from({length: 8}, () =>
        reserveCliRunFiles(logDirectory, timestamp),
      ),
    );

    expect(new Set(pairs.map(pair => pair.logFilePath)).size).toBe(8);
    expect(new Set(pairs.map(pair => pair.databaseFilePath)).size).toBe(8);
    for (const pair of pairs) {
      expect(path.basename(pair.logFilePath).replace(/\.log$/, '.db')).toBe(
        path.basename(pair.databaseFilePath),
      );
      await expect(access(pair.logFilePath)).resolves.toBeUndefined();
    }
  });
});
