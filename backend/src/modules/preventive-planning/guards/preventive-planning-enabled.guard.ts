import {
  CanActivate,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Apagado salvo `"true"`: producción no tiene aún los cambios de openMAINT. */
export const preventivePlanningEnabled = (config: ConfigService): boolean =>
  config.get<string>('PREVENTIVE_PLANNING_ENABLED') === 'true';

/** Para las rutas de escritura de la planificación de preventivos. */
@Injectable()
export class PreventivePlanningEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    if (!preventivePlanningEnabled(this.config)) {
      throw new ServiceUnavailableException(
        'La planificación de preventivos aún no está disponible',
      );
    }
    return true;
  }
}
