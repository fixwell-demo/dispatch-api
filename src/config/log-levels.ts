import type { LogLevel } from '@nestjs/common';

const ALWAYS: LogLevel[] = ['log', 'warn', 'error', 'fatal'];

/**
 * Debug lines are written per refused request, so anonymous traffic would set
 * the volume of the production log. Anything but an explicit development or test
 * environment counts as production.
 */
export function logLevels(nodeEnv: string | undefined): LogLevel[] {
  return nodeEnv === 'development' || nodeEnv === 'test'
    ? ['verbose', 'debug', ...ALWAYS]
    : ALWAYS;
}
