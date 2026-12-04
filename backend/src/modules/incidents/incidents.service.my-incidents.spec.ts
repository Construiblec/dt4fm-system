import { CM_OPEN_STATUS_IDS } from '../maintenance-supervision/constants/corrective-maint.constants';
import { IncidentsService } from './incidents.service';

describe('IncidentsService.getMyIncidents', () => {
  let getIncidentsByAssignee: jest.Mock;
  let service: IncidentsService;

  beforeEach(() => {
    getIncidentsByAssignee = jest.fn().mockResolvedValue({ data: [] });
    service = new IncidentsService(
      { getIncidentsByAssignee } as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('con hideClosed pasa los estados abiertos', async () => {
    await service.getMyIncidents(7, 's', true);
    expect(getIncidentsByAssignee).toHaveBeenCalledWith(
      's',
      7,
      CM_OPEN_STATUS_IDS,
    );
  });

  it('sin hideClosed no filtra por estado', async () => {
    await service.getMyIncidents(7, 's');
    expect(getIncidentsByAssignee).toHaveBeenCalledWith('s', 7, undefined);
  });
});
