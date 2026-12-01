import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request, { Response } from 'supertest';
import { CleaningTasksSessionService } from '../src/modules/cleaning-tasks/cleaning-tasks.session.service';
import { PHASE_IDS } from '../src/modules/cleaning-tasks/constants/phase.constants';
import { CleaningStore, upstreamError } from './helpers/cleaning-store';
import {
  createTestApp,
  resetMockCalls,
  TestAppMocks,
} from './helpers/test-app';
import { MOCK_SESSION_ID } from './mocks/openmaint-core.mock';

const PATH = '/integrations/v1/cleaning-events';
const READ_KEY = 'e2e-clave-eventos-0123456789abcdefghijk';
const WRITE_KEY = 'e2e-escritura-acceso-0123456789abcdefghij';
const FROM = '2026-11-20T05:00:00Z';
const TO = '2026-11-21T05:00:00Z';

// Las horas de la bitácora se escriben y leen en la zona del servidor.
const stamp = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} | ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

describe('API de limpiezas: eventos (e2e)', () => {
  let app: INestApplication;
  let mocks: TestAppMocks;
  let store: CleaningStore;
  let responses: Response[] = [];

  const get = async (
    query = '',
    key: string | null = READ_KEY,
  ): Promise<Response> => {
    const test = request(app.getHttpServer() as Server).get(`${PATH}${query}`);
    if (key !== null) void test.set('x-api-key', key);
    const res = await test;
    responses.push(res);
    return res;
  };

  beforeAll(async () => {
    ({ app, mocks } = await createTestApp());
    const session = app.get(CleaningTasksSessionService);
    jest.spyOn(session, 'getSessionId').mockResolvedValue(MOCK_SESSION_ID);
    jest.spyOn(session, 'isCoolingDown').mockReturnValue(false);
  });

  beforeEach(() => {
    resetMockCalls();
    responses = [];
    store = new CleaningStore();
    store.attach(mocks.cleaningTasksOpenmaint);
    mocks.cleaningSupervisionsOpenmaint.findByTask
      .mockReset()
      .mockResolvedValue([]);
    mocks.cleaningSupervisionsOpenmaint.findRecent
      .mockReset()
      .mockResolvedValue([]);

    store.put(9001, {
      phase: PHASE_IDS.ASSIGNED,
      Employee: 7001,
      Unit: 5,
      ActualStartTime: '2026-11-20T15:00:07Z',
      TeamObservations: `Nota 1\n[Pausado: ${stamp('2026-11-20T15:20:00Z')}]: lluvia\n\nNota 2\n[Reanudado: ${stamp('2026-11-20T15:34:00Z')}]`,
    });
    store.put(9002, {
      phase: PHASE_IDS.COMPLETED,
      Employee: 7002,
      ActualStartTime: '2026-11-20T16:00:00Z',
      ActualEndTime: '2026-11-20T17:00:00Z',
    });
    // Terminó el día anterior: no es candidata.
    store.put(9003, {
      phase: PHASE_IDS.COMPLETED,
      Employee: 7002,
      ActualStartTime: '2026-11-19T16:00:00Z',
      ActualEndTime: '2026-11-19T17:00:00Z',
    });
  });

  // Ninguna respuesta nombra la fuente y toda ruta de la API es privada.
  afterEach(() => {
    for (const { body, text, headers } of responses) {
      expect(text).not.toMatch(/openmaint|cmdbuild/i);
      expect(JSON.stringify(body)).not.toMatch(/openmaint|cmdbuild/i);
      if (headers['cache-control'] !== undefined) {
        expect(headers['cache-control']).toBe('private, no-store');
      }
    }
    for (const method of Object.values(mocks.openmaintClient)) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('200 con los eventos del rango, de más antiguo a más reciente', async () => {
    const res = await get(`?from=${FROM}&to=${TO}`);

    expect(res.status).toBe(200);
    const body = res.body as {
      data: {
        type: string;
        at: string;
        precision: string;
        reason: string | null;
        cleaning: { id: number; phase: string; unitId: number | null };
        employee: { id: number } | null;
      }[];
      meta: unknown;
    };
    expect(body.meta).toEqual({
      from: '2026-11-20T05:00:00.000Z',
      to: '2026-11-21T05:00:00.000Z',
    });
    expect(body.data.map((e) => [e.cleaning.id, e.type, e.at])).toEqual([
      [9001, 'start', '2026-11-20T15:00:07.000Z'],
      [9001, 'pause', '2026-11-20T15:20:00.000Z'],
      [9001, 'resume', '2026-11-20T15:34:00.000Z'],
      [9002, 'start', '2026-11-20T16:00:00.000Z'],
      [9002, 'end', '2026-11-20T17:00:00.000Z'],
    ]);
    expect(body.data[0]).toMatchObject({
      precision: 'second',
      reason: null,
      cleaning: { id: 9001, phase: 'Assigned', unitId: 5 },
      employee: { id: 7001 },
    });
    expect(body.data[1]).toMatchObject({
      precision: 'minute',
      reason: 'lluvia',
    });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('employeeId filtra por operario', async () => {
    const res = await get(`?from=${FROM}&to=${TO}&employeeId=7002`);

    expect(res.status).toBe(200);
    expect(
      (res.body as { data: { cleaning: { id: number } }[] }).data.map(
        (e) => e.cleaning.id,
      ),
    ).toEqual([9002, 9002]);
  });

  it('sin rango responde con el día de hoy', async () => {
    const res = await get();

    expect(res.status).toBe(200);
    const { from, to } = (res.body as { meta: { from: string; to: string } })
      .meta;
    expect(Date.parse(to) - Date.parse(from)).toBe(24 * 60 * 60 * 1000);
  });

  it.each([
    `?from=${FROM}`,
    `?to=${TO}`,
    `?from=${TO}&to=${FROM}`,
    `?from=${FROM}&to=2026-11-28T05:00:01Z`,
    `?from=${FROM}&to=${TO}&employeeId=0`,
    `?from=${FROM}&to=${TO}&employeeId=abc`,
    '?from=ayer&to=hoy',
    '?phase=Completed',
  ])('400 con %s y sin consultar la fuente', async (query) => {
    const res = await get(query);

    expect(res.status).toBe(400);
    expect(mocks.cleaningTasksOpenmaint.getAllTasks).not.toHaveBeenCalled();
  });

  it('acepta 7 días justos', async () => {
    expect((await get(`?from=${FROM}&to=2026-11-27T05:00:00Z`)).status).toBe(
      200,
    );
  });

  it('401 sin clave o con una inválida, y la clave de escritura también lee', async () => {
    // Rango propio: las respuestas se guardan 30 s por rango.
    const query = '?from=2026-11-22T05:00:00Z&to=2026-11-23T05:00:00Z';
    expect((await get(query, null)).status).toBe(401);
    expect((await get(query, 'x'.repeat(40))).status).toBe(401);
    expect((await get(query, WRITE_KEY)).status).toBe(200);
    expect(mocks.cleaningTasksOpenmaint.getAllTasks).toHaveBeenCalledTimes(2);
  });

  it('un fallo de la fuente es 502, no una lista vacía', async () => {
    mocks.cleaningTasksOpenmaint.getAllTasks
      .mockReset()
      .mockRejectedValue(upstreamError(500));

    const res = await get('?from=2026-11-24T05:00:00Z&to=2026-11-25T05:00:00Z');

    expect(res.status).toBe(502);
  });
});
