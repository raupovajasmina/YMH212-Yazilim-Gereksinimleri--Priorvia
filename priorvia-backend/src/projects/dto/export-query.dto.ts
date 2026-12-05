import { IsIn, IsOptional } from 'class-validator';

export const EXPORT_FORMATS = ['csv', 'json'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export class ExportQueryDto {
  /** Varsayılan: csv */
  @IsOptional()
  @IsIn(EXPORT_FORMATS, {
    message: 'format yalnızca "csv" veya "json" olabilir.',
  })
  format?: ExportFormat;
}
