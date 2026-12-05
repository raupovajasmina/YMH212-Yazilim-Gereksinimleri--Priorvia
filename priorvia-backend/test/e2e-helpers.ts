import { INestApplication } from '@nestjs/common';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { io, Socket as ClientSocket } from 'socket.io-client';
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
  private readonly sockets: ClientSocket[] = [];
  private baseUrl?: string;

  private constructor(readonly app: INestApplication<App>) {}

  /**
   * listen: true → socket testleri için rastgele boş bir porta açılır
   * (listen(0); sabit port kullanılmaz, geliştirme sunucusuyla çakışmaz).
   */
  static async create({ listen = false } = {}): Promise<E2eContext> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = configureApp(
      moduleRef.createNestApplication<INestApplication<App>>(),
    );
    const ctx = new E2eContext(app);
    if (listen) {
      await app.listen(0);
      const server = app.getHttpServer() as unknown as Server;
      ctx.baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
    } else {
      await app.init();
    }
    return ctx;
  }

  /** Token ile bağlanmış socket (create({ listen: true }) gerekir). */
  async connect(user: TestUser): Promise<ClientSocket> {
    if (!this.baseUrl) throw new Error('create({ listen: true }) kullanın.');
    const socket = io(this.baseUrl, {
      auth: { token: user.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    this.sockets.push(socket);
    await waitFor(socket, 'connect');
    return socket;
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
    this.sockets.forEach((s) => s.disconnect());
    return this.app.close();
  }
}

/** Olayı bekler; 3 saniyede gelmezse hata verir. */
export function waitFor<T>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`'${event}' olayı gelmedi`)),
      3000,
    );
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/** Olayın 300 ms içinde gelmediğini doğrular. */
export async function expectNoEvent(socket: ClientSocket, event: string) {
  let received = false;
  const handler = () => (received = true);
  socket.on(event, handler);
  await new Promise((r) => setTimeout(r, 300));
  socket.off(event, handler);
  expect(received).toBe(false);
}

export function bodyOf<T>(res: Response): T {
  return res.body as T;
}
