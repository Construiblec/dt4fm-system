import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Server } from 'http';
import request, { Response } from 'supertest';
import { CleaningNoticesService } from '../src/modules/cleaning-tasks/cleaning-notices.service';
import { CleaningTasksSessionService } from '../src/modules/cleaning-tasks/cleaning-tasks.session.service';
import { CleaningStore, upstreamError } from './helpers/cleaning-store';
import { MaintenanceStore } from './helpers/maintenance-store';
import {
  createTestApp,
  resetMockCalls,
  TestAppMocks,
} from './helpers/test-app';
import { MOCK_SESSION_ID } from './mocks/openmaint-core.mock';

const API = '/integrations/v1';
const CLEANINGS = `${API}/cleanings`;
const CORRECTIVES = `${API}/correctives`;
const READ_KEY = 'e2e-clave-listado-0123456789abcdefghij';

/** Un cliente por bloque: el cupo de escritura es de 20/min. */
const writeKey = (client: string) =>
  `e2e-escritura-${client}-0123456789abcdefghij`;

/** Única por corrida: las claves de idempotencia sobreviven 24 h en la base. */
const uniqueKey = (name: string) => `${name}-${randomUUID()}`;

const CLEANING = {
  description: 'Hall del edificio Norte',
  plannedStartTime: '2026-11-26T10:00:00-05:00',
  plannedEndTime: '2026-11-26T11:00:00-05:00',
};
const CORRECTIVE = {
  buildingId: 3019998,
  categoryId: 1,
  subcategoryId: 11,
  notes: 'Fuga en el baño',
};

