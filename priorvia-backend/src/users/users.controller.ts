import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/auth-user';
import { UsersService } from './users.service';
import { ChangePasswordDto, DeleteMeDto, UpdateMeDto } from './dto/user.dto';

/** Yalnızca kendi hesabı: /users/me */
@UseGuards(JwtAuthGuard)
@Controller('users/me')
export class UsersController {
  constructor(private users: UsersService) {}

  @Get()
  getMe(@CurrentUser() user: AuthUser) {
    return this.users.getMe(user.id);
  }

  @Patch()
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto) {
    return this.users.updateMe(user.id, dto);
  }

  @Patch('password')
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.users.changePassword(user.id, dto);
  }

  @Delete()
  deleteMe(@CurrentUser() user: AuthUser, @Body() dto: DeleteMeDto) {
    return this.users.deleteMe(user.id, dto);
  }
}
