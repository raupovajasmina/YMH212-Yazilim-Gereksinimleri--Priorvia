import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request, { Response } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

export type Method = 'get' | 'post' | 'patch' | 'delete';

export interface TestUser {
  id: string;
  name: string;
  email: string;
  token: string;
}

/** Testlerde kullanılan uygulama ve HTTP yardımcıları. */
export class E2eContext {
  private constructor(readonly app: INestApplication<App>) {}

  static async create(): Promise<E2eContext> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = configureApp(
      moduleRef.createNestApplication<INestApplication<App>>(),
    );
    await app.init();
    return new E2eContext(app);
  }

  async call(
    method: Method,
    path: string,
    user?: TestUser,
    body?: object,
  ): Promise<Response> {
    let req = request(this.app.getHttpServer())[method]('/api' + path);
    if (user) req = req.set('Authorization', `Bearer ${user.token}`);
    return body ? await req.send(body) : await req;
  }

  async register(name: string): Promise<TestUser> {
    const email = `${name}-${randomUUID()}@example.com`;
    const res = await this.call('post', '/auth/register', undefined, {
      name,
      email,
      password: 'secret123',
    });
    if (res.status !== 201) throw new Error(`Kayıt başarısız: ${res.text}`);
    const { user, token } = bodyOf<{ user: { id: string }; token: string }>(
      res,
    );
    return { id: user.id, name, email, token };
  }

  close(): Promise<void> {
    return this.app.close();
  }
}

export function bodyOf<T>(res: Response): T {
  return res.body as T;
}
