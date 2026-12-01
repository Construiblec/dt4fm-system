import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import type { IntegrationIdempotencyKey } from './entities/integration-idempotency-key.entity';
import { IDEMPOTENCY_TTL_MS, IdempotencyService } from './idempotency.service';

type Row = IntegrationIdempotencyKey;

/** Repositorio en memoria con lo que usa el servicio. */
const build = () => {
  const rows = new Map<string, Row>();
  const id = (client: string, key: string) => `${client}|${key}`;
  const repo = {
    delete: jest.fn(
      (criteria: { client?: string; key?: string; createdAt?: unknown }) => {
        if (criteria.client === undefined) {
          // Limpieza de caducadas: createdAt < límite.
          const limit = (
            criteria.createdAt as { _value: Date }
          )._value.getTime();
          for (const [k, row] of rows) {
            if (row.createdAt.getTime() < limit) rows.delete(k);
          }
        } else {
          rows.delete(id(criteria.client, criteria.key!));
        }
        return Promise.resolve();
      },
    ),
    insert: jest.fn((row: Partial<Row> & { client: string; key: string }) => {
      const k = id(row.client, row.key);
      if (rows.has(k)) {
        return Promise.reject(
          new QueryFailedError('insert', [], {
            code: '23505',
          } as unknown as Error),
        );
      }
      rows.set(k, { ...row, response: null, createdAt: new Date() } as Row);
      return Promise.resolve();
    }),
    findOneBy: jest.fn(({ client, key }: { client: string; key: string }) =>
      Promise.resolve(rows.get(id(client, key)) ?? null),
    ),
    update: jest.fn(
      (
        { client, key }: { client: string; key: string },
        values: Partial<Row>,
      ) => {
        Object.assign(rows.get(id(client, key)) ?? {}, values);
        return Promise.resolve();
      },
    ),
  };
  return { service: new IdempotencyService(repo as never), repo, rows, id };
};

const ROUTE = 'POST /integrations/v1/cleanings';
const BODY = { description: 'Hall', plannedStartTime: 'a' };

