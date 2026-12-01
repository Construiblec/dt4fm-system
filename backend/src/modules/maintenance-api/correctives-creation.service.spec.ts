import {
  BadGatewayException,
  BadRequestException,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CorrectivesCreationService } from './correctives-creation.service';

const FIELDS = {
  buildingId: 3,
  categoryId: 10,
  subcategoryId: 11,
  notes: 'Fuga en el baño',
};

const build = (requester: string | null = '8191400') => {
  const incidents = {
    createIncident: jest.fn().mockResolvedValue({ incidentId: 77 }),
  };
  const session = { get: jest.fn().mockResolvedValue('sesion') };
  const reader = { detail: jest.fn().mockResolvedValue({ id: 77 }) };
  const config = {
    get: jest.fn((): string | undefined => requester ?? undefined),
  };
  const service = new CorrectivesCreationService(
    incidents as never,
    session as never,
    reader as never,
    config as never,
  );
  return { service, incidents, session, reader, config };
};

describe('CorrectivesCreationService', () => {
  beforeEach(() => {
    for (const level of ['log', 'error', 'warn', 'debug'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('delega en createIncident con la sesión de servicio y el solicitante fijo', async () => {
    const { service, incidents, config } = build();

    await expect(service.create(FIELDS, 'app')).resolves.toEqual({
      id: 77,
      result: 'created',
      warnings: [],
      data: { id: 77 },
    });

    expect(config.get).toHaveBeenCalledWith(
      'OPENMAINT_INTEGRATIONS_REQUESTER_ID',
    );
    expect(incidents.createIncident).toHaveBeenCalledWith(
      'sesion',
      8191400,
      FIELDS,
      [],
      expect.any(Function),
    );
  });

  it('traduce la prioridad al id del lookup y pasa los opcionales', async () => {
    const { service, incidents } = build();

    await service.create(
      {
        ...FIELDS,
        floorId: 2,
        commonAreaId: 6,
        shortDescription: 'Otro tipo',
        priority: 'High',
      },
      'app',
    );

    expect(incidents.createIncident).toHaveBeenCalledWith(
      'sesion',
      8191400,
      {
        ...FIELDS,
        floorId: 2,
        commonAreaId: 6,
        shortDescription: 'Otro tipo',
        priority: 118,
      },
      [],
      expect.any(Function),
    );
  });

  it.each([[null], [''], ['0'], ['abc'], ['-3']])(
    '503 sin solicitante válido (%s) y sin tocar la fuente',
    async (value) => {
      const { service, incidents, session } = build(value);

      await expect(service.create(FIELDS, 'app')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(session.get).not.toHaveBeenCalled();
      expect(incidents.createIncident).not.toHaveBeenCalled();
    },
  );

  it('503 sin sesión de servicio, antes de crear', async () => {
    const { service, session, incidents } = build();
    session.get.mockRejectedValue(new Error('rechazada'));

    const error = await service.create(FIELDS, 'app').catch((e: Error) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).not.toMatch(/openmaint/i);
    expect(incidents.createIncident).not.toHaveBeenCalled();
  });

  it('propaga un 400 de validación (categoría, título)', async () => {
    const { service, incidents } = build();
    incidents.createIncident.mockRejectedValue(
      new BadRequestException('La subcategoría no pertenece a la categoría'),
    );

    await expect(service.create(FIELDS, 'app')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('el hook de createIncident avisa con markSent antes de escribir', async () => {
    const { service, incidents } = build();
    const markSent = jest.fn();
    incidents.createIncident.mockImplementation((...args: unknown[]) => {
      expect(markSent).not.toHaveBeenCalled();
      (args[4] as () => void)();
      expect(markSent).toHaveBeenCalledTimes(1);
      return Promise.resolve({ incidentId: 77 });
    });

    await service.create(FIELDS, 'app', markSent);
    expect(markSent).toHaveBeenCalledTimes(1);
  });

  it('un fallo antes de escribir es 502 sin «comprobar antes de repetir» y sin markSent', async () => {
    const { service, incidents } = build();
    const markSent = jest.fn();
    incidents.createIncident.mockRejectedValue(new Error('catálogo caído'));

    const error = await service
      .create(FIELDS, 'app', markSent)
      .catch((e: Error) => e);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).not.toMatch(/comprobar antes de repetir/);
    expect(markSent).not.toHaveBeenCalled();
  });

  it('un fallo al crear es 502 «comprobar antes de repetir», sin exponer la causa', async () => {
    const { service, incidents } = build();
    incidents.createIncident.mockImplementation((...args: unknown[]) => {
      (args[4] as () => void)();
      return Promise.reject(
        new InternalServerErrorException(
          'OpenMAINT no pudo crear el incidente',
        ),
      );
    });

    const error = await service.create(FIELDS, 'app').catch((e: Error) => e);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toMatch(/comprobar antes de repetir/);
    expect((error as Error).message).not.toMatch(/openmaint/i);
    expect(incidents.createIncident).toHaveBeenCalledTimes(1);
  });

  it('si no se puede releer, se creó igual y data es null', async () => {
    const { service, reader } = build();
    reader.detail.mockRejectedValue(new Error('x'));

    await expect(service.create(FIELDS, 'app')).resolves.toMatchObject({
      id: 77,
      result: 'created',
      data: null,
    });
  });
});
