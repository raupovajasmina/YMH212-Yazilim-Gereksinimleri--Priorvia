import { bodyOf, E2eContext, TestUser } from './e2e-helpers';

describe('Pano istatistikleri (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let teamId: string;
  let projectA: string;

  beforeAll(async () => {
    ctx = await E2eContext.create();
    pm = await ctx.register('pm');
    teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    const project = async (name: string) =>
      bodyOf<{ id: string }>(
        await ctx.call('post', '/projects', pm, { name, teamId }),
      ).id;
    projectA = await project('A');
    const projectB = await project('B');
    const task = (projectId: string, status: string, priority = 'MEDIUM') =>
      ctx.call('post', '/tasks', pm, {
        title: `${status}-${priority}`,
        projectId,
        status,
        priority,
      });
    await task(projectA, 'TODO', 'HIGH');
    await task(projectA, 'IN_PROGRESS');
    await task(projectA, 'DONE');
    await task(projectA, 'DONE', 'HIGH');
    await task(projectB, 'IN_PROGRESS');
  });

  afterAll(() => ctx.close());

  it('proje istatistikleri durum ve önceliğe göre sayar', async () => {
    const res = await ctx.call('get', `/stats/project/${projectA}`, pm);
    expect(res.status).toBe(200);
    const s = bodyOf<{
      byPriority: { priority: string; count: number }[];
    }>(res);
    expect(s).toMatchObject({
      total: 4,
      todo: 1,
      inProgress: 1,
      done: 2,
      completionRate: 50,
    });
    expect(s.byPriority).toEqual(
      expect.arrayContaining([
        { priority: 'HIGH', count: 2 },
        { priority: 'MEDIUM', count: 2 },
      ]),
    );
  });

  it('ekip istatistikleri tüm projeleri durumlara göre sayar', async () => {
    const res = await ctx.call('get', `/stats/team/${teamId}`, pm);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      totalTasks: 5,
      completedTasks: 2,
      inProgressTasks: 2,
      todoTasks: 1,
      completionRate: 40,
      totalProjects: 2,
      memberCount: 1,
    });
  });
});
