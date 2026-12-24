import type { Config } from 'jest';

// Repeats the transform settings of ../jest.config.ts: Node loads these configs
// natively, which needs a `.ts` import specifier that tsc rejects.
const config: Config = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  // Migrates the e2e database once, before any test file.
  globalSetup: '<rootDir>/test/global-setup.ts',
  setupFiles: [
    '<rootDir>/test/setup-e2e.ts',
    '<rootDir>/test/setup-nest-cjs.ts',
  ],
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  transform: { '^.+\\.ts$': ['ts-jest', { useESM: true }] },
};

export default config;
