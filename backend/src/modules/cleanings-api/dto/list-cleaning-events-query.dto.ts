import { IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  ComesWith,
  IsAfter,
  IsInstant,
  IsWithinDays,
  ToInt,
} from '../../integrations-api/dto/validation-rules';

export const MAX_EVENTS_RANGE_DAYS = 7;

export class ListCleaningEventsQueryDto {
  @IsOptional()
  @IsInstant()
  @ComesWith('to')
  from?: string;

  @IsOptional()
  @IsInstant()
  @ComesWith('from')
  @IsAfter('from')
  @IsWithinDays('from', MAX_EVENTS_RANGE_DAYS)
  to?: string;

  @IsOptional()
  @ToInt()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  employeeId?: number;
}
