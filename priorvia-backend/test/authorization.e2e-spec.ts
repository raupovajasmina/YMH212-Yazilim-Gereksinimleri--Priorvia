import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request, { Response } from 'supertest';
import { App } from 'supertest/types';
import { io, Socket as ClientSocket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { listenLocal } from './e2e-helpers';
import { WS_UNAUTHORIZED_MESSAGE } from '../src/events/events.gateway';

type Method = 'get' | 'post' | 'patch' | 'delete';

interface TestUser {
  id: string;
  name: string;
  email: string;
  token: string;
}

interface Entity {
  id: string;
}

describe('Yetkilendirme ve güvenlik (e2e)', () => {
  let app: INestApplication<App>;
  let baseUrl: string;
  /** Testler boyunca alınan her yanıtın gövdesi (şifre sızıntısı kontrolü için). */
  const responses: { route: string; text: string }[] = [];
  const sockets: ClientSocket[] = [];

  // Ekip A: pm (PM), member (MEMBER), viewer (VIEWER). Ekip B: otherPm (PM).
  let pm: TestUser;
  let member: TestUser;
  let viewer: TestUser;
  let otherPm: TestUser;
  let teamA: string;
  let teamB: string;
  let projectA: string;
  let projectB: string;
  let taskA: string;
  let taskB: string;

  async function call(
    method: Method,
    path: string,
    user?: TestUser,
    body?: object,
  ): Promise<Response> {
    let req = request(app.getHttpServer())[method]('/api' + path);
    if (user) req = req.set('Authorization', `Bearer ${user.token}`);
    const res = body ? await req.send(body) : await req;
    responses.push({
      route: `${method.toUpperCase()} ${path}`,
      text: res.text,
    });
    return res;
  }

  function bodyOf<T>(res: Response): T {
    return res.body as T;
  }

  async function register(name: string): Promise<TestUser> {
    const email = `${name}-${Date.now()}@example.com`;
    const res = await call('post', '/auth/register', undefined, {
      name,
      email,
      password: 'secret123',
    });
    expect(res.status).toBe(201);
    const { user, token } = bodyOf<{ user: Entity; token: string }>(res);
    return { id: user.id, name, email, token };
  }

  function connect(token?: string): ClientSocket {
    const socket = io(baseUrl, {
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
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

  /** Olayın belirtilen süre içinde gelmediğini doğrular. */
  async function expectNoEvent(socket: ClientSocket, event: string) {
    let received = false;
    const handler = () => (received = true);
    socket.on(event, handler);
    await new Promise((r) => setTimeout(r, 300));
    socket.off(event, handler);
    expect(received).toBe(false);
  }

  /** Bağlanıp projeye katılmış bir socket döndürür. */
  async function joinedSocket(user: TestUser, projectId: string) {
    const socket = connect(user.token);
    await waitFor(socket, 'connect');
    const joined = waitFor(socket, 'joined');
    socket.emit('join:project', projectId);
    await joined;
    return socket;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication());
    baseUrl = await listenLocal(app);

    [pm, member, viewer, otherPm] = await Promise.all(
      ['pm', 'member', 'viewer', 'otherpm'].map(register),
    );
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  });

  describe('normal akışlar', () => {
    it('ekibi kuran PM olur', async () => {
      const res = await call('post', '/teams', pm, { name: 'Ekip A' });
      expect(res.status).toBe(201);
      const team = bodyOf<Entity & { members: { role: string }[] }>(res);
      expect(team.members).toEqual([expect.objectContaining({ role: 'PM' })]);
      teamA = team.id;

      const resB = await call('post', '/teams', otherPm, { name: 'Ekip B' });
      teamB = bodyOf<Entity>(resB).id;
    });

    it('PM üye davet eder (MEMBER) ve rol değiştirir (VIEWER)', async () => {
      const inv = await call('post', `/teams/${teamA}/invite`, pm, {
        email: member.email,
      });
      expect(inv.status).toBe(201);
      expect(bodyOf<{ role: string }>(inv).role).toBe('MEMBER');

      await call('post', `/teams/${teamA}/invite`, pm, { email: viewer.email });
      const patch = await call(
        'patch',
        `/teams/${teamA}/members/${viewer.id}`,
        pm,
        { role: 'VIEWER' },
      );
      expect(patch.status).toBe(200);
      expect(bodyOf<{ role: string }>(patch).role).toBe('VIEWER');
    });

    it('ekip üyesi proje oluşturur ve görür', async () => {
      const res = await call('post', '/projects', member, {
        name: 'Proje A',
        teamId: teamA,
        memberIds: [viewer.id],
      });
      expect(res.status).toBe(201);
      projectA = bodyOf<Entity>(res).id;

      expect((await call('get', `/projects/${projectA}`, viewer)).status).toBe(
        200,
      );
      expect(
        (await call('get', `/projects/team/${teamA}`, viewer)).status,
      ).toBe(200);

      const resB = await call('post', '/projects', otherPm, {
        name: 'Proje B',
        teamId: teamB,
      });
      projectB = bodyOf<Entity>(resB).id;
    });

    it('MEMBER görev oluşturur, proje üyelerine atar ve günceller', async () => {
      const res = await call('post', '/tasks', member, {
        title: 'Görev A',
        projectId: projectA,
        priority: 'HIGH',
        assigneeId: member.id,
      });
      expect(res.status).toBe(201);
      const task = bodyOf<Entity & { assignee: object }>(res);
      expect(task.assignee).toEqual({
        id: member.id,
        name: member.name,
        email: member.email,
      });
      taskA = task.id;

      const upd = await call('patch', `/tasks/${taskA}`, member, {
        status: 'IN_PROGRESS',
        assigneeId: viewer.id,
      });
      expect(upd.status).toBe(200);

      const resB = await call('post', '/tasks', otherPm, {
        title: 'Görev B',
        projectId: projectB,
      });
      taskB = bodyOf<Entity>(resB).id;
    });

    it('aktivite akışı limit: 1–100 arası tam sayı, geçersizse 400', async () => {
      const url = `/stats/team/${teamA}/activity`;
      expect((await call('get', `${url}?limit=1`, pm)).body).toHaveLength(1);
      expect((await call('get', `${url}?limit=100`, pm)).status).toBe(200);
      for (const bad of ['abc', '0', '-5', '101', '2.5']) {
        expect((await call('get', `${url}?limit=${bad}`, pm)).status).toBe(400);
      }
    });

    it('VIEWER görevleri, istatistikleri ve aktivite akışını okuyabilir', async () => {
      const tasks = await call('get', `/tasks/project/${projectA}`, viewer);
      expect(tasks.status).toBe(200);
      expect(bodyOf<Entity[]>(tasks).map((t) => t.id)).toEqual([taskA]);

      expect(
        (await call('get', `/stats/project/${projectA}`, viewer)).status,
      ).toBe(200);
      expect((await call('get', `/stats/team/${teamA}`, viewer)).status).toBe(
        200,
      );
      const act = await call('get', `/stats/team/${teamA}/activity`, viewer);
      expect(act.status).toBe(200);
      expect(bodyOf<{ action: string }[]>(act).map((a) => a.action)).toEqual(
        expect.arrayContaining(['"Görev A" görevi oluşturuldu']),
      );
    });
  });

  describe('başka ekibin kaynaklarına erişim', () => {
    it('başka ekibin görevlerini okuma → 403', async () => {
      const res = await call('get', `/tasks/project/${projectB}`, pm);
      expect(res.status).toBe(403);
    });

    it('başka ekibin görevini güncelleme/silme → 403', async () => {
      expect(
        (await call('patch', `/tasks/${taskB}`, pm, { title: 'x' })).status,
      ).toBe(403);
      expect((await call('delete', `/tasks/${taskB}`, pm)).status).toBe(403);
    });

    it('başka ekibin projesine, istatistiğine ve aktivitesine erişim → 403', async () => {
      expect((await call('get', `/projects/${projectB}`, pm)).status).toBe(403);
      expect((await call('get', `/projects/team/${teamB}`, pm)).status).toBe(
        403,
      );
      expect(
        (await call('post', '/projects', pm, { name: 'x', teamId: teamB }))
          .status,
      ).toBe(403);
      expect((await call('get', `/stats/project/${projectB}`, pm)).status).toBe(
        403,
      );
      expect((await call('get', `/stats/team/${teamB}`, pm)).status).toBe(403);
      expect(
        (await call('get', `/stats/team/${teamB}/activity`, pm)).status,
      ).toBe(403);
    });

    it('olmayan kayıtlar → 404', async () => {
      expect((await call('get', '/tasks/project/yok', pm)).status).toBe(404);
      expect((await call('delete', '/tasks/yok', pm)).status).toBe(404);
      expect(
        (await call('post', '/teams/yok/invite', pm, { email: member.email }))
          .status,
      ).toBe(404);
    });

    it('token olmadan → 401', async () => {
      expect((await call('get', `/tasks/project/${projectA}`)).status).toBe(
        401,
      );
    });
  });

  describe('rol kuralları', () => {
    it('VIEWER proje oluşturamaz → 403', async () => {
      const res = await call('post', '/projects', viewer, {
        name: 'x',
        teamId: teamA,
      });
      expect(res.status).toBe(403);
    });

    it('VIEWER görev oluşturamaz, güncelleyemez, silemez → 403', async () => {
      expect(
        (
          await call('post', '/tasks', viewer, {
            title: 'x',
            projectId: projectA,
          })
        ).status,
      ).toBe(403);
      expect(
        (await call('patch', `/tasks/${taskA}`, viewer, { status: 'DONE' }))
          .status,
      ).toBe(403);
      expect((await call('delete', `/tasks/${taskA}`, viewer)).status).toBe(
        403,
      );
    });

    it('PM olmayan davet edemez, rol değiştiremez, üye çıkaramaz → 403', async () => {
      expect(
        (
          await call('post', `/teams/${teamA}/invite`, member, {
            email: otherPm.email,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('patch', `/teams/${teamA}/members/${viewer.id}`, member, {
            role: 'MEMBER',
          })
        ).status,
      ).toBe(403);
      expect(
        (await call('delete', `/teams/${teamA}/members/${viewer.id}`, member))
          .status,
      ).toBe(403);
    });

    it('PM olmayan projeyi silemez → 403', async () => {
      expect(
        (await call('delete', `/projects/${projectA}`, member)).status,
      ).toBe(403);
    });

    it('geçersiz rol değeri → 400', async () => {
      const res = await call(
        'patch',
        `/teams/${teamA}/members/${viewer.id}`,
        pm,
        { role: 'OWNER' },
      );
      expect(res.status).toBe(400);
    });

    it('son PM ekipten çıkarılamaz ve rolü düşürülemez → 409', async () => {
      expect(
        (await call('delete', `/teams/${teamA}/members/${pm.id}`, pm)).status,
      ).toBe(409);
      expect(
        (
          await call('patch', `/teams/${teamA}/members/${pm.id}`, pm, {
            role: 'MEMBER',
          })
        ).status,
      ).toBe(409);
    });

    it('ikinci bir PM varken PM rolü düşürülebilir', async () => {
      const promote = await call(
        'patch',
        `/teams/${teamA}/members/${member.id}`,
        pm,
        { role: 'PM' },
      );
      expect(promote.status).toBe(200);
      const demote = await call(
        'patch',
        `/teams/${teamA}/members/${member.id}`,
        pm,
        { role: 'MEMBER' },
      );
      expect(demote.status).toBe(200);
      expect(bodyOf<{ role: string }>(demote).role).toBe('MEMBER');
    });

    it('başka ekipten kişiye görev atama → 400', async () => {
      expect(
        (
          await call('post', '/tasks', member, {
            title: 'x',
            projectId: projectA,
            assigneeId: otherPm.id,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('patch', `/tasks/${taskA}`, member, {
            assigneeId: otherPm.id,
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('WebSocket', () => {
    it('token olmadan bağlantı reddedilir', async () => {
      const err = await waitFor<Error>(connect(), 'connect_error');
      expect(err.message).toBe(WS_UNAUTHORIZED_MESSAGE);
    });

    it('geçersiz token ile bağlantı reddedilir', async () => {
      const err = await waitFor<Error>(connect('gecersiz'), 'connect_error');
      expect(err.message).toBe(WS_UNAUTHORIZED_MESSAGE);
    });

    it('üye olmayanın join:project isteği reddedilir', async () => {
      const socket = connect(otherPm.token);
      await waitFor(socket, 'connect');
      const errored = waitFor<{ projectId: string }>(socket, 'join:error');
      socket.emit('join:project', projectA);
      expect((await errored).projectId).toBe(projectA);
    });

    it('üye odaya katılır ve görev olaylarını alır', async () => {
      const socket = connect(viewer.token);
      await waitFor(socket, 'connect');
      const joined = waitFor<{ projectId: string }>(socket, 'joined');
      socket.emit('join:project', projectA);
      expect((await joined).projectId).toBe(projectA);

      const created = waitFor<{ title: string }>(socket, 'task:created');
      await call('post', '/tasks', member, {
        title: 'Canlı görev',
        projectId: projectA,
      });
      expect((await created).title).toBe('Canlı görev');
    });
  });

  describe('arşiv, dışa aktarma, bildirim ve hesap uç noktaları', () => {
    const doneTask = async (projectId: string, owner: TestUser) =>
      bodyOf<{ id: string }>(
        await call('post', '/tasks', owner, {
          projectId,
          title: 'Bitti',
          status: 'DONE',
        }),
      ).id;

    it('başka ekibin arşivine ve onay akışına erişim → 403', async () => {
      const t = await doneTask(projectB, otherPm);
      for (const action of [
        'approval-request',
        'approve',
        'reject',
        'restore',
      ]) {
        expect((await call('post', `/tasks/${t}/${action}`, pm)).status).toBe(
          403,
        );
      }
      expect(
        (await call('get', `/tasks/archive/team/${teamB}`, pm)).status,
      ).toBe(403);
    });

    it('rol kuralları: VIEWER onay isteyemez; onay/ret/geri yükleme/arşivden silme yalnızca PM', async () => {
      const t = await doneTask(projectA, pm);
      expect(
        (await call('post', `/tasks/${t}/approval-request`, viewer)).status,
      ).toBe(403);
      expect(
        (await call('post', `/tasks/${t}/approval-request`, member)).status,
      ).toBe(200);
      for (const u of [member, viewer]) {
        expect((await call('post', `/tasks/${t}/approve`, u)).status).toBe(403);
        expect((await call('post', `/tasks/${t}/reject`, u)).status).toBe(403);
      }
      expect((await call('post', `/tasks/${t}/approve`, pm)).status).toBe(200);
      for (const u of [member, viewer]) {
        expect((await call('post', `/tasks/${t}/restore`, u)).status).toBe(403);
        expect((await call('delete', `/tasks/${t}`, u)).status).toBe(403);
      }
      // arşivi her üye okuyabilir
      expect(
        (await call('get', `/tasks/archive/team/${teamA}`, viewer)).status,
      ).toBe(200);
    });

    it('dışa aktarma: her üye (VIEWER dahil), başka ekip 403, olmayan 404', async () => {
      expect(
        (await call('get', `/projects/${projectA}/export?format=json`, viewer))
          .status,
      ).toBe(200);
      expect(
        (await call('get', `/projects/${projectB}/export?format=json`, pm))
          .status,
      ).toBe(403);
      expect((await call('get', '/projects/yok/export', pm)).status).toBe(404);
    });

    it('bildirimler kişiseldir: başkasının bildirimi → 404', async () => {
      await call('post', '/tasks', pm, {
        projectId: projectA,
        title: 'Atama',
        assigneeId: member.id,
      });
      const mine = bodyOf<{ id: string }[]>(
        await call('get', '/notifications', member),
      );
      expect(mine.length).toBeGreaterThan(0);
      const id = mine[0].id;
      expect(
        (await call('patch', `/notifications/${id}/read`, pm)).status,
      ).toBe(404);
      expect((await call('delete', `/notifications/${id}`, pm)).status).toBe(
        404,
      );
      expect(
        bodyOf<{ id: string }[]>(await call('get', '/notifications', pm)).some(
          (n) => n.id === id,
        ),
      ).toBe(false);
    });

    it('hesap uç noktaları yalnızca kendi hesabını etkiler', async () => {
      const me = bodyOf<{ id: string }>(await call('get', '/users/me', viewer));
      expect(me.id).toBe(viewer.id);
      // gövdeye başka kimlik koymak işe yaramaz (whitelist)
      await call('patch', '/users/me', viewer, { name: 'İzleyici', id: pm.id });
      expect(
        bodyOf<{ name: string }>(await call('get', '/users/me', pm)).name,
      ).toBe('pm');
    });

    it('token olmadan → 401', async () => {
      for (const [m, path] of [
        ['get', `/tasks/archive/team/${teamA}`],
        ['post', `/tasks/${taskA}/approve`],
        ['get', `/projects/${projectA}/export`],
        ['get', '/notifications'],
        ['get', '/users/me'],
        ['patch', '/users/me/password'],
        ['delete', '/users/me'],
      ] as [Method, string][]) {
        expect((await call(m, path)).status).toBe(401);
      }
    });
  });

  describe('WebSocket oda ve oturum yaşam döngüsü', () => {
    it('rolü değişen kullanıcı ekibin proje odalarından çıkarılır', async () => {
      const observer = await joinedSocket(pm, projectA);
      const socket = await joinedSocket(viewer, projectA);

      const changed = waitFor<{ teamId: string; role: string }>(
        socket,
        'membership:changed',
      );
      await call('patch', `/teams/${teamA}/members/${viewer.id}`, pm, {
        role: 'MEMBER',
      });
      expect(await changed).toEqual({ teamId: teamA, role: 'MEMBER' });

      const seen = waitFor(observer, 'task:created');
      const notSeen = expectNoEvent(socket, 'task:created');
      await call('post', '/tasks', member, {
        title: 'R1',
        projectId: projectA,
      });
      await seen;
      await notSeen;

      // İstemci yeniden katılabilir; rol geri alınır.
      const rejoined = waitFor(socket, 'joined');
      socket.emit('join:project', projectA);
      await rejoined;
      await call('patch', `/teams/${teamA}/members/${viewer.id}`, pm, {
        role: 'VIEWER',
      });
    });

    it('PM üyeyi çıkarır; üye odadan düşer ve yeniden katılamaz', async () => {
      const observer = await joinedSocket(pm, projectA);
      const socket = await joinedSocket(viewer, projectA);

      const removed = waitFor<{ teamId: string }>(socket, 'membership:removed');
      const res = await call(
        'delete',
        `/teams/${teamA}/members/${viewer.id}`,
        pm,
      );
      expect(res.status).toBe(200);
      expect(await removed).toEqual({ teamId: teamA });

      const seen = waitFor(observer, 'task:created');
      const notSeen = expectNoEvent(socket, 'task:created');
      await call('post', '/tasks', member, {
        title: 'R2',
        projectId: projectA,
      });
      await seen;
      await notSeen;

      const denied = waitFor(socket, 'join:error');
      socket.emit('join:project', projectA);
      await denied;
    });

    it('token süresi dolunca sunucu bağlantıyı kapatır', async () => {
      const shortToken = app
        .get(JwtService)
        .sign({ sub: pm.id, email: pm.email }, { expiresIn: '1s' });
      const socket = connect(shortToken);
      await waitFor(socket, 'connect');
      const expired = waitFor<{ message: string }>(socket, 'auth:expired');
      const disconnected = waitFor<string>(socket, 'disconnect');
      expect((await expired).message).toBe('Oturum süresi doldu.');
      expect(await disconnected).toBe('io server disconnect');
    });
  });

  describe('silme akışları', () => {
    it('MEMBER görevi, PM projeyi siler', async () => {
      expect((await call('delete', `/tasks/${taskA}`, member)).status).toBe(
        200,
      );
      expect((await call('delete', `/projects/${projectA}`, pm)).status).toBe(
        200,
      );
    });
  });

  describe('şifre hash sızıntısı', () => {
    it('kayıt ve giriş yanıtında password yok', async () => {
      const res = await call('post', '/auth/login', undefined, {
        email: pm.email,
        password: 'secret123',
      });
      expect(res.status).toBe(201);
      expect(Object.keys(bodyOf<{ user: object }>(res).user).sort()).toEqual([
        'email',
        'id',
        'name',
      ]);
    });

    it('ekip listesinde password yok', async () => {
      const res = await call('get', '/teams/my', pm);
      expect(res.status).toBe(200);
      expect(res.text).not.toMatch(/password/i);
    });

    it('bu testlerde alınan hiçbir API yanıtında password yok', () => {
      expect(responses.length).toBeGreaterThan(50);
      const leaks = responses.filter((r) => /password/i.test(r.text));
      expect(leaks.map((l) => l.route)).toEqual([]);
    });
  });
});
