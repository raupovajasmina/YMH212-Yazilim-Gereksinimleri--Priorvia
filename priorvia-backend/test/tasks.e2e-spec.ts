import { bodyOf, E2eContext, TestUser } from './e2e-helpers';

interface TaskBody {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  assigneeId: string | null;
  assignee: { id: string; name: string; email: string } | null;
}

describe('Görev düzenleme (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let member: TestUser;
  let projectId: string;
  let taskId: string;

  beforeAll(async () => {
    ctx = await E2eContext.create();
    [pm, member] = await Promise.all(
      ['pm', 'member'].map((n) => ctx.register(n)),
    );
    const teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: member.email,
    });
    projectId = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'Proje',
        teamId,
        memberIds: [member.id],
      }),
    ).id;
  });

  afterAll(() => ctx.close());

  it('tüm alanlarla görev oluşturulur; atanan kişi yanıtta döner', async () => {
    const res = await ctx.call('post', '/tasks', member, {
      title: 'Rapor',
      description: 'Taslak',
      status: 'IN_PROGRESS',
      priority: 'HIGH',
      dueDate: '2027-03-01',
      projectId,
      assigneeId: member.id,
    });
    expect(res.status).toBe(201);
    const t = bodyOf<TaskBody>(res);
    expect(t).toMatchObject({ status: 'IN_PROGRESS', priority: 'HIGH' });
    expect(t.dueDate).toMatch(/^2027-03-01/);
    expect(t.assignee).toEqual({
      id: member.id,
      name: member.name,
      email: member.email,
    });
    taskId = t.id;
  });

  it('yalnızca durum gönderilirse diğer alanlar değişmez (sürükle-bırak)', async () => {
    const res = await ctx.call('patch', `/tasks/${taskId}`, member, {
      status: 'DONE',
    });
    expect(res.status).toBe(200);
    expect(bodyOf<TaskBody>(res)).toMatchObject({
      status: 'DONE',
      priority: 'HIGH',
      description: 'Taslak',
      assigneeId: member.id,
    });
  });

  it('durum değişikliği aktivite akışına okunur adla yazılır', async () => {
    const teamId = bodyOf<{ teamId: string }>(
      await ctx.call('get', `/projects/${projectId}`, pm),
    ).teamId;
    const res = await ctx.call('get', `/stats/team/${teamId}/activity`, pm);
    const latest = bodyOf<{ action: string; user: { id: string } }[]>(res)[0];
    expect(latest.action).toBe('"Rapor" görevi "Tamamlandı" durumuna taşındı');
    expect(latest.user.id).toBe(member.id);
  });

  it('null gönderilen açıklama, bitiş tarihi ve atanan kişi silinir', async () => {
    const res = await ctx.call('patch', `/tasks/${taskId}`, member, {
      description: null,
      dueDate: null,
      assigneeId: null,
    });
    expect(res.status).toBe(200);
    expect(bodyOf<TaskBody>(res)).toMatchObject({
      title: 'Rapor',
      description: null,
      dueDate: null,
      assigneeId: null,
      assignee: null,
    });
  });

  it('hata mesajları Türkçe karakterlidir', async () => {
    const missing = await ctx.call('patch', '/tasks/yok', pm, {
      status: 'DONE',
    });
    expect(missing.status).toBe(404);
    expect(bodyOf<{ message: string }>(missing).message).toBe(
      'Görev bulunamadı.',
    );
    const outsider = await ctx.register('outsider');
    const forbidden = await ctx.call('patch', `/tasks/${taskId}`, outsider, {
      status: 'DONE',
    });
    expect(forbidden.status).toBe(403);
    expect(bodyOf<{ message: string }>(forbidden).message).toBe(
      'Bu ekibin üyesi değilsiniz.',
    );

    const teamId = bodyOf<{ teamId: string }>(
      await ctx.call('get', `/projects/${projectId}`, pm),
    ).teamId;
    const again = await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: member.email,
    });
    expect(again.status).toBe(409);
    expect(bodyOf<{ message: string }>(again).message).toBe(
      'Kullanıcı zaten ekipte.',
    );
    const lastPm = await ctx.call(
      'patch',
      `/teams/${teamId}/members/${pm.id}`,
      pm,
      { role: 'MEMBER' },
    );
    expect(lastPm.status).toBe(409);
    expect(bodyOf<{ message: string }>(lastPm).message).toMatch(
      /^Ekibin son Proje Yöneticisi/,
    );
    const activity = await ctx.call(
      'get',
      `/stats/team/${teamId}/activity?limit=100`,
      pm,
    );
    const actions = bodyOf<{ action: string }[]>(activity).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        '"Ekip" ekibi oluşturuldu',
        'member ekibe davet edildi',
      ]),
    );
    expect(actions.join('\n')).not.toMatch(/tak[ıi]m/i);
  });

  it.each([
    ['title', null],
    ['title', ''],
    ['status', null],
    ['priority', null],
    ['status', 'PENDING_APPROVAL'],
  ])('%s = %p → 400', async (field, value) => {
    const res = await ctx.call('patch', `/tasks/${taskId}`, pm, {
      [field]: value,
    });
    expect(res.status).toBe(400);
  });
});
