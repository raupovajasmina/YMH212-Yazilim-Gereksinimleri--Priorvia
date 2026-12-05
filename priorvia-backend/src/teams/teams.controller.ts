import {
  Controller,
  Get,
  Post,
  Delete,
  Patch,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { TeamsService } from './teams.service';
import {
  CreateTeamDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
} from './dto/team.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/auth-user';

@UseGuards(JwtAuthGuard)
@Controller('teams')
export class TeamsController {
  constructor(private teamsService: TeamsService) {}

  @Post()
  create(@Body() dto: CreateTeamDto, @CurrentUser() user: AuthUser) {
    return this.teamsService.create(dto.name, user.id);
  }

  @Get('my')
  findMyTeams(@CurrentUser() user: AuthUser) {
    return this.teamsService.findMyTeams(user.id);
  }

  @Post(':id/invite')
  invite(
    @Param('id') teamId: string,
    @Body() dto: InviteMemberDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teamsService.inviteMember(teamId, dto.email, user.id, dto.role);
  }

  @Patch(':id/members/:userId')
  updateMemberRole(
    @Param('id') teamId: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teamsService.updateMemberRole(
      teamId,
      userId,
      dto.role,
      user.id,
    );
  }

  @Delete(':teamId/members/:userId')
  removeMember(
    @Param('teamId') teamId: string,
    @Param('userId') userId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teamsService.removeMember(teamId, userId, user.id);
  }
}
