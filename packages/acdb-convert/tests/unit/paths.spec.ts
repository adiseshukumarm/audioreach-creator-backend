import {describe, expect, it} from '@jest/globals';
import path from 'node:path';
import type {CliOptions} from '../../src/arguments.js';
import {parseArguments} from '../../src/arguments.js';
import {resolveOutputPaths} from '../../src/paths.js';

function forwardOptions(argv: readonly string[]): Extract<CliOptions, {operation: 'awsp' | 'qwsp'}> {
  const parsed = parseArguments(argv);
  if (parsed.kind !== 'convert' || parsed.options.operation === 'json') {
    throw new Error('Test expected forward conversion options.');
  }
  return parsed.options;
}

function reverseOptions(treeDirectory: string): Extract<CliOptions, {operation: 'json'}> {
  const parsed = parseArguments(['--json2arc', treeDirectory]);
  if (parsed.kind !== 'convert' || parsed.options.operation !== 'json') {
    throw new Error('Test expected reverse conversion options.');
  }
  return parsed.options;
}

describe('resolveOutputPaths JSON identity mode', () => {
  const acdbPath = path.resolve('input', 'audio_cal.acdb');

  it('uses the production suffix by default', () => {
    const output = resolveOutputPaths(
      forwardOptions(['--awsp', 'input.awsp']),
      acdbPath,
    );

    expect(output.kind).toBe('forward');
    if (output.kind === 'forward') {
      expect(output.directory).toBe(
        path.join(path.dirname(acdbPath), 'audio_cal_json'),
      );
    }
  });

  it('uses the retain-IDs suffix when requested', () => {
    const output = resolveOutputPaths(
      forwardOptions(['--awsp', 'input.awsp', '--retain-ids']),
      acdbPath,
    );

    expect(output.kind).toBe('forward');
    if (output.kind === 'forward') {
      expect(output.directory).toBe(
        path.join(path.dirname(acdbPath), 'audio_cal_json_retain_ids'),
      );
    }
  });

  it.each(['audio_cal_json', 'audio_cal_json_retain_ids'])(
    'strips the %s suffix when deriving a reverse output directory',
    suffix => {
      const treeDirectory = path.resolve('trees', suffix);
      const output = resolveOutputPaths(reverseOptions(treeDirectory));

      expect(output.kind).toBe('reverse');
      if (output.kind === 'reverse') {
        expect(output.directory).toBe(path.resolve('trees', 'audio_cal'));
      }
    },
  );
});
