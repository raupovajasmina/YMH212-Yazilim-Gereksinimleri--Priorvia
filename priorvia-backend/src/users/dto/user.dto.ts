import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateMeDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Ad boş olamaz.' })
  @MaxLength(100, { message: 'Ad en fazla 100 karakter olabilir.' })
  name!: string;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty({ message: 'Mevcut şifre gerekli.' })
  currentPassword!: string;

  @IsString()
  @MinLength(6, { message: 'Yeni şifre en az 6 karakter olmalı.' })
  newPassword!: string;
}

export class DeleteMeDto {
  @IsString()
  @IsNotEmpty({ message: 'Hesabı silmek için şifrenizi girin.' })
  password!: string;
}
