import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class SiteQueryDto {
  @ApiProperty({ description: 'Edificio', example: 564939 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId!: number;
}

export class ListPlansQueryDto {
  @ApiPropertyOptional({ description: 'Edificio; sin él, todos' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  siteId?: number;
}

export class PlanTargetsQueryDto {
  @ApiPropertyOptional({
    description: 'Número de tramo (0 = el primero); por defecto, el actual',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  period?: number;
}

export class TargetHistoryQueryDto {
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
