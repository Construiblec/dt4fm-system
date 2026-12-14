import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Query,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SessionRoleService } from '../../integrations/openmaint/session-role.service';
import { PositiveIntPipe } from '../integrations-api/pipes/positive-int.pipe';
import { isMaintenanceSupervisorRole } from '../maintenance-supervision/constants/supervision-roles.constants';
import {
  ListPlansQueryDto,
  PlanTargetsQueryDto,
  SiteQueryDto,
  TargetHistoryQueryDto,
} from './dto/planning-queries.dto';
import { PreventivePlanningService } from './preventive-planning.service';

const query = () => new ValidationPipe({ transform: true, whitelist: true });

@ApiTags('Planificación de preventivos')
@ApiHeader({
  name: 'authorization',
  description: 'Token de sesión de OpenMAINT',
  required: true,
})
@ApiResponse({ status: 401, description: 'Sin sesión o sesión caducada' })
@ApiResponse({ status: 403, description: 'Rol no autorizado' })
@Controller('preventive-planning')
export class PreventivePlanningController {
  constructor(
    private readonly service: PreventivePlanningService,
    private readonly sessionRoleService: SessionRoleService,
  ) {}

  @Get('catalogs')
  @ApiOperation({
    summary:
      'Grupos de equipos y de espacios del edificio, equipos de trabajo y tipos de actividad',
  })
  async getCatalogs(
    @Headers('authorization') sessionId: string,
    @Query(query()) { siteId }: SiteQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.service.getCatalogs(sessionId, siteId);
  }

  @Get('checklists')
  @ApiOperation({ summary: 'Checklists con su número de actividades' })
  async listChecklists(@Headers('authorization') sessionId: string) {
    await this.authorize(sessionId);
    return this.service.listChecklists(sessionId);
  }

  @Get('checklists/:id')
  @ApiOperation({ summary: 'Actividades de un checklist, en orden' })
  @ApiResponse({ status: 404, description: 'No encontrado' })
  async getChecklist(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
  ) {
    await this.authorize(sessionId);
    return this.service.getChecklist(sessionId, id);
  }

  @Get('plans')
  @ApiOperation({
    summary: 'Planes que gestiona la app, con el avance del tramo actual',
    description:
      '`meta.activePlans` cuenta los planes que generan sus órdenes solos; no se listan.',
  })
  async listPlans(
    @Headers('authorization') sessionId: string,
    @Query(query()) { siteId }: ListPlansQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.service.listPlans(sessionId, siteId);
  }

  @Get('plans/:id')
  @ApiOperation({ summary: 'Plan con sus tramos y el avance de cada uno' })
  @ApiResponse({ status: 404, description: 'No encontrado' })
  async getPlan(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
  ) {
    await this.authorize(sessionId);
    return this.service.getPlan(sessionId, id);
  }

  @Get('plans/:id/targets')
  @ApiOperation({
    summary: 'Activos o espacios del plan con su estado en un tramo',
  })
  @ApiResponse({ status: 404, description: 'Plan o tramo no encontrado' })
  async getPlanTargets(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Query(query()) { period }: PlanTargetsQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.service.getPlanTargets(sessionId, id, period);
  }

  @Get('targets/:type/:id/history')
  @ApiOperation({ summary: 'Preventivos de un activo o espacio' })
  @ApiParam({ name: 'type', enum: ['asset', 'unit', 'common-area'] })
  @ApiResponse({ status: 404, description: 'No encontrado' })
  async getTargetHistory(
    @Headers('authorization') sessionId: string,
    @Param('type') type: string,
    @Param('id', PositiveIntPipe) id: number,
    @Query(query()) { limit }: TargetHistoryQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.service.getTargetHistory(sessionId, type, id, limit ?? 20);
  }

  private async authorize(sessionId: string): Promise<void> {
    if (!sessionId?.trim()) {
      throw new UnauthorizedException('Falta el token de sesión');
    }

    const role = await this.sessionRoleService.resolveRole(sessionId);
    if (!isMaintenanceSupervisorRole(role ?? undefined)) {
      throw new ForbiddenException(
        'El rol no tiene acceso a la planificación de preventivos',
      );
    }
  }
}
