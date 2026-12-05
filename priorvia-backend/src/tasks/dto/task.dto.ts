import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '../../common/domain.constants';

export class CreateTaskDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsString()
  projectId!: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;
}

/**
 * Gönderilmeyen alan değişmez. null gönderilen description, dueDate ve
 * assigneeId silinir (atama boşalır); title, status ve priority silinemez (400).
 */
export class UpdateTaskDto {
  @ValidateIf((o: UpdateTaskDto) => o.title !== undefined)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @ValidateIf((o: UpdateTaskDto) => o.status !== undefined)
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ValidateIf((o: UpdateTaskDto) => o.priority !== undefined)
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsString()
  assigneeId?: string | null;
}
