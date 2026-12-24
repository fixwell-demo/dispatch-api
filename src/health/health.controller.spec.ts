import { jest } from '@jest/globals';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  const $queryRaw = jest.fn<() => Promise<unknown>>();
  let controller: HealthController;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw } }],
    }).compile();
    controller = moduleRef.get(HealthController);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    $queryRaw.mockReset();
  });

  it('reports the database up', async () => {
    $queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    await expect(controller.check()).resolves.toEqual({
      status: 'ok',
      db: 'up',
    });
  });

  it('answers 503 without leaking the database error', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    $queryRaw.mockRejectedValue(
      new Error('password authentication failed for user "dispatch"'),
    );

    const error: unknown = await controller.check().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      db: 'down',
    });
    expect(log).toHaveBeenCalledTimes(1);
  });

  describe('logging', () => {
    const fail = async () => {
      $queryRaw.mockRejectedValueOnce(new Error('connection refused'));
      await expect(controller.check()).rejects.toThrow(
        ServiceUnavailableException,
      );
    };
    const succeed = async () => {
      $queryRaw.mockResolvedValueOnce([]);
      await controller.check();
    };
    const spies = () => ({
      error: jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {}),
      log: jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {}),
    });

    it('logs an outage once, not once per request', async () => {
      const { error } = spies();
      await fail();
      await fail();
      expect(error).toHaveBeenCalledTimes(1);
    });

    it('logs each new outage and the recovery', async () => {
      const { error, log } = spies();
      await fail();
      await succeed();
      await fail();
      expect(error).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledTimes(1);
    });

    it('logs nothing while the database stays up', async () => {
      const { error, log } = spies();
      await succeed();
      await succeed();
      expect(error).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });
  });
});
