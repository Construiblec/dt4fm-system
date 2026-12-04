import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SessionRoleService } from '../../integrations/openmaint/session-role.service';
import {
  isCoordinatorRole,
  isSupervisorOrCoordinatorRole,
} from './constants/roles.constants';
import { isSupervisionPanelRole } from './constants/supervision.constants';
import {
  CleaningTasksService,
  isSupervisorRole,
} from './cleaning-tasks.service';
import { CancelTaskDto } from './dto/cancel-task.dto';
import { CompleteTaskDto } from './dto/complete-task.dto';
import { CreateCleaningTaskDto } from './dto/create-cleaning-task.dto';
import { CreateManualCleaningTaskDto } from './dto/create-manual-cleaning-task.dto';
import { SaveCleaningActivityDto } from './dto/save-cleaning-activity.dto';
import { GetAllCleaningTasksQueryDto } from './dto/get-all-cleaning-tasks-query.dto';
import { GetCleaningTasksQueryDto } from './dto/get-cleaning-tasks-query.dto';
import { GetCheckoutsQueryDto } from './dto/get-checkouts-query.dto';
import { PauseTaskDto } from './dto/pause-task.dto';
import { ReopenTaskDto } from './dto/reopen-task.dto';
import { UpdateCleaningTaskDto } from './dto/update-cleaning-task.dto';
import { UploadAttachmentDto } from './dto/upload-attachment.dto';

@ApiTags('Tareas de Limpieza')
@Controller('cleaning-tasks')
export class CleaningTasksController {
  constructor(
    private readonly cleaningTasksService: CleaningTasksService,
    private readonly sessionRoleService: SessionRoleService,
  ) {}

  // ─── Todas las tareas (supervisor) ─────────────────────────────────────────

