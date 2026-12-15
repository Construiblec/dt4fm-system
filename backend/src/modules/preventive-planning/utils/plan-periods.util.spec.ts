import { FREQUENCY_UNIT_IDS } from '../../preventive-maintenance/constants/preventive-maint.constants';
import {
  buildPeriods,
  periodContaining,
  periodOfDue,
  type PlanPeriod,
  scheduleFromConfig,
  scheduleFromOccurrences,
} from './plan-periods.util';

const ranges = (periods: PlanPeriod[]) =>
  periods.map(({ start, end }) => `${start}..${end}`);

describe('plan-periods.util', () => {
  describe('buildPeriods', () => {
    it('trimestral: el primer tramo empieza un intervalo antes de su fin', () => {
      const periods = buildPeriods({
        firstDue: '2027-03-31',
        endValidity: '2027-12-31',
        frequency: 3,
        unit: 'months',
      });

      expect(ranges(periods)).toEqual([
        '2027-01-01..2027-03-31',
        '2027-04-01..2027-06-30',
        '2027-07-01..2027-09-30',
        '2027-10-01..2027-12-31',
      ]);
      expect(periods.map((period) => period.index)).toEqual([0, 1, 2, 3]);
    });

    it('mensual: los fines de mes siguen en fin de mes, también en febrero', () => {
      const periods = buildPeriods({
        firstDue: '2027-01-31',
        endValidity: '2027-04-30',
        frequency: 1,
        unit: 'months',
      });

      expect(ranges(periods)).toEqual([
        '2027-01-01..2027-01-31',
        '2027-02-01..2027-02-28',
        '2027-03-01..2027-03-31',
        '2027-04-01..2027-04-30',
      ]);
    });

    it('el último tramo se alarga hasta la fecha de fin', () => {
      const periods = buildPeriods({
        firstDue: '2027-01-10',
        endValidity: '2027-01-20',
        frequency: 1,
        unit: 'weeks',
      });

      expect(ranges(periods)).toEqual([
        '2027-01-04..2027-01-10',
        '2027-01-11..2027-01-20',
      ]);
    });

    it('anual', () => {
      const periods = buildPeriods({
        firstDue: '2027-12-31',
        endValidity: '2029-12-31',
        frequency: 1,
        unit: 'years',
      });

      expect(ranges(periods)).toEqual([
        '2027-01-01..2027-12-31',
        '2028-01-01..2028-12-31',
        '2029-01-01..2029-12-31',
      ]);
    });

    it('sin fecha de fin llega hasta el tramo que contiene el límite', () => {
      const periods = buildPeriods(
        {
          firstDue: '2027-01-31',
          endValidity: null,
          frequency: 1,
          unit: 'months',
        },
        '2027-03-15',
      );

      expect(ranges(periods)).toEqual([
        '2027-01-01..2027-01-31',
        '2027-02-01..2027-02-28',
        '2027-03-01..2027-03-31',
      ]);
    });

    it('un primer fin posterior a la fecha de fin no da tramos', () => {
      expect(
        buildPeriods({
          firstDue: '2027-06-30',
          endValidity: '2027-05-31',
          frequency: 1,
          unit: 'months',
        }),
      ).toEqual([]);
    });

    it('rechaza una frecuencia inválida, un plan sin fin ni límite y demasiados tramos', () => {
      const base = {
        firstDue: '2027-01-31',
        endValidity: '2027-12-31',
        unit: 'months' as const,
      };

      expect(() => buildPeriods({ ...base, frequency: 0 })).toThrow(RangeError);
      expect(() => buildPeriods({ ...base, frequency: 1.5 })).toThrow(
        RangeError,
      );
      expect(() =>
        buildPeriods({ ...base, endValidity: null, frequency: 1 }),
      ).toThrow(RangeError);
      expect(() =>
        buildPeriods({
          firstDue: '2027-01-01',
          endValidity: '2040-12-31',
          frequency: 1,
          unit: 'days',
        }),
      ).toThrow(RangeError);
    });
  });

  describe('scheduleFromOccurrences', () => {
    it('4 veces en un año: cada 3 meses', () => {
      const schedule = scheduleFromOccurrences('2027-01-01', '2027-12-31', 4);

      expect(schedule).toEqual({
        firstDue: '2027-03-31',
        endValidity: '2027-12-31',
        frequency: 3,
        unit: 'months',
      });
      expect(buildPeriods(schedule)).toHaveLength(4);
    });

    it('12 veces desde febrero: mensual con fines de mes correctos', () => {
      const schedule = scheduleFromOccurrences('2027-02-01', '2028-01-31', 12);
      const periods = buildPeriods(schedule);

      expect(schedule.unit).toBe('months');
      expect(periods).toHaveLength(12);
      expect(periods[0]).toMatchObject({
        start: '2027-02-01',
        end: '2027-02-28',
      });
      expect(periods[11].end).toBe('2028-01-31');
    });

    it('5 veces en un año no divide los meses: en días', () => {
      const schedule = scheduleFromOccurrences('2027-01-01', '2027-12-31', 5);

      expect(schedule).toEqual({
        firstDue: '2027-03-14',
        endValidity: '2027-12-31',
        frequency: 73,
        unit: 'days',
      });
      expect(buildPeriods(schedule)).toHaveLength(5);
    });

    it('en días, el último tramo se queda con los sobrantes', () => {
      const schedule = scheduleFromOccurrences('2027-01-01', '2027-12-31', 7);
      const periods = buildPeriods(schedule);

      expect(schedule.frequency).toBe(52);
      expect(periods).toHaveLength(7);
      expect(periods[0].start).toBe('2027-01-01');
      expect(periods[6]).toMatchObject({
        start: '2027-11-09',
        end: '2027-12-31',
      });
    });

    it('un rango que empieza el 29 o después se cuenta en días', () => {
      const schedule = scheduleFromOccurrences('2027-01-30', '2027-03-29', 2);
      const periods = buildPeriods(schedule);

      expect(schedule.unit).toBe('days');
      expect(periods[0].start).toBe('2027-01-30');
      expect(periods.at(-1)?.end).toBe('2027-03-29');
      expect(periods).toHaveLength(2);
    });

    it('una vez: un solo tramo con todo el rango', () => {
      const schedule = scheduleFromOccurrences('2027-01-01', '2027-06-30', 1);

      expect(ranges(buildPeriods(schedule))).toEqual([
        '2027-01-01..2027-06-30',
      ]);
    });

    it('rechaza rangos y veces inválidos, o más tramos de los que caben', () => {
      expect(() =>
        scheduleFromOccurrences('2027-12-31', '2027-01-01', 2),
      ).toThrow(RangeError);
      expect(() =>
        scheduleFromOccurrences('2027-02-30', '2027-12-31', 2),
      ).toThrow(RangeError);
      expect(() =>
        scheduleFromOccurrences('2027-01-01', '2027-12-31', 0),
      ).toThrow(RangeError);
      expect(() =>
        scheduleFromOccurrences('2027-01-01', '2027-01-10', 11),
      ).toThrow(RangeError);
      // 10 días en 4 tramos: con 2 días saldrían 5 y con 3, solo 3.
      expect(() =>
        scheduleFromOccurrences('2027-01-01', '2027-01-10', 4),
      ).toThrow(RangeError);
    });
  });

  describe('scheduleFromConfig', () => {
    it('lee las fechas de openMAINT en hora de Ecuador', () => {
      expect(
        scheduleFromConfig({
          FirstDueExecDate: '2027-02-01T04:00:00Z',
          EndValidityDate: '2028-01-01T04:59:00Z',
          Frequency: 1,
          FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
        }),
      ).toEqual({
        firstDue: '2027-01-31',
        endValidity: '2027-12-31',
        frequency: 1,
        unit: 'months',
      });
    });

    it('acepta un plan sin fecha de fin', () => {
      expect(
        scheduleFromConfig({
          FirstDueExecDate: '2027-01-31T05:00:00Z',
          EndValidityDate: null,
          Frequency: 2,
          FrequencyUM: FREQUENCY_UNIT_IDS.WEEKS,
        }),
      ).toMatchObject({ endValidity: null, unit: 'weeks' });
    });

    it('devuelve null si falta algo para calcular tramos', () => {
      const base = {
        FirstDueExecDate: '2027-01-31T05:00:00Z',
        Frequency: 1,
        FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
      };

      expect(
        scheduleFromConfig({ ...base, FirstDueExecDate: null }),
      ).toBeNull();
      expect(scheduleFromConfig({ ...base, Frequency: 0 })).toBeNull();
      expect(scheduleFromConfig({ ...base, FrequencyUM: 999 })).toBeNull();
    });
  });

  describe('periodContaining y periodOfDue', () => {
    const periods = buildPeriods({
      firstDue: '2027-03-31',
      endValidity: '2027-12-31',
      frequency: 3,
      unit: 'months',
    });

    it('encuentra el tramo de una fecha, incluidos sus extremos', () => {
      expect(periodContaining(periods, '2027-04-01')?.index).toBe(1);
      expect(periodContaining(periods, '2027-06-30')?.index).toBe(1);
      expect(periodContaining(periods, '2028-01-01')).toBeNull();
    });

    it('un preventivo pertenece al tramo por la fecha local de su fin, no por la hora', () => {
      // Dos preventivos del mismo tramo creados a horas distintas.
      expect(periodOfDue(periods, '2027-07-01T04:00:00Z')?.index).toBe(1);
      expect(periodOfDue(periods, '2027-07-01T04:59:00Z')?.index).toBe(1);
      // A las 00:00 de Ecuador ya es el día siguiente: no es fin de ningún tramo.
      expect(periodOfDue(periods, '2027-07-01T05:00:00Z')).toBeNull();
      expect(periodOfDue(periods, null)).toBeNull();
    });
  });
});
