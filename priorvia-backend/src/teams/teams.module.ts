import { Module } from '@nestjs/common';
import { TeamsService } from './teams.service';
import { TeamsController } from './teams.controller';
import { MembershipModule } from '../membership/membership.module';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [MembershipModule, EventsModule],
  providers: [TeamsService],
  controllers: [TeamsController],
})
export class TeamsModule {}
