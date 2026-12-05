import { bodyOf, E2eContext, TestUser } from './e2e-helpers';

interface ProjectBody {
  id: string;
  name: string;
  description: string | null;
  color: string;
  budget: number;
  deadline: string | null;
  members: { user: { id: string } }[];
}

describe('Projeler ve proje üyeleri (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let member: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let teamId: string;
  let projectId: string;

  beforeAll(async () => {
    ctx = await E2eContext.create();
    [pm, member, viewer, outsider] = await Promise.all(
      ['pm', 'member', 'viewer', 'outsider'].map((n) => ctx.register(n)),
    );
    teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: member.email,
    });
    const inv = await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: viewer.email,
      role: 'VIEWER',
    });
    expect(bodyOf<{ role: string }>(inv).role).toBe('VIEWER');
  });

  it('davette geçersiz rol → 400', async () => {
    const res = await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: outsider.email,
      role: 'OWNER',
    });
    expect(res.status).toBe(400);
  });

  afterAll(() => ctx.close());

  it('proje renk, bütçe, bitiş tarihi ve üyelerle oluşturulur', async () => {
    const res = await ctx.call('post', '/projects', member, {
      name: 'Web',
      description: 'Arayüz',
      teamId,
      color: 'purple',
      budget: 1500,
      deadline: '2027-01-31',
      memberIds: [pm.id, member.id],
    });
    expect(res.status).toBe(201);
    const p = bodyOf<ProjectBody>(res);
    expect(p).toMatchObject({ color: 'purple', budget: 1500 });
    expect(p.deadline).toMatch(/^2027-01-31/);
    expect(p.members.map((m) => m.user.id).sort()).toEqual(
      [pm.id, member.id].sort(),
    );
    projectId = p.id;
  });

  it('projeyi oluşturan kişi otomatik proje üyesi olur', async () => {
    const res = await ctx.call('post', '/projects', pm, {
      name: 'Tek',
      teamId,
    });
    expect(res.status).toBe(201);
    const p = bodyOf<ProjectBody>(res);
    expect(p.members.map((m) => m.user.id)).toEqual([pm.id]);
    await ctx.call('delete', `/projects/${p.id}`, pm);
  });

  it('görev yalnızca proje üyelerine atanabilir; ekip üyesi olsa da değilse 400', async () => {
    // Projede: pm, member. viewer ekipte ama projede değil.
    const bad = await ctx.call('post', '/tasks', member, {
      title: 'x',
      projectId,
      assigneeId: viewer.id,
    });
    expect(bad.status).toBe(400);
    expect(bodyOf<{ message: string }>(bad).message).toBe(
      'Görev yalnızca projenin üyelerinden birine atanabilir.',
    );

    const ok = await ctx.call('post', '/tasks', member, {
      title: 'Atanan',
      projectId,
      assigneeId: pm.id,
    });
    expect(ok.status).toBe(201);
    const taskId = bodyOf<{ id: string }>(ok).id;

    const badUpdate = await ctx.call('patch', `/tasks/${taskId}`, member, {
      assigneeId: viewer.id,
    });
    expect(badUpdate.status).toBe(400);
    await ctx.call('delete', `/tasks/${taskId}`, member);
  });

  it('geçersiz renk, negatif bütçe veya ekip dışı üye → 400', async () => {
    for (const extra of [
      { color: 'pink' },
      { budget: -1 },
      { memberIds: [outsider.id] },
    ]) {
      const res = await ctx.call('post', '/projects', pm, {
        name: 'x',
        teamId,
        ...extra,
      });
      expect(res.status).toBe(400);
    }
  });

  it('ekibin projeleri listesi üyeleri ve görev özetini içerir', async () => {
    const res = await ctx.call('get', `/projects/team/${teamId}`, viewer);
    expect(res.status).toBe(200);
    const [p] = bodyOf<(ProjectBody & { tasks: unknown[] })[]>(res);
    expect(p.id).toBe(projectId);
    expect(p.members).toHaveLength(2);
    expect(p.tasks).toEqual([]);
  });

  it('GET /projects/:id/members üyeleri ekip rolleriyle döndürür', async () => {
    const res = await ctx.call('get', `/projects/${projectId}/members`, viewer);
    expect(res.status).toBe(200);
    const members = bodyOf<{ id: string; role: string; email: string }[]>(res);
    expect(members).toEqual(
      expect.arrayContaining([
        { id: pm.id, name: 'pm', email: pm.email, role: 'PM' },
        { id: member.id, name: 'member', email: member.email, role: 'MEMBER' },
      ]),
    );
    expect(res.text).not.toMatch(/password/i);

    const denied = await ctx.call(
      'get',
      `/projects/${projectId}/members`,
      outsider,
    );
    expect(denied.status).toBe(403);
  });

  it('MEMBER projeyi günceller; projeden çıkanın görev ataması boşalır', async () => {
    const task = bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', member, {
        title: 'Üyenin görevi',
        projectId,
        assigneeId: member.id,
      }),
    );
    const res = await ctx.call('patch', `/projects/${projectId}`, member, {
      name: 'Web v2',
      budget: 2000,
      memberIds: [viewer.id],
    });
    expect(res.status).toBe(200);
    const p = bodyOf<ProjectBody>(res);
    expect(p).toMatchObject({ name: 'Web v2', budget: 2000, color: 'purple' });
    expect(p.members.map((m) => m.user.id)).toEqual([viewer.id]);

    const tasks = bodyOf<{ id: string; assigneeId: string | null }[]>(
      await ctx.call('get', `/tasks/project/${projectId}`, pm),
    );
    expect(tasks.find((t) => t.id === task.id)?.assigneeId).toBeNull();
    await ctx.call('delete', `/tasks/${task.id}`, pm);
  });

  it('düzenlemede null gönderilen isteğe bağlı alanlar silinir veya varsayılana döner', async () => {
    const created = bodyOf<ProjectBody>(
      await ctx.call('post', '/projects', pm, {
        name: 'Temizlenecek',
        teamId,
        description: 'aciklama',
        color: 'red',
        budget: 900,
        deadline: '2027-05-01',
      }),
    );

    // Gönderilmeyen alanlar değişmez
    const untouched = await ctx.call('patch', `/projects/${created.id}`, pm, {
      name: 'Temizlenecek 2',
    });
    expect(bodyOf<ProjectBody>(untouched)).toMatchObject({
      description: 'aciklama',
      color: 'red',
      budget: 900,
    });
    expect(bodyOf<ProjectBody>(untouched).deadline).toMatch(/^2027-05-01/);

    // null → silinir / varsayılan; '' açıklama da silinir
    const cleared = await ctx.call('patch', `/projects/${created.id}`, pm, {
      description: '',
      color: null,
      budget: null,
      deadline: null,
    });
    expect(cleared.status).toBe(200);
    expect(bodyOf<ProjectBody>(cleared)).toMatchObject({
      name: 'Temizlenecek 2',
      description: null,
      color: 'blue',
      budget: 0,
      deadline: null,
    });

    // Ad silinemez
    const noName = await ctx.call('patch', `/projects/${created.id}`, pm, {
      name: null,
    });
    expect(noName.status).toBe(400);
    await ctx.call('delete', `/projects/${created.id}`, pm);
  });

  it('VIEWER ve ekip dışı kullanıcı güncelleyemez → 403; olmayan proje → 404', async () => {
    expect(
      (await ctx.call('patch', `/projects/${projectId}`, viewer, { name: 'x' }))
        .status,
    ).toBe(403);
    expect(
      (
        await ctx.call('patch', `/projects/${projectId}`, outsider, {
          name: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (await ctx.call('patch', '/projects/yok', pm, { name: 'x' })).status,
    ).toBe(404);
  });

  it('ekipten çıkarılan kullanıcı proje üyeliğini ve görev atamalarını kaybeder', async () => {
    const task = bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', pm, {
        title: 'Atanan',
        projectId,
        assigneeId: viewer.id,
      }),
    );
    expect(
      (await ctx.call('delete', `/teams/${teamId}/members/${viewer.id}`, pm))
        .status,
    ).toBe(200);

    const members = bodyOf<unknown[]>(
      await ctx.call('get', `/projects/${projectId}/members`, pm),
    );
    expect(members).toEqual([]);
    const tasks = bodyOf<{ id: string; assigneeId: string | null }[]>(
      await ctx.call('get', `/tasks/project/${projectId}`, pm),
    );
    expect(tasks.find((t) => t.id === task.id)?.assigneeId).toBeNull();
  });
});
