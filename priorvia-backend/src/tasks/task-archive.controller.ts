import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/auth-user';
import { TaskArchiveService } from './task-archive.service';

/** Arşiv ve PM onayı uç noktaları (kalıcı silme: DELETE /tasks/:id). */
@UseGuards(JwtAuthGuard)
@Controller('tasks')
export class TaskArchiveController {
  constructor(private archive: TaskArchiveService) {}

  @Get('archive/team/:teamId')
  findArchived(@Param('teamId') teamId: string, @CurrentUser() user: AuthUser) {
    return this.archive.findArchivedByTeam(teamId, user.id);
  }

  @Post(':id/approval-request')
  @HttpCode(200)
  requestApproval(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.archive.requestApproval(id, user);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.archive.approve(id, user);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.archive.reject(id, user);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.archive.restore(id, user);
  }
}
