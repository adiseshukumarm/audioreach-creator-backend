import {describe, expect, it, jest} from '@jest/globals';
import type {Logger} from '@arc/core';

const initializationError = new Error('Isolated runtime initialization stopped.');
let receivedDatabasePath: string | undefined;

await jest.unstable_mockModule(
  '@arc/api/dist/infrastructure-wrapper/database/providers/data-source-provider.js',
  () => ({
    DataSourceProvider: class {
      constructor(_logger: Logger, databasePath?: string) {
        receivedDatabasePath = databasePath;
      }

      async getDataSource(): Promise<never> {
        throw initializationError;
      }

      async onModuleDestroy(): Promise<void> {}
    },
  }),
);

const {createCliRuntime} = await import('../../src/runtime.js');

describe('createCliRuntime database path', () => {
  it('passes the isolated path to the provider and does not retry with the API default', async () => {
    receivedDatabasePath = undefined;
    const databasePath = 'C:/temporary/acdb-convert-run.db';
    const logger = {
      logTrace: jest.fn(),
      logDebug: jest.fn(),
      logInfo: jest.fn(),
      logWarn: jest.fn(),
      logError: jest.fn(),
      logFatal: jest.fn(),
    } as unknown as Logger;

    await expect(createCliRuntime(logger, databasePath)).rejects.toBe(
      initializationError,
    );
    expect(receivedDatabasePath).toBe(databasePath);
  });
});
