import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /** Arayüzün backend'in ayakta olup olmadığını anlamak için kullandığı uç nokta. */
  @Get('health')
  health(): { status: string } {
    return { status: 'ok' };
  }
}
