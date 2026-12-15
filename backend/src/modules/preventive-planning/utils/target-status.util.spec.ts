import { PM_STATUS_IDS } from '../../preventive-maintenance/constants/preventive-maint.constants';
import {
  countStatuses,
  groupTargetType,
  targetStatus,
} from './target-status.util';

const pm = (_id: number, ProcessStatus: number, ExecEndDate?: string) => ({
  _id,
  ProcessStatus,
  ExecEndDate: ExecEndDate ?? null,
});

describe('target-status.util', () => {
  describe('groupTargetType', () => {
    it('reconoce los grupos de espacios por el final del código', () => {
      expect(groupTargetType('R-Units')).toBe('unit');
      expect(groupTargetType('B-CommonAreas')).toBe('common_area');
      expect(groupTargetType('R-Shower')).toBe('asset');
      expect(groupTargetType(null)).toBe('asset');
    });
  });

  describe('targetStatus', () => {
    it('realizado gana a todo y toma el cierre más reciente', () => {
      const result = targetStatus(
        [
          pm(1, PM_STATUS_IDS.EXECUTION),
          pm(2, PM_STATUS_IDS.COMPLETED, '2027-01-05T15:00:00Z'),
          pm(3, PM_STATUS_IDS.COMPLETED, '2027-01-09T15:00:00Z'),
        ],
        { periodEnded: true },
      );

      expect(result.status).toBe('done');
      expect(result.preventive?._id).toBe(3);
    });

    it('un preventivo abierto está en curso, aunque el tramo haya terminado', () => {
      for (const status of [
        PM_STATUS_IDS.PLANNING,
        PM_STATUS_IDS.ACCEPTANCE,
        PM_STATUS_IDS.EXECUTION,
        PM_STATUS_IDS.SUSPENSION,
      ]) {
        expect(
          targetStatus([pm(1, status)], { periodEnded: true }).status,
        ).toBe('in_progress');
      }
    });

    it('los cancelados no cuentan: pendiente si el tramo sigue abierto y vencido si terminó', () => {
      const canceled = [pm(1, PM_STATUS_IDS.CANCELED)];

      expect(targetStatus(canceled, { periodEnded: false })).toEqual({
        status: 'pending',
        preventive: null,
      });
      expect(targetStatus(canceled, { periodEnded: true }).status).toBe(
        'overdue',
      );
      expect(targetStatus([], { periodEnded: false }).status).toBe('pending');
    });

    it('no ejecutado cuando se marca así y no hay preventivo abierto ni completado', () => {
      expect(
        targetStatus([], { periodEnded: true, notExecuted: true }).status,
      ).toBe('not_executed');
      expect(
        targetStatus([pm(1, PM_STATUS_IDS.EXECUTION)], {
          periodEnded: false,
          notExecuted: true,
        }).status,
      ).toBe('in_progress');
    });
  });

  it('countStatuses cuenta cada estado y el total', () => {
    expect(countStatuses(['done', 'pending', 'pending', 'overdue'])).toEqual({
      done: 1,
      in_progress: 0,
      not_executed: 0,
      pending: 2,
      overdue: 1,
      total: 4,
    });
  });
});
