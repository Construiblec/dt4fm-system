import { TestDataVisibilityService } from './test-data-visibility.service';

const filterOf = (path: string): unknown =>
  JSON.parse(new URL(path, 'http://x').searchParams.get('filter') ?? '{}');

describe('TestDataVisibilityService', () => {
  let client: { get: jest.Mock };
  let serviceSession: { get: jest.Mock };
  let openmaint: { getSession: jest.Mock; resolveEmployeeId: jest.Mock };
  let config: { get: jest.Mock };
  let service: TestDataVisibilityService;

  const rows = (...ids: number[]) => ({ data: ids.map((_id) => ({ _id })) });

  beforeEach(() => {
    jest.useFakeTimers();
    client = {
      get: jest.fn((path: string) => {
        if (path.startsWith('/classes/Site/')) return rows(10, 11);
        if (path.startsWith('/classes/Employee/')) return rows(500);
        if (path.startsWith('/classes/Team/')) return rows(7);
        if (path.startsWith('/classes/Unit/')) return rows(900, 901);
        return { data: [] };
      }),
    };
    serviceSession = { get: jest.fn().mockResolvedValue('svc') };
    openmaint = {
      getSession: jest.fn(),
      resolveEmployeeId: jest.fn(),
    };
    config = { get: jest.fn().mockReturnValue('1456213') };
    service = new TestDataVisibilityService(
      client as never,
      serviceSession as never,
      openmaint as never,
      config as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('lee IsTest=true de Site, Employee y Team con la sesión de servicio', async () => {
    const sets = await service.getSets();

    expect([...sets.sites]).toEqual([10, 11, 1456213]);
    expect([...sets.employees]).toEqual([500]);
    expect([...sets.teams]).toEqual([7]);
    expect([...sets.units]).toEqual([900, 901]);

    const [path, session] = client.get.mock.calls[0] as [string, string];
    expect(session).toBe('svc');
    expect(filterOf(path)).toEqual({
      attribute: {
        simple: { attribute: 'IsTest', operator: 'equal', value: ['true'] },
      },
    });
  });

  it('cachea 5 min, comparte la petición en vuelo y luego relee', async () => {
    await Promise.all([service.getSets(), service.getSets()]);
    await service.getSets();
    expect(serviceSession.get).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(5 * 60_000 + 1);
    await service.getSets();
    expect(serviceSession.get).toHaveBeenCalledTimes(2);
  });

  it('sin el atributo no oculta nada, avisa una sola vez y reintenta pronto', async () => {
    client.get.mockRejectedValue(new Error('attribute IsTest not found'));
    const warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();

    const sets = await service.getSets();
    expect(sets.employees.size + sets.teams.size + sets.units.size).toBe(0);
    expect([...sets.sites]).toEqual([1456213]);

    jest.advanceTimersByTime(31_000);
    await service.getSets();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('un usuario de prueba lo ve todo; uno real, no', async () => {
    openmaint.getSession.mockResolvedValue({ userId: 1 });
    openmaint.resolveEmployeeId.mockResolvedValue(500);
    await expect(service.canSeeTestData('s-test')).resolves.toBe(true);

    openmaint.getSession.mockResolvedValue({ userId: 2 });
    openmaint.resolveEmployeeId.mockResolvedValue(501);
    await expect(service.canSeeTestData('s-real')).resolves.toBe(false);
    await expect(service.canSeeTestData('')).resolves.toBe(false);
  });

  it('cachea la identidad por sesión', async () => {
    openmaint.getSession.mockResolvedValue({ userId: 1 });
    openmaint.resolveEmployeeId.mockResolvedValue(500);
    await service.canSeeTestData('s1');
    await service.canSeeTestData('s1');
    expect(openmaint.getSession).toHaveBeenCalledTimes(1);
  });

  it('una sesión que no resuelve se trata como usuario real', async () => {
    openmaint.getSession.mockRejectedValue(new Error('401'));
    jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();
    await expect(service.canSeeTestData('s1')).resolves.toBe(false);
  });

  it('genera condiciones null-safe: isnull OR notequal por cada edificio', async () => {
    const sites = await service.siteExclusionConditions('Site');
    expect(sites).toEqual(
      [10, 11, 1456213].map((id) => ({
        or: [
          { simple: { attribute: 'Site', operator: 'isnull' } },
          {
            simple: {
              attribute: 'Site',
              operator: 'notequal',
              value: [String(id)],
            },
          },
        ],
      })),
    );

    expect(await service.unitExclusionConditions('Unit')).toHaveLength(2);
    await expect(
      service.siteExclusionConditions('Site', true),
    ).resolves.toEqual([]);
  });

  it('con más de 30 unidades de prueba no las manda al filtro y avisa una vez', async () => {
    client.get.mockImplementation((path: string) => {
      if (path.startsWith('/classes/Site/')) return rows(10);
      if (path.startsWith('/classes/Unit/'))
        return rows(...Array.from({ length: 31 }, (_, i) => 1000 + i));
      return rows();
    });
    const warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();

    await expect(service.unitExclusionConditions()).resolves.toEqual([]);
    await service.unitExclusionConditions();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await service.isHiddenUnit(1005)).toBe(true);
  });

  it('si un load falla conserva lo último leído y reintenta a los 30 s', async () => {
    await service.getSets();
    client.get.mockRejectedValue(new Error('caído'));
    jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();

    jest.advanceTimersByTime(5 * 60_000 + 1);
    const stale = await service.getSets();
    expect([...stale.employees]).toEqual([500]);
    expect([...stale.sites]).toEqual([10, 11, 1456213]);

    client.get.mockClear();
    jest.advanceTimersByTime(31_000);
    await service.getSets();
    expect(client.get).toHaveBeenCalled();
  });

  it('vuelve a avisar si falla de nuevo tras una lectura exitosa', async () => {
    const warn = jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();
    const ok = client.get.getMockImplementation()!;

    client.get.mockRejectedValue(new Error('x'));
    await service.getSets();
    client.get.mockImplementation(ok);
    jest.advanceTimersByTime(31_000);
    await service.getSets();
    client.get.mockRejectedValue(new Error('x'));
    jest.advanceTimersByTime(5 * 60_000 + 1);
    await service.getSets();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('un fallo parcial conserva las clases leídas con éxito', async () => {
    client.get.mockImplementation((path: string) => {
      if (path.startsWith('/classes/Employee/')) throw new Error('sin permiso');
      if (path.startsWith('/classes/Site/')) return rows(10);
      if (path.startsWith('/classes/Team/')) return rows(7);
      return rows(900);
    });
    jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();

    const sets = await service.getSets();
    expect([...sets.teams]).toEqual([7]);
    expect([...sets.sites]).toEqual([10, 1456213]);
    expect([...sets.units]).toEqual([900]);
    expect(sets.employees.size).toBe(0);
  });

  it('oculta el edificio de alarmas IoT aunque falle IsTest', async () => {
    client.get.mockRejectedValue(new Error('sin atributo'));
    jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();

    expect([...(await service.getSets()).sites]).toEqual([1456213]);
  });

  it('no cachea la identidad si hubo error al resolverla', async () => {
    jest
      .spyOn(
        (service as unknown as { logger: { warn: () => void } }).logger,
        'warn',
      )
      .mockImplementation();
    openmaint.getSession.mockRejectedValueOnce(new Error('red'));
    await expect(service.canSeeTestData('s1')).resolves.toBe(false);

    openmaint.getSession.mockResolvedValue({ userId: 1 });
    openmaint.resolveEmployeeId.mockResolvedValue(500);
    await expect(service.canSeeTestData('s1')).resolves.toBe(true);
  });

  it('comparte la resolución en vuelo de una misma sesión', async () => {
    openmaint.getSession.mockResolvedValue({ userId: 1 });
    openmaint.resolveEmployeeId.mockResolvedValue(500);
    await Promise.all([
      service.canSeeTestData('s1'),
      service.canSeeTestData('s1'),
    ]);
    expect(openmaint.getSession).toHaveBeenCalledTimes(1);
  });

  it('por área: cuenta el código del equipo; lo de prueba sale en todas solo a quien lo ve', async () => {
    const people = [
      { id: 1, teamId: 1, teamCode: 'Limp' },
      { id: 2, teamId: 2, teamCode: 'Mant' },
      { id: 3, teamId: 3, teamCode: 'Multi' },
      { id: 4, teamId: null, teamCode: null },
      { id: 500, teamId: 3, teamCode: 'Multi' },
      { id: 5, teamId: 7, teamCode: 'Aux' },
    ];
    const ids = async (area: 'cleaning' | 'maintenance', test: boolean) =>
      (await service.filterByArea(people, area, test, (p) => p)).map(
        (p) => p.id,
      );

    expect(await ids('cleaning', false)).toEqual([1, 3]);
    expect(await ids('maintenance', false)).toEqual([2, 3]);
    expect(await ids('cleaning', true)).toEqual([1, 3, 500, 5]);
    expect(await ids('maintenance', true)).toEqual([2, 3, 500, 5]);
  });

  it('filtra tarjetas por edificio, empleado y equipo', async () => {
    const cards: {
      id: number;
      site?: number;
      employee?: number;
      team?: number;
    }[] = [
      { id: 1, site: 10 },
      { id: 2, employee: 500 },
      { id: 3, team: 7 },
      { id: 4, site: 99, employee: 1, team: 2 },
    ];
    const pick = (c: (typeof cards)[number]) => ({
      siteId: c.site,
      employeeId: c.employee,
      teamId: c.team,
    });

    const visible = await service.filterCards(cards, false, pick);
    expect(visible.map((c) => c.id)).toEqual([4]);
    expect(await service.filterCards(cards, true, pick)).toHaveLength(4);
    await expect(service.isHiddenPerson({ id: 1, teamId: 7 })).resolves.toBe(
      true,
    );
    await expect(service.isHiddenSite(99)).resolves.toBe(false);
  });
});
