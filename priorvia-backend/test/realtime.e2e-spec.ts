import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { io, Socket as ClientSocket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

interface TestUser {
  id: string;
  name: string;
  email: string;
  token: string;
}

/** Ekip odası ('team:<id>') üzerinden yayınlanan proje ve üyelik olayları. */
describe('Ekip odası olayları (e2e)', () => {
  let app: INestApplication<App>;
  let baseUrl: string;
  const sockets: ClientSocket[] = [];
  let pm: TestUser;
  let member: TestUser;
  let newcomer: TestUser;
  let teamId: string;

  async function call(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    user: TestUser | undefined,
    body?: object,
  ) {
    let req = request(app.getHttpServer())[method]('/api' + path);
    if (user) req = req.set('Authorization', `Bearer ${user.token}`);
    return body ? await req.send(body) : await req;
  }

  async function register(name: string): Promise<TestUser> {
    const email = `${name}-${randomUUID()}@example.com`;
    const res = await call('post', '/auth/register', undefined, {
      name,
      email,
      password: 'secret123',
    });
    const { user, token } = res.body as { user: { id: string }; token: string };
    return { id: user.id, name, email, token };
  }

  /** Bağlanır; join:project göndermeden ekip odalarına otomatik katılır. */
  async function connect(user: TestUser): Promise<ClientSocket> {
    const socket = io(baseUrl, {
      auth: { token: user.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await waitFor(socket, 'connect');
    return socket;
  }

  function waitFor<T>(socket: ClientSocket, event: string): Promise<T> {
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

  async function expectNoEvent(socket: ClientSocket, event: string) {
    let received = false;
    const handler = () => (received = true);
    socket.on(event, handler);
    await new Promise((r) => setTimeout(r, 300));
    socket.off(event, handler);
    expect(received).toBe(false);
  }

  async function createProject(name: string) {
    const res = await call('post', '/projects', pm, { name, teamId });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.listen(0);
    const server = app.getHttpServer() as unknown as Server;
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;

    [pm, member, newcomer] = await Promise.all(
      ['pm', 'member', 'newcomer'].map(register),
    );
    teamId = (
      (await call('post', '/teams', pm, { name: 'Canlı' })).body as {
        id: string;
      }
    ).id;
    await call('post', `/teams/${teamId}/invite`, pm, { email: member.email });
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  });

  it('proje oluşturma, güncelleme ve silme ekibin odasına yayınlanır', async () => {
    const socket = await connect(member);

    const created = waitFor<{ id: string; teamId: string; name: string }>(
      socket,
      'project:created',
    );
    const projectId = await createProject('Canlı Proje');
    expect(await created).toMatchObject({
      id: projectId,
      teamId,
      name: 'Canlı Proje',
    });

    const updated = waitFor<{ id: string; members: unknown[] }>(
      socket,
      'project:updated',
    );
    await call('patch', `/projects/${projectId}`, pm, {
      memberIds: [pm.id, member.id],
    });
    const u = await updated;
    expect(u.id).toBe(projectId);
    expect(u.members).toHaveLength(2);

    const deleted = waitFor(socket, 'project:deleted');
    await call('delete', `/projects/${projectId}`, pm);
    expect(await deleted).toEqual({ id: projectId, teamId });
  });

  it('ekip kurulunca kurucunun açık bağlantısı yeni ekibin odasına katılır', async () => {
    const socket = await connect(newcomer);
    const ownTeam = (
      (await call('post', '/teams', newcomer, { name: 'Kendi' })).body as {
        id: string;
      }
    ).id;
    const created = waitFor<{ teamId: string }>(socket, 'project:created');
    await call('post', '/projects', newcomer, {
      name: 'Kendi Proje',
      teamId: ownTeam,
    });
    expect((await created).teamId).toBe(ownTeam);
  });

  it('ekip dışındaki kullanıcı olayları almaz; davet edilince almaya başlar', async () => {
    const outsiderSocket = await connect(newcomer);
    const memberSocket = await connect(member);

    await Promise.all([
      expectNoEvent(outsiderSocket, 'project:created'),
      createProject('Gizli'),
    ]);

    const added = waitFor<{ teamId: string }>(
      outsiderSocket,
      'membership:added',
    );
    const memberAdded = waitFor<{ teamId: string; member: { userId: string } }>(
      memberSocket,
      'member:added',
    );
    await call('post', `/teams/${teamId}/invite`, pm, {
      email: newcomer.email,
    });
    expect(await added).toEqual({ teamId });
    expect((await memberAdded).member.userId).toBe(newcomer.id);

    const created = waitFor<{ teamId: string }>(
      outsiderSocket,
      'project:created',
    );
    await createProject('Artık Görünür');
    expect((await created).teamId).toBe(teamId);
  });

  it('rol değişikliği ve üye çıkarma ekibe yayınlanır; çıkarılan artık olay almaz', async () => {
    const memberSocket = await connect(member);
    const leaverSocket = await connect(newcomer);

    const roleChanged = waitFor(memberSocket, 'member:updated');
    await call('patch', `/teams/${teamId}/members/${newcomer.id}`, pm, {
      role: 'VIEWER',
    });
    expect(await roleChanged).toEqual({
      teamId,
      userId: newcomer.id,
      role: 'VIEWER',
    });

    const removed = waitFor(memberSocket, 'member:removed');
    const ownRemoval = waitFor(leaverSocket, 'membership:removed');
    await call('delete', `/teams/${teamId}/members/${newcomer.id}`, pm);
    expect(await removed).toEqual({ teamId, userId: newcomer.id });
    expect(await ownRemoval).toEqual({ teamId });

    await Promise.all([
      expectNoEvent(leaverSocket, 'project:created'),
      createProject('Çıkarıldıktan Sonra'),
    ]);
  });
});
