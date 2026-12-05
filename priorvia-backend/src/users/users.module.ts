import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [EventsModule],
  providers: [UsersService],
  controllers: [UsersController],
})
export class UsersModule {}
