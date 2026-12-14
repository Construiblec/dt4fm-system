import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PreventivePlanningEnabledGuard } from './preventive-planning-enabled.guard';

const guardWith = (value?: string) =>
  new PreventivePlanningEnabledGuard(
    new ConfigService(
      value === undefined ? {} : { PREVENTIVE_PLANNING_ENABLED: value },
    ),
  );

describe('PreventivePlanningEnabledGuard', () => {
  it('deja pasar solo con "true"', () => {
    expect(guardWith('true').canActivate()).toBe(true);
  });

  it.each([undefined, '', 'false', 'TRUE', '1'])(
    'responde 503 con %p',
    (value) => {
      expect(() => guardWith(value).canActivate()).toThrow(
        ServiceUnavailableException,
      );
    },
  );
});