describe('API de integraciones: creación de tareas (e2e)', () => {
  let app: INestApplication;
  let mocks: TestAppMocks;
  let notices: CleaningNoticesService;
  let cleanings: CleaningStore;
  let maintenance: MaintenanceStore;
  let client = 'crear-lim';
  let responses: Response[] = [];

  const call = async (
    path: string,
    body?: unknown,
    options: { key?: string | null; idempotency?: string } = {},
  ): Promise<Response> => {
    const test = request(app.getHttpServer() as Server).post(path);
    const key = options.key === undefined ? writeKey(client) : options.key;
    if (key !== null) void test.set('x-api-key', key);
    if (options.idempotency !== undefined) {
      void test.set('Idempotency-Key', options.idempotency);
    }
    const res = await (body === undefined ? test : test.send(body as object));
    responses.push(res);
    return res;
  };

  const withEnv = async (
    values: Record<string, string>,
    work: () => Promise<void>,
  ) => {
    const original = Object.fromEntries(
      Object.keys(values).map((name) => [name, process.env[name]]),
    );
    Object.assign(process.env, values);
    try {
      await work();
    } finally {
      Object.assign(process.env, original);
    }
  };

  const useClient = (name: string) =>
    beforeEach(() => {
      client = name;
    });

  const created = () => mocks.cleaningTasksOpenmaint.createCleaningTask;
  const incidents = () => mocks.openmaint.createCorrectiveMaintIncident;

  beforeAll(async () => {
    ({ app, mocks } = await createTestApp());
    notices = app.get(CleaningNoticesService);
    const session = app.get(CleaningTasksSessionService);
    jest.spyOn(session, 'getSessionId').mockResolvedValue(MOCK_SESSION_ID);
    jest.spyOn(session, 'isCoolingDown').mockReturnValue(false);
  });

  beforeEach(async () => {
    await notices.flush();
    resetMockCalls();
    responses = [];

    cleanings = new CleaningStore();
    cleanings.attach(mocks.cleaningTasksOpenmaint);
    const supervisions = mocks.cleaningSupervisionsOpenmaint;
    supervisions.findByTask.mockReset().mockResolvedValue([]);
    supervisions.findRecent.mockReset().mockResolvedValue([]);

    maintenance = new MaintenanceStore();
    maintenance.employees = [];
    maintenance.install(mocks);
    incidents()
      .mockReset()
      .mockImplementation((body: Record<string, any>) => {
        const card = maintenance.corrective('Assignment', {
          Site: body.Site,
          ShortDescr: body.ShortDescr,
          Requester: body.Requester,
          Category: body.Category,
          Subcategory: body.Subcategory,
          ...(body.Priority ? { Priority: body.Priority } : {}),
        });
        return Promise.resolve({ success: true, data: { _id: card._id } });
      });
    mocks.openmaint.extractIncidentId
      .mockReset()
      .mockImplementation(
        (response: { data: { _id: number } }) => response.data._id,
      );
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

  describe('POST /cleanings', () => {
    useClient('crear-lim');

    it('201 sin unidad ni operario: área comunal con el lugar en la descripción', async () => {
      const res = await call(CLEANINGS, CLEANING);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        data: expect.objectContaining({ id: expect.any(Number) as number }),
        result: 'created',
        warnings: [],
      });
      expect(created()).toHaveBeenCalledTimes(1);
      const [card] = [...cleanings.cards.values()];
      expect(card).toMatchObject({
        Source: 'Manual',
        Description: 'Hall del edificio Norte',
        PlannedStartTime: '2026-11-26T15:00:00.000Z',
        PlannedEndTime: '2026-11-26T16:00:00.000Z',
      });
      expect(card.HostawayReservation).toBeNull();
      expect(card.Unit).toBeNull();
      expect(card.Employee).toBeNull();
    });

    it('201 con unidad, operario, checklist e indicaciones', async () => {
      const res = await call(CLEANINGS, {
        ...CLEANING,
        unitId: 5,
        employeeId: 7001,
        checklistId: 9100,
        observations: 'Con cuidado',
      });

      expect(res.status).toBe(201);
      const [card] = [...cleanings.cards.values()];
      expect(card).toMatchObject({
        Unit: 5,
        Employee: 7001,
        CleaningChecklist: 9100,
        Observations: 'Con cuidado',
      });
    });

    it.each([
      ['operario fuera del equipo', { employeeId: 9999 }],
      ['checklist que no existe', { checklistId: 1 }],
      ['plantilla de supervisión como checklist', { checklistId: 9200 }],
      ['unidad que no existe', { unitId: 999 }],
      [
        'fin anterior al inicio',
        { plannedEndTime: '2026-11-26T09:00:00-05:00' },
      ],
      ['reservationId (cuerpo estricto)', { reservationId: 'R1' }],
      ['campo desconocido', { phase: 'Completed' }],
      ['sin descripción', { description: undefined }],
    ])('400 con %s y sin crear nada', async (_case, extra) => {
      const res = await call(CLEANINGS, { ...CLEANING, ...extra });

      expect(res.status).toBe(400);
      expect(created()).not.toHaveBeenCalled();
    });

    it('403 con clave de lectura y 401 sin clave, sin tocar la fuente', async () => {
      expect((await call(CLEANINGS, CLEANING, { key: READ_KEY })).status).toBe(
        403,
      );
      expect((await call(CLEANINGS, CLEANING, { key: null })).status).toBe(401);
      expect(created()).not.toHaveBeenCalled();
    });

    it('503 al asignar operario sin equipo de limpieza configurado', async () => {
      await withEnv({ OPENMAINT_CLEANING_TEAM_ID: '' }, async () => {
        const res = await call(CLEANINGS, { ...CLEANING, employeeId: 7001 });

        expect(res.status).toBe(503);
        expect(created()).not.toHaveBeenCalled();
      });
    });

    it('502 «comprobar antes de repetir» si falla el POST, sin reintentar', async () => {
      created().mockRejectedValueOnce(upstreamError(500));

      const res = await call(CLEANINGS, CLEANING);

      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).toMatch(/comprobar antes de repetir/);
      expect(created()).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /cleanings con Idempotency-Key', () => {
    useClient('crear-lim-clave');

    it('repetir con la misma clave y cuerpo no llama dos veces a la fuente', async () => {
      const key = uniqueKey('limpieza');

      const first = await call(CLEANINGS, CLEANING, { idempotency: key });
      const again = await call(CLEANINGS, CLEANING, { idempotency: key });

      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ ...first.body, result: 'replayed' });
      expect(created()).toHaveBeenCalledTimes(1);
      expect(cleanings.cards.size).toBe(1);
    });

    it('422 con la misma clave y otro cuerpo', async () => {
      const key = uniqueKey('limpieza');
      await call(CLEANINGS, CLEANING, { idempotency: key });

      const res = await call(
        CLEANINGS,
        { ...CLEANING, description: 'Otro lugar' },
        { idempotency: key },
      );

      expect(res.status).toBe(422);
      expect(created()).toHaveBeenCalledTimes(1);
    });

    it('un 400 libera la clave: se puede corregir y repetir', async () => {
      const key = uniqueKey('limpieza');

      const bad = await call(
        CLEANINGS,
        { ...CLEANING, employeeId: 9999 },
        { idempotency: key },
      );
      const fixed = await call(CLEANINGS, CLEANING, { idempotency: key });

      expect(bad.status).toBe(400);
      expect(fixed.status).toBe(201);
      expect(created()).toHaveBeenCalledTimes(1);
    });

    it('un 502 deja la clave pendiente: repetir da 409 y no recrea', async () => {
      const key = uniqueKey('limpieza');
      created().mockRejectedValueOnce(upstreamError(500));

      const failed = await call(CLEANINGS, CLEANING, { idempotency: key });
      const again = await call(CLEANINGS, CLEANING, { idempotency: key });

      expect(failed.status).toBe(502);
      expect(again.status).toBe(409);
      expect(created()).toHaveBeenCalledTimes(1);
    });

    it.each(['con espacios', 'ñ', 'x'.repeat(201)])(
      '400 con la clave %s',
      async (idempotency) => {
        const res = await call(CLEANINGS, CLEANING, { idempotency });

        expect(res.status).toBe(400);
        expect(created()).not.toHaveBeenCalled();
      },
    );

    it('la misma clave en otro cliente es otra petición', async () => {
      const key = uniqueKey('limpieza');
      await call(CLEANINGS, CLEANING, { idempotency: key });
      client = 'crear-lim-otro';

      const res = await call(CLEANINGS, CLEANING, { idempotency: key });

      expect(res.status).toBe(201);
      expect(created()).toHaveBeenCalledTimes(2);
    });
  });

  describe('POST /correctives', () => {
    useClient('crear-cm');

    it('201 con { data, result, warnings }, solicitante fijo y sesión de servicio', async () => {
      const res = await call(CORRECTIVES, {
        ...CORRECTIVE,
        floorId: 2,
        unitId: 5,
        priority: 'High',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        data: expect.objectContaining({
          id: expect.any(Number) as number,
          kind: 'corrective',
        }),
        result: 'created',
        warnings: [],
      });
      expect(incidents()).toHaveBeenCalledTimes(1);
      const [[body, sessionId]] = incidents().mock.calls as [
        [Record<string, unknown>, string],
      ];
      expect(sessionId).toBe('mock-service-session-id');
      expect(body).toMatchObject({
        _type: 'CorrectiveMaint',
        _activity: 'CM01-Opening',
        Requester: 8191400,
        Site: CORRECTIVE.buildingId,
        Floor: 2,
        Unit: 5,
        Category: 1,
        Subcategory: 11,
        Priority: 118,
        ProcessNotes: 'Fuga en el baño',
        ShortDescr: 'Sistema de agua caliente',
      });
    });

    it('con subcategoría «Otro» el título es shortDescription', async () => {
      const res = await call(CORRECTIVES, {
        ...CORRECTIVE,
        subcategoryId: 19,
        shortDescription: 'Puerta descuadrada',
      });

      expect(res.status).toBe(201);
      const [[body]] = incidents().mock.calls as [[Record<string, unknown>]];
      expect(body.ShortDescr).toBe('Puerta descuadrada');
    });

    it.each([
      ['«Otro» sin título', { subcategoryId: 19 }],
      ['subcategoría de otra categoría', { subcategoryId: 21 }],
      ['unidad y área común a la vez', { unitId: 5, commonAreaId: 6 }],
      ['prioridad desconocida', { priority: 'Urgente' }],
      ['campo de asignación', { employeeId: 7 }],
      ['sin notas', { notes: undefined }],
      ['sin edificio', { buildingId: undefined }],
    ])('400 con %s y sin crear nada', async (_case, extra) => {
      const res = await call(CORRECTIVES, { ...CORRECTIVE, ...extra });

      expect(res.status).toBe(400);
      expect(incidents()).not.toHaveBeenCalled();
    });

    it('403 con clave de lectura y 401 sin clave', async () => {
      const read = 'e2e-clave-mantenimiento-0123456789abcd';

      expect((await call(CORRECTIVES, CORRECTIVE, { key: read })).status).toBe(
        403,
      );
      expect((await call(CORRECTIVES, CORRECTIVE, { key: null })).status).toBe(
        401,
      );
      expect(incidents()).not.toHaveBeenCalled();
    });

    it('503 sin OPENMAINT_INTEGRATIONS_REQUESTER_ID', async () => {
      await withEnv({ OPENMAINT_INTEGRATIONS_REQUESTER_ID: '' }, async () => {
        const res = await call(CORRECTIVES, CORRECTIVE);

        expect(res.status).toBe(503);
        expect(incidents()).not.toHaveBeenCalled();
      });
    });

    it('502 «comprobar antes de repetir» si falla el alta, sin reintentar', async () => {
      incidents().mockRejectedValueOnce(upstreamError(500));

      const res = await call(CORRECTIVES, CORRECTIVE);

      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).toMatch(/comprobar antes de repetir/);
      expect(incidents()).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /correctives con Idempotency-Key', () => {
    useClient('crear-cm-clave');

    it('repetir con la misma clave y cuerpo no llama dos veces a la fuente', async () => {
      const key = uniqueKey('correctivo');

      const first = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });
      const again = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });

      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ ...first.body, result: 'replayed' });
      expect(incidents()).toHaveBeenCalledTimes(1);
    });

    it('422 con la misma clave y otro cuerpo, y 422 si la clave viene de otra ruta', async () => {
      const key = uniqueKey('correctivo');
      await call(CORRECTIVES, CORRECTIVE, { idempotency: key });

      const other = await call(
        CORRECTIVES,
        { ...CORRECTIVE, notes: 'Otra cosa' },
        { idempotency: key },
      );
      const route = await call(CLEANINGS, CLEANING, { idempotency: key });

      expect(other.status).toBe(422);
      expect(route.status).toBe(422);
      expect(incidents()).toHaveBeenCalledTimes(1);
      expect(created()).not.toHaveBeenCalled();
    });

    it('un 400 o un 503 liberan la clave', async () => {
      const key = uniqueKey('correctivo');

      const bad = await call(
        CORRECTIVES,
        { ...CORRECTIVE, subcategoryId: 19 },
        { idempotency: key },
      );
      await withEnv({ OPENMAINT_INTEGRATIONS_REQUESTER_ID: '' }, async () => {
        const down = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });
        expect(down.status).toBe(503);
      });
      const ok = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });

      expect(bad.status).toBe(400);
      expect(ok.status).toBe(201);
      expect(incidents()).toHaveBeenCalledTimes(1);
    });

    it('un 502 deja la clave pendiente: repetir da 409 y no recrea', async () => {
      const key = uniqueKey('correctivo');
      incidents().mockRejectedValueOnce(upstreamError(500));

      const failed = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });
      const again = await call(CORRECTIVES, CORRECTIVE, { idempotency: key });

      expect(failed.status).toBe(502);
      expect(again.status).toBe(409);
      expect(incidents()).toHaveBeenCalledTimes(1);
    });
  });
});
