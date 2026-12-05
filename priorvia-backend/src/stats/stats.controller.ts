import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { StatsService } from './stats.service';
import { ActivityQueryDto } from './dto/activity-query.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/auth-user';

@UseGuards(JwtAuthGuard)
@Controller('stats')
export class StatsController {
  constructor(private statsService: StatsService) {}

  @Get('project/:projectId')
  getProjectStats(
    @Param('projectId') projectId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.statsService.getProjectStats(projectId, user.id);
  }

  @Get('team/:teamId')
  getTeamStats(@Param('teamId') teamId: string, @CurrentUser() user: AuthUser) {
    return this.statsService.getTeamStats(teamId, user.id);
  }

  @Get('team/:teamId/activity')
  getActivity(
    @Param('teamId') teamId: string,
    @Query() query: ActivityQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.statsService.getActivityLog(teamId, user.id, query.limit);
  }
}
