import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { publicUserSelect } from '../common/public-user.select';
import { TaskStatus } from '../common/domain.constants';

@Injectable()
export class StatsService {
  constructor(
    private prisma: PrismaService,
    private membership: MembershipService,
  ) {}

  async getProjectStats(projectId: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(projectId);
    await this.membership.assertMember(userId, teamId);

    const [total, done, inProgress, todo] = await Promise.all([
      this.prisma.task.count({ where: { projectId, archivedAt: null } }),
      this.prisma.task.count({
        where: { projectId, archivedAt: null, status: TaskStatus.DONE },
      }),
      this.prisma.task.count({
        where: { projectId, archivedAt: null, status: TaskStatus.IN_PROGRESS },
      }),
      this.prisma.task.count({
        where: { projectId, archivedAt: null, status: TaskStatus.TODO },
      }),
    ]);

    const completionRate = total > 0 ? Math.round((done / total) * 100) : 0;

    const byPriority = await this.prisma.task.groupBy({
      by: ['priority'],
      where: { projectId, archivedAt: null },
      _count: { priority: true },
    });

    return {
      total,
      done,
      inProgress,
      todo,
      completionRate,
      byPriority: byPriority.map((p) => ({
        priority: p.priority,
        count: p._count.priority,
      })),
    };
  }

  async getTeamStats(teamId: string, userId: string) {
    await this.membership.assertMember(userId, teamId);

    const projects = await this.prisma.project.findMany({
      where: { teamId },
      select: { id: true },
    });
    const projectIds = projects.map((p) => p.id);

    // Arşivlenen görevler istatistiklere dahil edilmez.
    const inTeam = { projectId: { in: projectIds }, archivedAt: null };
    const [total, done, inProgress, todo] = await Promise.all([
      this.prisma.task.count({ where: inTeam }),
      this.prisma.task.count({
        where: { ...inTeam, status: TaskStatus.DONE },
      }),
      this.prisma.task.count({
        where: { ...inTeam, status: TaskStatus.IN_PROGRESS },
      }),
      this.prisma.task.count({
        where: { ...inTeam, status: TaskStatus.TODO },
      }),
    ]);

    const memberCount = await this.prisma.teamMember.count({
      where: { teamId },
    });

    return {
      totalTasks: total,
      completedTasks: done,
      inProgressTasks: inProgress,
      todoTasks: todo,
      completionRate: total > 0 ? Math.round((done / total) * 100) : 0,
      totalProjects: projects.length,
      memberCount,
    };
  }

  async getActivityLog(teamId: string, userId: string, limit = 20) {
    await this.membership.assertMember(userId, teamId);

    return this.prisma.activityLog.findMany({
      where: { teamId },
      include: { user: { select: publicUserSelect } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}
