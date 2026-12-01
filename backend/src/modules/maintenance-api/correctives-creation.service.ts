import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { safeActor } from '../../common/integrations/safe-actor.util';
import { describeError } from '../../common/logging/describe-error.util';
import { OpenmaintServiceSession } from '../../integrations/openmaint/openmaint.service-session';
import { IncidentsService } from '../incidents/incidents.service';
import { CM_PRIORITY_CODE_TO_ID } from '../maintenance-supervision/constants/corrective-maint.constants';
import type {
  MaintenancePlanWarning,
  MaintenanceReadItem,
} from '../maintenance-supervision/maintenance-integration.types';
import { MaintenanceReadService } from '../maintenance-supervision/maintenance-read.service';
import type { CreateCorrectiveDto } from './dto/create-corrective.dto';

export type CorrectiveCreateResult = {
  id: number;
  result: 'created';
  warnings: MaintenancePlanWarning[];
  /** `null`: se creó, pero no se pudo releer. */
  data: MaintenanceReadItem | null;
};

const UNCONFIRMED =
  'No se pudo confirmar la creación en la fuente de datos: comprobar antes de repetir';

/**
 * Alta de correctivos para integraciones: mismo camino que el reporte de la app
 * (categoría, título y avisos), con la sesión de servicio y un solicitante fijo.
 */
@Injectable()
export class CorrectivesCreationService {
  private readonly logger = new Logger(CorrectivesCreationService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly serviceSession: OpenmaintServiceSession,
    private readonly reader: MaintenanceReadService,
    private readonly config: ConfigService,
  ) {}

  async create(
    fields: CreateCorrectiveDto,
    client: string,
    markSent: () => void = () => undefined,
  ): Promise<CorrectiveCreateResult> {
    const requesterId = this.requesterId();
    const { priority, ...rest } = fields;

    // Antes de escribir: si no hay sesión, no se creó nada.
    const sessionId = await this.serviceSession
      .get()
      .catch((error: unknown) => {
        this.logger.error(
          `No se pudo abrir la sesión de servicio — ${describeError(error)}`,
        );
        throw new ServiceUnavailableException(
          'La creación de correctivos no está disponible por el momento',
        );
      });

    let sent = false;
    let created: { incidentId: number };
    try {
      created = await this.incidents.createIncident(
        sessionId,
        requesterId,
        {
          ...rest,
          ...(priority ? { priority: CM_PRIORITY_CODE_TO_ID[priority] } : {}),
        },
        [],
        () => {
          sent = true;
          markSent();
        },
      );
    } catch (error) {
      // Un 4xx es una validación propia: no se creó nada.
      if (
        error instanceof HttpException &&
        error.getStatus() >= 400 &&
        error.getStatus() < 500
      ) {
        throw error;
      }
      this.logger.error(
        `No se pudo crear el correctivo — ${describeError(error)}`,
      );
      throw new BadGatewayException(
        sent ? UNCONFIRMED : 'No se pudo preparar la creación del correctivo',
      );
    }

    const id = created.incidentId;
    this.logger.log(`Correctivo ${id}: creado por ${safeActor(client)}`);

    return {
      id,
      result: 'created',
      warnings: [],
      data: await this.readItem(id),
    };
  }

  private async readItem(id: number): Promise<MaintenanceReadItem | null> {
    try {
      return await this.reader.detail('corrective', id);
    } catch (error) {
      this.logger.warn(
        `No se pudo releer el correctivo ${id} — ${describeError(error)}`,
      );
      return null;
    }
  }

  private requesterId(): number {
    const value = Number(
      this.config.get<string>('OPENMAINT_INTEGRATIONS_REQUESTER_ID'),
    );

    if (!Number.isInteger(value) || value <= 0) {
      throw new ServiceUnavailableException(
        'La creación de correctivos no está disponible por el momento',
      );
    }
    return value;
  }
}
