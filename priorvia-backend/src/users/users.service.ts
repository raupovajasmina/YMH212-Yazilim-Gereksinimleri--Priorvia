import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../events/events.gateway';
import { TeamRole } from '../common/domain.constants';
import { TASK_INCLUDE } from '../tasks/tasks.service';
import { ChangePasswordDto, DeleteMeDto, UpdateMeDto } from './dto/user.dto';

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

    await this.prisma.$transaction([
      this.prisma.task.updateMany({
        where: { assigneeId: userId },
        data: { assigneeId: null },
      }),
      this.prisma.team.deleteMany({ where: { id: { in: soleTeams } } }),
      this.prisma.user.delete({ where: { id: userId } }),
      ...sharedTeams.map((teamId) =>
        this.prisma.activityLog.create({
          data: {
            action: `${user.name} hesabını sildi ve ekipten ayrıldı`,
            teamId,
          },
        }),
      ),
    ]);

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
