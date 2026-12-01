import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  IsPositiveInt,
  IsText,
  Optional,
  Trim,
} from '../../integrations-api/dto/validation-rules';
import { CORRECTIVE_PRIORITIES } from '../../maintenance-supervision/maintenance-integration.types';

export class CreateCorrectiveDto {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'Edificio' })
  @IsPositiveInt()
  buildingId: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Categoría (GET corrective-categories)',
  })
  @IsPositiveInt()
  categoryId: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'Subcategoría de esa categoría',
  })
  @IsPositiveInt()
  subcategoryId: number;

  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 2000,
    description: 'Descripción del problema',
  })
  @Trim()
  @IsText(1, 2000)
  notes: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, description: 'Planta' })
  @Optional()
  @IsPositiveInt()
  floorId?: number;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description: 'Unidad; excluyente con commonAreaId',
  })
  @Optional()
  @IsPositiveInt()
  unitId?: number;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description: 'Área común; excluyente con unitId',
  })
  @Optional()
  @IsPositiveInt()
  commonAreaId?: number;

  @ApiPropertyOptional({
    type: 'string',
    minLength: 1,
    maxLength: 80,
    description:
      'Título cuando la subcategoría es «Otro» (obligatorio en ese caso); en las demás se ignora',
  })
  @Optional()
  @Trim()
  @IsText(1, 80)
  shortDescription?: string;

  @ApiPropertyOptional({
    enum: CORRECTIVE_PRIORITIES,
    description: 'Sin prioridad la fija el supervisor al asignar',
  })
  @Optional()
  @IsIn(CORRECTIVE_PRIORITIES)
  priority?: (typeof CORRECTIVE_PRIORITIES)[number];
}

export const toCreateFields = (
  dto: CreateCorrectiveDto,
): CreateCorrectiveDto => {
  if (dto.unitId !== undefined && dto.commonAreaId !== undefined) {
    throw new BadRequestException(
      'unitId y commonAreaId son excluyentes: enviar solo uno',
    );
  }
  return dto;
};
