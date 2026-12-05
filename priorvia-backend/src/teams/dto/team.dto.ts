import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class CreateTeamDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

export class InviteMemberDto {
  @IsEmail()
  email!: string;
}
