import {
  bodyOf,
  E2eContext,
  expectNoEvent,
  TestUser,
  waitFor,
} from './e2e-helpers';

interface TaskBody {
  id: string;
  status: string;
  archivedAt: string | null;
  approvalRequested: boolean;
  approvalRequestedById: string | null;
}
interface NotificationBody {
  type: string;
  message: string;
  taskId: string | null;
}

describe('Arşiv ve PM onayı (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let member: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let teamId: string;
  let projectId: string;

  const createTask = async (title: string, status = 'DONE') =>
    bodyOf<TaskBody>(
      await ctx.call('post', '/tasks', pm, { projectId, title, status }),
    ).id;
  const notifs = async (user: TestUser) =>
    bodyOf<NotificationBody[]>(await ctx.call('get', '/notifications', user));
  const projectTaskIds = async () =>
    bodyOf<TaskBody[]>(
      await ctx.call('get', `/tasks/project/${projectId}`, pm),
    ).map((t) => t.id);
  const archiveIds = async (user: TestUser = pm) =>
    bodyOf<TaskBody[]>(
      await ctx.call('get', `/tasks/archive/team/${teamId}`, user),
    ).map((t) => t.id);

  beforeAll(async () => {
    ctx = await E2eContext.create({ listen: true });
    [pm, member, viewer, outsider] = await Promise.all(
      ['pm', 'member', 'viewer', 'outsider'].map((n) => ctx.register(n)),
    );
    teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: member.email,
    });
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: viewer.email,
      role: 'VIEWER',
    });
    projectId = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'Proje',
        teamId,
        memberIds: [member.id, viewer.id],
      }),
    ).id;
  });

  afterAll(() => ctx.close());

  it('MEMBER onay ister → PM bildirim alır; PM onaylayınca görev arşive gider', async () => {
    const id = await createTask('Rapor');
    const pmSocket = await ctx.connect(pm);
    const liveNotif = waitFor<NotificationBody>(pmSocket, 'notification:new');

    const req = await ctx.call('post', `/tasks/${id}/approval-request`, member);
    expect(req.status).toBe(200);
    expect(bodyOf<TaskBody>(req)).toMatchObject({
      approvalRequested: true,
      approvalRequestedById: member.id,
      archivedAt: null,
    });
    expect(await liveNotif).toMatchObject({
      type: 'APPROVAL_REQUESTED',
      message: 'member, "Rapor" görevi için arşiv onayı istiyor.',
      taskId: id,
    });

    // aynı istek ikinci kez → 409
    expect(
      (await ctx.call('post', `/tasks/${id}/approval-request`, member)).status,
    ).toBe(409);

    const memberSocket = await ctx.connect(member);
    const liveUpdate = waitFor<TaskBody>(memberSocket, 'task:updated');
    memberSocket.emit('join:project', projectId);
    await new Promise((r) => setTimeout(r, 100));
    const ok = await ctx.call('post', `/tasks/${id}/approve`, pm);
    expect(ok.status).toBe(200);
    const archived = bodyOf<TaskBody>(ok);
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.approvalRequested).toBe(false);
    expect((await liveUpdate).archivedAt).not.toBeNull();

    expect(await projectTaskIds()).not.toContain(id);
    expect(await archiveIds()).toContain(id);
    expect(await archiveIds(member)).toContain(id);
    expect(await notifs(member)).toContainEqual(
      expect.objectContaining({
        type: 'APPROVAL_APPROVED',
        message: 'pm, "Rapor" görevinin arşivlenmesini onayladı.',
      }),
    );
  });

  it('PM reddedince istek kalkar, görev panoda kalır ve isteyen bilgilendirilir', async () => {
    const id = await createTask('Sunum');
    await ctx.call('post', `/tasks/${id}/approval-request`, member);
    const res = await ctx.call('post', `/tasks/${id}/reject`, pm);
    expect(res.status).toBe(200);
    expect(bodyOf<TaskBody>(res)).toMatchObject({
      approvalRequested: false,
      approvalRequestedById: null,
      archivedAt: null,
    });
    expect(await projectTaskIds()).toContain(id);
    expect(await notifs(member)).toContainEqual(
      expect.objectContaining({ type: 'APPROVAL_REJECTED', taskId: id }),
    );
    // bekleyen istek yokken reddetme → 409
    expect((await ctx.call('post', `/tasks/${id}/reject`, pm)).status).toBe(
      409,
    );
  });

  it('tamamlanmamış görev için onay istenemez; DONE dışına çıkan görevin isteği düşer', async () => {
    const todo = await createTask('Taslak', 'TODO');
    const r = await ctx.call('post', `/tasks/${todo}/approval-request`, member);
    expect(r.status).toBe(400);
    expect(bodyOf<{ message: string }>(r).message).toBe(
      'Yalnızca tamamlanan görevler için arşiv onayı istenebilir.',
    );
    expect((await ctx.call('post', `/tasks/${todo}/approve`, pm)).status).toBe(
      400,
    );

    const done = await createTask('Bitti');
    await ctx.call('post', `/tasks/${done}/approval-request`, member);
    const back = await ctx.call('patch', `/tasks/${done}`, member, {
      status: 'IN_PROGRESS',
    });
    expect(bodyOf<TaskBody>(back).approvalRequested).toBe(false);
  });

  it('yetkiler: VIEWER istek atamaz, MEMBER onaylayamaz/geri yükleyemez/kalıcı silemez, ekip dışı reddedilir', async () => {
    const id = await createTask('Yetki');
    expect(
      (await ctx.call('post', `/tasks/${id}/approval-request`, viewer)).status,
    ).toBe(403);
    await ctx.call('post', `/tasks/${id}/approval-request`, member);
    expect(
      (await ctx.call('post', `/tasks/${id}/approve`, member)).status,
    ).toBe(403);
    expect((await ctx.call('post', `/tasks/${id}/reject`, member)).status).toBe(
      403,
    );
    expect(
      (await ctx.call('post', `/tasks/${id}/approve`, outsider)).status,
    ).toBe(403);
    expect(
      (await ctx.call('get', `/tasks/archive/team/${teamId}`, outsider)).status,
    ).toBe(403);

    await ctx.call('post', `/tasks/${id}/approve`, pm);
    expect(
      (await ctx.call('post', `/tasks/${id}/restore`, member)).status,
    ).toBe(403);
    expect((await ctx.call('delete', `/tasks/${id}`, member)).status).toBe(403);
    // VIEWER arşivi görebilir
    expect(await archiveIds(viewer)).toContain(id);
  });

  it('arşivdeki görev düzenlenemez; PM geri yükler veya kalıcı siler', async () => {
    const id = await createTask('Eski');
    await ctx.call('post', `/tasks/${id}/approve`, pm); // PM doğrudan arşivler
    const edit = await ctx.call('patch', `/tasks/${id}`, pm, { title: 'X' });
    expect(edit.status).toBe(400);
    expect(bodyOf<{ message: string }>(edit).message).toBe(
      'Arşivdeki görev düzenlenemez; önce arşivden geri yükleyin.',
    );
    expect((await ctx.call('post', `/tasks/${id}/approve`, pm)).status).toBe(
      409,
    );

    const restored = await ctx.call('post', `/tasks/${id}/restore`, pm);
    expect(restored.status).toBe(200);
    expect(bodyOf<TaskBody>(restored).archivedAt).toBeNull();
    expect(await projectTaskIds()).toContain(id);
    expect((await ctx.call('post', `/tasks/${id}/restore`, pm)).status).toBe(
      409,
    );

    await ctx.call('post', `/tasks/${id}/approve`, pm);
    expect((await ctx.call('delete', `/tasks/${id}`, pm)).status).toBe(200);
    expect(await archiveIds()).not.toContain(id);
  });

  it('arşivlenen görevler istatistiklerde ve proje özetinde sayılmaz; aktivite kaydı düşer', async () => {
    const ownTeam = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Sayım' }),
    );
    const p = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'Sayım',
        teamId: ownTeam.id,
      }),
    ).id;
    const mk = async (status: string) =>
      bodyOf<{ id: string }>(
        await ctx.call('post', '/tasks', pm, {
          projectId: p,
          title: status,
          status,
        }),
      ).id;
    const doneId = await mk('DONE');
    await mk('TODO');
    await ctx.call('post', `/tasks/${doneId}/approve`, pm);

    const ps = bodyOf<{ total: number; done: number }>(
      await ctx.call('get', `/stats/project/${p}`, pm),
    );
    expect(ps).toMatchObject({ total: 1, done: 0 });
    const ts = bodyOf<{ totalTasks: number }>(
      await ctx.call('get', `/stats/team/${ownTeam.id}`, pm),
    );
    expect(ts.totalTasks).toBe(1);
    const detail = bodyOf<{ tasks: { id: string }[] }>(
      await ctx.call('get', `/projects/${p}`, pm),
    );
    expect(detail.tasks.map((t) => t.id)).not.toContain(doneId);

    const activity = bodyOf<{ action: string }[]>(
      await ctx.call('get', `/stats/team/${ownTeam.id}/activity`, pm),
    );
    expect(activity.map((a) => a.action)).toContain(
      '"DONE" görevi arşive taşındı',
    );
  });

  it('kendi isteğini kendisi onaylayan PM kendine bildirim göndermez', async () => {
    const id = await createTask('Kendi');
    const socket = await ctx.connect(pm);
    await ctx.call('post', `/tasks/${id}/approval-request`, pm);
    const done = expectNoEvent(socket, 'notification:new');
    await ctx.call('post', `/tasks/${id}/approve`, pm);
    await done;
  });
});
