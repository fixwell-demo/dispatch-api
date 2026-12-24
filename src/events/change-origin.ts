import { AsyncLocalStorage } from 'node:async_hooks';

/** Who asked for a change: a REST caller, an inbound event or the simulator. */
export type ChangeOrigin = 'api' | 'event' | 'simulator';

const storage = new AsyncLocalStorage<{
  origin: ChangeOrigin;
  active: boolean;
}>();

/** What is published while `effect` runs carries this origin. */
export function changedBy<T>(
  origin: ChangeOrigin,
  effect: () => Promise<T>,
): Promise<T> {
  const scope = { origin, active: true };
  return storage.run(scope, async () => {
    try {
      return await effect();
    } finally {
      // A timer started inside keeps the context for as long as it lives.
      scope.active = false;
    }
  });
}

export function currentOrigin(): ChangeOrigin {
  const scope = storage.getStore();
  return scope?.active ? scope.origin : 'api';
}
