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
} from 'class-validator';
import { PROJECT_COLORS } from '../../common/domain.constants';

/** Oluşturma ve güncellemede ortak, isteğe bağlı proje alanları. */
class ProjectFieldsDto {
  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(PROJECT_COLORS)
  color?: string;

  @IsOptional()
  @IsDateString()
  deadline?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  budget?: number;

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
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;
}
