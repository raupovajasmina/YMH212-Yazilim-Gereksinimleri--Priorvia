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

/**
 * Test uygulamasını yalnızca 127.0.0.1 üzerinde rastgele boş bir porta açar ve
 * adresini döndürür. Uygulama dinlemezse supertest her istekte kendisi "::"
 * (tüm arayüzler) üzerinde bir port açar; macOS'ta aynı port numarasında
 * 127.0.0.1'e bağlı başka bir yerel süreç varsa 127.0.0.1'e giden istek o
 * sürece gidebilir (testler başka bir sunucuya dokunmasın diye).
 */
export async function listenLocal(app: INestApplication): Promise<string> {
  await app.listen(0, '127.0.0.1');
  const server = app.getHttpServer() as unknown as Server;
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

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
   * Uygulama her zaman 127.0.0.1'de rastgele boş bir porta açılır (bkz.
   * listenLocal; sabit port yok, geliştirme sunucusuyla çakışmaz).
   * listen: true → socket bağlantıları (connect) da kullanılabilir.
   */
  static async create({ listen = false } = {}): Promise<E2eContext> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = configureApp(
      moduleRef.createNestApplication<INestApplication<App>>(),
    );
    const ctx = new E2eContext(app);
    const baseUrl = await listenLocal(app);
    if (listen) ctx.baseUrl = baseUrl;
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
