import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const ACTIVITY_LIMIT_DEFAULT = 20;
export const ACTIVITY_LIMIT_MAX = 100;

/** GET /stats/team/:teamId/activity sorgu parametreleri. */
export class ActivityQueryDto {
  /** Döndürülecek kayıt sayısı: 1–100 arası tam sayı, varsayılan 20. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(ACTIVITY_LIMIT_MAX)
  limit: number = ACTIVITY_LIMIT_DEFAULT;
}
