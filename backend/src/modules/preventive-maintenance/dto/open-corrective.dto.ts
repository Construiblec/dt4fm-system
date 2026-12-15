import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class OpenCorrectiveDto {
  @ApiProperty({
    description: 'Qué encontró el técnico',
    example: 'Gotea la unión de salida del colector',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description!: string;

  @ApiPropertyOptional({
    description: 'Actividad del checklist que falló; su nombre es el título',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  taskDefId?: number;

  @ApiPropertyOptional({
    description:
      'Solo en un preventivo de grupo: el equipo de la fila del checklist',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  equipmentId?: number;
}
