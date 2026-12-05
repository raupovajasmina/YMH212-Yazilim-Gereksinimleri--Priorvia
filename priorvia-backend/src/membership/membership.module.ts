import { Module } from '@nestjs/common';
import { MembershipService } from './membership.service';

/** Ekip üyeliği ve rol tabanlı yetkilendirme (ortak modül). */
@Module({
  providers: [MembershipService],
  exports: [MembershipService],
})
export class MembershipModule {}
