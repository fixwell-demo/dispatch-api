import { logLevels } from './log-levels.js';

describe('logLevels', () => {
  it.each(['development', 'test'])('prints every level in %s', (nodeEnv) => {
    expect(logLevels(nodeEnv)).toEqual([
      'verbose',
      'debug',
      'log',
      'warn',
      'error',
      'fatal',
    ]);
  });

  // Unset means production, as it does for the environment validation.
  it.each(['production', undefined, '', 'staging'])(
    'leaves debug and verbose out for %j',
    (nodeEnv) => {
      expect(logLevels(nodeEnv)).toEqual(['log', 'warn', 'error', 'fatal']);
    },
  );
});
