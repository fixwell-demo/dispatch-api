import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { DomainEvent } from './domain-events.js';
import { EventBus } from './event-bus.js';

const event: DomainEvent = {
  type: 'tracking.reset',
  companyId: '0193f000-0000-7000-8000-000000000001',
  at: '2026-12-24T09:00:00.000Z',
};

describe('EventBus', () => {
  let bus: EventBus;

  beforeEach(() => {
    bus = new EventBus();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('hands each event to every subscriber, through either way in', () => {
    const seen: DomainEvent[] = [];
    bus.events$.subscribe((e) => seen.push(e));
    bus.subscribe((e) => void seen.push(e));
    bus.publish(event);
    expect(seen).toEqual([event, event]);
  });

  it('replays nothing to a late subscriber', () => {
    bus.publish(event);
    const seen = jest.fn<() => void>();
    bus.subscribe(seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('broken');
      },
    ],
    ['rejects', () => Promise.reject(new Error('broken'))],
  ])(
    'keeps publisher and other subscribers going when one %s',
    async (_label, broken) => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const other = jest.fn<() => void>();
      bus.subscribe(broken);
      bus.subscribe(other);
      expect(() => bus.publish(event)).not.toThrow();
      expect(() => bus.publish(event)).not.toThrow();
      // An error left unhandled would surface here and fail the test.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(other).toHaveBeenCalledTimes(2);
      expect(error).toHaveBeenCalledTimes(2);
    },
  );

  it('stops calling an unsubscribed handler', () => {
    const handler = jest.fn<() => void>();
    bus.subscribe(handler).unsubscribe();
    bus.publish(event);
    expect(handler).not.toHaveBeenCalled();
  });
});
