import { BadRequestException, ConflictException } from '@nestjs/common';
import { CM_STATUS_IDS } from '../maintenance-supervision/constants/corrective-maint.constants';
import { PM_STATUS_IDS } from './constants/preventive-maint.constants';
import { PreventiveCorrectiveService } from './preventive-corrective.service';

const SID = 'sid';
const EMPLOYEE = 77;

const preventive = (overrides: Record<string, unknown> = {}) => ({
  data: {
    _id: 500,
    Number: 'PM.2026.0418',
    ProcessStatus: PM_STATUS_IDS.EXECUTION,
    Site: 564939,
    Asset: 3,
    ...overrides,
  },
});

const checklist = (rows: Record<string, unknown>[]) => ({
  data: [{ _id: 1, Data: JSON.stringify(rows) }],
});

describe('PreventiveCorrectiveService', () => {
  let openmaint: Record<string, jest.Mock>;
  let incidents: { createIncident: jest.Mock };
  let service: PreventiveCorrectiveService;

  beforeEach(() => {
    openmaint = {
      findById: jest.fn().mockResolvedValue(preventive()),
      findChecklistCard: jest
        .fn()
        .mockResolvedValue(
          checklist([
            { TaskDef: 10, CI: 3, _TaskDef_description: 'Revisar fugas' },
          ]),
        ),
      findCorrectivesOf: jest.fn().mockResolvedValue([]),
      findCorrective: jest
        .fn()
        .mockResolvedValue({ _id: 900, Number: 'CM.2026.0262' }),
    };
    incidents = {
      createIncident: jest.fn().mockResolvedValue({ incidentId: 900 }),
    };
    service = new PreventiveCorrectiveService(
      openmaint as never,
      incidents as never,
    );
  });

  it('crea el correctivo enlazado al preventivo y a su activo, con la actividad como título', async () => {
    const result = await service.open(SID, EMPLOYEE, 500, {
      description: 'Gotea la unión',
      taskDefId: 10,
    });

    expect(incidents.createIncident).toHaveBeenCalledWith(SID, EMPLOYEE, {
      buildingId: 564939,
      assetId: 3,
      parentProcessId: 500,
      shortDescription: 'Revisar fugas',
      notes: 'Gotea la unión\n\nDetectado en el preventivo PM.2026.0418.',
    });
    expect(result.data).toEqual({
      id: 900,
      number: 'CM.2026.0262',
      created: true,
    });
  });

  it('devuelve el abierto del mismo activo en lugar de crear otro; uno cerrado no cuenta', async () => {
    openmaint.findCorrectivesOf.mockResolvedValue([
      {
        _id: 801,
        Number: 'CM.1',
        ProcessStatus: CM_STATUS_IDS.COMPLETED,
        Asset: 3,
      },
      {
        _id: 802,
        Number: 'CM.2',
        ProcessStatus: CM_STATUS_IDS.EXECUTION,
        Asset: 4,
      },
      {
        _id: 803,
        Number: 'CM.3',
        ProcessStatus: CM_STATUS_IDS.ASSIGNMENT,
        Asset: 3,
      },
    ]);

    const result = await service.open(SID, EMPLOYEE, 500, {
      description: 'Otra vez',
    });

    expect(result.data).toEqual({ id: 803, number: 'CM.3', created: false });
    expect(incidents.createIncident).not.toHaveBeenCalled();
  });

  it('en un preventivo de grupo usa el equipo de la fila y exige que esté en el checklist', async () => {
    openmaint.findById.mockResolvedValue(
      preventive({ Asset: null, CISubset: 595444 }),
    );
    openmaint.findChecklistCard.mockResolvedValue(
      checklist([
        { TaskDef: 10, CI: 1 },
        { TaskDef: 10, CI: 2 },
      ]),
    );

    await expect(
      service.open(SID, EMPLOYEE, 500, { description: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.open(SID, EMPLOYEE, 500, { description: 'x', equipmentId: 9 }),
    ).rejects.toThrow('no está en el checklist');

    await service.open(SID, EMPLOYEE, 500, {
      description: 'Ducha 2 sin presión',
      equipmentId: 2,
    });
    expect(incidents.createIncident).toHaveBeenCalledWith(
      SID,
      EMPLOYEE,
      expect.objectContaining({
        assetId: 2,
        shortDescription: 'Hallazgo en un preventivo',
      }),
    );
  });

  it('409 si el preventivo ya está cerrado y 400 si la actividad no es suya', async () => {
    openmaint.findById.mockResolvedValueOnce(
      preventive({ ProcessStatus: PM_STATUS_IDS.COMPLETED }),
    );
    await expect(
      service.open(SID, EMPLOYEE, 500, { description: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.open(SID, EMPLOYEE, 500, { description: 'x', taskDefId: 99 }),
    ).rejects.toThrow('no es de este preventivo');
  });
});
