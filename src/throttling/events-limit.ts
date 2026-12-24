import { SetMetadata } from '@nestjs/common';

/** Name of the limit on inbound events. */
export const EVENTS = 'events';
export const EVENTS_PER_MINUTE = 60;
export const EVENTS_LIMIT_KEY = 'rateLimitEvents';

/**
 * Puts the route under the events limit, which stands in for the limit on
 * writes: the caller is one server, sending more than a person would.
 */
export const LimitEvents = () => SetMetadata(EVENTS_LIMIT_KEY, true);
