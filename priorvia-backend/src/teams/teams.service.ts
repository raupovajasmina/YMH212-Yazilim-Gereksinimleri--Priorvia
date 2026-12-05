import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { EventsGateway } from '../events/events.gateway';
import { publicUserSelect } from '../common/public-user.select';
import { TeamRole } from '../common/domain.constants';

@Injectable()
export class TeamsService {
  constructor(
    private prisma: PrismaService,
    private membership: MembershipService,
    private events: EventsGateway,
  ) {}

  async create(name: string, ownerId: string) {
    const team = await this.prisma.team.create({
      data: {
        name,
        members: { create: { userId: ownerId, role: TeamRole.PM } },
      },
      include: { members: { include: { user: { select: publicUserSelect } } } },
    });

    this.events.joinTeamRoom(ownerId, team.id);

    await this.logActivity(`"${name}" takımı oluşturuldu`, ownerId, team.id);

    return team;
  }

  async findMyTeams(userId: string) {
    return this.prisma.team.findMany({
      where: { members: { some: { userId } } },
      include: {
        members: { include: { user: { select: publicUserSelect } } },
        projects: true,
      },
    });
  }

  /** Yalnızca PM davet edebilir; rol verilmezse MEMBER. */
  async inviteMember(
    teamId: string,
    inviteeEmail: string,
    inviterId: string,
    role: TeamRole = TeamRole.MEMBER,
  ) {
    await this.membership.assertRole(inviterId, teamId, [TeamRole.PM]);

    const user = await this.prisma.user.findUnique({
      where: { email: inviteeEmail },
      select: publicUserSelect,
    });
    if (!user) throw new NotFoundException('Kullanıcı bulunamadı.');

    if (await this.membership.isMember(user.id, teamId)) {
      throw new ConflictException('Kullanıcı zaten takımda.');
    }

    const member = await this.prisma.teamMember.create({
      data: { userId: user.id, teamId, role },
      include: { user: { select: publicUserSelect } },
    });

    this.events.emitToTeam(teamId, 'member:added', { teamId, member });
    this.events.joinTeamRoom(user.id, teamId);
    this.events.emitToUser(user.id, 'membership:added', { teamId });

    await this.logActivity(
      `${user.name} takıma davet edildi`,
      inviterId,
      teamId,
    );

    return member;
  }

  /** Yalnızca PM üye çıkarabilir; ekibin son PM'i çıkarılamaz. */
  async removeMember(teamId: string, userId: string, removerId: string) {
    await this.membership.assertRole(removerId, teamId, [TeamRole.PM]);
    const member = await this.findMemberOrThrow(teamId, userId);

    await this.prisma.$transaction(async (tx) => {
      if (member.role === TeamRole.PM) {
        await this.assertNotLastPm(tx, teamId, userId);
      }
      await tx.teamMember.delete({
        where: { userId_teamId: { userId, teamId } },
      });
      // Ekipten çıkan kullanıcı ekibin projelerinden de çıkar, görevleri boşa düşer.
      await tx.projectMember.deleteMany({
        where: { userId, project: { teamId } },
      });
      await tx.task.updateMany({
        where: { assigneeId: userId, project: { teamId } },
        data: { assigneeId: null },
      });
    });

    await this.events.leaveTeamRooms(userId, teamId, 'membership:removed', {});
    this.events.emitToTeam(teamId, 'member:removed', { teamId, userId });

    await this.logActivity(
      `${member.user.name} takımdan çıkarıldı`,
      removerId,
      teamId,
    );

    return { message: 'Üye takımdan çıkarıldı.' };
  }

  /** Yalnızca PM rol değiştirebilir; ekibin son PM'inin rolü düşürülemez. */
  async updateMemberRole(
    teamId: string,
    userId: string,
    role: TeamRole,
    changerId: string,
  ) {
    await this.membership.assertRole(changerId, teamId, [TeamRole.PM]);
    const member = await this.findMemberOrThrow(teamId, userId);
    if (member.role === role) return member;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (member.role === TeamRole.PM) {
        await this.assertNotLastPm(tx, teamId, userId);
      }
      return tx.teamMember.update({
        where: { userId_teamId: { userId, teamId } },
        data: { role },
        include: { user: { select: publicUserSelect } },
      });
    });

    await this.events.leaveTeamRooms(userId, teamId, 'membership:changed', {
      role,
    });
    this.events.emitToTeam(teamId, 'member:updated', { teamId, userId, role });

    await this.logActivity(
      `${member.user.name} kullanıcısının rolü ${role} olarak değiştirildi`,
      changerId,
      teamId,
    );

    return updated;
  }

  private async findMemberOrThrow(teamId: string, userId: string) {
    const member = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId, teamId } },
      include: { user: { select: publicUserSelect } },
    });
    if (!member) throw new NotFoundException('Üye bulunamadı.');
    return member;
  }

  /** userId dışında en az bir PM kalmıyorsa işlemi reddeder (409). */
  private async assertNotLastPm(
    tx: Prisma.TransactionClient,
    teamId: string,
    userId: string,
  ) {
    const otherPms = await tx.teamMember.count({
      where: { teamId, role: TeamRole.PM, userId: { not: userId } },
    });
    if (otherPms === 0) {
      throw new ConflictException(
        'Takımın son Proje Yöneticisi (PM) çıkarılamaz veya rolü düşürülemez.',
      );
    }
  }

  private async logActivity(action: string, userId: string, teamId: string) {
    await this.prisma.activityLog.create({ data: { action, userId, teamId } });
  }
}