describe('IdempotencyService', () => {
  beforeEach(() => {
    for (const level of ['log', 'error', 'warn', 'debug'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin clave ejecuta la acción sin tocar la base', async () => {
    const { service, repo } = build();
    const action = jest.fn().mockResolvedValue({ ok: 1 });

    await expect(
      service.run('app', undefined, ROUTE, BODY, action),
    ).resolves.toEqual({ replayed: false, value: { ok: 1 } });
    expect(repo.insert).not.toHaveBeenCalled();
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('clave nueva: registra pending, ejecuta y guarda la respuesta', async () => {
    const { service, rows, id } = build();
    const action = jest.fn().mockResolvedValue({ data: 1 });

    await expect(
      service.run('app', 'k1', ROUTE, BODY, action),
    ).resolves.toEqual({ replayed: false, value: { data: 1 } });

    expect(rows.get(id('app', 'k1'))).toMatchObject({
      status: 'done',
      response: { data: 1 },
      route: ROUTE,
    });
  });

  it('misma clave y mismo cuerpo (en otro orden): devuelve lo guardado sin ejecutar', async () => {
    const { service } = build();
    const action = jest.fn().mockResolvedValue({ data: 1 });
    await service.run('app', 'k1', ROUTE, BODY, action);

    const again = jest.fn();
    await expect(
      service.run(
        'app',
        'k1',
        ROUTE,
        { plannedStartTime: 'a', description: 'Hall' },
        again,
      ),
    ).resolves.toEqual({ replayed: true, value: { data: 1 } });
    expect(again).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('misma clave y otro cuerpo o ruta: 422', async () => {
    const { service } = build();
    await service.run('app', 'k1', ROUTE, BODY, jest.fn().mockResolvedValue(1));
    const action = jest.fn();

    await expect(
      service.run('app', 'k1', ROUTE, { ...BODY, description: 'Otro' }, action),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      service.run(
        'app',
        'k1',
        'POST /integrations/v1/correctives',
        BODY,
        action,
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(action).not.toHaveBeenCalled();
  });

  it('la clave es por cliente', async () => {
    const { service } = build();
    await service.run('app', 'k1', ROUTE, BODY, jest.fn().mockResolvedValue(1));
    const action = jest.fn().mockResolvedValue(2);

    await expect(
      service.run('otro', 'k1', ROUTE, BODY, action),
    ).resolves.toEqual({ replayed: false, value: 2 });
  });

  it('pending (en curso): 409 sin ejecutar', async () => {
    const { service } = build();
    let release!: () => void;
    const first = service.run(
      'app',
      'k1',
      ROUTE,
      BODY,
      () => new Promise((resolve) => (release = () => resolve(1))),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const action = jest.fn();

    await expect(
      service.run('app', 'k1', ROUTE, BODY, action),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(action).not.toHaveBeenCalled();

    release();
    await first;
  });

  it('un 4xx o 503 libera la clave: se puede repetir', async () => {
    const { service, rows } = build();

    await expect(
      service.run(
        'app',
        'k1',
        ROUTE,
        BODY,
        jest.fn().mockRejectedValue(new BadRequestException('x')),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.size).toBe(0);

    await expect(
      service.run(
        'app',
        'k1',
        ROUTE,
        BODY,
        jest.fn().mockRejectedValue(new ServiceUnavailableException('x')),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(rows.size).toBe(0);
  });

  it('un fallo antes de markSent libera la clave sea cual sea el código', async () => {
    const { service, rows } = build();
    const failing = jest
      .fn()
      .mockRejectedValueOnce(new BadGatewayException('lectura'))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ data: 1 });

    await expect(
      service.run('app', 'k1', ROUTE, BODY, failing),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(rows.size).toBe(0);
    await expect(
      service.run('app', 'k1', ROUTE, BODY, failing),
    ).rejects.toThrow('boom');
    expect(rows.size).toBe(0);

    await expect(
      service.run('app', 'k1', ROUTE, BODY, failing),
    ).resolves.toEqual({ replayed: false, value: { data: 1 } });
    expect(failing).toHaveBeenCalledTimes(3);
  });

  it('un fallo tras markSent deja la clave pending: repetir da 409 sin ejecutar', async () => {
    const { service, rows } = build();
    const sentThenFail = (error: Error) => (markSent: () => void) => {
      markSent();
      return Promise.reject(error);
    };

    await expect(
      service.run(
        'app',
        'k1',
        ROUTE,
        BODY,
        sentThenFail(new ServiceUnavailableException('x')),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect([...rows.values()][0].status).toBe('pending');

    const action = jest.fn();
    await expect(
      service.run('app', 'k1', ROUTE, BODY, action),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(action).not.toHaveBeenCalled();
  });

  it('un 502 o un error no HTTP tras markSent deja la clave pending: repetir da 409', async () => {
    const { service, rows } = build();
    const sentThenFail = (error: Error) => (markSent: () => void) => {
      markSent();
      return Promise.reject(error);
    };

    await expect(
      service.run(
        'app',
        'k1',
        ROUTE,
        BODY,
        sentThenFail(new BadGatewayException('x')),
      ),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect([...rows.values()][0].status).toBe('pending');

    const action = jest.fn();
    await expect(
      service.run('app', 'k1', ROUTE, BODY, action),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(action).not.toHaveBeenCalled();

    await expect(
      service.run('app', 'k2', ROUTE, BODY, sentThenFail(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(rows.size).toBe(2);
  });

  it('las claves de más de 24 h se ignoran y se reemplazan', async () => {
    const { service, rows, id } = build();
    await service.run('app', 'k1', ROUTE, BODY, jest.fn().mockResolvedValue(1));
    rows.get(id('app', 'k1'))!.createdAt = new Date(
      Date.now() - IDEMPOTENCY_TTL_MS - 1000,
    );
    const action = jest.fn().mockResolvedValue(2);

    await expect(
      service.run('app', 'k1', ROUTE, { otro: true }, action),
    ).resolves.toEqual({ replayed: false, value: 2 });
    expect(rows.get(id('app', 'k1'))).toMatchObject({
      response: 2,
      status: 'done',
    });
  });

  it('si falla el update a done, lo reintenta una vez', async () => {
    const { service, repo, rows, id } = build();
    repo.update.mockRejectedValueOnce(new Error('db'));

    await expect(
      service.run('app', 'k1', ROUTE, BODY, jest.fn().mockResolvedValue(7)),
    ).resolves.toEqual({ replayed: false, value: 7 });
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(rows.get(id('app', 'k1'))).toMatchObject({ status: 'done' });
  });

  it('si no se puede guardar la respuesta, devuelve el resultado igual', async () => {
    const { service, repo } = build();
    repo.update.mockRejectedValue(new Error('db'));

    await expect(
      service.run('app', 'k1', ROUTE, BODY, jest.fn().mockResolvedValue(7)),
    ).resolves.toEqual({ replayed: false, value: 7 });
  });

  it('un error de base distinto de clave repetida se propaga sin ejecutar', async () => {
    const { service, repo } = build();
    repo.insert.mockRejectedValue(new Error('conexión'));
    const action = jest.fn();

    await expect(service.run('app', 'k1', ROUTE, BODY, action)).rejects.toThrow(
      'conexión',
    );
    expect(action).not.toHaveBeenCalled();
  });
});
