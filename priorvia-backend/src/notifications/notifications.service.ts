import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import {
  NotificationType,
  TaskStatus,
  NOTIFICATION_TEXT,
} from '../common/domain.constants';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Listelemede dönen en fazla bildirim sayısı. */
export const NOTIFICATION_LIST_LIMIT = 100;

export interface NewNotification {
  userId: string;
  type: NotificationType;
  message: string;
  taskId?: string;
  /** Doluysa aynı anahtarla ikinci bildirim oluşturulmaz. */
  dedupeKey?: string;
  /** Bildirimi doğuran kişi (metinde adı geçiyorsa; KVKK anonimleştirmesi için). */
  actorId?: string;
}

/**
 * Kullanıcıya özel bildirimler. Yeni bildirim, kullanıcının "user:<id>"
 * odasına 'notification:new' olayıyla da gönderilir. Her kullanıcı yalnızca
 * kendi bildirimlerini görür ve değiştirir (başkasınınki için 404).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private events: EventsGateway,
  ) {}

  /** Bildirim oluşturur; dedupeKey daha önce kullanıldıysa null döner. */
  async notify(input: NewNotification) {
    try {
      const notification = await this.prisma.notification.create({
        data: input,
      });
      this.events.emitToUser(input.userId, 'notification:new', notification);
      return notification;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return null; // aynı bildirim zaten var
      }
      throw err;
    }
  }

  list(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where: { userId, ...(unreadOnly ? { read: false } : {}) },
      orderBy: { createdAt: 'desc' },
      take: NOTIFICATION_LIST_LIMIT,
    });
  }

  async markRead(id: string, userId: string) {
    await this.findOwn(id, userId);
    return this.prisma.notification.update({
      where: { id },
      data: { read: true },
    });
  }

  async markAllRead(userId: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    return { count };
  }

  async remove(id: string, userId: string) {
    await this.findOwn(id, userId);
    await this.prisma.notification.delete({ where: { id } });
    return { message: 'Bildirim silindi.' };
  }

  /** Görev atanınca atanan kişiye bildirim (kendine atadıysa gönderilmez). */
  async notifyAssigned(
    task: { id: string; title: string },
    assigneeId: string,
    actor: { id: string; name: string },
  ) {
    if (assigneeId === actor.id) return null;
    return this.notify({
      userId: assigneeId,
      type: NotificationType.TASK_ASSIGNED,
      message: NOTIFICATION_TEXT.assigned(actor.name, task.title),
      taskId: task.id,
      actorId: actor.id,
    });
  }

  /** 10 dakikada bir: teslim tarihine 24 saatten az kalan görevler. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleDueSoon() {
    const created = await this.notifyDueSoon();
    if (created > 0) {
      this.logger.log(`${created} teslim tarihi bildirimi oluşturuldu.`);
    }
  }

  /**
   * Teslim zamanı (dueDate) şimdiden sonraki 24 saat içinde olan, tamamlanmamış
   * ve arşivlenmemiş her görevin atanan kişisine bir kez bildirim oluşturur.
   * Anahtar görev + atanan kişi + teslim tarihidir: aynı bildirim iki kez
   * oluşmaz; tarih ya da atanan kişi değişirse yeni hatırlatma oluşabilir.
   * Oluşturulan bildirim sayısını döndürür.
   */
  async notifyDueSoon(now = new Date()): Promise<number> {
    const tasks = await this.prisma.task.findMany({
      where: {
        dueDate: { gt: now, lte: new Date(now.getTime() + DAY_MS) },
        status: { not: TaskStatus.DONE },
        assigneeId: { not: null },
        archivedAt: null,
      },
      select: { id: true, title: true, dueDate: true, assigneeId: true },
    });
    let created = 0;
    for (const task of tasks) {
      const notification = await this.notify({
        userId: task.assigneeId!,
        type: NotificationType.TASK_DUE_SOON,
        message: `"${task.title}" görevinin teslim tarihine 24 saatten az kaldı.`,
        taskId: task.id,
        dedupeKey: `due:${task.id}:${task.assigneeId}:${task.dueDate!.toISOString()}`,
      });
      if (notification) created++;
    }
    return created;
  }

  private async findOwn(id: string, userId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!notification) throw new NotFoundException('Bildirim bulunamadı.');
    return notification;
  }
}
