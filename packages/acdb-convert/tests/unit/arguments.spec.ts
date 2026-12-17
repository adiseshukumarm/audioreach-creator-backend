import {describe, expect, it} from '@jest/globals';
import {CliUsageError, parseArguments} from '../../src/arguments.js';

describe('parseArguments debug options', () => {
  it('keeps production JSON as the default forward mode', () => {
    expect(parseArguments(['--awsp', 'input.awsp'])).toMatchObject({
      kind: 'convert',
      options: {operation: 'awsp', debug: false, retainIds: false},
    });
  });

  it('combines diagnostic logging and ID-rich JSON output', () => {
    expect(
      parseArguments([
        '--qwsp',
        'input.qwsp',
        '--retain-ids',
        '--debug',
      ]),
    ).toMatchObject({
      kind: 'convert',
      options: {operation: 'qwsp', debug: true, retainIds: true},
    });
  });

  it('allows diagnostic logging with reverse conversion', () => {
    expect(parseArguments(['--json2arc', 'tree', '--debug'])).toMatchObject({
      kind: 'convert',
      options: {operation: 'json', debug: true, workspaceFormat: 'awsp'},
    });
  });

  it.each(['--json2qact', '--json2arc'])(
    'rejects --retain-ids with %s',
    selector => {
      expect(() => parseArguments([selector, 'tree', '--retain-ids'])).toThrow(
        CliUsageError,
      );
    },
  );
});
