import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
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
import type { Response } from 'express';
import { SessionRoleService } from '../../integrations/openmaint/session-role.service';
import { CompletePreventiveMaintenanceDto } from './dto/complete-preventive-maintenance.dto';
import { GetHistoryQueryDto } from './dto/get-history-query.dto';
import { GetMyPreventiveMaintenancesQueryDto } from './dto/get-my-preventive-maintenances-query.dto';
import { OpenCorrectiveDto } from './dto/open-corrective.dto';
import { SaveChecklistDto } from './dto/save-checklist.dto';
import { SuspendPreventiveMaintenanceDto } from './dto/suspend-preventive-maintenance.dto';
import type { UploadedFile as UploadedFileType } from './preventive-maintenance.openmaint.service';
import { PreventiveCorrectiveService } from './preventive-corrective.service';
import { PreventiveMaintenanceService } from './preventive-maintenance.service';

/** Solo documentos: la evidencia fotográfica va por el cierre, no por aquí. */
const ALLOWED_DOCUMENT_MIMETYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024;

@ApiTags('Mantenimiento preventivo')
@Controller('preventive-maintenance')
export class PreventiveMaintenanceController {
  constructor(
    private readonly preventiveMaintenanceService: PreventiveMaintenanceService,
    private readonly correctives: PreventiveCorrectiveService,
    private readonly sessionRole: SessionRoleService,
  ) {}

