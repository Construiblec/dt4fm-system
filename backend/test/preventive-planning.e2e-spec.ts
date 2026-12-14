import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  FREQUENCY_UNIT_IDS,
  MODIFY_ACTION_KEEP_MANUAL,
  PM_STATUS_IDS,
} from '../src/modules/preventive-maintenance/constants/preventive-maint.constants';
import {
  createTestApp,
  resetMockCalls,
  TestAppMocks,
} from './helpers/test-app';
import { mockSession } from './mocks/openmaint-core.mock';

const BASE = '/preventive-planning';
const DAY_MS = 86_400_000;

/** Plan mensual sin fin cuyo primer tramo termina en 10 días: hoy cae en él. */
const plan = (overrides: Record<string, unknown> = {}) => ({
  _id: 100,
  Code: 'PMC.0100',
  Name: 'Colectores',
  Active: false,
  ModifyAction: MODIFY_ACTION_KEEP_MANUAL,
  Site: 564939,
  _Site_description: 'R - República',
  CISubset: 595444,
  _CISubset_code: 'R-SolarThermal',
  _CISubset_description: 'Republica - Solar térmica',
  Team: 2397132,
  _Team_description: 'Auxiliar operativo',
  Frequency: 1,
  FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
  FirstDueExecDate: new Date(Date.now() + 10 * DAY_MS).toISOString(),
  EndValidityDate: null,
  ...overrides,
});

