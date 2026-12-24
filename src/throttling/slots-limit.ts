import { SetMetadata } from '@nestjs/common';

/** Name of the limit on proposing slots, each of which may cost routing calls. */
export const SLOTS = 'slots';
export const SLOTS_PER_MINUTE = 20;
export const SLOTS_LIMIT_KEY = 'rateLimitSlots';

/** Puts the route under the slots limit, on top of the others. */
export const LimitSlots = () => SetMetadata(SLOTS_LIMIT_KEY, true);
