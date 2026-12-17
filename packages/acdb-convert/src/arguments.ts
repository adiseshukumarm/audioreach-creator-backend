/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
export type HelpTopic = 'qwsp' | 'awsp' | 'json';

export type CliOptions =
  | {
      readonly operation: 'qwsp' | 'awsp';
      readonly workspacePath: string;
      readonly acdbPath?: string;
      readonly outputDir?: string;
      readonly debug: boolean;
      readonly force: boolean;
      readonly retainIds: boolean;
    }
  | {
      readonly operation: 'json';
      readonly treeDir: string;
      readonly workspaceFormat: 'qwsp' | 'awsp';
      readonly outputDir?: string;
      readonly debug: boolean;
      readonly force: boolean;
    };

export type ParsedArguments =
  | {readonly kind: 'help'; readonly topic?: HelpTopic}
  | {readonly kind: 'convert'; readonly options: CliOptions};

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
    traceDebugFunction('CliUsageError.constructor', {message}, () => this);
  }
}

function isHelpTopic(value: string | undefined): value is HelpTopic {
  return traceDebugFunction('isHelpTopic', {value: value}, () => {
    return value === 'qwsp' || value === 'awsp' || value === 'json';
  });
}

export function parseArguments(argv: readonly string[]): ParsedArguments {
  return traceDebugFunction('parseArguments', {argv: argv}, () => {
    // pnpm forwards its run separator to the command as an argument.
    while (argv[0] === '--') {
      argv = argv.slice(1);
    }

    const helpIndex = argv.indexOf('--help');
    if (helpIndex >= 0) {
      const topic = argv[helpIndex + 1];
      if (topic !== undefined && topic.startsWith('--')) {
        return {kind: 'help'};
      }
      if (topic !== undefined && !isHelpTopic(topic)) {
        throw new CliUsageError(
          `Unknown help topic '${topic}'. Choose qwsp, awsp, or json.`,
        );
      }
      return {kind: 'help', ...(topic ? {topic} : {})};
    }

    const values = new Map<string, string>();
    const switches = new Set<string>();
    const valuedOptions = new Set([
      '--qwsp',
      '--awsp',
      '--json2qact',
      '--json2arc',
      '--acdb',
      '--output-dir',
    ]);
    const booleanOptions = new Set(['--debug', '--force', '--retain-ids']);

    for (let index = 0; index < argv.length; index += 1) {
      const argument = argv[index]!;
      if (valuedOptions.has(argument)) {
        const value = argv[index + 1];
        if (!value || value.startsWith('--')) {
          throw new CliUsageError(`Option ${argument} requires a value.`);
        }
        if (values.has(argument)) {
          throw new CliUsageError(
            `Option ${argument} may be supplied only once.`,
          );
        }
        values.set(argument, value);
        index += 1;
        continue;
      }
      if (booleanOptions.has(argument)) {
        const possibleValue = argv[index + 1];
        if (possibleValue && !possibleValue.startsWith('--')) {
          throw new CliUsageError(
            `${argument} is a switch and takes no value.`,
          );
        }
        if (switches.has(argument)) {
          throw new CliUsageError(
            `Option ${argument} may be supplied only once.`,
          );
        }
        switches.add(argument);
        continue;
      }
      throw new CliUsageError(`Unknown option or argument '${argument}'.`);
    }

    const selectors = ['--qwsp', '--awsp', '--json2qact', '--json2arc'].filter(
      option => {
        return traceDebugFunction('callback@104:5', {option: option}, () =>
          values.has(option),
        );
      },
    );
    if (selectors.length !== 1) {
      throw new CliUsageError(
        'Supply exactly one input option: --qwsp, --awsp, --json2qact, or --json2arc.',
      );
    }

    const reverseSelector = values.has('--json2qact')
      ? '--json2qact'
      : values.has('--json2arc')
        ? '--json2arc'
        : undefined;
    const outputDir = values.get('--output-dir');
    if (reverseSelector) {
      if (values.has('--acdb') || switches.has('--retain-ids')) {
        throw new CliUsageError(
          '--acdb and --retain-ids are valid only for forward conversion.',
        );
      }
      return {
        kind: 'convert',
        options: {
          operation: 'json',
          treeDir: values.get(reverseSelector)!,
          workspaceFormat: reverseSelector === '--json2qact' ? 'qwsp' : 'awsp',
          ...(outputDir ? {outputDir} : {}),
          debug: switches.has('--debug'),
          force: switches.has('--force'),
        },
      };
    }

    const operation = values.has('--qwsp') ? 'qwsp' : 'awsp';
    const workspacePath = values.get(`--${operation}`)!;
    const expectedExtension = `.${operation}`;
    if (!workspacePath.toLowerCase().endsWith(expectedExtension)) {
      throw new CliUsageError(
        `Expected a ${expectedExtension} input for --${operation}.`,
      );
    }

    const acdbPath = values.get('--acdb');
    if (acdbPath && !acdbPath.toLowerCase().endsWith('.acdb')) {
      throw new CliUsageError('--acdb input must have the .acdb extension.');
    }

    return {
      kind: 'convert',
      options: {
        operation,
        workspacePath,
        ...(acdbPath ? {acdbPath} : {}),
        ...(outputDir ? {outputDir} : {}),
        debug: switches.has('--debug'),
        force: switches.has('--force'),
        retainIds: switches.has('--retain-ids'),
      },
    };
  });
}

