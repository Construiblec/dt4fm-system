import { PM_STATUS_IDS } from './constants/preventive-maint.constants';
import { PreventiveMaintenanceOpenmaintService } from './preventive-maintenance.openmaint.service';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';

const simple = (attribute: string, operator: string, value?: string[]) => ({
  simple: { attribute, operator, ...(value ? { value } : {}) },
});

describe('PreventiveMaintenanceOpenmaintService.search', () => {
  const client = { get: jest.fn() };
  const service = new PreventiveMaintenanceOpenmaintService(
    client as never,
    createTestDataVisibilityMock() as never,
  );

  const query = async (options: Record<string, unknown>) => {
    client.get.mockResolvedValue({ data: [], meta: { total: 0 } });
    await service.search('sid', { limit: 50, offset: 0, ...options });
    const [path] = client.get.mock.calls.at(-1) as [string];
    const params = new URL(path, 'http://x').searchParams;
    return {
      params,
      filter: JSON.parse(params.get('filter') ?? '{}') as unknown,
    };
  };

  beforeEach(() => client.get.mockReset());

  it('pide la tarjeta completa, ordenada y paginada', async () => {
    const { params, filter } = await query({ limit: 10, offset: 30 });

    expect(params.get('onlyGridAttrs')).toBeNull();
    expect(params.get('start')).toBe('30');
    expect(params.get('limit')).toBe('10');
    expect(JSON.parse(params.get('sort') as string)).toEqual([
      { property: 'Sorting', direction: 'DESC' },
    ]);
    expect(filter).toEqual({});
  });

  it('estado y plan son condiciones equal; el activo se busca en Asset o CI', async () => {
    const { filter } = await query({
      status: 'Acceptance',
      assetId: 11,
      planId: 12,
      buildingId: 13,
      teamId: 14,
    });

    expect(filter).toEqual({
      attribute: {
        and: [
          simple('ProcessStatus', 'equal', [String(PM_STATUS_IDS.ACCEPTANCE)]),
          simple('Team', 'equal', ['14']),
          simple('Site', 'equal', ['13']),
          {
            or: [
              simple('Asset', 'equal', ['11']),
              simple('CI', 'equal', ['11']),
            ],
          },
          simple('PrevMaintConfig', 'equal', ['12']),
        ],
      },
    });
  });

  it('los rangos son [desde, hasta), también el de vencimiento', async () => {
    const { filter } = await query({
      planned: { from: '2026-11-16T05:00:00Z', to: '2026-11-17T05:00:00Z' },
      due: { to: '2026-11-30T05:00:00Z' },
    });

    expect(filter).toEqual({
      attribute: {
        and: [
          {
            and: [
              simple('ExpExecStartDate', 'greater', [
                '2026-11-16T04:59:59.999Z',
              ]),
              simple('ExpExecStartDate', 'less', ['2026-11-17T05:00:00.000Z']),
            ],
          },
          simple('DueExecEndDate', 'less', ['2026-11-30T05:00:00.000Z']),
        ],
      },
    });
  });

  it('assigned filtra por cesionario salvo que venga employeeId', async () => {
    expect((await query({ assigned: false })).filter).toEqual({
      attribute: simple('Assignee', 'isnull'),
    });
    expect((await query({ employeeId: 4 })).filter).toEqual({
      attribute: simple('Assignee', 'equal', ['4']),
    });
  });

  it('un estado desconocido falla', async () => {
    await expect(
      service.search('sid', { limit: 1, offset: 0, status: 'Assigned' }),
    ).rejects.toThrow('desconocido');
  });
});

describe('PreventiveMaintenanceOpenmaintService.findByEquipment', () => {
  const client = { get: jest.fn() };
  const service = new PreventiveMaintenanceOpenmaintService(
    client as never,
    createTestDataVisibilityMock() as never,
  );

  const filterOf = async (options: Record<string, unknown>) => {
    client.get.mockResolvedValue({ data: [] });
    await service.findByEquipment('sid', {
      equipmentAttr: 'Asset',
      equipmentId: 594349,
      limit: 11,
      offset: 0,
      statusIds: [PM_STATUS_IDS.COMPLETED],
      ...options,
    });
    const [path] = client.get.mock.calls.at(-1) as [string];
    return JSON.parse(
      new URL(path, 'http://x').searchParams.get('filter') ?? '{}',
    ) as unknown;
  };

  beforeEach(() => client.get.mockReset());

  it('sin grupo filtra solo por el equipo', async () => {
    expect(await filterOf({})).toEqual({
      attribute: {
        and: [
          simple('Asset', 'equal', ['594349']),
          simple('ProcessStatus', 'equal', [String(PM_STATUS_IDS.COMPLETED)]),
        ],
      },
    });
  });

  it('con grupo suma los preventivos del grupo entero, sin activo ni espacio', async () => {
    expect(await filterOf({ wholeGroupId: 595444 })).toEqual({
      attribute: {
        and: [
          {
            or: [
              simple('Asset', 'equal', ['594349']),
              {
                and: [
                  simple('CISubset', 'equal', ['595444']),
                  simple('Asset', 'isnull'),
                  simple('Unit', 'isnull'),
                  simple('CommonArea', 'isnull'),
                ],
              },
            ],
          },
          simple('ProcessStatus', 'equal', [String(PM_STATUS_IDS.COMPLETED)]),
        ],
      },
    });
  });
});

describe('PreventiveMaintenanceOpenmaintService — datos de prueba', () => {
  const hidden = [simple('Site', 'notequal', ['1456213'])];
  const build = () => {
    const client = { get: jest.fn().mockResolvedValue({ meta: { total: 3 } }) };
    const testData = createTestDataVisibilityMock();
    testData.siteExclusionConditions.mockImplementation(
      (_attr: string, include?: boolean) =>
        Promise.resolve(include ? [] : hidden),
    );
    return {
      client,
      service: new PreventiveMaintenanceOpenmaintService(
        client as never,
        testData as never,
      ),
    };
  };
  const filterOf = (client: { get: jest.Mock }) =>
    JSON.parse(
      new URL(
        (client.get.mock.calls.at(-1) as [string])[0],
        'http://x',
      ).searchParams.get('filter') ?? '{}',
    ) as unknown;

  it('findAll, count y search excluyen el edificio de prueba', async () => {
    const { client, service } = build();

    await service.findAll('s', { limit: 5, offset: 0 });
    expect(filterOf(client)).toEqual({ attribute: hidden[0] });

    await service.count('s');
    expect(filterOf(client)).toEqual({ attribute: hidden[0] });

    await service.search('s', { limit: 5, offset: 0 });
    expect(filterOf(client)).toEqual({ attribute: hidden[0] });
  });

  it('con includeTestData no añade la exclusión', async () => {
    const { client, service } = build();

    await service.findAll('s', { limit: 5, offset: 0, includeTestData: true });
    expect(filterOf(client)).toEqual({});
  });
});