  /**
   * GET /cleaning-tasks/all?phase=Completed&date=2026-04-16&employeeId=123&limit=50&offset=0&sort=newest
   * Devuelve todas las tareas de limpieza. Solo accesible por supervisión
   * (SuperUser / SupervisorLimpieza / AsistenteSL) y coordinación
   * (SuperUser / Coordinador). `sort=newest` pone primero las recién creadas.
   */
  @Get('all')
  @ApiOperation({
    summary:
      'Obtener todas las tareas de limpieza (Supervisión y Coordinación)',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Listado completo de tareas.' })
  @ApiResponse({ status: 403, description: 'Acceso no autorizado por rol.' })
  async getAllTasks(
    @Query(new ValidationPipe({ transform: true }))
    query: GetAllCleaningTasksQueryDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireSupervisorOrCoordinatorRole(sessionToken);

    return this.cleaningTasksService.getAllTasks(sessionToken, {
      limit: query.limit,
      offset: query.offset,
      phase: query.phase,
      date: query.date,
      endedFrom: query.endedFrom,
      endedTo: query.endedTo,
      employeeId: query.employeeId,
      sort: query.sort,
    });
  }

  // ─── Tareas del empleado autenticado (sesión del usuario) ────────────────

  /**
   * GET /cleaning-tasks/mine?limit=50&offset=0
   * Devuelve las tareas asignadas al empleado de limpieza autenticado.
   */
  @Get('mine')
  @ApiOperation({
    summary: 'Obtener tareas asignadas al empleado de limpieza autenticado',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Listado de tareas del empleado.' })
  @ApiResponse({ status: 400, description: 'Cabeceras incorrectas o vacías.' })
  async getMyTasks(
    @Query(new ValidationPipe({ transform: true }))
    query: GetCleaningTasksQueryDto,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    return this.cleaningTasksService.getMyTasks(
      employeeId,
      sessionToken,
      query.limit,
      query.offset,
      query.sort,
    );
  }

  // ─── Hostaway checkouts (lectura) ─────────────────────────────────────────

  @Get('checkouts')
  @ApiOperation({
    summary: 'Obtener checkouts leídos desde Hostaway (un día o un rango)',
  })
  @ApiQuery({
    name: 'date',
    required: false,
    description: 'Consultar un único día (YYYY-MM-DD). Por defecto, hoy.',
    type: 'string',
  })
  @ApiQuery({
    name: 'dateFrom',
    required: false,
    description: 'Inicio del rango (YYYY-MM-DD)',
    type: 'string',
  })
  @ApiQuery({
    name: 'dateTo',
    required: false,
    description: 'Fin del rango, inclusive (YYYY-MM-DD)',
    type: 'string',
  })
  @ApiResponse({
    status: 200,
    description: 'Listado de checkouts del día o rango especificado.',
  })
  @ApiResponse({
    status: 400,
    description: 'Formato de fecha inválido o rango fuera de límites.',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async getCheckouts(
    @Query(new ValidationPipe({ transform: true, whitelist: true }))
    query: GetCheckoutsQueryDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    await this.requireCoordinator(sessionToken);
    return this.cleaningTasksService.getCheckouts(query, sessionToken);
  }

  /**
   * GET /cleaning-tasks/checkouts/preview?dateFrom=...&dateTo=...
   * Los checkouts de Hostaway del rango, cada uno con el estado de su limpieza
   * (por crear, ya creada, checkout cambiado, ya no está en Hostaway).
   */
  @Get('checkouts/preview')
  @ApiOperation({
    summary:
      'Vista previa de sincronización: checkouts de Hostaway cruzados con las limpiezas (Coordinación)',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Checkouts con el estado de su limpieza.',
  })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async previewCheckouts(
    @Query(new ValidationPipe({ transform: true, whitelist: true }))
    query: GetCheckoutsQueryDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.previewCheckouts(query, sessionToken);
  }

  // ─── Sincronización Hostaway → OpenMAINT ──────────────────────────────────

  /**
   * POST /cleaning-tasks/sync/today
   * Sincroniza los checkouts del día actual.
   */
  @Post('sync/today')
  @ApiOperation({
    summary:
      'Sincronizar checkouts del día actual desde Hostaway hacia OpenMAINT',
  })
  @ApiResponse({
    status: 201,
    description: 'Sincronización finalizada correctamente.',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async syncToday(@Headers('x-session-token') sessionToken: string) {
    await this.requireCoordinator(sessionToken);
    const today = new Date().toISOString().split('T')[0];
    return this.cleaningTasksService.syncFromHostaway(today, today);
  }

  /**
   * POST /cleaning-tasks/sync
   * Body: { dateFrom?: string, dateTo?: string }
   */
  @Post('sync')
  @ApiOperation({
    summary:
      'Sincronizar checkouts de un rango de fechas desde Hostaway hacia OpenMAINT',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        dateFrom: {
          type: 'string',
          description: 'Fecha de inicio (YYYY-MM-DD)',
          example: '2026-06-01',
        },
        dateTo: {
          type: 'string',
          description: 'Fecha de fin (YYYY-MM-DD)',
          example: '2026-06-03',
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Sincronización de rango finalizada correctamente.',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async sync(
    @Body() body: { dateFrom?: string; dateTo?: string },
    @Headers('x-session-token') sessionToken: string,
  ) {
    await this.requireCoordinator(sessionToken);
    const today = new Date().toISOString().split('T')[0];
    const dateFrom = body.dateFrom ?? today;
    const dateTo = body.dateTo ?? today;
    return this.cleaningTasksService.syncFromHostaway(dateFrom, dateTo);
  }

  // ─── Tareas de limpieza (CRUD — sistema) ──────────────────────────────────

  @Get()
  @ApiOperation({
    summary: 'Listar tareas de limpieza en OpenMAINT para una fecha específica',
  })
  @ApiQuery({
    name: 'date',
    required: false,
    description: 'Filtrar por fecha (YYYY-MM-DD)',
    type: 'string',
  })
  @ApiResponse({ status: 200, description: 'Listado de tareas en OpenMAINT.' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async getCleaningTasks(
    @Headers('x-session-token') sessionToken: string,
    @Query('date') date?: string,
  ) {
    await this.requireCoordinator(sessionToken);
    return this.cleaningTasksService.getCleaningTasks(date, sessionToken);
  }

  @Post()
  @ApiOperation({ summary: 'Crear una nueva tarea de limpieza manualmente' })
  @ApiResponse({ status: 201, description: 'Tarea creada con éxito.' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async createCleaningTask(
    @Body(new ValidationPipe({ transform: true })) dto: CreateCleaningTaskDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    await this.requireCoordinator(sessionToken);
    return this.cleaningTasksService.createCleaningTask(dto);
  }

  @Post('generate')
  @ApiOperation({
    summary: 'Generar múltiples tareas de limpieza a partir de checkouts',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        checkouts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              hostawayReservationId: { type: 'string', example: '12345' },
              listingName: { type: 'string', example: 'Suite Azul' },
              listingId: { type: 'string', example: '999' },
              checkoutDate: { type: 'string', example: '2026-06-03' },
              checkoutTime: { type: 'string', example: '11:00' },
              guestName: { type: 'string', example: 'Jane Doe' },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Tareas generadas correctamente.' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 401, description: 'Sin sesión.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async generateTasks(
    @Body() body: { checkouts: CreateCleaningTaskDto[] },
    @Headers('x-session-token') sessionToken: string,
  ) {
    await this.requireCoordinator(sessionToken);
    return this.cleaningTasksService.generateTasksFromCheckouts(body.checkouts);
  }

  /**
   * POST /cleaning-tasks/manual
   * Crea una limpieza a mano (`Source: Manual`). Obligatorios: descripción y
   * horario. Sin empleado queda en Pendientes.
   */
  @Post('manual')
  @ApiOperation({ summary: 'Crear una limpieza manual (Coordinación)' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Limpieza creada.' })
  @ApiResponse({ status: 400, description: 'Datos inválidos.' })
  @ApiResponse({ status: 403, description: 'El rol no es de coordinación.' })
  async createManualCleaningTask(
    @Body(new ValidationPipe({ transform: true }))
    dto: CreateManualCleaningTaskDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.createManualCleaningTask(dto);
  }

  /**
   * PUT /cleaning-tasks/:id
   * Supervisión edita todo; el coordinador solo lo que no empezó y nunca la
   * fase ni los tiempos de ejecución.
   */
  @Put(':id')
  @ApiOperation({
    summary: 'Actualizar campos de una tarea de limpieza por ID',
  })
  @ApiParam({
    name: 'id',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión (supervisión o coordinación)',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Tarea actualizada correctamente.' })
  @ApiResponse({
    status: 403,
    description: 'Rol sin acceso o limpieza ya iniciada.',
  })
  async updateCleaningTask(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ValidationPipe({ transform: true })) dto: UpdateCleaningTaskDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    const role = await this.requireSupervisorOrCoordinatorRole(sessionToken);
    return this.cleaningTasksService.updateCleaningTask(id, dto, role);
  }

  // ─── Coordinación: empleados y checklists ─────────────────────────────────

  @Get('employees')
  @ApiOperation({
    summary:
      'Empleados de limpieza que se pueden asignar, sin proveedores (Coordinación)',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  async listCleaningEmployees(
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    // SupervisorLimpieza también: elige al Corrector de una supervisión.
    const role = await this.sessionRoleService.resolveRole(sessionToken);
    if (
      !isCoordinatorRole(role ?? undefined) &&
      !isSupervisionPanelRole(role)
    ) {
      throw new ForbiddenException(
        'El rol no tiene acceso a la lista de empleados de limpieza',
      );
    }
    return this.cleaningTasksService.listCleaningEmployees(sessionToken);
  }

  @Get('checklists')
  @ApiOperation({ summary: 'Listar los checklists (Coordinación)' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del coordinador',
    required: true,
  })
  async listChecklists(@Headers('x-session-token') sessionToken: string) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.listChecklists();
  }

  @Get('checklists/:id')
  @ApiOperation({ summary: 'Ficha de un checklist (Coordinación)' })
  @ApiParam({ name: 'id', type: 'integer' })
  @ApiHeader({ name: 'x-session-token', required: true })
  async getChecklist(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.getChecklist(id);
  }

  @Get('checklists/:id/template')
  @ApiOperation({
    summary: 'Descargar el archivo CSV de la plantilla (Coordinación)',
  })
  @ApiParam({ name: 'id', type: 'integer' })
  @ApiHeader({ name: 'x-session-token', required: true })
  async downloadChecklistTemplate(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-session-token') sessionToken: string,
    @Res() res: Response,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    const file = await this.cleaningTasksService.getChecklistTemplateFile(id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/"/g, '')}"`,
    );
    res.send(file.data);
  }

  @Post('checklists')
  @UseInterceptors(FileInterceptor('plantilla'))
  @ApiOperation({ summary: 'Crear un checklist (Coordinación)' })
  @ApiConsumes('multipart/form-data')
  @ApiHeader({ name: 'x-session-token', required: true })
  @ApiResponse({ status: 201, description: 'Checklist creado.' })
  async createChecklist(
    @Body(new ValidationPipe({ transform: true })) dto: SaveCleaningActivityDto,
    @UploadedFile()
    file:
      | { buffer: Buffer; originalname: string; mimetype: string }
      | undefined,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.saveChecklist(null, dto, file);
  }

  @Put('checklists/:id')
  @UseInterceptors(FileInterceptor('plantilla'))
  @ApiOperation({ summary: 'Editar un checklist (Coordinación)' })
  @ApiConsumes('multipart/form-data')
  @ApiParam({ name: 'id', type: 'integer' })
  @ApiHeader({ name: 'x-session-token', required: true })
  async updateChecklist(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ValidationPipe({ transform: true })) dto: SaveCleaningActivityDto,
    @UploadedFile()
    file:
      | { buffer: Buffer; originalname: string; mimetype: string }
      | undefined,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
    return this.cleaningTasksService.saveChecklist(id, dto, file);
  }

  // ─── Detalle y transiciones de tarea (sesión del usuario) ─────────────────
  // IMPORTANTE: estas rutas deben estar después de las estáticas para evitar
  // que ":taskId" capture "mine", "checkouts", etc.

  /**
   * GET /cleaning-tasks/:taskId
   * Detalle completo de una tarea con attachments y flags de acción.
   * - Empleado: requiere x-cleaning-employee-id y valida que la tarea le pertenezca.
   * - SuperUser/SupervisorLimpieza: no requiere x-cleaning-employee-id, omite validación de ownership.
   */
  @Get(':taskId')
  @ApiOperation({
    summary: 'Obtener detalle completo de una tarea de limpieza por ID',
  })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del usuario',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID del empleado (requerido para empleados)',
    required: false,
  })
  @ApiResponse({
    status: 200,
    description: 'Detalle de la tarea de limpieza con sus adjuntos y permisos.',
  })
  @ApiResponse({
    status: 403,
    description: 'La tarea no pertenece al empleado o no tiene privilegios.',
  })
  async getTaskDetail(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string | undefined,
  ) {
    this.requireSessionToken(sessionToken);

    const role = await this.sessionRoleService.resolveRole(sessionToken);
    const isSupervisor = isSupervisorOrCoordinatorRole(role ?? undefined);

    if (isSupervisor) {
      return this.cleaningTasksService.getTaskDetailAsSupervisor(
        taskId,
        sessionToken,
      );
    }

    const employeeId = this.parseEmployeeId(cleaningEmployeeId);
    return this.cleaningTasksService.getTaskDetail(
      taskId,
      employeeId,
      sessionToken,
    );
  }

  /**
   * PATCH /cleaning-tasks/:taskId/start
   * Transición Assigned → InExecution. Registra ActualStartTime.
   */
  @Patch(':taskId/start')
  @ApiOperation({
    summary:
      'Iniciar la ejecución de una tarea de limpieza (Assigned → InExecution)',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Tarea iniciada con éxito.' })
  async startTask(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    return this.cleaningTasksService.startTask(
      taskId,
      employeeId,
      sessionToken,
    );
  }

  /**
   * PATCH /cleaning-tasks/:taskId/pause
   * Pausa una tarea en curso (InExecution → Assigned). Guarda el motivo en
   * TeamObservations tras la marca "[Pausado: 2026-08-19 | 10:20]" y reemplaza
   * ExecutionTime con el
   * tiempo trabajado hasta la pausa, para que al reanudar el cronómetro continúe
   * desde ahí. Se reanuda con el mismo endpoint de inicio (/start).
   */
  @Patch(':taskId/pause')
  @ApiOperation({
    summary:
      'Pausar una tarea de limpieza en curso (InExecution → Assigned, [Pausado])',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Tarea pausada. El tiempo trabajado queda guardado.',
  })
  @ApiResponse({
    status: 400,
    description: 'La tarea no está en ejecución o falta el motivo de la pausa.',
  })
  async pauseTask(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body(new ValidationPipe({ transform: true })) dto: PauseTaskDto,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    return this.cleaningTasksService.pauseTask(
      taskId,
      employeeId,
      dto,
      sessionToken,
    );
  }

  /**
   * PATCH /cleaning-tasks/:taskId/complete
   * Transición InExecution → Completed. Registra ActualEndTime y observaciones.
   */
  @Patch(':taskId/complete')
  @ApiOperation({
    summary:
      'Marcar una tarea de limpieza como completada (InExecution → Completed)',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Tarea completada exitosamente.' })
  async completeTask(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body(new ValidationPipe({ transform: true })) dto: CompleteTaskDto,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    return this.cleaningTasksService.completeTask(
      taskId,
      employeeId,
      dto,
      sessionToken,
    );
  }

  /**
   * PATCH /cleaning-tasks/:taskId/reopen
   * Reabre una tarea (Completed o Reviewed) cambiándola a Assigned.
   * El empleado debe volver a iniciarla manualmente. Los tiempos originales
   * se conservan hasta ese momento. Solo SuperUser/SupervisorLimpieza.
   * Body: { observations?: string }
   */
  @Patch(':taskId/reopen')
  @ApiOperation({
    summary: 'Reabrir una tarea de limpieza (Completed/Reviewed → Assigned)',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del supervisor',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Tarea reabierta y asignada nuevamente al empleado.',
  })
  async reopenTask(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body(new ValidationPipe({ transform: true })) dto: ReopenTaskDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    const role = await this.requireSupervisorRole(sessionToken);
    return this.cleaningTasksService.reopenTask(
      taskId,
      role,
      dto,
      sessionToken,
    );
  }

  /**
   * PATCH /cleaning-tasks/:taskId/cancel
   * Cancela una tarea en estado Assigned o InExecution.
   * Solo para SuperUser/SupervisorLimpieza.
   */
  @Patch(':taskId/cancel')
  @ApiOperation({
    summary: 'Cancelar una tarea de limpieza en curso o asignada',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del supervisor',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Tarea cancelada exitosamente.' })
  async cancelTask(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body(new ValidationPipe({ transform: true })) dto: CancelTaskDto,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    const role = await this.requireSupervisorOrCoordinatorRole(sessionToken);

    return this.cleaningTasksService.cancelTask(
      taskId,
      role,
      dto,
      sessionToken,
    );
  }

  /**
   * GET /cleaning-tasks/:taskId/attachments?category=Photo
   * Lista los attachments de una tarea.
   * - Empleado: requiere x-cleaning-employee-id y valida ownership.
   * - SuperUser/SupervisorLimpieza: no requiere x-cleaning-employee-id, acceso directo.
   */
  @Get(':taskId/attachments')
  @ApiOperation({
    summary: 'Obtener el listado de archivos adjuntos de una tarea',
  })
  @ApiParam({ name: 'taskId', description: 'ID de la tarea', type: 'integer' })
  @ApiQuery({
    name: 'category',
    required: false,
    description: 'Filtrar por categoría de adjunto',
    enum: ['Document', 'Image', 'Photo', 'Signature'],
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza (si aplica)',
    required: false,
  })
  @ApiResponse({ status: 200, description: 'Lista de adjuntos obtenida.' })
  async getAttachments(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Query('category') category?: string,
    @Headers('x-session-token') sessionToken?: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId?: string,
  ) {
    this.requireSessionToken(sessionToken);

    const role = await this.sessionRoleService.resolveRole(sessionToken!);
    const isSupervisor = isSupervisorRole(role ?? undefined);

    if (isSupervisor) {
      return this.cleaningTasksService.getAttachmentsAsSupervisor(
        taskId,
        sessionToken!,
        category,
      );
    }

    const employeeId = this.parseEmployeeId(cleaningEmployeeId);
    return this.cleaningTasksService.getAttachments(
      taskId,
      employeeId,
      sessionToken!,
      category,
    );
  }

  /**
   * GET /cleaning-tasks/:taskId/attachments/:attachmentId/download?token=SESSION_TOKEN
   * Descarga/proxea el binario de un attachment desde OpenMAINT.
   * Acepta el token como query param para poder usarse en <img src>.
   */
  @Get(':taskId/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Descargar el archivo binario de un adjunto' })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiParam({
    name: 'attachmentId',
    description: 'ID del archivo adjunto en OpenMAINT',
    type: 'string',
  })
  @ApiQuery({
    name: 'token',
    required: false,
    description: 'Token de sesión enviado por query param (para tags img)',
    type: 'string',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión alternativo enviado por cabecera',
    required: false,
  })
  @ApiResponse({
    status: 200,
    description: 'Flujo del archivo binario retornado.',
  })
  @ApiResponse({ status: 401, description: 'Token de sesión no proveído.' })
  async downloadAttachment(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('attachmentId') attachmentId: string,
    @Query('token') tokenFromQuery: string | undefined,
    @Headers('x-session-token') tokenFromHeader: string | undefined,
    @Res() res: Response,
  ) {
    const sessionToken = tokenFromHeader ?? tokenFromQuery;
    if (!sessionToken) {
      throw new UnauthorizedException('Session token is required');
    }

    // Supervisión y coordinación no abren adjuntos de limpiezas de prueba.
    const role = await this.sessionRoleService.resolveRole(sessionToken);
    if (isSupervisorOrCoordinatorRole(role ?? undefined)) {
      await this.cleaningTasksService.assertTaskVisible(taskId, sessionToken);
    }

    return this.cleaningTasksService.streamAttachment(
      taskId,
      attachmentId,
      sessionToken,
      res,
    );
  }

  /**
   * POST /cleaning-tasks/:taskId/attachments
   * Sube una fotografía. Content-Type: multipart/form-data.
   * Campo "file": binario. Campo "category": Photo | Image (opcional).
   */
  @Post(':taskId/attachments')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({
    summary: 'Subir un archivo adjunto (ej. fotografía) a la tarea',
  })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del usuario',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID del empleado de limpieza',
    required: true,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Archivo y detalles de categoría',
    schema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['Document', 'Image', 'Photo', 'Signature'],
          default: 'Photo',
        },
        description: {
          type: 'string',
          description: 'Descripción corta del adjunto',
        },
        file: {
          type: 'string',
          format: 'binary',
          description: 'Archivo binario a subir',
        },
      },
      required: ['file'],
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Archivo subido y asociado correctamente',
  })
  @ApiResponse({
    status: 400,
    description: 'Entrada inválida o cabeceras faltantes',
  })
  async uploadAttachment(
    @Param('taskId', ParseIntPipe) taskId: number,
    @UploadedFile()
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
    @Body(new ValidationPipe({ transform: true })) dto: UploadAttachmentDto,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    if (!file) {
      throw new BadRequestException('File is required');
    }

    return this.cleaningTasksService.uploadAttachment(
      taskId,
      employeeId,
      file,
      dto,
      sessionToken,
    );
  }

  /**
   * DELETE /cleaning-tasks/:taskId/attachments/:attachmentId
   * Borra una foto de evidencia de la tarea.
   */
  @Delete(':taskId/attachments/:attachmentId')
  @ApiOperation({ summary: 'Borrar un archivo adjunto de la tarea' })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiParam({
    name: 'attachmentId',
    description: 'ID del archivo adjunto en OpenMAINT',
    type: 'string',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión',
    required: true,
  })
  @ApiHeader({
    name: 'x-cleaning-employee-id',
    description: 'ID de empleado de limpieza',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Adjunto borrado correctamente.' })
  @ApiResponse({
    status: 400,
    description: 'La fase de la tarea no permite borrar adjuntos.',
  })
  async deleteAttachment(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('attachmentId') attachmentId: string,
    @Headers('x-session-token') sessionToken: string,
    @Headers('x-cleaning-employee-id') cleaningEmployeeId: string,
  ) {
    this.requireSessionToken(sessionToken);
    const employeeId = this.parseEmployeeId(cleaningEmployeeId);

    return this.cleaningTasksService.deleteAttachment(
      taskId,
      employeeId,
      attachmentId,
      sessionToken,
    );
  }

  /**
   * POST /cleaning-tasks/:taskId/supervision-evidence
   * Sube una foto de evidencia de supervisión: las novedades que el supervisor
   * encuentra al revisar. Solo con la tarea Completed o Reviewed.
   * Content-Type: multipart/form-data, campo "file". Solo SuperUser,
   * SupervisorLimpieza y AsistenteSL.
   */
  @Post(':taskId/supervision-evidence')
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({
    summary: 'Subir una foto de evidencia de supervisión a la tarea',
  })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del supervisor',
    required: true,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Fotografía de la novedad encontrada',
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Imagen JPG, PNG o HEIC de hasta 10MB',
        },
      },
      required: ['file'],
    },
  })
  @ApiResponse({ status: 201, description: 'Evidencia subida correctamente' })
  @ApiResponse({
    status: 400,
    description: 'Archivo inválido, tope alcanzado o fase no permitida',
  })
  @ApiResponse({ status: 403, description: 'El rol no es de supervisión' })
  async uploadSupervisionEvidence(
    @Param('taskId', ParseIntPipe) taskId: number,
    @UploadedFile()
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireSupervisorRole(sessionToken);

    if (!file) {
      throw new BadRequestException('File is required');
    }

    return this.cleaningTasksService.uploadSupervisionEvidence(
      taskId,
      file,
      sessionToken,
    );
  }

  /**
   * DELETE /cleaning-tasks/:taskId/supervision-evidence/:attachmentId
   * Borra una foto de evidencia de supervisión. Las fotos del operario no se
   * pueden borrar por aquí.
   */
  @Delete(':taskId/supervision-evidence/:attachmentId')
  @ApiOperation({ summary: 'Borrar una foto de evidencia de supervisión' })
  @ApiParam({
    name: 'taskId',
    description: 'ID de la tarea de limpieza',
    type: 'integer',
  })
  @ApiParam({
    name: 'attachmentId',
    description: 'ID del archivo adjunto en OpenMAINT',
    type: 'string',
  })
  @ApiHeader({
    name: 'x-session-token',
    description: 'Token de sesión del supervisor',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Evidencia borrada correctamente.' })
  @ApiResponse({
    status: 403,
    description: 'El rol no es de supervisión o el adjunto es del operario.',
  })
  async deleteSupervisionEvidence(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('attachmentId') attachmentId: string,
    @Headers('x-session-token') sessionToken: string,
  ) {
    this.requireSessionToken(sessionToken);
    await this.requireSupervisorRole(sessionToken);

    return this.cleaningTasksService.deleteSupervisionEvidence(
      taskId,
      attachmentId,
      sessionToken,
    );
  }

  // ─── Helpers privados ─────────────────────────────────────────────────────

  /** Sincronizar y crear desde reservas es de coordinación: antes no exigía sesión. */
  private async requireCoordinator(sessionToken: string): Promise<void> {
    this.requireSessionToken(sessionToken);
    await this.requireCoordinatorRole(sessionToken);
  }

  private requireSessionToken(token: string | undefined): void {
    if (!token) {
      throw new UnauthorizedException('Session token is required');
    }
  }

  /**
   * El rol ya no llega en `x-role` (BP-003): se resuelve contra la sesión
   * real de openMAINT, así que forjar la cabecera no sirve de nada. Devuelve
   * el rol para que quien llama pueda seguir pasándolo al service tal como
   * antes.
   */
  private async requireSupervisorRole(sessionToken: string): Promise<string> {
    const role = await this.sessionRoleService.resolveRole(sessionToken);

    if (!isSupervisorRole(role ?? undefined)) {
      throw new ForbiddenException(
        'El rol no tiene acceso a esta acción de supervisión',
      );
    }

    return role as string;
  }

  private async requireCoordinatorRole(sessionToken: string): Promise<string> {
    const role = await this.sessionRoleService.resolveRole(sessionToken);

    if (!isCoordinatorRole(role ?? undefined)) {
      throw new ForbiddenException(
        'El rol no tiene acceso a las acciones de coordinación',
      );
    }

    return role as string;
  }

  private async requireSupervisorOrCoordinatorRole(
    sessionToken: string,
  ): Promise<string> {
    const role = await this.sessionRoleService.resolveRole(sessionToken);

    if (!isSupervisorOrCoordinatorRole(role ?? undefined)) {
      throw new ForbiddenException(
        'El rol no tiene acceso a esta acción de limpiezas',
      );
    }

    return role as string;
  }

  private parseEmployeeId(value: string | undefined): number {
    if (!value) {
      throw new BadRequestException('Cleaning employee ID is required');
    }
    const id = parseInt(value, 10);
    if (isNaN(id)) {
      throw new BadRequestException('Invalid cleaning employee ID');
    }
    return id;
  }
}
