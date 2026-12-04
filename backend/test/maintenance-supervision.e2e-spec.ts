import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  createTestApp,
  resetMockCalls,
  TestAppMocks,
} from './helpers/test-app';
import { correctiveResponse } from './fixtures/corrective.fixture';
import { preventiveResponse } from './fixtures/preventive.fixture';
import { CM_STATUS_IDS } from '../src/modules/maintenance-supervision/constants/corrective-maint.constants';
import { PM_STATUS_IDS } from '../src/modules/preventive-maintenance/constants/preventive-maint.constants';
import { mockSession } from './mocks/openmaint-core.mock';

describe('MaintenanceSupervisionController (e2e)', () => {
  let app: INestApplication;
  let mocks: TestAppMocks;

  beforeAll(async () => {
    ({ app, mocks } = await createTestApp());

    // Rol por defecto de esta suite: todos los escenarios salvo los de
    // "Autorización transversal" ejercitan un supervisor. BP-003: el rol se
    // resuelve contra la sesión real de openMAINT, no contra x-role.
    mocks.openmaint.getSession.mockResolvedValue(
      mockSession({ role: 'SupervisorMantenimiento' }),
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    mocks.openmaint.getEmployees.mockResolvedValue({
      data: [
        {
          _id: 1456396,
          _type: 'InternalEmployee',
          Description: 'Técnico',
          Team: 1456427,
          _Team_description: 'Mantenimiento',
        },
      ],
    });
  });

  afterEach(() => resetMockCalls());

  describe('Autorización transversal', () => {
    it('401 sin cabecera de sesión', async () => {
      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective')
        .expect(401);
    });

    it('403 con una sesión que no es de supervisión', async () => {
      mocks.openmaint.getSession.mockResolvedValueOnce(
        mockSession({ role: 'PersonalLimpieza' }),
      );

      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective')
        .set('authorization', 'mock-session-id')
        .expect(403);
    });

    // BP-003: antes el rol se validaba contra la cabecera x-role, que
    // controla el cliente — bastaba con forjarla. Ahora se resuelve contra la
    // sesión real de openMAINT, así que forjarla ya no sirve de nada.
    it('403 aunque x-role forjado diga SupervisorMantenimiento, si la sesión real no es de supervisión', async () => {
      mocks.openmaint.getSession.mockResolvedValueOnce(
        mockSession({ role: 'PersonalLimpieza' }),
      );

      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective')
        .set('authorization', 'mock-session-id')
        .set('x-role', 'SupervisorMantenimiento')
        .expect(403);
    });
  });

  describe('GET /maintenance-supervision/:kind/:id', () => {
    it('400 con un kind que no es corrective ni preventive', async () => {
      await request(app.getHttpServer())
        .get('/maintenance-supervision/otro/1')
        .set('authorization', 'mock-session-id')
        .expect(400);
    });
  });

  describe('Datos de prueba', () => {
    const hide = (canSee: boolean) => {
      mocks.testData.canSeeTestData.mockResolvedValue(canSee);
      mocks.testData.isHiddenSite.mockImplementation((id: number) =>
        Promise.resolve(id === 1456213),
      );
      mocks.testData.filterCards.mockImplementation(
        (cards: { _id: number; Team?: number }[], include: boolean) =>
          Promise.resolve(
            include
              ? cards
              : cards.filter((c) => c._id !== 500 && c.Team !== 7),
          ),
      );
    };

    afterEach(() => {
      mocks.testData.canSeeTestData.mockResolvedValue(false);
      mocks.testData.isHiddenSite.mockResolvedValue(false);
      mocks.testData.filterCards.mockImplementation((cards: unknown[]) =>
        Promise.resolve(cards),
      );
    });

    const testSiteCard = () => ({
      data: {
        ...correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }).data,
        Site: 1456213,
      },
    });

    it('404 en el detalle de un edificio de prueba para un usuario real', async () => {
      hide(false);
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(testSiteCard());

      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective/12345')
        .set('authorization', 'mock-session-id')
        .expect(404);
    });

    it('200 en ese detalle para un usuario de prueba', async () => {
      hide(true);
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(testSiteCard());

      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective/12345')
        .set('authorization', 'mock-session-id')
        .expect(200);
    });

    it('los listados pasan includeTestData según el usuario', async () => {
      hide(true);

      await request(app.getHttpServer())
        .get('/maintenance-supervision/corrective')
        .set('authorization', 'mock-session-id')
        .expect(200);

      expect(mocks.correctiveOpenmaint.findAll).toHaveBeenCalledWith(
        'mock-session-id',
        expect.objectContaining({ includeTestData: true }),
      );
    });

    it('los asignables ocultan empleados y equipos de prueba a un usuario real', async () => {
      hide(false);
      mocks.openmaint.getEmployees.mockResolvedValueOnce({
        data: [
          { _id: 500, Description: 'Prueba' },
          { _id: 501, Description: 'Equipo prueba', Team: 7 },
          { _id: 502, Description: 'Real', Team: 8 },
        ],
      });

      const res = await request(app.getHttpServer())
        .get('/maintenance-supervision/assignees')
        .set('authorization', 'mock-session-id')
        .expect(200);

      const body = res.body as { data: { id: number }[] };
      expect(body.data.map((e) => e.id)).toEqual([502]);
    });
  });

  describe('POST /maintenance-supervision/corrective/:id/assign', () => {
    it('201: Assignment → Execution con fecha prevista en el body', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      // ExecStartDate:null evita el best-effort de clearAutoFilledExecStart.
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.EXECUTION,
          execStartDate: null,
        }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({
          assigneeId: 1456396,
          plannedStart: '2026-08-25T09:00:00.000Z',
          priority: 'Medium',
        })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(mocks.correctiveOpenmaint.advance).toHaveBeenCalledWith(
        'mock-session-id',
        12345,
        expect.objectContaining({
          fields: expect.objectContaining({ Priority: 119 }),
        }),
      );
    });

    it('201: escribe el equipo intervenido en el mismo avance', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.EXECUTION,
          execStartDate: null,
          asset: 3209930,
        }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({
          assigneeId: 1456396,
          plannedStart: '2026-08-25T09:00:00.000Z',
          priority: 'High',
          assetId: 3209930,
        })
        .expect(201);

      expect(res.body.data.asset).toEqual({
        id: 3209930,
        name: 'GAS 01 - Calentador',
      });
      expect(mocks.correctiveOpenmaint.advance).toHaveBeenCalledWith(
        'mock-session-id',
        12345,
        expect.objectContaining({
          fields: expect.objectContaining({
            Asset: 3209930,
            ExpExecStartDate: '2026-08-25T09:00:00.000Z',
          }),
        }),
      );
    });

    it('201: cambia la subcategoría y con ella el título', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.EXECUTION,
          execStartDate: null,
          category: 2,
          subcategory: 21,
          shortDescr: 'Manchas',
        }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({
          assigneeId: 1456396,
          plannedStart: '2026-08-25T09:00:00.000Z',
          priority: 'Low',
          categoryId: 2,
          subcategoryId: 21,
        })
        .expect(201);

      expect(mocks.correctiveOpenmaint.advance).toHaveBeenCalledWith(
        'mock-session-id',
        12345,
        expect.objectContaining({
          fields: expect.objectContaining({
            Category: 2,
            Subcategory: 21,
            ShortDescr: 'Manchas',
          }),
        }),
      );
      expect(res.body.data).toMatchObject({
        subject: 'Manchas',
        category: { id: 2, name: 'Limpieza' },
        subcategory: { id: 21, name: 'Manchas', isOther: false },
      });
    });

    it('201: con «Otro» sin texto nuevo conserva el título', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.ASSIGNMENT,
          subcategory: 19,
          shortDescr: 'Puerta descuadrada',
        }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.EXECUTION,
          execStartDate: null,
        }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({
          assigneeId: 1456396,
          plannedStart: '2026-08-25T09:00:00.000Z',
          priority: 'Low',
        })
        .expect(201);

      expect(mocks.correctiveOpenmaint.advance).toHaveBeenCalledWith(
        'mock-session-id',
        12345,
        expect.objectContaining({
          fields: expect.objectContaining({
            Subcategory: 19,
            ShortDescr: 'Puerta descuadrada',
          }),
        }),
      );
    });

    it('400 si el correctivo no tiene categoría y no se elige', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.ASSIGNMENT,
          category: null,
          subcategory: null,
        }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({
          assigneeId: 1456396,
          plannedStart: '2026-08-25T09:00:00.000Z',
          priority: 'Low',
        })
        .expect(400);

      expect(mocks.correctiveOpenmaint.advance).not.toHaveBeenCalled();
    });

    it('400 sin prioridad ni en el body ni en la tarjeta', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.ASSIGNMENT,
          priority: null,
        }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({ assigneeId: 1456396, plannedStart: '2026-08-25T09:00:00.000Z' })
        .expect(400);
    });

    it('400 sin fecha prevista ni en el body ni en la tarjeta', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.ASSIGNMENT,
          expExecStartDate: null,
        }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({ assigneeId: 1456396 })
        .expect(400);
    });

    it('409 al asignar un correctivo que no está en Assignment', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.EXECUTION }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/assign')
        .set('authorization', 'mock-session-id')
        .send({ assigneeId: 1456396, plannedStart: '2026-08-25T09:00:00.000Z' })
        .expect(409);
    });
  });

  describe('POST /maintenance-supervision/corrective/:id/reject', () => {
    it('201: Assignment → Canceled con motivo', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.CANCELED }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/reject')
        .set('authorization', 'mock-session-id')
        .send({ notes: 'El reporte corresponde a un bien del propietario' })
        .expect(201);

      expect(res.body.success).toBe(true);
    });

    it('400 sin motivo (obligatorio en el DTO)', async () => {
      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/reject')
        .set('authorization', 'mock-session-id')
        .send({})
        .expect(400);
    });
  });

  describe('POST /maintenance-supervision/corrective/:id/review', () => {
    it('201: aprueba el cierre desde Accounting', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ACCOUNTING }),
      );
      mocks.correctiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.COMPLETED }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/review')
        .set('authorization', 'mock-session-id')
        .send({ approved: true })
        .expect(201);

      expect(res.body.success).toBe(true);
    });

    it('400 al rechazar sin motivo', async () => {
      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/review')
        .set('authorization', 'mock-session-id')
        .send({ approved: false })
        .expect(400);

      expect(mocks.correctiveOpenmaint.findWithTasklist).not.toHaveBeenCalled();
    });

    it('409 si el correctivo no está pendiente de revisión', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.EXECUTION }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/corrective/12345/review')
        .set('authorization', 'mock-session-id')
        .send({ approved: true })
        .expect(409);
    });
  });

  describe('POST /maintenance-supervision/preventive/:id/assign', () => {
    it('201: Planning → Acceptance', async () => {
      mocks.preventiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        preventiveResponse({ status: PM_STATUS_IDS.PLANNING }),
      );
      mocks.preventiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.preventiveOpenmaint.findById.mockResolvedValueOnce(
        preventiveResponse({ status: PM_STATUS_IDS.ACCEPTANCE }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/preventive/54321/assign')
        .set('authorization', 'mock-session-id')
        .send({ assigneeId: 1456396 })
        .expect(201);

      expect(res.body.success).toBe(true);
    });
  });

  describe('POST /maintenance-supervision/preventive/:id/resume', () => {
    it('201: Suspension → Execution', async () => {
      mocks.preventiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        preventiveResponse({ status: PM_STATUS_IDS.SUSPENSION }),
      );
      mocks.preventiveOpenmaint.advance.mockResolvedValueOnce({ data: {} });
      mocks.preventiveOpenmaint.findById.mockResolvedValueOnce(
        preventiveResponse({ status: PM_STATUS_IDS.EXECUTION }),
      );

      const res = await request(app.getHttpServer())
        .post('/maintenance-supervision/preventive/54321/resume')
        .set('authorization', 'mock-session-id')
        .expect(201);

      expect(res.body.success).toBe(true);
    });

    it('409 al reanudar un preventivo que no está suspendido', async () => {
      mocks.preventiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        preventiveResponse({ status: PM_STATUS_IDS.EXECUTION }),
      );

      await request(app.getHttpServer())
        .post('/maintenance-supervision/preventive/54321/resume')
        .set('authorization', 'mock-session-id')
        .expect(409);
    });
  });

  describe('PUT /maintenance-supervision/:kind/:id/planned-start', () => {
    it('200: fija la fecha prevista de un correctivo en Assignment', async () => {
      mocks.correctiveOpenmaint.findWithTasklist.mockResolvedValueOnce(
        correctiveResponse({ status: CM_STATUS_IDS.ASSIGNMENT }),
      );
      mocks.correctiveOpenmaint.saveFields.mockResolvedValueOnce({ data: {} });
      mocks.correctiveOpenmaint.findById.mockResolvedValueOnce(
        correctiveResponse({
          status: CM_STATUS_IDS.ASSIGNMENT,
          expExecStartDate: '2026-08-25T09:00:00.000Z',
        }),
      );

      await request(app.getHttpServer())
        .put('/maintenance-supervision/corrective/12345/planned-start')
        .set('authorization', 'mock-session-id')
        .send({ plannedStart: '2026-08-25T09:00:00.000Z' })
        .expect(200);
    });

    it('400 sin plannedStart', async () => {
      await request(app.getHttpServer())
        .put('/maintenance-supervision/corrective/12345/planned-start')
        .set('authorization', 'mock-session-id')
        .send({})
        .expect(400);
    });
  });
});
