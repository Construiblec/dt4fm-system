import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  FREQUENCY_UNIT_IDS,
  MODIFY_ACTION_KEEP_MANUAL,
  PM_ACTIONS,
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

    const { body } = await get('/catalogs?siteId=564939').expect(200);

    expect(body.data).toMatchObject({
      equipmentGroups: [{ id: 1, targetType: 'asset' }],
      spaceGroups: [{ id: 2, targetType: 'unit' }],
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
      frequency: { every: 1, unit: 'months' },
      firstDueDate: '2030-01-31',
      targets: [{ type: 'asset', id: 1 }],
    };

    beforeEach(async () => {
      mocks.openmaint.getEmployees.mockResolvedValue({
        data: [{ _id: 9, Team: 2397132, _Team_code: 'Mant' }],
      });
      await cleanup();
    });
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

  describe('crear preventivos', () => {
    const PLAN_ID = 990002;
    const ASSIGNEE = 50;
    const created = new Map<number, number>();
    let seq = 7000;

    const post = (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`${BASE}${path}`)
        .set('authorization', 'mock-session-id')
        .send(body);
    const cleanup = () =>
      app
        .get(DataSource)
        .query('DELETE FROM preventive_execution WHERE config_id = $1', [
          PLAN_ID,
        ]);
    /** La ejecución corre en segundo plano: se espera a que termine. */
    const finished = async (id: unknown) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const { body } = await get(`/executions/${String(id)}`).expect(200);
        if (body.data.status !== 'running') return body.data;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('La ejecución no terminó');
    };
    const card = (id: number, ProcessStatus: number) => ({
      data: {
        _id: id,
        Asset: created.get(id),
        Number: `PM.2026.${id}`,
        ProcessStatus,
        _tasklist: [{ _id: 'tarea' }],
      },
    });

    beforeEach(async () => {
      await cleanup();
      process.env.PREVENTIVE_PLANNING_ENABLED = 'true';
      created.clear();
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findPlan.mockResolvedValue(plan({ _id: PLAN_ID }));
      gateway.findGroupAssets.mockResolvedValue([
        { _id: 1, Code: '1', Description: 'Colector : H5-1' },
        { _id: 2, Code: '2', Description: 'Colector : H5-2' },
      ]);
      gateway.createPreventive.mockImplementation(
        (_sid: string, fields: { Asset: number }) => {
          seq += 1;
          created.set(seq, fields.Asset);
          return Promise.resolve(seq);
        },
      );
      mocks.openmaint.getEmployees.mockResolvedValue({
        data: [{ _id: ASSIGNEE, Team: plan().Team, _Team_code: 'Mant' }],
      });
      mocks.preventiveOpenmaint.findWithTasklist.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.PLANNING)),
      );
      mocks.preventiveOpenmaint.findById.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.ACCEPTANCE)),
      );
      mocks.preventiveOpenmaint.findChecklistCard.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve({
            data: [
              { Data: JSON.stringify([{ TaskDef: 1, CI: created.get(id) }]) },
            ],
          }),
      );
    });

    afterEach(async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findPlan.mockReset().mockResolvedValue(null);
      gateway.findGroupAssets.mockReset().mockResolvedValue([]);
      gateway.findPlanPreventives.mockReset().mockResolvedValue([]);
      gateway.createPreventive.mockReset().mockResolvedValue(1);
      mocks.openmaint.getEmployees.mockReset().mockResolvedValue({ data: [] });
      mocks.preventiveOpenmaint.findWithTasklist.mockReset();
      mocks.preventiveOpenmaint.findById.mockReset();
      mocks.preventiveOpenmaint.findChecklistCard
        .mockReset()
        .mockResolvedValue({ data: [] });
      mocks.preventiveOpenmaint.advance
        .mockReset()
        .mockResolvedValue({ data: {} });
      await cleanup();
    });

    const start = (body: object = {}) =>
      post(`/plans/${PLAN_ID}/executions`, {
        targets: [
          { type: 'asset', id: 1 },
          { type: 'asset', id: 2 },
        ],
        assigneeId: ASSIGNEE,
        ...body,
      });

    it('503 con el interruptor apagado', async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      await start().expect(503);
    });

    it('400 si un elemento no es del plan, el responsable es de otro equipo o el tramo no existe', async () => {
      await start({ targets: [{ type: 'asset', id: 9 }] }).expect(400);
      await start({ assigneeId: 51 }).expect(400);
      await start({
        plannedStart: new Date(Date.now() - 60 * DAY_MS).toISOString(),
      }).expect(400);
      expect(
        mocks.preventivePlanningOpenmaint.createPreventive,
      ).not.toHaveBeenCalled();
    });

    it('crea y asigna un preventivo por activo; repetir lo marca duplicado', async () => {
      const { body } = await start({ notes: 'Llevar escalera' }).expect(202);
      const done = await finished(body.data.id);

      expect(done.status).toBe('done');
      expect(
        done.items.map((item: { targetId: number; status: string }) => [
          item.targetId,
          item.status,
        ]),
      ).toEqual([
        [1, 'assigned'],
        [2, 'assigned'],
      ]);
      const [, fields] =
        mocks.preventivePlanningOpenmaint.createPreventive.mock.calls[0];
      expect(fields).toMatchObject({
        PrevMaintConfig: PLAN_ID,
        Asset: 1,
        Site: 564939,
        Team: 2397132,
        CISubset: 595444,
        ShortDescr: 'Colectores',
      });
      expect(fields.DueExecEndDate).toMatch(/T23:59:00-05:00$/);
      expect(mocks.preventiveOpenmaint.advance).toHaveBeenCalledWith(
        'mock-session-id',
        expect.any(Number),
        expect.objectContaining({
          action: PM_ACTIONS.ASSIGN,
          notes: 'Llevar escalera',
          fields: { Assignee: ASSIGNEE },
        }),
      );

      // Un solo aviso para los dos.
      expect(mocks.pushDispatch.notifyPreventivesAssigned).toHaveBeenCalledWith(
        expect.objectContaining({
          assigneeId: ASSIGNEE,
          count: 2,
          planName: 'Colectores',
          buildingName: 'R - República',
        }),
      );
      expect(
        mocks.pushDispatch.notifyPreventiveAssigned,
      ).not.toHaveBeenCalled();

      const again = await start().expect(202);
      const twice = await finished(again.body.data.id);
      expect(twice.summary).toMatchObject({ duplicate: 2, total: 2 });
      expect(
        mocks.pushDispatch.notifyPreventivesAssigned,
      ).toHaveBeenCalledTimes(1);
      expect(
        mocks.preventivePlanningOpenmaint.createPreventive,
      ).toHaveBeenCalledTimes(2);

      const { body: list } = await get(`/plans/${PLAN_ID}/executions`).expect(
        200,
      );
      expect(list.meta.total).toBe(2);
    });

    it('se detiene si la lista de operación trae otros activos', async () => {
      mocks.preventiveOpenmaint.findChecklistCard.mockResolvedValue({
        data: [{ Data: JSON.stringify([{ TaskDef: 1, CI: 999 }]) }],
      });

      const { body } = await start({
        targets: [{ type: 'asset', id: 1 }],
      }).expect(202);
      const done = await finished(body.data.id);

      expect(done.status).toBe('stopped');
      expect(done.items[0].status).toBe('failed');
    });

    it('lo fallido se reintenta, y un preventivo sin empezar se cancela', async () => {
      mocks.preventivePlanningOpenmaint.createPreventive.mockRejectedValueOnce(
        new Error('caído'),
      );

      const { body } = await start({
        targets: [{ type: 'asset', id: 1 }],
      }).expect(202);
      const first = await finished(body.data.id);
      expect(first.status).toBe('partial');
      expect(
        mocks.pushDispatch.notifyPreventiveAssigned,
      ).not.toHaveBeenCalled();

      await post(`/executions/${first.id}/retry`).expect(202);
      const second = await finished(first.id);
      expect(second.status).toBe('done');
      const item = second.items[0];
      expect(item.status).toBe('assigned');
      expect(mocks.pushDispatch.notifyPreventiveAssigned).toHaveBeenCalledWith(
        expect.objectContaining({
          id: item.preventive.id,
          assigneeId: ASSIGNEE,
        }),
      );

      mocks.preventiveOpenmaint.findById.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.CANCELED)),
      );
      mocks.preventiveOpenmaint.findWithTasklist.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.ACCEPTANCE)),
      );
      const { body: canceled } = await post(
        `/executions/${first.id}/items/${item.id}/cancel`,
        { reason: 'Unidad ocupada' },
      ).expect(200);
      expect(canceled.data.items[0].status).toBe('canceled');
      expect(mocks.preventiveOpenmaint.advance).toHaveBeenLastCalledWith(
        'mock-session-id',
        item.preventive.id,
        expect.objectContaining({
          action: PM_ACTIONS.CANCEL_FROM_ACCEPTANCE,
          notes: 'Unidad ocupada',
        }),
      );
    });

    it('409 al cancelar si el técnico ya empezó', async () => {
      const { body } = await start({
        targets: [{ type: 'asset', id: 1 }],
      }).expect(202);
      const done = await finished(body.data.id);
      mocks.preventiveOpenmaint.findWithTasklist.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.EXECUTION)),
      );

      await post(`/executions/${done.id}/items/${done.items[0].id}/cancel`, {
        reason: 'Ya no hace falta',
      }).expect(409);
    });
  });

  describe('no ejecutado', () => {
    const PLAN_ID = 990003;
    const send = (method: 'post' | 'delete', path: string, body?: object) =>
      request(app.getHttpServer())
        [method](`${BASE}${path}`)
        .set('authorization', 'mock-session-id')
        .send(body);
    const cleanup = () =>
      app
        .get(DataSource)
        .query('DELETE FROM preventive_skip WHERE config_id = $1', [PLAN_ID]);
    const mark = (body: object = {}) =>
      send('post', `/plans/${PLAN_ID}/skips`, {
        period: 0,
        targets: [{ type: 'asset', id: 1 }],
        reason: 'no_access',
        ...body,
      });
    const statusOf = async (id: number) => {
      const { body } = await get(`/plans/${PLAN_ID}/targets`).expect(200);
      return body.data.targets.find(
        (target: { id: number }) => target.id === id,
      );
    };

    beforeEach(async () => {
      await cleanup();
      process.env.PREVENTIVE_PLANNING_ENABLED = 'true';
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findPlan.mockResolvedValue(plan({ _id: PLAN_ID }));
      gateway.findGroupAssets.mockResolvedValue([
        { _id: 1, Code: '1', Description: 'Colector : H5-1' },
        { _id: 2, Code: '2', Description: 'Colector : H5-2' },
      ]);
    });

    afterEach(async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findPlan.mockReset().mockResolvedValue(null);
      gateway.findGroupAssets.mockReset().mockResolvedValue([]);
      await cleanup();
    });

    it('503 con el interruptor apagado', async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      await mark().expect(503);
    });

    it('400 con un motivo no válido o «otro» sin observación', async () => {
      await mark({ reason: 'lluvia' }).expect(400);
      await mark({ reason: 'other' }).expect(400);
    });

    it('marca, no repite y se deshace', async () => {
      const { body } = await mark({ notes: '  Llave perdida  ' }).expect(201);
      const [skip] = body.data;

      expect(await statusOf(1)).toMatchObject({
        status: 'not_executed',
        skip: { id: skip.id, reason: 'no_access', notes: 'Llave perdida' },
      });
      await mark().expect(409);

      await send('delete', `/plans/${PLAN_ID}/skips/${skip.id}`).expect(200);
      expect(await statusOf(1)).toMatchObject({
        status: 'pending',
        skip: null,
      });
      await send('delete', `/plans/${PLAN_ID}/skips/${skip.id}`).expect(404);
    });
  });

  describe('preventivo puntual', () => {
    const ONE_OFF_ID = 990004;
    const ASSIGNEE = 60;
    const DUE = new Date(Date.now() + 5 * DAY_MS).toISOString().slice(0, 10);
    let saved: Record<string, unknown> = {};
    let seq = 8000;

    const send = (method: 'post' | 'put', path: string, body: object) =>
      request(app.getHttpServer())
        [method](`${BASE}${path}`)
        .set('authorization', 'mock-session-id')
        .send(body);
    const cleanup = () =>
      Promise.all(
        [
          'preventive_execution',
          'preventive_plan_target',
          'preventive_one_off',
        ].map((table) =>
          app
            .get(DataSource)
            .query(`DELETE FROM ${table} WHERE config_id = $1`, [ONE_OFF_ID]),
        ),
      );
    const finished = async (id: unknown) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const { body } = await get(`/executions/${String(id)}`).expect(200);
        if (body.data.status !== 'running') return body.data;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('La ejecución no terminó');
    };
    const oneOff = (overrides: Record<string, unknown> = {}) => ({
      reason: 'Revisión tras el corte de agua',
      siteId: 564939,
      groupId: 595444,
      checklistId: 7,
      targets: [
        { type: 'asset', id: 1 },
        { type: 'asset', id: 2 },
      ],
      assigneeId: ASSIGNEE,
      plannedStart: new Date().toISOString(),
      dueDate: DUE,
      ...overrides,
    });

    beforeEach(async () => {
      await cleanup();
      process.env.PREVENTIVE_PLANNING_ENABLED = 'true';
      saved = {};
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findGroups.mockResolvedValue([
        { _id: 595444, Code: 'R-SolarThermal' },
      ]);
      gateway.findChecklist.mockResolvedValue({ _id: 7 });
      gateway.findBuildingAssets.mockResolvedValue(
        [1, 2].map((id) => ({
          _id: id,
          _type: 'SolarThermal',
          Code: String(id),
          Description: `Colector : H5-${id}`,
        })),
      );
      // openMAINT devuelve el plan tal como se creó.
      gateway.createCard.mockImplementation(
        (_sid: string, _class: string, fields: Record<string, unknown>) => {
          saved = fields;
          return Promise.resolve(ONE_OFF_ID);
        },
      );
      gateway.findPlan.mockImplementation(() =>
        Promise.resolve(plan({ _id: ONE_OFF_ID, ...saved })),
      );
      gateway.findPlans.mockImplementation(() =>
        Promise.resolve([plan({ _id: ONE_OFF_ID, ...saved })]),
      );
      gateway.createPreventive.mockImplementation(() => Promise.resolve(++seq));
      mocks.openmaint.getEmployees.mockResolvedValue({
        data: [{ _id: ASSIGNEE, Team: plan().Team, _Team_code: 'Mant' }],
      });
      const card = (id: number, ProcessStatus: number) => ({
        data: {
          _id: id,
          Asset:
            mocks.preventivePlanningOpenmaint.createPreventive.mock.calls[
              id - 8001
            ]?.[1]?.Asset,
          Number: `PM.2026.${id}`,
          ProcessStatus,
          _tasklist: [{ _id: 'tarea' }],
        },
      });
      mocks.preventiveOpenmaint.findWithTasklist.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.PLANNING)),
      );
      mocks.preventiveOpenmaint.findById.mockImplementation(
        (_sid: string, id: number) =>
          Promise.resolve(card(id, PM_STATUS_IDS.ACCEPTANCE)),
      );
    });

    afterEach(async () => {
      delete process.env.PREVENTIVE_PLANNING_ENABLED;
      const gateway = mocks.preventivePlanningOpenmaint;
      gateway.findGroups.mockReset().mockResolvedValue([]);
      gateway.findChecklist.mockReset().mockResolvedValue(null);
      gateway.findBuildingAssets.mockReset().mockResolvedValue([]);
      gateway.createCard.mockReset().mockResolvedValue(1);
      gateway.findPlan.mockReset().mockResolvedValue(null);
      gateway.findPlans.mockReset().mockResolvedValue([]);
      gateway.createPreventive.mockReset().mockResolvedValue(1);
      mocks.openmaint.getEmployees.mockReset().mockResolvedValue({ data: [] });
      mocks.preventiveOpenmaint.findWithTasklist.mockReset();
      mocks.preventiveOpenmaint.findById.mockReset();
      seq = 8000;
      await cleanup();
    });

    it('crea un plan oculto de un tramo y sus preventivos; se lista aparte y no se edita', async () => {
      const { body } = await send('post', '/one-offs', oneOff()).expect(202);
      const done = await finished(body.data.executionId);

      expect(body.data.planId).toBe(ONE_OFF_ID);
      expect(done.status).toBe('done');
      expect(saved).toMatchObject({
        Name: 'Revisión tras el corte de agua',
        Active: false,
        FrequencyUM: FREQUENCY_UNIT_IDS.DAYS,
        FirstDueExecDate: `${DUE}T12:00:00-05:00`,
        EndValidityDate: `${DUE}T12:00:00-05:00`,
      });
      const [, fields] =
        mocks.preventivePlanningOpenmaint.createPreventive.mock.calls[0];
      expect(fields).toMatchObject({
        ShortDescr: 'Revisión tras el corte de agua',
        DueExecEndDate: `${DUE}T23:59:00-05:00`,
      });

      const { body: list } = await get('/one-offs?siteId=564939').expect(200);
      expect(list.data).toEqual([
        expect.objectContaining({
          id: ONE_OFF_ID,
          progress: expect.objectContaining({ pending: 2, total: 2 }),
        }),
      ]);
      const { body: plans } = await get('/plans?siteId=564939').expect(200);
      expect(plans.meta.total).toBe(0);
      await send('put', `/plans/${ONE_OFF_ID}`, { name: 'Otro' }).expect(409);
    });

    it('400 sin tocar openMAINT si la fecha límite pasó, el inicio es posterior o el responsable es de otro equipo', async () => {
      const yesterday = new Date(Date.now() - DAY_MS).toISOString();
      await send(
        'post',
        '/one-offs',
        oneOff({ dueDate: yesterday.slice(0, 10) }),
      ).expect(400);
      await send(
        'post',
        '/one-offs',
        oneOff({
          plannedStart: new Date(Date.now() + 9 * DAY_MS).toISOString(),
        }),
      ).expect(400);
      await send('post', '/one-offs', oneOff({ assigneeId: 61 })).expect(400);
      expect(
        mocks.preventivePlanningOpenmaint.createCard,
      ).not.toHaveBeenCalled();
    });

    it('si la ejecución no arranca, deshace el plan', async () => {
      // Valida al responsable y fija el equipo del plan; falla al arrancar.
      const team = {
        data: [{ _id: ASSIGNEE, Team: plan().Team, _Team_code: 'Mant' }],
      };
      mocks.openmaint.getEmployees
        .mockResolvedValueOnce(team)
        .mockResolvedValueOnce(team)
        .mockRejectedValueOnce(new Error('caído'));

      await send('post', '/one-offs', oneOff()).expect(502);

      expect(mocks.preventivePlanningOpenmaint.deleteCard).toHaveBeenCalledWith(
        'mock-session-id',
        'PrevMaintConfig',
        ONE_OFF_ID,
      );
      const [{ count }] = await app
        .get(DataSource)
        .query(
          'SELECT count(*)::int AS count FROM preventive_one_off WHERE config_id = $1',
          [ONE_OFF_ID],
        );
      expect(count).toBe(0);
    });
  });
});
