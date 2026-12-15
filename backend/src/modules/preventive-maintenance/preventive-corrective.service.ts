import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { upstreamStatus } from '../../common/integrations/upstream.util';
import { describeError } from '../../common/logging/describe-error.util';
import { SHORT_DESCRIPTION_MAX } from '../incidents/dto/create-incident.dto';
import { IncidentsService } from '../incidents/incidents.service';
import { CM_STATUS_IDS } from '../maintenance-supervision/constants/corrective-maint.constants';
import { PM_STATUS_IDS } from './constants/preventive-maint.constants';
import type { OpenCorrectiveDto } from './dto/open-corrective.dto';
import {
  type ChecklistRawItem,
  PreventiveMaintenanceOpenmaintService,
} from './preventive-maintenance.openmaint.service';
import {
  preventiveTarget,
  type PreventiveEquipment,
} from './utils/preventive-target.util';

type Target = Pick<PreventiveEquipment, 'attr' | 'id'>;

const CLOSED_PREVENTIVE = [PM_STATUS_IDS.COMPLETED, PM_STATUS_IDS.CANCELED];
const CLOSED_CORRECTIVE: number[] = [
  CM_STATUS_IDS.COMPLETED,
  CM_STATUS_IDS.CANCELED,
];

/** «Abrir correctivo» desde el preventivo del técnico, enlazado a él y a su activo o espacio. */
@Injectable()
export class PreventiveCorrectiveService {
  private readonly logger = new Logger(PreventiveCorrectiveService.name);

  constructor(
    private readonly openmaint: PreventiveMaintenanceOpenmaintService,
    private readonly incidents: IncidentsService,
  ) {}

  async open(
    sessionId: string,
    employeeId: number,
    preventiveId: number,
    dto: OpenCorrectiveDto,
  ) {
    const card = await this.call(
      async () => (await this.openmaint.findById(sessionId, preventiveId)).data,
      'No se pudo consultar el preventivo',
    );
    if (!card) {
      throw new NotFoundException('Mantenimiento preventivo no encontrado');
    }
    if (CLOSED_PREVENTIVE.includes(card.ProcessStatus as never)) {
      throw new ConflictException('El preventivo ya está cerrado');
    }
    if (card.Site == null) {
      throw new ConflictException('El preventivo no tiene edificio');
    }

    const own = preventiveTarget(card);
    const rows =
      dto.taskDefId !== undefined || !own
        ? await this.checklistRows(sessionId, preventiveId)
        : [];
    const target: Target = own ?? this.rowTarget(rows, dto.equipmentId);
    const activity =
      dto.taskDefId === undefined
        ? null
        : rows.find(
            (row) =>
              row.TaskDef === dto.taskDefId &&
              (row.CI == null || row.CI === target.id),
          );
    if (dto.taskDefId !== undefined && !activity) {
      throw new BadRequestException('La actividad no es de este preventivo');
    }

    // Uno abierto con el mismo origen y el mismo activo se devuelve, no se repite.
    const linked = await this.call(
      () => this.openmaint.findCorrectivesOf(sessionId, preventiveId),
      'No se pudieron consultar los correctivos del preventivo',
    );
    const existing = linked.find(
      (corrective) =>
        !CLOSED_CORRECTIVE.includes(corrective.ProcessStatus ?? -1) &&
        corrective[target.attr] === target.id,
    );
    if (existing) {
      return {
        success: true,
        data: {
          id: existing._id,
          number: existing.Number ?? null,
          created: false,
        },
      };
    }

    const title = (
      activity?._TaskDef_description?.trim() || 'Hallazgo en un preventivo'
    ).slice(0, SHORT_DESCRIPTION_MAX);
    // Sin categoría ni prioridad: las pone el supervisor al asignar.
    const site = card.Site;
    const { incidentId } = await this.call(
      () =>
        this.incidents.createIncident(sessionId, employeeId, {
          buildingId: site,
          ...(target.attr === 'Unit' ? { unitId: target.id } : {}),
          ...(target.attr === 'CommonArea' ? { commonAreaId: target.id } : {}),
          ...(target.attr === 'Asset' ? { assetId: target.id } : {}),
          parentProcessId: preventiveId,
          shortDescription: title,
          notes: `${dto.description}\n\nDetectado en el preventivo ${card.Number ?? preventiveId}.`,
        }),
      'No se pudo crear el correctivo',
    );

    const created = await this.openmaint
      .findCorrective(sessionId, incidentId)
      .catch(() => null);
    return {
      success: true,
      data: { id: incidentId, number: created?.Number ?? null, created: true },
    };
  }

  /** En un preventivo de grupo, el equipo lo indica la fila del checklist. */
  private rowTarget(rows: ChecklistRawItem[], equipmentId?: number): Target {
    if (equipmentId === undefined) {
      throw new BadRequestException(
        'Indica el equipo de la fila del checklist',
      );
    }
    if (!rows.some((row) => row.CI === equipmentId)) {
      throw new BadRequestException(
        'Ese equipo no está en el checklist del preventivo',
      );
    }
    return { attr: 'Asset', id: equipmentId };
  }

  private async checklistRows(
    sessionId: string,
    preventiveId: number,
  ): Promise<ChecklistRawItem[]> {
    const response = await this.call(
      () => this.openmaint.findChecklistCard(sessionId, preventiveId),
      'No se pudo consultar el checklist del preventivo',
    );
    const raw = response.data?.[0]?.Data;
    try {
      return raw ? (JSON.parse(raw) as ChecklistRawItem[]) : [];
    } catch {
      throw new BadGatewayException('El checklist del preventivo no es válido');
    }
  }

  private async call<T>(operation: () => Promise<T>, reason: string) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (upstreamStatus(error) === 401) {
        throw new UnauthorizedException('La sesión ha caducado');
      }
      this.logger.error(`${reason} — ${describeError(error)}`);
      throw new BadGatewayException(reason);
    }
  }
}
