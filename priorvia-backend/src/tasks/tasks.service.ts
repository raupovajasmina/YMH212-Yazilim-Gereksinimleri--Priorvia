import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { publicUserSelect } from '../common/public-user.select';

const TASK_INCLUDE = {
  assignee: { select: publicUserSelect },
  creator: { select: publicUserSelect },
} as const;
import { EventsGateway } from '../events/events.gateway';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';

@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService,
    private events: EventsGateway,
  ) {}

  async create(dto: CreateTaskDto, creatorId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { teamId: true },
    });
    if (!project) throw new NotFoundException('Proje bulunamadi.');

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
      project.teamId,
    );

    return task;
  }

  async findByProject(projectId: string) {
    return this.prisma.task.findMany({
      where: { projectId },
      include: TASK_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, dto: UpdateTaskDto, userId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { project: { select: { teamId: true } } },
    });
    if (!task) throw new NotFoundException('Gorev bulunamadi.');

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        ...dto,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      },
      include: TASK_INCLUDE,
    });

    this.events.emitToProject(updated.projectId, 'task:updated', updated);

    if (dto.status) {
      await this.logActivity(
        `"${updated.title}" gorevi "${dto.status}" durumuna tasindi`,
        userId,
        task.project.teamId,
      );
    }

    return updated;
  }

  async remove(id: string, userId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { project: { select: { teamId: true } } },
    });
    if (!task) throw new NotFoundException('Gorev bulunamadi.');

    await this.prisma.task.delete({ where: { id } });
    this.events.emitToProject(task.projectId, 'task:deleted', { id });

    await this.logActivity(
      `"${task.title}" gorevi silindi`,
      userId,
      task.project.teamId,
    );

    return { message: 'Gorev silindi.' };
  }

  /** Görev olaylarını, ekip aktivite akışında görünmesi için ekibe bağlar. */
  private async logActivity(action: string, userId: string, teamId: string) {
    await this.prisma.activityLog.create({
      data: { action, userId, teamId },
    });
  }
}
