import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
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
      action: 'Silinmiş kullanıcı hesabını sildi ve ekipten ayrıldı',
      user: null,
    });
    expect(activity.some((a) => a.action.includes('"Onun görevi"'))).toBe(true);

    // tek üyeli ekip ve projesi silindi
    const other = await ctx.register('baska');
    expect(
      (await ctx.call('get', `/projects/${soloProject}`, other)).status,
    ).toBe(404);
  });

  describe('KVKK: silinen kişinin adı aktivite kayıtlarından çıkarılır', () => {
    const uniq = () => `Kvkk ${randomUUID().slice(0, 8)}`;
    const actions = async (teamId: string, viewer: TestUser) =>
      bodyOf<{ action: string; user: { id: string } | null }[]>(
        await ctx.call(
          'get',
          `/stats/team/${teamId}/activity?limit=100`,
          viewer,
        ),
      );
    const registerNamed = async (name: string) => {
      const u = await ctx.register('gecici');
      await ctx.call('patch', '/users/me', u, { name });
      return { ...u, name };
    };

    it('kişiyle ilgili kayıtlar (davet, rol, çıkarma) ve kendi işlemleri; ad sonradan değişmiş olsa da', async () => {
      const oldName = uniq();
      const newName = uniq();
      const pm = await ctx.register('kvkkpm');
      const other = await registerNamed(uniq());
      const leaver = await registerNamed(oldName);

      // Ekip T: davet, rol değişikliği, leaver'ın kendi işlemi; başkasının kaydı
      const teamT = await team(pm, 'KVKK T', leaver, other);
      await ctx.call('patch', `/teams/${teamT}/members/${leaver.id}`, pm, {
        role: 'VIEWER',
      });
      // ad değişir: sonraki kayıtlarda yeni ad geçer
      await ctx.call('patch', '/users/me', leaver, { name: newName });
      await ctx.call('patch', `/teams/${teamT}/members/${leaver.id}`, pm, {
        role: 'MEMBER',
      });
      const projectId = bodyOf<{ id: string }>(
        await ctx.call('post', '/projects', pm, { name: 'P', teamId: teamT }),
      ).id;
      await ctx.call('post', '/tasks', leaver, {
        projectId,
        title: 'Kendi görevi',
      });
      // kullanıcıların yazdığı başlıklara dokunulmaz
      await ctx.call('post', '/tasks', pm, {
        projectId,
        title: `${newName} için not`,
      });

      // Ekip R: davet edilip çıkarıldı (artık üye değil)
      const teamR = await team(pm, 'KVKK R', leaver);
      await ctx.call('delete', `/teams/${teamR}/members/${leaver.id}`, pm);

      const del = await ctx.call('delete', '/users/me', leaver, {
        password: 'secret123',
      });
      expect(del.status).toBe(200);

      const t = await actions(teamT, pm);
      const texts = t.map((a) => a.action);
      expect(texts).toEqual(
        expect.arrayContaining([
          'Silinmiş kullanıcı ekibe davet edildi',
          'Silinmiş kullanıcı kullanıcısının rolü VIEWER olarak değiştirildi',
          'Silinmiş kullanıcı kullanıcısının rolü MEMBER olarak değiştirildi',
          'Silinmiş kullanıcı hesabını sildi ve ekipten ayrıldı',
          `${other.name} ekibe davet edildi`,
          `"${newName} için not" görevi oluşturuldu`,
        ]),
      );
      // eski ve yeni ad yalnızca kullanıcının yazdığı başlıkta kalır
      const leaks = texts.filter(
        (x) => x.includes(oldName) || x.includes(newName),
      );
      expect(leaks).toEqual([`"${newName} için not" görevi oluşturuldu`]);
      // kendi işlemi: metin aynı, yapan boş (arayüz "Silinmiş kullanıcı" gösterir)
      expect(
        t.find((a) => a.action === '"Kendi görevi" görevi oluşturuldu')?.user,
      ).toBeNull();

      const r = (await actions(teamR, pm)).map((a) => a.action);
      expect(r).toEqual(
        expect.arrayContaining([
          'Silinmiş kullanıcı ekibe davet edildi',
          'Silinmiş kullanıcı ekipten çıkarıldı',
        ]),
      );
      expect(r.some((x) => x.includes(oldName))).toBe(false);

      const prisma = ctx.app.get(PrismaService);
      expect(
        await prisma.activityLog.count({ where: { subjectUserId: leaver.id } }),
      ).toBe(0);
    });

    it('alan eklenmeden önceki eski kayıtlar: ad tekse hepsi, aynı adda başkası varsa yalnızca güvenli ekipler', async () => {
      const prisma = ctx.app.get(PrismaService);
      const legacy = (action: string, teamId: string) =>
        prisma.activityLog.create({ data: { action, teamId } }); // subjectUserId yok

      // 1) Ad tek: kişinin artık üyesi olmadığı ekipteki eski kayıt da değişir
      const solo = uniq();
      const pm = await ctx.register('eskipm');
      const a = await registerNamed(solo);
      const teamA = await team(pm, 'Eski A', a);
      const teamGone = await team(pm, 'Eski B');
      await legacy(`${solo} ekibe davet edildi`, teamA);
      await legacy(`${solo} ekipten çıkarıldı`, teamGone);
      await ctx.call('delete', '/users/me', a, { password: 'secret123' });
      const textsA = (await actions(teamA, pm)).map((x) => x.action);
      expect(textsA.filter((x) => x.includes(solo))).toEqual([]);
      expect(
        textsA.filter((x) => x === 'Silinmiş kullanıcı ekibe davet edildi'),
      ).toHaveLength(2); // bağlı davet kaydı + eski kayıt
      expect((await actions(teamGone, pm)).map((x) => x.action)).toContain(
        'Silinmiş kullanıcı ekipten çıkarıldı',
      );

      // 2) Aynı adda iki kişi: belirsiz kayıtlara dokunulmaz
      const shared = uniq();
      const leaver = await registerNamed(shared);
      const twin = await registerNamed(shared);
      const mine = await team(pm, 'Benim', leaver);
      const both = await team(pm, 'İkimiz', leaver, twin);
      const twins = await team(pm, 'Onun', twin);
      await legacy(`${shared} ekibe davet edildi`, mine);
      await legacy(`${shared} ekibe davet edildi`, both);
      await legacy(`${shared} ekibe davet edildi`, twins);
      await ctx.call('delete', '/users/me', leaver, { password: 'secret123' });

      const count = async (teamId: string, text: string) =>
        (await actions(teamId, pm)).filter((x) => x.action === text).length;
      const named = `${shared} ekibe davet edildi`;
      const anon = 'Silinmiş kullanıcı ekibe davet edildi';
      // yalnızca kişinin olduğu ekip: bağlı + eski kayıt anonim
      expect(await count(mine, named)).toBe(0);
      expect(await count(mine, anon)).toBe(2);
      // ikisinin de olduğu ekip: kişinin bağlı kaydı anonim; eski kayıt belirsiz, kalır
      expect(await count(both, anon)).toBe(1);
      expect(await count(both, named)).toBe(2); // ikizin daveti + eski kayıt
      // yalnızca ikizin olduğu ekip: hiçbir şey değişmez
      expect(await count(twins, named)).toBe(2);
      expect(await count(twins, anon)).toBe(0);
    });
  });

  describe('KVKK: silinen kişinin adı başkalarının bildirimlerinden çıkarılır', () => {
    const uniq = () => `Bildirim ${randomUUID().slice(0, 8)}`;
    const registerNamed = async (name: string) => {
      const u = await ctx.register('gecici');
      await ctx.call('patch', '/users/me', u, { name });
      return { ...u, name };
    };
    const messages = async (u: TestUser) =>
      bodyOf<{ message: string; type: string }[]>(
        await ctx.call('get', '/notifications', u),
      ).map((n) => n.message);

    it('atama ve arşiv onayı bildirimleri; ad sonradan değişmiş olsa da', async () => {
      const oldName = uniq();
      const newName = uniq();
      const pm = await ctx.register('bpm');
      const mate = await registerNamed(uniq());
      const leaver = await registerNamed(oldName);
      const teamId = await team(pm, 'Bildirim Ekibi', mate, leaver);
      // leaver ikinci PM (silinebilsin ve onay/ret verebilsin)
      await ctx.call('patch', `/teams/${teamId}/members/${leaver.id}`, pm, {
        role: 'PM',
      });
      const projectId = bodyOf<{ id: string }>(
        await ctx.call('post', '/projects', pm, {
          name: 'P',
          teamId,
          memberIds: [mate.id, leaver.id],
        }),
      ).id;
      const task = async (owner: TestUser, title: string, extra = {}) =>
        bodyOf<{ id: string }>(
          await ctx.call('post', '/tasks', owner, {
            projectId,
            title,
            ...extra,
          }),
        ).id;

      // eski adla: atama
      await task(leaver, 'Rapor', { assigneeId: mate.id });
      await ctx.call('patch', '/users/me', leaver, { name: newName });
      // yeni adla: başlığında kendi adı geçen atama, onay ve ret
      await task(leaver, `${newName} ile toplantı`, { assigneeId: mate.id });
      const a1 = await task(pm, 'Onaylanacak', { status: 'DONE' });
      const a2 = await task(pm, 'Reddedilecek', { status: 'DONE' });
      await ctx.call('post', `/tasks/${a1}/approval-request`, mate);
      await ctx.call('post', `/tasks/${a2}/approval-request`, mate);
      await ctx.call('post', `/tasks/${a1}/approve`, leaver);
      await ctx.call('post', `/tasks/${a2}/reject`, leaver);
      // başkasının bildirimi
      await task(pm, 'Başkasından', { assigneeId: mate.id });

      expect(
        (
          await ctx.call('delete', '/users/me', leaver, {
            password: 'secret123',
          })
        ).status,
      ).toBe(200);

      const m = await messages(mate);
      expect(m).toEqual(
        expect.arrayContaining([
          'Silinmiş kullanıcı size "Rapor" görevini atadı.',
          `Silinmiş kullanıcı size "${newName} ile toplantı" görevini atadı.`,
          'Silinmiş kullanıcı, "Onaylanacak" görevinin arşivlenmesini onayladı.',
          'Silinmiş kullanıcı, "Reddedilecek" görevinin arşiv isteğini reddetti.',
          'bpm size "Başkasından" görevini atadı.',
        ]),
      );
      // ad yalnızca kullanıcının yazdığı başlıkta kalır
      expect(
        m.filter((x) => x.includes(oldName) || x.includes(newName)),
      ).toEqual([
        `Silinmiş kullanıcı size "${newName} ile toplantı" görevini atadı.`,
      ]);
      // PM'in bildirimleri (mate'in istekleri) etkilenmez
      expect(await messages(pm)).toEqual(
        expect.arrayContaining([
          `${mate.name}, "Onaylanacak" görevi için arşiv onayı istiyor.`,
        ]),
      );
      const prisma = ctx.app.get(PrismaService);
      expect(
        await prisma.notification.count({ where: { actorId: leaver.id } }),
      ).toBe(0);
    });

    it('alan eklenmeden önceki eski bildirimler: ad tekse hepsi, aynı adda başkası varsa yalnızca güvenli alıcılar', async () => {
      const prisma = ctx.app.get(PrismaService);
      const legacy = (userId: string, message: string) =>
        prisma.notification.create({
          data: { userId, type: 'TASK_ASSIGNED', message }, // actorId yok
        });

      // 1) Ad tek: ekip paylaşmayan alıcıdaki eski bildirim de değişir
      const solo = uniq();
      const a = await registerNamed(solo);
      const stranger = await ctx.register('yabanci');
      await legacy(stranger.id, `${solo} size "Eski" görevini atadı.`);
      // adın yalnızca başı eşleşen başka bir kişi: dokunulmaz
      await legacy(stranger.id, `${solo}x size "Başka" görevini atadı.`);
      await ctx.call('delete', '/users/me', a, { password: 'secret123' });
      expect(await messages(stranger)).toEqual(
        expect.arrayContaining([
          'Silinmiş kullanıcı size "Eski" görevini atadı.',
          `${solo}x size "Başka" görevini atadı.`,
        ]),
      );

      // 2) Aynı adda iki kişi
      const shared = uniq();
      const leaver = await registerNamed(shared);
      const twin = await registerNamed(shared);
      const pm = await ctx.register('epm');
      const onlyMine = await ctx.register('benimki');
      const nearTwin = await ctx.register('ikizinki');
      const otherPm = await ctx.register('opm');
      await team(pm, 'Benim', leaver, onlyMine);
      await team(otherPm, 'İkizin', twin, nearTwin);
      const msg = `${shared} size "Belirsiz" görevini atadı.`;
      await legacy(onlyMine.id, msg);
      await legacy(nearTwin.id, msg);
      await ctx.call('delete', '/users/me', leaver, { password: 'secret123' });

      expect(await messages(onlyMine)).toContain(
        'Silinmiş kullanıcı size "Belirsiz" görevini atadı.',
      );
      expect(await messages(nearTwin)).toContain(msg);
    });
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