export function renderHelp(
  topic: HelpTopic | undefined,
  qwspAvailable: boolean,
): string {
  return traceDebugFunction(
    'renderHelp',
    {topic: topic, qwspAvailable: qwspAvailable},
    () => {
      const providerText = qwspAvailable ? 'available' : 'not available';
      if (topic === 'qwsp') {
        return [
          'Usage: acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]',
          '',
          'Convert an encrypted QWSP workspace and its paired ACDB file to a JSON tree.',
          `The optional QWSP provider is ${providerText}. This operation requires it.`,
          'If --acdb is omitted, acdbFilePath in the workspace header is used.',
          '--force recursively replaces an existing JSON output folder, protects the workspace and ACDB inputs, and fails if deletion is unsuccessful.',
          '--retain-ids emits ID-rich JSON. --debug enables DEBUG logging and retains the runtime database.',
        ].join('\n');
      }
      if (topic === 'awsp') {
        return [
          'Usage: acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]',
          '',
          'Convert an AWSP workspace and its paired ACDB file to a JSON tree.',
          `QWSP provider status: ${providerText}; it is not needed for AWSP input.`,
          'If --acdb is omitted, acdbFilePath in the workspace header is used.',
          '--force recursively replaces an existing JSON output folder, protects the workspace and ACDB inputs, and fails if deletion is unsuccessful.',
          '--retain-ids emits ID-rich JSON. --debug enables DEBUG logging and retains the runtime database.',
        ].join('\n');
      }
      if (topic === 'json') {
        return [
          'Usage: acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force] [--debug]',
          '       acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force] [--debug]',
          '',
          'Convert a JSON tree to audio_cal.acdb and a workspace file.',
          `--json2qact always writes QWSP and requires the optional provider (${providerText}).`,
          '--json2arc always writes AWSP and does not require the QWSP provider.',
          '--output-dir selects the parent directory for the <tree-stem> output folder.',
          '--force replaces the complete forward JSON output folder after protecting inputs; in reverse it replaces only the generated ACDB and workspace files.',
          '--debug enables DEBUG logging and retains the runtime database.',
        ].join('\n');
      }
      return [
        'Usage:',
        '  acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]',
        '  acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--retain-ids] [--force] [--debug]',
        '  acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force] [--debug]',
        '  acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force] [--debug]',
        '  acdb-convert --help [qwsp|awsp|json]',
        '',
        `QWSP provider: ${providerText}. --json2qact requires it; --json2arc always writes AWSP.`,
        '--force: forward replaces the complete JSON output folder; reverse replaces only ACDB and workspace output files.',
        'Forward --force protects input files and exits with an error if it cannot delete the output folder.',
        '--retain-ids selects ID-rich forward JSON output.',
        '--debug enables DEBUG logging and retains the runtime database.',
      ].join('\n');
    },
  );
}
