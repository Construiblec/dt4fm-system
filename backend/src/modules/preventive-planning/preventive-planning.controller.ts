import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UseGuards,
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
import {
  CancelExecutionItemDto,
  CreateChecklistDto,
  CreateExecutionDto,
  CreateOneOffDto,
  CreatePlanDto,
  CreateSkipDto,
  UpdateChecklistDto,
  UpdatePlanDto,
} from './dto/planning-writes.dto';
import { PreventivePlanningEnabledGuard } from './guards/preventive-planning-enabled.guard';
import { PreventiveExecutionService } from './preventive-execution.service';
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
    private readonly executions: PreventiveExecutionService,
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

  @Post('checklists')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({ summary: 'Crea un checklist con sus actividades, en orden' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async createChecklist(
    @Headers('authorization') sessionId: string,
    @Body() dto: CreateChecklistDto,
  ) {
    await this.authorize(sessionId);
    return this.service.createChecklist(sessionId, dto);
  }

  @Put('checklists/:id')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Cambia el nombre o las actividades de un checklist',
    description:
      'Solo afecta a los preventivos que aún no pasan a aceptación: los demás guardan su copia.',
  })
  @ApiResponse({ status: 404, description: 'No encontrado' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async updateChecklist(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Body() dto: UpdateChecklistDto,
  ) {
    await this.authorize(sessionId);
    return this.service.updateChecklist(sessionId, id, dto);
  }

  @Post('plans')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Crea un plan con su lista de activos o espacios',
    description:
      'El plan queda inactivo y en `KeepManual`: openMAINT no crea sus órdenes.',
  })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async createPlan(
    @Headers('authorization') sessionId: string,
    @Body() dto: CreatePlanDto,
  ) {
    await this.authorize(sessionId);
    return this.service.createPlan(sessionId, dto);
  }

  @Put('plans/:id')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Cambia un plan',
    description:
      'Con preventivos creados no cambian la frecuencia ni el primer tramo, y la fecha de fin solo se alarga.',
  })
  @ApiResponse({ status: 404, description: 'No encontrado' })
  @ApiResponse({ status: 409, description: 'Cambio no permitido' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async updatePlan(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Body() dto: UpdatePlanDto,
  ) {
    await this.authorize(sessionId);
    return this.service.updatePlan(sessionId, id, dto);
  }

  @Post('plans/:id/executions')
  @HttpCode(202)
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Crear preventivos: uno por activo o espacio, en segundo plano',
    description:
      'Responde al guardar la ejecución; su avance se sigue en `GET /executions/:id`.',
  })
  @ApiResponse({ status: 202, description: 'Ejecución guardada' })
  @ApiResponse({
    status: 409,
    description: 'Plan no manual u otra ejecución en curso',
  })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async startExecution(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Body() dto: CreateExecutionDto,
  ) {
    const { username } = await this.authorize(sessionId);
    return this.executions.start(sessionId, id, dto, username);
  }

  @Get('plans/:id/executions')
  @ApiOperation({
    summary: 'Ejecuciones de un plan en un tramo; por defecto, el actual',
  })
  @ApiResponse({ status: 404, description: 'Plan o tramo no encontrado' })
  async listExecutions(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Query(query()) { period }: PlanTargetsQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.executions.listExecutions(sessionId, id, period);
  }

  @Get('executions/:id')
  @ApiOperation({ summary: 'Avance de una ejecución, elemento por elemento' })
  @ApiResponse({ status: 404, description: 'No encontrada' })
  async getExecution(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
  ) {
    await this.authorize(sessionId);
    return this.executions.getExecution(sessionId, id);
  }

  @Post('executions/:id/retry')
  @HttpCode(202)
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({ summary: 'Reintenta los elementos fallidos o interrumpidos' })
  @ApiResponse({ status: 409, description: 'En curso o nada que reintentar' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async retryExecution(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
  ) {
    await this.authorize(sessionId);
    return this.executions.retry(sessionId, id);
  }

  @Post('executions/:id/items/:itemId/cancel')
  @HttpCode(200)
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Cancela el preventivo de un elemento',
    description: 'Solo antes de que el técnico empiece (PM01 o PM02).',
  })
  @ApiResponse({ status: 409, description: 'El técnico ya empezó' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async cancelExecutionItem(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Param('itemId', PositiveIntPipe) itemId: number,
    @Body() dto: CancelExecutionItemDto,
  ) {
    await this.authorize(sessionId);
    return this.executions.cancelItem(sessionId, id, itemId, dto.reason);
  }

  @Post('one-offs')
  @HttpCode(202)
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Preventivo puntual: fuera de los planes, en segundo plano',
    description:
      'Crea un plan oculto de un solo tramo y sus preventivos; su avance se sigue en `GET /executions/:id`.',
  })
  @ApiResponse({ status: 202, description: 'Plan y ejecución guardados' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async createOneOff(
    @Headers('authorization') sessionId: string,
    @Body() dto: CreateOneOffDto,
  ) {
    const { username } = await this.authorize(sessionId);
    return this.executions.createOneOff(sessionId, dto, username);
  }

  @Get('one-offs')
  @ApiOperation({
    summary: 'Preventivos puntuales del edificio con algo pendiente o en curso',
  })
  async listOneOffs(
    @Headers('authorization') sessionId: string,
    @Query(query()) { siteId }: SiteQueryDto,
  ) {
    await this.authorize(sessionId);
    return this.service.listOneOffs(sessionId, siteId);
  }

  @Post('plans/:id/skips')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({
    summary: 'Marca activos o espacios de un tramo como no ejecutados',
    description: 'Sin crear preventivo; solo los pendientes o vencidos.',
  })
  @ApiResponse({ status: 201, description: 'Marcados' })
  @ApiResponse({
    status: 409,
    description: 'Ya realizados, en curso o marcados',
  })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async markNotExecuted(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Body() dto: CreateSkipDto,
  ) {
    const { username } = await this.authorize(sessionId);
    return this.service.markNotExecuted(sessionId, id, dto, username);
  }

  @Delete('plans/:id/skips/:skipId')
  @UseGuards(PreventivePlanningEnabledGuard)
  @ApiOperation({ summary: 'Deshace un «no ejecutado»' })
  @ApiResponse({ status: 404, description: 'No existe o ya se quitó' })
  @ApiResponse({ status: 503, description: 'Planificación apagada' })
  async undoNotExecuted(
    @Headers('authorization') sessionId: string,
    @Param('id', PositiveIntPipe) id: number,
    @Param('skipId', PositiveIntPipe) skipId: number,
  ) {
    const { username } = await this.authorize(sessionId);
    return this.service.undoNotExecuted(sessionId, id, skipId, username);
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

  private async authorize(sessionId: string): Promise<{ username: string }> {
    if (!sessionId?.trim()) {
      throw new UnauthorizedException('Falta el token de sesión');
    }

    const { role, username } =
      await this.sessionRoleService.resolveIdentity(sessionId);
    if (!isMaintenanceSupervisorRole(role ?? undefined)) {
      throw new ForbiddenException(
        'El rol no tiene acceso a la planificación de preventivos',
      );
    }
    return { username };
  }
}
