import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { ChecklistFieldKind } from '../../preventive-maintenance/constants/checklist.constants';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';
import { ACTIVITY_TYPES } from '../constants/planning.constants';
import {
  SKIP_REASONS,
  type SkipReason,
} from '../entities/preventive-skip.entity';
import type { FrequencyUnit } from '../utils/plan-periods.util';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const ACTIVITY_KINDS = ACTIVITY_TYPES.map((type) => type.kind);
const TARGET_TYPES: PreventiveTargetType[] = ['asset', 'unit', 'common_area'];
const FREQUENCY_UNITS: FrequencyUnit[] = ['days', 'weeks', 'months', 'years'];
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Tope de activos o espacios por plan: el grupo más grande del clon tiene 33. */
export const MAX_PLAN_TARGETS = 500;

/** Tope por «Crear preventivos»: cada uno son 4 o 5 llamadas a openMAINT. */
export const MAX_EXECUTION_TARGETS = 40;

export class ActivityDto {
  @ApiPropertyOptional({ description: 'Actividad existente; sin él, es nueva' })
  @IsOptional()
  @IsInt()
  @Min(1)
  id?: number;

  @ApiProperty({ example: 'Revisar presión de la bomba' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  name!: string;

  @ApiPropertyOptional({
    enum: ACTIVITY_KINDS,
    description:
      'Obligatorio en una actividad nueva; sin él, una existente conserva su tipo',
  })
  @IsOptional()
  @IsIn(ACTIVITY_KINDS)
  kind?: ChecklistFieldKind;
}

export class CreateChecklistDto {
  @ApiProperty({ example: 'Bombas de agua' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ type: [ActivityDto], description: 'En el orden de ejecución' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ActivityDto)
  activities!: ActivityDto[];
}

export class UpdateChecklistDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    type: [ActivityDto],
    description:
      'La lista completa, en orden: las que faltan se borran y las que no traen id se crean',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ActivityDto)
  activities?: ActivityDto[];
}

export class TargetRefDto {
  @ApiProperty({ enum: TARGET_TYPES })
  @IsIn(TARGET_TYPES)
  type!: PreventiveTargetType;

  @ApiProperty()
  @IsInt()
  @Min(1)
  id!: number;
}

export class FrequencyDto {
  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  @Max(366)
  every!: number;

  @ApiProperty({ enum: FREQUENCY_UNITS })
  @IsIn(FREQUENCY_UNITS)
  unit!: FrequencyUnit;
}

export class CreatePlanDto {
  @ApiProperty({ example: 'Bombas de agua potable' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ description: 'Edificio' })
  @IsInt()
  @Min(1)
  siteId!: number;

  @ApiProperty({
    description: 'Grupo (`CISubset`) que openMAINT exige al plan',
  })
  @IsInt()
  @Min(1)
  groupId!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  checklistId!: number;

  @ApiProperty({ description: 'Equipo de trabajo' })
  @IsInt()
  @Min(1)
  teamId!: number;

  @ApiProperty({ type: FrequencyDto })
  @ValidateNested()
  @Type(() => FrequencyDto)
  frequency!: FrequencyDto;

  @ApiProperty({ description: 'Fin del primer tramo', example: '2027-01-31' })
  @Matches(LOCAL_DATE)
  firstDueDate!: string;

  @ApiPropertyOptional({
    description: 'Fin del último tramo; sin él, el plan no termina',
    nullable: true,
  })
  @IsOptional()
  @Matches(LOCAL_DATE)
  endDate?: string | null;

  @ApiProperty({ type: [TargetRefDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PLAN_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets!: TargetRefDto[];
}

/** Lo que no llega no cambia. `endDate: null` deja el plan sin fin. */
export class UpdatePlanDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Vale para los preventivos que se creen después',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  teamId?: number;

  @ApiPropertyOptional({
    type: FrequencyDto,
    description: 'Solo sin preventivos',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => FrequencyDto)
  frequency?: FrequencyDto;

  @ApiPropertyOptional({ description: 'Solo sin preventivos' })
  @IsOptional()
  @Matches(LOCAL_DATE)
  firstDueDate?: string;

  @ApiPropertyOptional({
    description: 'Con preventivos, solo se puede alargar',
    nullable: true,
  })
  @IsOptional()
  @Matches(LOCAL_DATE)
  endDate?: string | null;

  @ApiPropertyOptional({
    type: [TargetRefDto],
    description: 'La lista completa: las que faltan se quitan',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PLAN_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets?: TargetRefDto[];
}

export class CreateExecutionDto {
  @ApiProperty({ type: [TargetRefDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EXECUTION_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets!: TargetRefDto[];

  @ApiProperty({ description: 'Responsable, del equipo del plan' })
  @IsInt()
  @Min(1)
  assigneeId!: number;

  @ApiPropertyOptional({
    description: 'Inicio previsto; define el tramo. Por defecto, ahora',
    example: '2027-01-10T09:00:00-05:00',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  plannedStart?: string;

  @ApiPropertyOptional({ description: 'Nota para el responsable' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateOneOffDto {
  @ApiProperty({
    description: 'Motivo; es el título del preventivo',
    example: 'Revisión después del corte de agua del 12 dic',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  reason!: string;

  @ApiProperty({ description: 'Edificio' })
  @IsInt()
  @Min(1)
  siteId!: number;

  @ApiProperty({ description: 'Grupo de equipos o de espacios del edificio' })
  @IsInt()
  @Min(1)
  groupId!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  checklistId!: number;

  @ApiProperty({ description: 'Equipo de trabajo' })
  @IsInt()
  @Min(1)
  teamId!: number;

  @ApiProperty({ type: [TargetRefDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EXECUTION_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets!: TargetRefDto[];

  @ApiProperty({ description: 'Responsable, del equipo de trabajo' })
  @IsInt()
  @Min(1)
  assigneeId!: number;

  @ApiProperty({ example: '2026-12-15T09:00:00-05:00' })
  @IsISO8601({ strict: true })
  plannedStart!: string;

  @ApiProperty({ description: 'Fecha límite', example: '2026-12-19' })
  @Matches(LOCAL_DATE)
  dueDate!: string;

  @ApiPropertyOptional({ description: 'Nota para el responsable' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateSkipDto {
  @ApiProperty({ description: 'Número de tramo (0 = el primero)' })
  @IsInt()
  @Min(0)
  period!: number;

  @ApiProperty({ type: [TargetRefDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EXECUTION_TARGETS)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets!: TargetRefDto[];

  @ApiProperty({ enum: SKIP_REASONS })
  @IsIn(SKIP_REASONS)
  reason!: SkipReason;

  @ApiPropertyOptional({ description: 'Obligatoria con el motivo «other»' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CancelExecutionItemDto {
  @ApiProperty({ example: 'La unidad está ocupada' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
