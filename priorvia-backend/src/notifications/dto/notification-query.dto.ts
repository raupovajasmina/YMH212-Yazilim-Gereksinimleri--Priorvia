import { IsIn, IsOptional } from 'class-validator';

/** GET /notifications sorgu parametreleri. */
export class NotificationQueryDto {
  /** "true" ise yalnızca okunmamış bildirimler döner. */
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: 'true' | 'false';
}
