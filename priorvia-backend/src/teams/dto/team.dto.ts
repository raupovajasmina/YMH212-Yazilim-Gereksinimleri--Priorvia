import { IsEmail, IsIn, IsNotEmpty, IsString } from 'class-validator';
import { TEAM_ROLES, type TeamRole } from '../../common/domain.constants';

export class CreateTeamDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

export class InviteMemberDto {
  @IsEmail()
  email!: string;
}

export class UpdateMemberRoleDto {
  @IsIn(TEAM_ROLES)
  role!: TeamRole;
}
