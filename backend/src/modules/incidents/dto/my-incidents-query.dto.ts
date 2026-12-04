import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class MyIncidentsQueryDto {
  @ApiPropertyOptional({
    description:
      'true → excluye los estados cerrados (Completed y Canceled) antes de ' +
      'limitar el resultado.',
    example: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return undefined;
  })
  @IsBoolean()
  hideClosed?: boolean;
}
