import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AxiosError, type AxiosResponse } from 'axios';
import { OpenmaintAuthService } from './openmaint.auth.service';
import type { OpenmaintClient } from './openmaint.client';

const COOLDOWN_MS = 90_000;

const httpError = (status: number) =>
  new AxiosError('fallo', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    data: {},
    headers: {},
  } as AxiosResponse);

describe('OpenmaintAuthService.login', () => {
  let post: jest.Mock;
  let service: OpenmaintAuthService;
  let logError: jest.SpyInstance;

  const loginAsService = () => service.login('svc', 'clave-svc');

  beforeEach(() => {
    jest.useFakeTimers();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    post = jest.fn().mockResolvedValue({ data: { _id: 's1' } });
    service = new OpenmaintAuthService(
      { post } as unknown as OpenmaintClient,
      {
        get: (key: string) =>
          key === 'OPENMAINT_PASSWORD' ? 'clave-svc' : 'svc',
      } as unknown as ConfigService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('tras un rechazo, la cuenta de servicio no vuelve a intentarlo en 90 s, y avisa', async () => {
    post.mockRejectedValueOnce(httpError(401));
    await expect(loginAsService()).rejects.toBeInstanceOf(AxiosError);
    expect(logError).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(COOLDOWN_MS - 1);
    await expect(loginAsService()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(post).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    await expect(loginAsService()).resolves.toEqual({ data: { _id: 's1' } });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('logins simultáneos de la cuenta de servicio hacen una sola petición', async () => {
    post.mockRejectedValueOnce(httpError(401));

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, loginAsService),
    );

    expect(post).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
  });

  it('un fallo de red no frena: no llegó a openMAINT', async () => {
    post.mockRejectedValueOnce(new AxiosError('timeout', 'ECONNABORTED'));
    await expect(loginAsService()).rejects.toBeInstanceOf(AxiosError);

    await expect(loginAsService()).resolves.toEqual({ data: { _id: 's1' } });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('los logins de personas, aun con el usuario de servicio, no se frenan', async () => {
    post.mockRejectedValueOnce(httpError(401));
    await expect(loginAsService()).rejects.toBeInstanceOf(AxiosError);

    await service.login('operario', 'su-clave');
    await expect(service.login('svc', 'otra-clave')).resolves.toBeDefined();
    expect(post).toHaveBeenCalledTimes(3);
  });
});
