// Not in setup-e2e.ts: the global setup imports that one outside Jest.
import { jest } from '@jest/globals';

// @nestjs/throttler is CommonJS and requires these ES modules. Node can do that,
// Jest only from Node 24.9, so it is handed the instances already imported.
const nestCommon = await import('@nestjs/common');
const nestCore = await import('@nestjs/core');
jest.mock('@nestjs/common', () => nestCommon);
jest.mock('@nestjs/core', () => nestCore);
