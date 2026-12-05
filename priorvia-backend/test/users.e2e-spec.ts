import { bodyOf, E2eContext, TestUser, waitFor } from './e2e-helpers';

interface Me {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

describe('Kullanıcı hesabı /users/me (e2e)', () => {
  let ctx: E2eContext;

  const team = async (
    owner: TestUser,
    name: string,
    ...members: TestUser[]
  ) => {
    const id = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', owner, { name }),
    ).id;
    for (const m of members) {
      await ctx.call('post', `/teams/${id}/invite`, owner, { email: m.email });
    }
    return id;
  };
  const login = (u: TestUser, password: string) =>
    ctx.call('post', '/auth/login', undefined, { email: u.email, password });

  beforeAll(async () => {
    ctx = await E2eContext.create({ listen: true });
  });
  afterAll(() => ctx.close());

  it('GET/PATCH: profil okunur, ad güncellenir (şifre hash’i dönmez)', async () => {
    const u = await ctx.register('ayse');
    const me = await ctx.call('get', '/users/me', u);
    expect(me.status).toBe(200);
    expect(bodyOf<Me>(me)).toMatchObject({
      id: u.id,
      name: 'ayse',
      email: u.email,
    });
    expect(me.body).not.toHaveProperty('password');

    const upd = await ctx.call('patch', '/users/me', u, {
      name: '  Ayşe Yılmaz ',
    });
    expect(upd.status).toBe(200);
    expect(bodyOf<Me>(upd).name).toBe('Ayşe Yılmaz');
    expect(upd.body).not.toHaveProperty('password');

    const empty = await ctx.call('patch', '/users/me', u, { name: '   ' });
    expect(empty.status).toBe(400);
    expect(JSON.stringify(empty.body)).toContain('Ad boş olamaz.');
    // e-posta gibi diğer alanlar değiştirilemez (whitelist)
    await ctx.call('patch', '/users/me', u, { name: 'Ayşe', email: 'x@y.z' });
    expect(bodyOf<Me>(await ctx.call('get', '/users/me', u)).email).toBe(
      u.email,
    );
  });

  it('ad değişince ekip arkadaşlarına member:updated gider', async () => {
    const pm = await ctx.register('pm');
    const mate = await ctx.register('mate');
    const teamId = await team(pm, 'Ad Ekibi', mate);
    const socket = await ctx.connect(pm);
    const ev = waitFor<{ teamId: string; userId: string }>(
      socket,
      'member:updated',
    );
    await ctx.call('patch', '/users/me', mate, { name: 'Yeni Ad' });
    expect(await ev).toMatchObject({ teamId, userId: mate.id, role: 'MEMBER' });
  });

  it('şifre değiştirme: eski şifre şart (yanlışsa 400, 401 değil)', async () => {
    const u = await ctx.register('sifre');
    const wrong = await ctx.call('patch', '/users/me/password', u, {
      currentPassword: 'yanlis1',
      newPassword: 'yenisifre',
    });
    expect(wrong.status).toBe(400);
    expect(bodyOf<{ message: string }>(wrong).message).toBe(
      'Mevcut şifre hatalı.',
    );

    const short = await ctx.call('patch', '/users/me/password', u, {
      currentPassword: 'secret123',
      newPassword: '123',
    });
    expect(short.status).toBe(400);
    const same = await ctx.call('patch', '/users/me/password', u, {
      currentPassword: 'secret123',
      newPassword: 'secret123',
    });
    expect(same.status).toBe(400);

    const ok = await ctx.call('patch', '/users/me/password', u, {
      currentPassword: 'secret123',
      newPassword: 'yenisifre',
    });
    expect(ok.status).toBe(200);
    expect((await login(u, 'secret123')).status).toBe(401);
    expect((await login(u, 'yenisifre')).status).toBe(201);
  });

  it('hesap silme: şifre onayı; yanlışsa 400 ve hesap kalır', async () => {
    const u = await ctx.register('silinmeyen');
    expect((await ctx.call('delete', '/users/me', u, {})).status).toBe(400);
    const wrong = await ctx.call('delete', '/users/me', u, {
      password: 'yanlis',
    });
    expect(wrong.status).toBe(400);
    expect(bodyOf<{ message: string }>(wrong).message).toBe(
      'Şifre hatalı; hesap silinmedi.',
    );
    expect((await ctx.call('get', '/users/me', u)).status).toBe(200);
  });

  it('ekibin tek PM’i önce rolü devretmeli (409); devredince silinebilir', async () => {
    const pm = await ctx.register('tekpm');
    const mate = await ctx.register('arkadas');
    const teamId = await team(pm, 'Devir Ekibi', mate);

    const blocked = await ctx.call('delete', '/users/me', pm, {
      password: 'secret123',
    });
    expect(blocked.status).toBe(409);
    expect(bodyOf<{ message: string }>(blocked).message).toBe(
      '"Devir Ekibi" ekibinin tek PM\'isiniz. Hesabınızı silmeden önce PM rolünü başka bir üyeye devredin.',
    );
    expect((await ctx.call('get', '/users/me', pm)).status).toBe(200);

    await ctx.call('patch', `/teams/${teamId}/members/${mate.id}`, pm, {
      role: 'PM',
    });
    const ok = await ctx.call('delete', '/users/me', pm, {
      password: 'secret123',
    });
    expect(ok.status).toBe(200);
    const teams = bodyOf<{ id: string; members: { userId: string }[] }[]>(
      await ctx.call('get', '/teams/my', mate),
    );
    const t = teams.find((x) => x.id === teamId)!;
    expect(t.members.map((m) => m.userId)).toEqual([mate.id]);
  });

  it('silme: atanan görevler boşalır, oluşturulanlar ve aktivite kalır; tek üyeli ekip silinir; oturum ve socket kapanır', async () => {
    const pm = await ctx.register('yonetici');
    const leaver = await ctx.register('ayrilan');
    const sharedTeam = await team(pm, 'Ortak', leaver);
    const soloTeam = await team(leaver, 'Yalnız');
    const projectId = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'P',
        teamId: sharedTeam,
        memberIds: [leaver.id],
      }),
    ).id;
    const soloProject = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', leaver, {
        name: 'S',
        teamId: soloTeam,
      }),
    ).id;
    const assigned = bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', pm, {
        projectId,
        title: 'Atanmış',
        assigneeId: leaver.id,
      }),
    ).id;
    const created = bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', leaver, {
        projectId,
        title: 'Onun görevi',
      }),
    ).id;

    const pmSocket = await ctx.connect(pm);
    pmSocket.emit('join:project', projectId);
    await waitFor(pmSocket, 'joined');
    const leaverSocket = await ctx.connect(leaver);
    const removed = waitFor<{ teamId: string; userId: string }>(
      pmSocket,
      'member:removed',
    );
    const taskUpdated = waitFor<{ id: string; assigneeId: string | null }>(
      pmSocket,
      'task:updated',
    );
    const disconnected = waitFor<string>(leaverSocket, 'disconnect');

    const res = await ctx.call('delete', '/users/me', leaver, {
      password: 'secret123',
    });
    expect(res.status).toBe(200);
    expect(bodyOf<{ message: string }>(res).message).toBe('Hesabınız silindi.');

    expect(await removed).toEqual({ teamId: sharedTeam, userId: leaver.id });
    expect(await taskUpdated).toMatchObject({ id: assigned, assigneeId: null });
    await disconnected;

    // eski token artık geçersiz; giriş yapılamaz
    expect((await ctx.call('get', '/users/me', leaver)).status).toBe(401);
    expect((await login(leaver, 'secret123')).status).toBe(401);

    const tasks = bodyOf<
      { id: string; assigneeId: string | null; creatorId: string | null }[]
    >(await ctx.call('get', `/tasks/project/${projectId}`, pm));
    expect(tasks.find((t) => t.id === assigned)?.assigneeId).toBeNull();
    expect(tasks.find((t) => t.id === created)?.creatorId).toBeNull();

    const activity = bodyOf<{ action: string; user: unknown }[]>(
      await ctx.call('get', `/stats/team/${sharedTeam}/activity`, pm),
    );
    expect(activity[0]).toMatchObject({
      action: 'ayrilan hesabını sildi ve ekipten ayrıldı',
      user: null,
    });
    expect(activity.some((a) => a.action.includes('"Onun görevi"'))).toBe(true);

    // tek üyeli ekip ve projesi silindi
    const other = await ctx.register('baska');
    expect(
      (await ctx.call('get', `/projects/${soloProject}`, other)).status,
    ).toBe(404);
  });

  it('girişsiz istekler 401', async () => {
    expect((await ctx.call('get', '/users/me')).status).toBe(401);
    expect(
      (await ctx.call('patch', '/users/me', undefined, { name: 'x' })).status,
    ).toBe(401);
    expect(
      (await ctx.call('delete', '/users/me', undefined, { password: 'x' }))
        .status,
    ).toBe(401);
  });
});
