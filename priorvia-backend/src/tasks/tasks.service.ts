import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import { MembershipService } from '../membership/membership.service';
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
  ) {}

  async create(dto: CreateTaskDto, creatorId: string) {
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

    await this.logActivity(
      `"${task.title}" gorevi olusturuldu`,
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

  async update(id: string, dto: UpdateTaskDto, userId: string) {
    const teamId = await this.membership.getTeamIdOfTask(id);
    await this.membership.assertRole(userId, teamId, EDITOR_ROLES);
    if (dto.assigneeId) {
      const { projectId } = await this.prisma.task.findUniqueOrThrow({
        where: { id },
        select: { projectId: true },
      });
      await this.assertAssigneeInProject(dto.assigneeId, projectId);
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

    if (dto.status) {
      await this.logActivity(
        `"${updated.title}" gorevi "${TASK_STATUS_LABELS[dto.status]}" durumuna tasindi`,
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

    await this.logActivity(`"${task.title}" gorevi silindi`, userId, teamId);

    return { message: 'Gorev silindi.' };
  }

  /** Görev yalnızca projenin üyelerinden birine atanabilir (değilse 400). */
  private async assertAssigneeInProject(
    assigneeId: string | undefined,
    projectId: string,
  ) {
    if (!assigneeId) return;
    if (!(await this.membership.isProjectMember(assigneeId, projectId))) {
      throw new BadRequestException(
        'Gorev yalnizca projenin uyelerinden birine atanabilir.',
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
