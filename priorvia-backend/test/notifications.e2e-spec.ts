import { NotificationsService } from '../src/notifications/notifications.service';
import {
  bodyOf,
  E2eContext,
  expectNoEvent,
  TestUser,
  waitFor,
} from './e2e-helpers';

interface NotificationBody {
  id: string;
  userId: string;
  type: string;
  message: string;
  taskId: string | null;
  read: boolean;
}

const HOUR = 60 * 60 * 1000;

describe('Bildirimler (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let member: TestUser;
  let other: TestUser;
  let projectId: string;

  const list = async (user: TestUser, query = '') =>
    bodyOf<NotificationBody[]>(
      await ctx.call('get', `/notifications${query}`, user),
    );

  const createTask = async (body: object) =>
    bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', pm, { projectId, ...body }),
    ).id;

  beforeAll(async () => {
    ctx = await E2eContext.create({ listen: true });
    [pm, member, other] = await Promise.all(
      ['pm', 'member', 'other'].map((n) => ctx.register(n)),
    );
    const teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: member.email,
    });
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: other.email,
    });
    projectId = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'Proje',
        teamId,
        memberIds: [member.id, other.id],
      }),
    ).id;
  });

  afterAll(() => ctx.close());

  it('görev atanınca atanan kişi bildirim alır; socket ile de gelir', async () => {
    const socket = await ctx.connect(member);
    const live = waitFor<NotificationBody>(socket, 'notification:new');
    const taskId = await createTask({ title: 'Rapor', assigneeId: member.id });

    const n = await live;
    expect(n).toMatchObject({
      userId: member.id,
      type: 'TASK_ASSIGNED',
      message: 'pm size "Rapor" görevini atadı.',
      taskId,
      read: false,
    });
    expect((await list(member)).map((x) => x.id)).toContain(n.id);
  });

  it('kendine atanan görev bildirim üretmez; yalnızca kişi değişince yeniden bildirilir', async () => {
    const selfTask = await createTask({ title: 'Kendime', assigneeId: pm.id });
    expect((await list(pm)).some((n) => n.taskId === selfTask)).toBe(false);

    const socket = await ctx.connect(other);
    const live = waitFor<NotificationBody>(socket, 'notification:new');
    await ctx.call('patch', `/tasks/${selfTask}`, pm, { assigneeId: other.id });
    expect((await live).taskId).toBe(selfTask);

    await Promise.all([
      expectNoEvent(socket, 'notification:new'),
      ctx.call('patch', `/tasks/${selfTask}`, pm, {
        assigneeId: other.id,
        title: 'Kendime v2',
      }),
    ]);
  });

  it('teslim tarihine 24 saat kala bir kez bildirim oluşturulur', async () => {
    const now = new Date();
    const at = (h: number) => new Date(now.getTime() + h * HOUR).toISOString();
    const soon = await createTask({
      title: 'Yakın',
      assigneeId: member.id,
      dueDate: at(12),
    });
    await createTask({ title: 'Uzak', assigneeId: member.id, dueDate: at(48) });
    await createTask({
      title: 'Bitti',
      assigneeId: member.id,
      dueDate: at(6),
      status: 'DONE',
    });
    await createTask({
      title: 'Geçmiş',
      assigneeId: member.id,
      dueDate: at(-2),
    });
    await createTask({ title: 'Atanmamış', dueDate: at(3) });

    const service = ctx.app.get(NotificationsService);
    expect(await service.notifyDueSoon(now)).toBe(1);
    expect(await service.notifyDueSoon(now)).toBe(0); // ikinci kez oluşmaz

    const due = (await list(member)).filter((n) => n.type === 'TASK_DUE_SOON');
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({
      taskId: soon,
      message: '"Yakın" görevinin teslim tarihine 24 saatten az kaldı.',
    });

    // Teslim tarihi değişirse yeni bir hatırlatma oluşabilir
    await ctx.call('patch', `/tasks/${soon}`, pm, { dueDate: at(20) });
    expect(await service.notifyDueSoon(now)).toBe(1);
  });

  it('okundu işaretleme, okunmamış filtresi, tümünü okundu yapma ve silme', async () => {
    const all = await list(member);
    expect(all.length).toBeGreaterThanOrEqual(3);
    const [first] = all;

    const read = await ctx.call(
      'patch',
      `/notifications/${first.id}/read`,
      member,
    );
    expect(read.status).toBe(200);
    expect(bodyOf<NotificationBody>(read).read).toBe(true);
    expect((await list(member, '?unread=true')).map((n) => n.id)).not.toContain(
      first.id,
    );

    const readAll = await ctx.call('patch', '/notifications/read-all', member);
    expect(bodyOf<{ count: number }>(readAll).count).toBe(all.length - 1);
    expect(await list(member, '?unread=true')).toHaveLength(0);

    const del = await ctx.call('delete', `/notifications/${first.id}`, member);
    expect(del.status).toBe(200);
    expect((await list(member)).map((n) => n.id)).not.toContain(first.id);
  });

  it('başkasının bildirimi okunamaz/silinemez (404); token yoksa 401; geçersiz filtre 400', async () => {
    const [mine] = await list(member);
    expect(
      (await ctx.call('patch', `/notifications/${mine.id}/read`, other)).status,
    ).toBe(404);
    expect(
      (await ctx.call('delete', `/notifications/${mine.id}`, other)).status,
    ).toBe(404);
    expect((await list(other)).some((n) => n.userId !== other.id)).toBe(false);
    expect((await ctx.call('get', '/notifications')).status).toBe(401);
    expect(
      (await ctx.call('get', '/notifications?unread=evet', member)).status,
    ).toBe(400);
  });
});
