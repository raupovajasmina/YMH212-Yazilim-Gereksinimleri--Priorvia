import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import { MembershipService } from '../membership/membership.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthUser } from '../auth/auth-user';
import { publicUserSelect } from '../common/public-user.select';
import { EDITOR_ROLES, TASK_STATUS_LABELS } from '../common/domain.constants';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';

const TASK_INCLUDE = {
  assignee: { select: publicUserSelect },
  creator: { select: publicUserSelect },
} as const;

/** undefined → değişmez, null → silinir, metin → tarih. */
function toDateField(value: string | null | undefined) {
  if (value === undefined) return undefined;
  return value === null ? null : new Date(value);
}

/**
 * Görev kuralları: okuma ekip üyelerine açık; oluşturma, güncelleme ve
 * silme yalnızca PM ve MEMBER rollerine (VIEWER yazamaz).
 */
@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService,
    private events: EventsGateway,
    private membership: MembershipService,
    private notifications: NotificationsService,
  ) {}

  async create(dto: CreateTaskDto, actor: AuthUser) {
    const creatorId = actor.id;
    const teamId = await this.membership.getTeamIdOfProject(dto.projectId);
    await this.membership.assertRole(creatorId, teamId, EDITOR_ROLES);
    await this.assertAssigneeInProject(dto.assigneeId, dto.projectId);

    const task = await this.prisma.task.create({
      data: {
        ...dto,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        creatorId,
      },
      include: TASK_INCLUDE,
    });

    this.events.emitToProject(task.projectId, 'task:created', task);
    if (task.assigneeId) {
      await this.notifications.notifyAssigned(task, task.assigneeId, actor);
    }

    await this.logActivity(
      `"${task.title}" görevi oluşturuldu`,
      creatorId,
      teamId,
    );

    return task;
  }

  async findByProject(projectId: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(projectId);
    await this.membership.assertMember(userId, teamId);

    return this.prisma.task.findMany({
      where: { projectId },
      include: TASK_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, dto: UpdateTaskDto, actor: AuthUser) {
    const userId = actor.id;
    const teamId = await this.membership.getTeamIdOfTask(id);
    await this.membership.assertRole(userId, teamId, EDITOR_ROLES);
    const before = await this.prisma.task.findUniqueOrThrow({
      where: { id },
      select: { projectId: true, assigneeId: true },
    });
    if (dto.assigneeId) {
      await this.assertAssigneeInProject(dto.assigneeId, before.projectId);
    }

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        ...dto,
        dueDate: toDateField(dto.dueDate),
      },
      include: TASK_INCLUDE,
    });

    this.events.emitToProject(updated.projectId, 'task:updated', updated);
    if (updated.assigneeId && updated.assigneeId !== before.assigneeId) {
      await this.notifications.notifyAssigned(
        updated,
        updated.assigneeId,
        actor,
      );
    }

    if (dto.status) {
      await this.logActivity(
        `"${updated.title}" görevi "${TASK_STATUS_LABELS[dto.status]}" durumuna taşındı`,
        userId,
        teamId,
      );
    }

    return updated;
  }

  async remove(id: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfTask(id);
    await this.membership.assertRole(userId, teamId, EDITOR_ROLES);

    const task = await this.prisma.task.delete({ where: { id } });
    this.events.emitToProject(task.projectId, 'task:deleted', { id });

    await this.logActivity(`"${task.title}" görevi silindi`, userId, teamId);

    return { message: 'Görev silindi.' };
  }

  /** Görev yalnızca projenin üyelerinden birine atanabilir (değilse 400). */
  private async assertAssigneeInProject(
    assigneeId: string | undefined,
    projectId: string,
  ) {
    if (!assigneeId) return;
    if (!(await this.membership.isProjectMember(assigneeId, projectId))) {
      throw new BadRequestException(
        'Görev yalnızca projenin üyelerinden birine atanabilir.',
      );
    }
  }

  /** Görev olaylarını, ekip aktivite akışında görünmesi için ekibe bağlar. */
  private async logActivity(action: string, userId: string, teamId: string) {
    await this.prisma.activityLog.create({
      data: { action, userId, teamId },
    });
  }
}
