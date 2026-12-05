import { Module } from '@nestjs/common';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';
import { EventsModule } from '../events/events.module';
import { MembershipModule } from '../membership/membership.module';

@Module({
  imports: [EventsModule, MembershipModule],
  providers: [TasksService],
  controllers: [TasksController],
})
export class TasksModule {}
