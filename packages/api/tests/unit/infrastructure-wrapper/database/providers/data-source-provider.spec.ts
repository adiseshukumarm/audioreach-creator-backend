import {describe, expect, it} from '@jest/globals';
import {getDatabasePath} from '../../../../../src/infrastructure-wrapper/database/database-path.js';
import {resolveDataSourceDatabasePath} from '../../../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';

describe('resolveDataSourceDatabasePath', () => {
  it('uses an explicitly supplied database path', () => {
    const databasePath = 'C:/temporary/acdb-convert-run.db';

    expect(resolveDataSourceDatabasePath(databasePath)).toBe(databasePath);
  });

  it('preserves the API database path as the default', () => {
    expect(resolveDataSourceDatabasePath()).toBe(
      getDatabasePath('database.db'),
    );
  });
});
