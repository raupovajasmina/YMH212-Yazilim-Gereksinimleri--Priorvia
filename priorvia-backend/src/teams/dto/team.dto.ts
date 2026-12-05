import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { TEAM_ROLES, type TeamRole } from '../../common/domain.constants';

export class CreateTeamDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

export class InviteMemberDto {
  @IsEmail()
  email!: string;

  /** Davet edilen üyenin rolü; verilmezse MEMBER. */
  @IsOptional()
  @IsIn(TEAM_ROLES)
  role?: TeamRole;
}

export class UpdateMemberRoleDto {
  @IsIn(TEAM_ROLES)
  role!: TeamRole;
}
