import {
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { PROJECT_COLORS } from '../../common/domain.constants';

/**
 * Oluşturma ve güncellemede ortak, isteğe bağlı proje alanları.
 * Gönderilmeyen alan değişmez; null gönderilen alan silinir (description,
 * deadline) veya varsayılanına döner (color → blue, budget → 0).
 */
class ProjectFieldsDto {
  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsIn(PROJECT_COLORS)
  color?: string | null;

  @IsOptional()
  @IsDateString()
  deadline?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  budget?: number | null;

  /** Projede çalışacak ekip üyelerinin kullanıcı id'leri. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  memberIds?: string[];
}

export class CreateProjectDto extends ProjectFieldsDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  teamId!: string;
}

export class UpdateProjectDto extends ProjectFieldsDto {
  /** Ad silinemez: null gönderilirse 400. */
  @ValidateIf((o: UpdateProjectDto) => o.name !== undefined)
  @IsString()
  @IsNotEmpty()
  name?: string;
}
