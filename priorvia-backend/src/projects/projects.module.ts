import { Module } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { ProjectExportService } from './project-export.service';
import { MembershipModule } from '../membership/membership.module';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [MembershipModule, EventsModule],
  providers: [ProjectsService, ProjectExportService],
  controllers: [ProjectsController],
})
export class ProjectsModule {}
