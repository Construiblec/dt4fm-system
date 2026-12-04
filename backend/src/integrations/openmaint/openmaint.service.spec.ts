import { Test, TestingModule } from '@nestjs/testing';
import { OpenmaintClient } from './openmaint.client';
import { OpenmaintService } from './openmaint.service';

describe('OpenmaintService', () => {
  let service: OpenmaintService;
  let client: jest.Mocked<OpenmaintClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenmaintService,
        {
          provide: OpenmaintClient,
          useValue: {
            get: jest.fn(),
            post: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<OpenmaintService>(OpenmaintService);
    client = module.get(OpenmaintClient);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should resolve employee id from the first matching employee', async () => {
    client.get.mockResolvedValue({
      success: true,
      data: [{ _id: 629039 }],
    });

    await expect(service.resolveEmployeeId(628914, 'session-id')).resolves.toBe(
      629039,
    );
  });

  describe('getIncidentsByAssignee', () => {
    const filterOf = () => {
      const path = client.get.mock.calls[0][0];
      const raw = new URL(path, 'http://x').searchParams.get('filter') ?? '';
      return JSON.parse(raw) as unknown;
    };

    it('sin statusIds filtra solo por cesionario', async () => {
      client.get.mockResolvedValue({ data: [] });
      await service.getIncidentsByAssignee('s', 7);
      expect(filterOf()).toEqual({
        attribute: {
          simple: { attribute: 'Assignee', operator: 'equal', value: [7] },
        },
      });
    });

    it('con statusIds compone Assignee y un or de estados', async () => {
      client.get.mockResolvedValue({ data: [] });
      await service.getIncidentsByAssignee('s', 7, [1, 2]);
      expect(filterOf()).toEqual({
        attribute: {
          and: [
            {
              simple: { attribute: 'Assignee', operator: 'equal', value: [7] },
            },
            {
              or: [
                {
                  simple: {
                    attribute: 'ProcessStatus',
                    operator: 'equal',
                    value: ['1'],
                  },
                },
                {
                  simple: {
                    attribute: 'ProcessStatus',
                    operator: 'equal',
                    value: ['2'],
                  },
                },
              ],
            },
          ],
        },
      });
    });
  });

  it('should return null when employee lookup fails', async () => {
    client.get.mockRejectedValue(new Error('OpenMAINT error'));

    await expect(
      service.resolveEmployeeId(628914, 'session-id'),
    ).resolves.toBeNull();
  });
});
