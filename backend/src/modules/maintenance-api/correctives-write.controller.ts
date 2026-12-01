import {
  Body,
  Controller,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { IdempotencyKey } from '../integrations-api/decorators/idempotency-key.decorator';
import { IntegrationsApiDocs } from '../integrations-api/decorators/integrations-api-docs.decorator';
import { IntegrationsClient } from '../integrations-api/decorators/integrations-client.decorator';
import { EmptyQueryDto } from '../integrations-api/dto/empty-query.dto';
import { IdempotencyService } from '../integrations-api/idempotency.service';
import { MaintenanceWriteApiKeyGuard } from '../integrations-api/guards/maintenance-write-api-key.guard';
import { MaintenanceCacheService } from '../integrations-api/maintenance-cache.service';
import { PositiveIntPipe } from '../integrations-api/pipes/positive-int.pipe';
import { strictBody } from '../integrations-api/pipes/strict-body.pipe';
import { strictQuery } from '../integrations-api/pipes/strict-query.pipe';
import type {
  MaintenanceBatchResult,
  MaintenancePlanResult,
} from '../maintenance-supervision/maintenance-integration.types';
import { MaintenancePlanningService } from '../maintenance-supervision/maintenance-planning.service';
import { CorrectivesCreationService } from './correctives-creation.service';
import {
  CreateCorrectiveDto,
  toCreateFields,
} from './dto/create-corrective.dto';
import { CancelMaintenanceDto, MAX_CHANGES } from './dto/maintenance-plan.dto';
import {
  CorrectivePlanBatchDto,
  CorrectivePlanFieldsDto,
  toPlanChanges,
  toPlanFields,
} from './dto/corrective-plan.dto';

type WriteResponse = Omit<MaintenancePlanResult, 'id'>;
type BatchSummary = Record<MaintenanceBatchResult['result'], number>;
type CreateResponse = Omit<WriteResponse, 'result'> & {
  result: 'created' | 'replayed';
};

const CREATE_ROUTE = 'POST /integrations/v1/correctives';

const toResponse = (change: MaintenancePlanResult): WriteResponse => ({
  data: change.data,
  result: change.result,
  warnings: change.warnings,
});

const summarize = (results: MaintenanceBatchResult[]): BatchSummary => {
  const summary: BatchSummary = {
    applied: 0,
    unchanged: 0,
    valid: 0,
    failed: 0,
    not_attempted: 0,
  };

  for (const { result } of results) summary[result] += 1;

  return summary;
};

// Query estricta también aquí: un `?dryRun=true` ignorado escribiría de verdad.
// Los ids van como `unknown`: con `number`, el pipe global convierte «1e2» antes que PositiveIntPipe.
@IntegrationsApiDocs('API de mantenimiento')
@ApiResponse({ status: 403, description: 'La clave no puede escribir.' })
@UseGuards(MaintenanceWriteApiKeyGuard)
@Controller('integrations/v1/correctives')
export class CorrectivesWriteController {
  constructor(
    private readonly planning: MaintenancePlanningService,
    private readonly cache: MaintenanceCacheService,
    private readonly creation: CorrectivesCreationService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Crear un correctivo (queda por asignar)',
    description:
      'Sin imágenes. Para asignar técnico y horario, usar después PATCH correctives/:id. Con `Idempotency-Key`, repetir la petición devuelve la respuesta guardada (200, result «replayed») durante 24 h.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiBody({ type: CreateCorrectiveDto })
  @ApiResponse({ status: 201, description: '{ data, result, warnings }' })
  @ApiResponse({ status: 200, description: 'Repetición con la misma clave.' })
  @ApiResponse({ status: 409, description: 'La clave sigue en curso.' })
  @ApiResponse({ status: 422, description: 'La clave se usó con otro cuerpo.' })
  async create(
    @Query(strictQuery(EmptyQueryDto)) _query: Record<string, any>,
    @Body(strictBody(CreateCorrectiveDto)) body: Record<string, any>,
    @IntegrationsClient() client: string,
    @IdempotencyKey() key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CreateResponse> {
    const fields = toCreateFields(body as CreateCorrectiveDto);
    const { replayed, value } = await this.write(() =>
      this.idempotency.run(
        client,
        key,
        CREATE_ROUTE,
        fields,
        async (markSent) => {
          const created = await this.creation.create(fields, client, markSent);
          return {
            data: created.data,
            result: created.result,
            warnings: created.warnings,
          } as CreateResponse;
        },
      ),
    );

    if (!replayed) return value;
    res.status(200);
    return { ...value, result: 'replayed' };
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Cambiar la planificación de un correctivo (técnico, equipo, fecha, prioridad, categoría)',
    description: 'Campo ausente = sin cambio; ningún campo admite null.',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiBody({ type: CorrectivePlanFieldsDto })
  @ApiResponse({ status: 200, description: '{ data, result, warnings }' })
  @ApiResponse({ status: 404, description: 'El correctivo no existe.' })
  @ApiResponse({ status: 409, description: 'Su estado no admite el cambio.' })
  async update(
    @Query(strictQuery(EmptyQueryDto)) _query: Record<string, any>,
    @Param('id', PositiveIntPipe) id: unknown,
    @Body(strictBody(CorrectivePlanFieldsDto)) body: Record<string, any>,
    @IntegrationsClient() client: string,
  ): Promise<WriteResponse> {
    const fields = toPlanFields(body as CorrectivePlanFieldsDto);

    return toResponse(
      await this.write(() =>
        this.planning.update('corrective', id as number, fields, client),
      ),
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancelar un correctivo en asignación o asignado sin empezar',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiBody({ type: CancelMaintenanceDto })
  @ApiResponse({ status: 200, description: '{ data, result, warnings }' })
  @ApiResponse({ status: 404, description: 'El correctivo no existe.' })
  @ApiResponse({ status: 409, description: 'Su estado no admite cancelarlo.' })
  async cancel(
    @Query(strictQuery(EmptyQueryDto)) _query: Record<string, any>,
    @Param('id', PositiveIntPipe) id: unknown,
    @Body(strictBody(CancelMaintenanceDto)) body: Record<string, any>,
    @IntegrationsClient() client: string,
  ): Promise<WriteResponse> {
    const { reason } = body as CancelMaintenanceDto;

    return toResponse(
      await this.write(() =>
        this.planning.cancel('corrective', id as number, reason, client),
      ),
    );
  }

  @Post('plans')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cambiar la planificación de varios correctivos',
    description: `De 1 a ${MAX_CHANGES} cambios, sin repetir correctivo. No es atómico: cada cambio trae su resultado.`,
  })
  @ApiBody({ type: CorrectivePlanBatchDto })
  @ApiResponse({ status: 200, description: '{ dryRun, results, summary }' })
  async plans(
    @Query(strictQuery(EmptyQueryDto)) _query: Record<string, any>,
    @Body(strictBody(CorrectivePlanBatchDto)) body: Record<string, any>,
    @IntegrationsClient() client: string,
  ): Promise<{
    dryRun: boolean;
    results: MaintenanceBatchResult[];
    summary: BatchSummary;
  }> {
    const dto = body as CorrectivePlanBatchDto;
    const dryRun = dto.dryRun ?? false;
    const changes = toPlanChanges(dto.changes);
    const run = () =>
      this.planning.batch('corrective', changes, dryRun, client);
    const results = await (dryRun ? run() : this.write(run));

    return { dryRun, results, summary: summarize(results) };
  }

  // También con error: pudo haberse guardado algo antes de fallar.
  private async write<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } finally {
      this.cache.clear();
    }
  }
}
