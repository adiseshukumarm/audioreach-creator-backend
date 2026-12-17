import {describe, expect, it} from '@jest/globals';
import {resolveCliLogLevel} from '../../src/logging.js';

describe('resolveCliLogLevel', () => {
  it('forces DEBUG when the CLI debug switch is present', () => {
    expect(resolveCliLogLevel('warn', true)).toBe('debug');
    expect(resolveCliLogLevel('silent', true)).toBe('debug');
  });

  it('preserves configured levels when the CLI debug switch is absent', () => {
    expect(resolveCliLogLevel('warn', false)).toBe('warn');
    expect(resolveCliLogLevel('info', false)).toBe('info');
  });
});
