import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import {
  ACTIVITY_TEXT,
  DELETED_USER_LABEL,
  TEAM_ROLES,
  TeamRole,
} from '../common/domain.constants';
import type { Prisma } from '@prisma/client';
import { TASK_INCLUDE } from '../tasks/tasks.service';
import { ChangePasswordDto, DeleteMeDto, UpdateMeDto } from './dto/user.dto';
import {
  anonymizeActivityText,
  anonymizeNotificationText,
  isNotificationBy,
} from './anonymize';

const ME_SELECT = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
} as const;

/**
 * Oturum açmış kullanıcının kendi hesabı: profil, şifre, hesabı silme.
 * Şifre hataları 400 döner (401 değil): 401 ön yüzde oturumu kapatır.
 */
@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private events: EventsGateway,
  ) {}

  getMe(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: ME_SELECT,
    });
  }

  /** Adı değiştirir; ekip arkadaşlarının üye listeleri canlı yenilenir. */
  async updateMe(userId: string, dto: UpdateMeDto) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { name: dto.name },
      select: ME_SELECT,
    });
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId },
      select: { teamId: true, role: true },
    });
    for (const m of memberships) {
      this.events.emitToTeam(m.teamId, 'member:updated', {
        teamId: m.teamId,
        userId,
        role: m.role,
      });
    }
    return user;
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    await this.assertPassword(
      userId,
      dto.currentPassword,
      'Mevcut şifre hatalı.',
    );
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('Yeni şifre mevcut şifreyle aynı olamaz.');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { password: await bcrypt.hash(dto.newPassword, 10) },
    });
    return { message: 'Şifre güncellendi.' };
  }

  /**
   * Hesabı kalıcı olarak siler (şifre onayıyla).
   * - Kullanıcı, başka üyeleri olan bir ekibin tek PM'iyse 409: önce PM rolünü
   *   devretmesi gerekir. Tek üyesi olduğu ekipler projeleriyle birlikte silinir.
   * - Atandığı görevler atanmamış olur; oluşturduğu görevler ve aktivite
   *   kayıtları ekipte kalır (kullanıcı alanı boşalır).
   * - Ekip arkadaşlarına member:removed, etkilenen görevler için task:updated
   *   gider; kullanıcının açık socket bağlantıları kapatılır.
   */
  async deleteMe(userId: string, dto: DeleteMeDto) {
    const user = await this.assertPassword(
      userId,
      dto.password,
      'Şifre hatalı; hesap silinmedi.',
    );

    const memberships = await this.prisma.teamMember.findMany({
      where: { userId },
      include: {
        team: {
          select: {
            name: true,
            members: { select: { userId: true, role: true } },
          },
        },
      },
    });
    const soleTeams: string[] = [];
    const sharedTeams: string[] = [];
    const blocking: string[] = [];
    for (const m of memberships) {
      const others = m.team.members.filter((x) => x.userId !== userId);
      if (others.length === 0) {
        soleTeams.push(m.teamId);
        continue;
      }
      sharedTeams.push(m.teamId);
      const otherPm = others.some((x) => x.role === TeamRole.PM);
      if (m.role === TeamRole.PM && !otherPm) blocking.push(m.team.name);
    }
    if (blocking.length > 0) {
      throw new ConflictException(
        `${blocking.map((n) => `"${n}"`).join(', ')} ekibinin tek PM'isiniz. ` +
          'Hesabınızı silmeden önce PM rolünü başka bir üyeye devredin.',
      );
    }

    const unassigned = await this.prisma.task.findMany({
      where: { assigneeId: userId, project: { teamId: { in: sharedTeams } } },
      select: { id: true },
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.task.updateMany({
        where: { assigneeId: userId },
        data: { assigneeId: null },
      });
      // KVKK: kişinin adı aktivite ve bildirim metinlerinden silinir (hesap silinmeden önce)
      const memberTeamIds = memberships.map((m) => m.teamId);
      await this.anonymizeActivity(tx, user, memberTeamIds);
      await this.anonymizeNotifications(tx, user, memberTeamIds);
      await tx.team.deleteMany({ where: { id: { in: soleTeams } } });
      await tx.user.delete({ where: { id: userId } });
      await tx.activityLog.createMany({
        data: sharedTeams.map((teamId) => ({
          action: ACTIVITY_TEXT.accountDeleted(DELETED_USER_LABEL),
          teamId,
        })),
      });
    });

    this.events.disconnectUser(userId);
    for (const teamId of sharedTeams) {
      this.events.emitToTeam(teamId, 'member:removed', { teamId, userId });
    }
    if (unassigned.length > 0) {
      const tasks = await this.prisma.task.findMany({
        where: { id: { in: unassigned.map((t) => t.id) } },
        include: TASK_INCLUDE,
      });
      for (const t of tasks) {
        this.events.emitToProject(t.projectId, 'task:updated', t);
      }
    }
    return { message: 'Hesabınız silindi.' };
  }

  /**
   * Hesabı silinen kişinin adını aktivite kayıtlarında "Silinmiş kullanıcı" ile
   * değiştirir:
   * - Kişiye bağlı kayıtlar (subjectUserId): ör. "X ekibe davet edildi".
   * - Bu alan eklenmeden önce yazılmış eski kayıtlar: ekip kalıplarıyla tam
   *   eşleşen metinler (ACTIVITY_TEXT). Aynı adda başka bir kullanıcı varsa
   *   yalnızca kişinin üyesi olduğu ve o adda başka üyesi olmayan ekiplerdeki
   *   kayıtlar değiştirilir (başkasının kaydına dokunmamak için).
   * Kişinin yaptığı işlemlerin metninde adı geçmez (yapan, user ilişkisidir ve
   * hesap silinince boşalır; arayüz "Silinmiş kullanıcı" gösterir). Görev ve
   * proje başlıkları gibi kullanıcıların yazdığı metinlere dokunulmaz.
   */
  private async anonymizeActivity(
    tx: Prisma.TransactionClient,
    user: { id: string; name: string },
    memberTeamIds: string[],
  ) {
    const { id, name } = user;
    const linked = await tx.activityLog.findMany({
      where: { subjectUserId: id },
      select: { id: true, action: true },
    });

    const legacyTexts = [
      ACTIVITY_TEXT.invited(name),
      ACTIVITY_TEXT.removed(name),
      ACTIVITY_TEXT.accountDeleted(name),
      ...TEAM_ROLES.map((r) => ACTIVITY_TEXT.roleChanged(name, r)),
    ];
    const namesakes = await tx.user.count({
      where: { name, id: { not: id } },
    });
    let legacyTeams: string[] | undefined; // undefined → tüm ekipler
    if (namesakes > 0) {
      const shared = await tx.teamMember.findMany({
        where: {
          teamId: { in: memberTeamIds },
          userId: { not: id },
          user: { name },
        },
        select: { teamId: true },
      });
      const ambiguous = new Set(shared.map((m) => m.teamId));
      legacyTeams = memberTeamIds.filter((t) => !ambiguous.has(t));
    }
    const legacy = await tx.activityLog.findMany({
      where: {
        subjectUserId: null,
        action: { in: legacyTexts },
        ...(legacyTeams ? { teamId: { in: legacyTeams } } : {}),
      },
      select: { id: true, action: true },
    });

    for (const log of [...linked, ...legacy]) {
      await tx.activityLog.update({
        where: { id: log.id },
        data: {
          action: anonymizeActivityText(log.action, name),
          subjectUserId: null,
        },
      });
    }
  }

  /**
   * Başka kullanıcıların bildirimlerinde hesabı silinen kişinin adını
   * "Silinmiş kullanıcı" ile değiştirir (ör. "X size görev atadı"):
   * - Kişiye bağlı bildirimler (actorId).
   * - Bu alan eklenmeden önceki eski bildirimler: kalıplarla tam olarak bu adla
   *   eşleşenler. Aynı adda başka bir kullanıcı varsa yalnızca kişiyle ekip
   *   paylaşan ve o adlı başka kişiyle hiç ekip paylaşmayan alıcılarınkiler
   *   değiştirilir (başkasının bildirimine dokunmamak için).
   * Kişinin kendi bildirimleri hesapla birlikte silinir.
   */
  private async anonymizeNotifications(
    tx: Prisma.TransactionClient,
    user: { id: string; name: string },
    memberTeamIds: string[],
  ) {
    const { id, name } = user;
    const linked = await tx.notification.findMany({
      where: { actorId: id },
      select: { id: true, message: true },
    });

    let recipients: string[] | undefined; // undefined → tüm alıcılar
    const namesakes = await tx.user.findMany({
      where: { name, id: { not: id } },
      select: { id: true },
    });
    if (namesakes.length > 0) {
      const mates = await tx.teamMember.findMany({
        where: { teamId: { in: memberTeamIds }, userId: { not: id } },
        select: { userId: true },
      });
      const namesakeTeams = await tx.teamMember.findMany({
        where: { userId: { in: namesakes.map((n) => n.id) } },
        select: { teamId: true },
      });
      const nearNamesake = await tx.teamMember.findMany({
        where: { teamId: { in: namesakeTeams.map((t) => t.teamId) } },
        select: { userId: true },
      });
      const excluded = new Set(nearNamesake.map((m) => m.userId));
      recipients = [...new Set(mates.map((m) => m.userId))].filter(
        (u) => !excluded.has(u),
      );
    }
    const candidates = await tx.notification.findMany({
      where: {
        actorId: null,
        userId: recipients ? { in: recipients, not: id } : { not: id },
        message: { startsWith: name },
      },
      select: { id: true, message: true },
    });
    const legacy = candidates.filter((n) => isNotificationBy(n.message, name));

    for (const n of [...linked, ...legacy]) {
      await tx.notification.update({
        where: { id: n.id },
        data: {
          message: anonymizeNotificationText(n.message, name),
          actorId: null,
        },
      });
    }
  }

  private async assertPassword(
    userId: string,
    password: string,
    message: string,
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, password: true },
    });
    if (!(await bcrypt.compare(password, user.password))) {
      throw new BadRequestException(message);
    }
    return user;
  }
}
