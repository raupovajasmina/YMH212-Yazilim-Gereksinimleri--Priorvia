import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  /** Arayüzün backend'in ayakta olup olmadığını anlamak için kullandığı uç nokta. */
  @Get('health')
  health(): { status: string } {
    return { status: 'ok' };
  }
}
