import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class ChecklistAnswerDto {
  @ApiProperty({
    description: 'ID de la definición de la actividad (TaskDef)',
    example: 6861754,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  taskDefId: number;

  @ApiPropertyOptional({
    description:
      'Equipo (CI) de la fila. En un plan sobre un grupo de equipos cada ' +
      'actividad se repite por equipo; sin él, la respuesta vale para todos.',
    example: 4804473,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ci?: number | null;

  @ApiProperty({
    description:
      'Resultado de la actividad. Para los tipos con desplegable es el ID ' +
      'de la opción; para fecha/hora, su valor en texto.',
    example: '345544',
  })
  @IsString()
  value: string;
}

export class SaveChecklistDto {
  @ApiProperty({
    description: 'Respuestas a las actividades del checklist',
    type: [ChecklistAnswerDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ChecklistAnswerDto)
  items: ChecklistAnswerDto[];
}