  @Get('my')
  @ApiOperation({
    summary: 'Obtener los mantenimientos preventivos asignados al empleado',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiHeader({
    name: 'x-employee-id',
    description: 'ID del empleado asignado (Assignee)',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de mantenimientos preventivos obtenida con éxito',
  })
  @ApiResponse({
    status: 400,
    description: 'Parámetros de cabecera faltantes o inválidos',
  })
  @ApiResponse({ status: 502, description: 'OpenMAINT no respondió' })
  async getMyPreventiveMaintenances(
    @Headers('authorization') sessionId: string,
    @Headers('x-employee-id') employeeIdHeader: string,
    @Query() query: GetMyPreventiveMaintenancesQueryDto,
  ) {
    return this.preventiveMaintenanceService.getMyPreventiveMaintenances(
      this.requireSessionId(sessionId),
      this.parseEmployeeId(employeeIdHeader),
      query,
    );
  }

  // Antes de `:id`: Nest resuelve por orden de declaración y `ParseIntPipe`
  // rechazaría la ruta literal con un 400 confuso.
  @Get('suspension-reasons')
  @ApiOperation({
    summary: 'Obtener los motivos de suspensión disponibles',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Motivos obtenidos con éxito' })
  @ApiResponse({ status: 502, description: 'OpenMAINT no respondió' })
  async getSuspensionReasons(@Headers('authorization') sessionId: string) {
    return this.preventiveMaintenanceService.getSuspensionReasons(
      this.requireSessionId(sessionId),
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtener el detalle de un mantenimiento preventivo por ID',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Detalle obtenido con éxito' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante',
  })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  async getPreventiveMaintenanceDetail(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.getPreventiveMaintenanceDetail(
      this.requireSessionId(sessionId),
      id,
    );
  }

  @Get(':id/history')
  @ApiOperation({
    summary: 'Obtener los mantenimientos anteriores del mismo equipo',
    description:
      'Devuelve los preventivos ya completados sobre el equipo del ' +
      'mantenimiento indicado, excluyéndolo a él. Si el mantenimiento no ' +
      'tiene equipo asociado devuelve una lista vacía.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Historial obtenido con éxito' })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  @ApiResponse({ status: 502, description: 'OpenMAINT no respondió' })
  async getEquipmentHistory(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @Query() query: GetHistoryQueryDto,
  ) {
    return this.preventiveMaintenanceService.getEquipmentHistory(
      this.requireSessionId(sessionId),
      id,
      query,
    );
  }

  @Get(':id/attachments')
  @ApiOperation({
    summary: 'Listar los archivos adjuntos de un mantenimiento preventivo',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Adjuntos obtenidos con éxito' })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  async getAttachments(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.getAttachments(
      this.requireSessionId(sessionId),
      id,
    );
  }

  @Get(':id/documents')
  @ApiOperation({
    summary: 'Listar la documentación del equipo (manuales y fichas técnicas)',
    description:
      'Son los archivos colgados del manual de mantenimiento al que apunta ' +
      'el plan preventivo. Si el mantenimiento no tiene plan o el plan no ' +
      'tiene manual, devuelve una lista vacía.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Documentos obtenidos con éxito' })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  async getEquipmentDocuments(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.getEquipmentDocuments(
      this.requireSessionId(sessionId),
      id,
    );
  }

  @Post(':id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOCUMENT_SIZE_BYTES },
      fileFilter: (_req, file, callback) => {
        const isDocument = ALLOWED_DOCUMENT_MIMETYPES.includes(file.mimetype);

        callback(
          isDocument
            ? null
            : new BadRequestException(
                'Solo se permiten documentos (PDF, Word o Excel)',
              ),
          isDocument,
        );
      },
    }),
  )
  @ApiOperation({
    summary: 'Adjuntar un documento al mantenimiento preventivo',
    description:
      'Sube el archivo a la tarjeta del mantenimiento. Responde con la lista ' +
      'de adjuntos ya actualizada.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Documento a adjuntar (PDF, Word o Excel, máximo 10 MB)',
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Documento adjuntado' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera faltante o tipo de archivo no permitido',
  })
  @ApiResponse({
    status: 409,
    description: 'El mantenimiento ya está completado',
  })
  async uploadDocument(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @UploadedFile() file?: UploadedFileType,
  ) {
    if (!file) {
      throw new BadRequestException('Se requiere un archivo');
    }

    return this.preventiveMaintenanceService.uploadDocument(
      this.requireSessionId(sessionId),
      id,
      file,
    );
  }

  @Delete(':id/attachments/:attachmentId')
  @ApiOperation({
    summary: 'Eliminar un documento adjunto del mantenimiento',
    description:
      'Solo mientras el mantenimiento siga abierto. El informe que genera ' +
      'OpenMAINT al cerrarlo no se puede eliminar.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiParam({ name: 'attachmentId', description: 'ID del adjunto' })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Documento eliminado' })
  @ApiResponse({ status: 404, description: 'Adjunto no encontrado' })
  @ApiResponse({
    status: 409,
    description: 'El mantenimiento está completado o es el informe generado',
  })
  async deleteDocument(
    @Param('id', ParseIntPipe) id: number,
    @Param('attachmentId') attachmentId: string,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.deleteDocument(
      this.requireSessionId(sessionId),
      id,
      attachmentId,
    );
  }

  @Get(':id/documents/:attachmentId/download')
  @ApiOperation({
    summary: 'Descargar un documento del manual del equipo',
    description:
      'Acepta el token de sesión por cabecera o por query, para poder usar ' +
      'la URL directamente en un `<a href>`.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiParam({ name: 'attachmentId', description: 'ID del adjunto del manual' })
  @ApiQuery({
    name: 'token',
    description: 'Token de sesión, alternativa a la cabecera `authorization`',
    required: false,
  })
  @ApiResponse({ status: 200, description: 'Binario del archivo' })
  @ApiResponse({ status: 401, description: 'Token de sesión no proveído' })
  @ApiResponse({ status: 404, description: 'Documento no encontrado' })
  async downloadDocument(
    @Param('id', ParseIntPipe) id: number,
    @Param('attachmentId') attachmentId: string,
    @Headers('authorization') sessionIdFromHeader: string,
    @Query('token') tokenFromQuery: string | undefined,
    @Res() res: Response,
  ) {
    const sessionId = sessionIdFromHeader || tokenFromQuery;

    if (!sessionId) {
      throw new UnauthorizedException('Session token is required');
    }

    return this.preventiveMaintenanceService.streamDocument(
      sessionId,
      id,
      attachmentId,
      res,
    );
  }

  @Get(':id/attachments/:attachmentId/download')
  @ApiOperation({
    summary: 'Descargar el binario de un adjunto',
    description:
      'Acepta el token de sesión por cabecera o por query. Lo segundo es lo ' +
      'que permite usar la URL directamente en un `<a href>` o un `<img src>`.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiParam({ name: 'attachmentId', description: 'ID del adjunto' })
  @ApiQuery({
    name: 'token',
    description: 'Token de sesión, alternativa a la cabecera `authorization`',
    required: false,
  })
  @ApiResponse({ status: 200, description: 'Binario del archivo' })
  @ApiResponse({ status: 401, description: 'Token de sesión no proveído' })
  @ApiResponse({ status: 404, description: 'Adjunto no encontrado' })
  async downloadAttachment(
    @Param('id', ParseIntPipe) id: number,
    @Param('attachmentId') attachmentId: string,
    @Headers('authorization') sessionIdFromHeader: string,
    @Query('token') tokenFromQuery: string | undefined,
    @Res() res: Response,
  ) {
    const sessionId = sessionIdFromHeader || tokenFromQuery;

    if (!sessionId) {
      throw new UnauthorizedException('Session token is required');
    }

    return this.preventiveMaintenanceService.streamAttachment(
      sessionId,
      id,
      attachmentId,
      res,
    );
  }

  @Post(':id/open')
  @ApiOperation({
    summary: 'Abrir el mantenimiento sin iniciarlo',
    description:
      'Devuelve el detalle sin avanzar el flujo: uno en Aceptación sigue ' +
      'ahí hasta que se llame a /start. Si está en Ejecución devuelve a ' +
      'pendientes las actividades que se marcaron N.D. al suspender, por eso ' +
      'es POST y no GET.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Detalle obtenido con éxito' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante',
  })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  async openMaintenance(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.openMaintenance(
      this.requireSessionId(sessionId),
      id,
    );
  }

  @Post(':id/start')
  @ApiOperation({
    summary: 'Iniciar la ejecución del mantenimiento',
    description:
      'Si el mantenimiento está en Aceptación lo avanza a Ejecución en ' +
      'OpenMAINT y sella la hora real de inicio. Es idempotente: si ya está ' +
      'en ejecución o cerrado, solo devuelve el detalle. Responde con el ' +
      'detalle ya actualizado.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Detalle actualizado' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante',
  })
  @ApiResponse({
    status: 404,
    description: 'Mantenimiento preventivo no encontrado',
  })
  async startExecution(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
  ) {
    return this.preventiveMaintenanceService.startExecution(
      this.requireSessionId(sessionId),
      id,
    );
  }

  @Put(':id/checklist')
  @ApiOperation({
    summary: 'Guardar las respuestas del checklist del mantenimiento',
    description:
      'Escribe los resultados de las actividades conservando el resto del ' +
      'registro. Es requisito para poder finalizar el mantenimiento.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Checklist actualizado' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante o respuestas inválidas',
  })
  @ApiResponse({
    status: 404,
    description: 'El mantenimiento no existe o no tiene checklist',
  })
  async saveChecklist(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @Body(new ValidationPipe({ transform: true })) dto: SaveChecklistDto,
  ) {
    const session = this.requireSessionId(sessionId);
    return this.preventiveMaintenanceService.savePreventiveChecklist(
      session,
      id,
      dto.items,
      await this.noteAuthor(session, dto.items),
    );
  }

  @Post(':id/complete')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_req, file, callback) => {
        const isImage = /^image\/(png|jpeg|jpg|webp)$/i.test(file.mimetype);

        callback(
          isImage ? null : new BadRequestException('Solo se permiten imagenes'),
          isImage,
        );
      },
    }),
  )
  @ApiOperation({ summary: 'Finalizar un mantenimiento preventivo' })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'Notas de cierre e imagen opcional de evidencia',
    schema: {
      type: 'object',
      properties: {
        notes: {
          type: 'string',
          description: 'Observaciones del trabajo realizado',
        },
        file: {
          type: 'string',
          format: 'binary',
          description: 'Foto del trabajo finalizado',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Mantenimiento completado' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante',
  })
  @ApiResponse({
    status: 409,
    description: 'El mantenimiento no está en ejecución',
  })
  async completePreventiveMaintenance(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @Body(new ValidationPipe({ transform: true }))
    dto: CompletePreventiveMaintenanceDto,
    @UploadedFile() file?: UploadedFileType,
  ) {
    return this.preventiveMaintenanceService.completePreventiveMaintenance(
      this.requireSessionId(sessionId),
      id,
      dto,
      file,
    );
  }

  @Post(':id/suspend')
  @ApiOperation({
    summary: 'Suspender un mantenimiento preventivo',
    description:
      'Guarda las respuestas recibidas, marca como N.D. las actividades que ' +
      'sigan sin resolver y pasa el mantenimiento a Suspensión.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Mantenimiento suspendido' })
  @ApiResponse({
    status: 400,
    description: 'Cabecera de autorización faltante o motivo inválido',
  })
  @ApiResponse({
    status: 409,
    description: 'El mantenimiento no está en ejecución o ya está suspendido',
  })
  async suspendPreventiveMaintenance(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @Body(new ValidationPipe({ transform: true }))
    dto: SuspendPreventiveMaintenanceDto,
  ) {
    const session = this.requireSessionId(sessionId);
    return this.preventiveMaintenanceService.suspendPreventiveMaintenance(
      session,
      id,
      dto,
      await this.noteAuthor(session, dto.items ?? []),
    );
  }

  /** Las observaciones llevan autor: solo entonces se consulta la sesión. */
  private async noteAuthor(
    session: string,
    items: { note?: string }[],
  ): Promise<string> {
    if (!items.some((item) => item.note)) return '';
    return (await this.sessionRole.resolveIdentity(session)).username;
  }

  @Post(':id/corrective')
  @ApiOperation({
    summary: 'Abrir un correctivo desde el preventivo',
    description:
      'Crea una incidencia enlazada al preventivo (`ParentProc`) y a su activo ' +
      'o espacio. Si ya hay una abierta con el mismo origen y activo, la ' +
      'devuelve con `created: false` en lugar de crear otra.',
  })
  @ApiParam({
    name: 'id',
    description: 'ID del mantenimiento preventivo',
    type: 'integer',
  })
  @ApiHeader({
    name: 'authorization',
    description: 'Token de sesión de OpenMAINT',
    required: true,
  })
  @ApiHeader({
    name: 'x-employee-id',
    description: 'Empleado que reporta',
    required: true,
  })
  @ApiResponse({ status: 201, description: 'Correctivo creado o ya existente' })
  @ApiResponse({ status: 400, description: 'Datos inválidos' })
  @ApiResponse({ status: 409, description: 'El preventivo está cerrado' })
  async openCorrective(
    @Param('id', ParseIntPipe) id: number,
    @Headers('authorization') sessionId: string,
    @Headers('x-employee-id') employeeIdHeader: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true }))
    dto: OpenCorrectiveDto,
  ) {
    return this.correctives.open(
      this.requireSessionId(sessionId),
      this.parseEmployeeId(employeeIdHeader),
      id,
      dto,
    );
  }

  private requireSessionId(sessionId: string): string {
    if (!sessionId) {
      throw new BadRequestException('Authorization header is required');
    }

    return sessionId;
  }

  private parseEmployeeId(employeeIdHeader: string): number {
    const employeeId = Number(employeeIdHeader);

    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw new BadRequestException('x-employee-id header is required');
    }

    return employeeId;
  }
}
