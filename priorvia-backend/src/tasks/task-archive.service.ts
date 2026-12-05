import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import { MembershipService } from '../membership/membership.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthUser } from '../auth/auth-user';
import { publicUserSelect } from '../common/public-user.select';
import {
  EDITOR_ROLES,
  NotificationType,
  TaskStatus,
  TeamRole,
  NOTIFICATION_TEXT,
} from '../common/domain.constants';
import { TASK_INCLUDE } from './tasks.service';

/**
 * Arşiv ve PM onayı akışı:
 * - PM veya MEMBER, tamamlanan (DONE) görev için arşiv onayı ister
 *   (approvalRequested); ekibin PM'lerine bildirim gider.
 * - PM onaylarsa görev arşive alınır (archivedAt), reddederse istek kalkar;
 *   kararı isteyen kişiye bildirim gider. PM, istek olmadan da tamamlanan
 *   görevi doğrudan arşivleyebilir (onay = arşive al).
 * - Arşiv ekip üyelerince listelenir; geri yükleme ve kalıcı silme PM'indir
 *   (kalıcı silme: DELETE /tasks/:id, bkz. TasksService.remove).
 * Arşivlenen görev Kanban'da, istatistiklerde ve proje özetlerinde sayılmaz.
 * Değişiklikler projenin odasına 'task:updated' ile (archivedAt dahil) gider.
 */
@Injectable()
export class TaskArchiveService {
  constructor(
    private prisma: PrismaService,
    private events: EventsGateway,
    private membership: MembershipService,
    private notifications: NotificationsService,
  ) {}

  async requestApproval(id: string, actor: AuthUser) {
    const { task, teamId } = await this.load(id, actor.id, EDITOR_ROLES);
    this.assertNotArchived(task);
    if (task.status !== TaskStatus.DONE) {
      throw new BadRequestException(
        'Yalnızca tamamlanan görevler için arşiv onayı istenebilir.',
      );
    }
    if (task.approvalRequested) {
      throw new ConflictException('Bu görev için zaten onay bekleniyor.');
    }

    const updated = await this.save(id, {
      approvalRequested: true,
      approvalRequestedById: actor.id,
    });
    await this.log(
      `"${task.title}" görevi için arşiv onayı istendi`,
      actor,
      teamId,
    );

    const pms = await this.prisma.teamMember.findMany({
      where: { teamId, role: TeamRole.PM, userId: { not: actor.id } },
      select: { userId: true },
    });
    for (const pm of pms) {
      await this.notifications.notify({
        userId: pm.userId,
        type: NotificationType.APPROVAL_REQUESTED,
        message: NOTIFICATION_TEXT.approvalRequested(actor.name, task.title),
        taskId: id,
        actorId: actor.id,
      });
    }
    return updated;
  }

  /** PM onayı: görev arşive alınır (istek olmadan da tamamlanan görev arşivlenebilir). */
  async approve(id: string, actor: AuthUser) {
    const { task, teamId } = await this.load(id, actor.id, [TeamRole.PM]);
    this.assertNotArchived(task);
    if (task.status !== TaskStatus.DONE) {
      throw new BadRequestException(
        'Yalnızca tamamlanan görevler arşivlenebilir.',
      );
    }

    const updated = await this.save(id, {
      archivedAt: new Date(),
      approvalRequested: false,
      approvalRequestedById: null,
    });
    await this.log(`"${task.title}" görevi arşive taşındı`, actor, teamId);
    await this.notifyRequester(
      task,
      actor,
      NotificationType.APPROVAL_APPROVED,
      NOTIFICATION_TEXT.approvalApproved(actor.name, task.title),
    );
    return updated;
  }

  async reject(id: string, actor: AuthUser) {
    const { task, teamId } = await this.load(id, actor.id, [TeamRole.PM]);
    if (!task.approvalRequested) {
      throw new ConflictException(
        'Bu görev için bekleyen bir arşiv onayı isteği yok.',
      );
    }

    const updated = await this.save(id, {
      approvalRequested: false,
      approvalRequestedById: null,
    });
    await this.log(
      `"${task.title}" görevinin arşiv isteği reddedildi`,
      actor,
      teamId,
    );
    await this.notifyRequester(
      task,
      actor,
      NotificationType.APPROVAL_REJECTED,
      NOTIFICATION_TEXT.approvalRejected(actor.name, task.title),
    );
    return updated;
  }

  async restore(id: string, actor: AuthUser) {
    const { task, teamId } = await this.load(id, actor.id, [TeamRole.PM]);
    if (!task.archivedAt) throw new ConflictException('Görev arşivde değil.');

    const updated = await this.save(id, { archivedAt: null });
    await this.log(
      `"${task.title}" görevi arşivden geri yüklendi`,
      actor,
      teamId,
    );
    return updated;
  }

  /** Ekibin arşivlenmiş görevleri (yeniden eskiye). */
  async findArchivedByTeam(teamId: string, userId: string) {
    await this.membership.assertMember(userId, teamId);
    return this.prisma.task.findMany({
      where: { archivedAt: { not: null }, project: { teamId } },
      include: {
        ...TASK_INCLUDE,
        project: { select: { id: true, name: true, color: true } },
      },
      orderBy: { archivedAt: 'desc' },
    });
  }

  private async load(id: string, userId: string, roles: readonly TeamRole[]) {
    const teamId = await this.membership.getTeamIdOfTask(id);
    await this.membership.assertRole(userId, teamId, roles);
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        title: true,
        status: true,
        archivedAt: true,
        approvalRequested: true,
        approvalRequestedById: true,
      },
    });
    return { task, teamId };
  }

  private assertNotArchived(task: { archivedAt: Date | null }) {
    if (task.archivedAt) throw new ConflictException('Görev zaten arşivde.');
  }

  private async save(
    id: string,
    data: {
      archivedAt?: Date | null;
      approvalRequested?: boolean;
      approvalRequestedById?: string | null;
    },
  ) {
    const updated = await this.prisma.task.update({
      where: { id },
      data,
      include: {
        ...TASK_INCLUDE,
        approvalRequestedBy: { select: publicUserSelect },
      },
    });
    this.events.emitToProject(updated.projectId, 'task:updated', updated);
    return updated;
  }

  private async notifyRequester(
    task: { id: string; approvalRequestedById: string | null },
    actor: AuthUser,
    type: NotificationType,
    message: string,
  ) {
    const requester = task.approvalRequestedById;
    if (!requester || requester === actor.id) return;
    await this.notifications.notify({
      userId: requester,
      type,
      message,
      taskId: task.id,
      actorId: actor.id,
    });
  }

  private async log(action: string, actor: AuthUser, teamId: string) {
    await this.prisma.activityLog.create({
      data: { action, userId: actor.id, teamId },
    });
  }
}