describe('PreventivePlanningController (e2e)', () => {
  let app: INestApplication;
  let mocks: TestAppMocks;

  const get = (path: string) =>
    request(app.getHttpServer())
      .get(`${BASE}${path}`)
      .set('authorization', 'mock-session-id');

  beforeAll(async () => {
    ({ app, mocks } = await createTestApp());
    mocks.openmaint.getSession.mockResolvedValue(
      mockSession({ role: 'SupervisorMantenimiento' }),
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  afterEach(() => resetMockCalls());

  describe('autorización', () => {
    it('401 sin sesión', async () => {
      await request(app.getHttpServer()).get(`${BASE}/plans`).expect(401);
    });

    it('403 con un rol que no supervisa mantenimiento', async () => {
      mocks.openmaint.getSession.mockResolvedValueOnce(
        mockSession({ role: 'PersonalLimpieza' }),
      );

      await get('/plans').expect(403);
      expect(
        mocks.preventivePlanningOpenmaint.findPlans,
      ).not.toHaveBeenCalled();
    });
  });

  describe('validación', () => {
    it.each([
      '/catalogs',
      '/catalogs?siteId=abc',
      '/plans?siteId=0',
      '/plans/abc',
      '/plans/100/targets?period=-1',
      '/targets/room/5/history',
      '/targets/asset/5/history?limit=500',
    ])('400 en %s', async (path) => {
      await get(path).expect(400);
    });
  });

  it('catálogos del edificio', async () => {
    mocks.preventivePlanningOpenmaint.findGroups.mockResolvedValueOnce([
      { _id: 1, Code: 'R-Shower', Description: 'Republica - Ducha' },
      { _id: 2, Code: 'R-Units', Description: 'República - Unidades' },
    ]);
    mocks.openmaint.getEmployees.mockResolvedValueOnce({
      data: [{ _id: 9, Team: 20, _Team_description: 'Mantenimiento' }],
    });

    const { body } = await get('/catalogs?siteId=564939').expect(200);

    expect(body.data).toMatchObject({
      equipmentGroups: [{ id: 1, targetType: 'asset' }],
      spaceGroups: [{ id: 2, targetType: 'unit' }],
      teams: [{ id: 20, name: 'Mantenimiento' }],
    });
  });

  it('estado de cada activo en el tramo actual', async () => {
    const due = plan().FirstDueExecDate;
    mocks.preventivePlanningOpenmaint.findPlan.mockResolvedValueOnce(plan());
    mocks.preventivePlanningOpenmaint.findGroupAssets.mockResolvedValueOnce([
      { _id: 1, Code: '1', Description: 'Colector : H5-1' },
      { _id: 2, Code: '2', Description: 'Colector : H5-2' },
    ]);
    mocks.preventivePlanningOpenmaint.findPlanPreventives.mockResolvedValueOnce(
      [
        {
          _id: 11,
          Number: 'PM.2026.0400',
          Asset: 2,
          ProcessStatus: PM_STATUS_IDS.COMPLETED,
          _ProcessStatus_code: 'PM-Completed',
          DueExecEndDate: due,
          ExecEndDate: new Date().toISOString(),
        },
      ],
    );

    const { body } = await get('/plans/100/targets').expect(200);

    expect(body.data.period).toMatchObject({ index: 0, isCurrent: true });
    expect(body.data.summary).toMatchObject({ done: 1, pending: 1, total: 2 });
    expect(
      body.data.targets.map((target: { id: number; status: string }) => [
        target.id,
        target.status,
      ]),
    ).toEqual([
      [1, 'pending'],
      [2, 'done'],
    ]);
  });

  it('404 con un plan activo: lo gestiona openMAINT', async () => {
    mocks.preventivePlanningOpenmaint.findPlan.mockResolvedValueOnce(
      plan({ Active: true }),
    );

    await get('/plans/100').expect(404);
  });

  it('502 si la fuente falla, sin detalles internos', async () => {
    mocks.preventivePlanningOpenmaint.findPlans.mockRejectedValueOnce(
      new Error('ECONNRESET svc-interno'),
    );

    const { body } = await get('/plans').expect(502);

    expect(JSON.stringify(body)).not.toMatch(/ECONNRESET|svc-interno/);
  });

  describe('escritura', () => {
    const PLAN_ID = 990001;
    const send = (method: 'post' | 'put', path: string, body: object) =>
      request(app.getHttpServer())
        [method](`${BASE}${path}`)
        .set('authorization', 'mock-session-id')
        .send(body);
    const cleanup = () =>
      app
        .get(DataSource)
        .query('DELETE FROM preventive_plan_target WHERE config_id = $1', [
          PLAN_ID,
        ]);
    const planBody = {
      name: 'Colectores',
      siteId: 564939,
      groupId: 595444,
      checklistId: 7,
      teamId: 2397132,
      frequency: { every: 1, unit: 'months' },
      firstDueDate: '2030-01-31',
      targets: [{ type: 'asset', id: 1 }],
    };

    beforeEach(cleanup);
    afterEach(async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      await cleanup();
    });

    it('503 con el interruptor apagado, sin tocar openMAINT', async () => {
      await send('post', '/plans', planBody).expect(503);
      expect(
        mocks.preventivePlanningOpenmaint.createCard,
      ).not.toHaveBeenCalled();
    });

    it('400 con un cuerpo no válido', async () => {
      process.env.PREVENTIVE_PLANNING_ENABLED = 'true';

      await send('post', '/checklists', { name: 'X', activities: [] }).expect(
        400,
      );
      await send('post', '/plans', {
        ...planBody,
        firstDueDate: '31/01/2030',
      }).expect(400);
      await send('put', '/plans/100', {
        targets: [{ type: 'room', id: 1 }],
      }).expect(400);
    });

    it('crea un plan con su lista y la lectura la usa', async () => {
      process.env.PREVENTIVE_PLANNING_ENABLED = 'true';
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findGroups.mockResolvedValue([
        { _id: 595444, Code: 'R-SolarThermal' },
      ]);
      gateway.findChecklist.mockResolvedValueOnce({ _id: 7 });
      gateway.findBuildingAssets.mockResolvedValue([
        {
          _id: 1,
          _type: 'SolarThermal',
          Code: '1',
          Description: 'Colector : H5-1',
        },
        {
          _id: 2,
          _type: 'SolarThermal',
          Code: '2',
          Description: 'Colector : H5-2',
        },
      ]);
      gateway.createCard.mockResolvedValueOnce(PLAN_ID);
      gateway.findPlan.mockResolvedValue(plan({ _id: PLAN_ID }));

      await send('post', '/plans', planBody).expect(201);

      const { body } = await get(`/plans/${PLAN_ID}/targets`).expect(200);
      expect(
        body.data.targets.map((target: { id: number }) => target.id),
      ).toEqual([1]);
      expect(gateway.findGroupAssets).not.toHaveBeenCalled();

      gateway.findGroups.mockResolvedValue([]);
      gateway.findBuildingAssets.mockResolvedValue([]);
      gateway.findPlan.mockResolvedValue(null);
    });
  });
});
