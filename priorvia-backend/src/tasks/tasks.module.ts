import { Module } from '@nestjs/common';
import { TasksService } from './tasks.service';
import { TasksController } from './tasks.controller';
import { TaskArchiveService } from './task-archive.service';
import { TaskArchiveController } from './task-archive.controller';
import { EventsModule } from '../events/events.module';
import { MembershipModule } from '../membership/membership.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [EventsModule, MembershipModule, NotificationsModule],
  providers: [TasksService, TaskArchiveService],
  controllers: [TasksController, TaskArchiveController],
})
export class TasksModule {}
