import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { TasksModule } from './tasks/tasks.module';
import { TeamsModule } from './teams/teams.module';
import { StatsModule } from './stats/stats.module';
import { EventsModule } from './events/events.module';
import { ProjectsModule } from './projects/projects.module';
import { NotificationsModule } from './notifications/notifications.module';
import { UsersModule } from './users/users.module';
import { AppController } from './app.controller';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    TasksModule,
    TeamsModule,
    StatsModule,
    EventsModule,
    ProjectsModule,
    NotificationsModule,
    UsersModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
