import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { EventsGateway } from '../events/events.gateway';
import { EDITOR_ROLES, TeamRole } from '../common/domain.constants';
import { publicUserSelect } from '../common/public-user.select';
import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto';

/**
 * İsteğe bağlı alanları veritabanı değerine çevirir: undefined → dokunma,
 * null/'' → sil (description, deadline) veya varsayılan (color, budget).
 */
function projectFieldsToData(dto: UpdateProjectDto) {
  const clear = (v: unknown) => v === null || v === '';
  return {
    name: dto.name,
    description: clear(dto.description) ? null : dto.description,
    color: dto.color === null ? 'blue' : dto.color,
    budget: dto.budget === null ? 0 : dto.budget,
    deadline:
      dto.deadline === undefined
        ? undefined
        : clear(dto.deadline)
          ? null
          : new Date(dto.deadline),
  };
}

const PROJECT_MEMBERS_INCLUDE = {
  members: { include: { user: { select: publicUserSelect } } },
} as const;

/**
 * Proje kuralları: listeleme/detay ekip üyelerine; oluşturma ve düzenleme
 * PM ve MEMBER'a; silme yalnızca PM'e açıktır. Proje üyeleri ekibin
 * üyeleri arasından seçilir. Değişiklikler ekibin odasına yayınlanır
 * (project:created / project:updated / project:deleted).
 */
@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private membership: MembershipService,
    private events: EventsGateway,
  ) {}

  /** Projeyi oluşturan kişi otomatik olarak proje üyesi olur. */
  async create(dto: CreateProjectDto, userId: string) {
    await this.membership.assertRole(userId, dto.teamId, EDITOR_ROLES);
    const { memberIds } = dto;
    await this.assertTeamMembers(memberIds, dto.teamId);
    const allMembers = [...new Set([userId, ...(memberIds ?? [])])];

    const project = await this.prisma.project.create({
      data: {
        ...projectFieldsToData(dto),
        name: dto.name,
        teamId: dto.teamId,
        members: { create: allMembers.map((id) => ({ userId: id })) },
      },
      include: PROJECT_MEMBERS_INCLUDE,
    });

    this.events.emitToTeam(dto.teamId, 'project:created', project);

    await this.logActivity(
      `"${project.name}" projesi oluşturuldu`,
      userId,
      dto.teamId,
    );

    return project;
  }

  async update(id: string, dto: UpdateProjectDto, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(id);
    await this.membership.assertRole(userId, teamId, EDITOR_ROLES);
    const { memberIds } = dto;
    await this.assertTeamMembers(memberIds, teamId);

    const project = await this.prisma.$transaction(async (tx) => {
      if (memberIds) {
        await tx.projectMember.deleteMany({ where: { projectId: id } });
        // Projeden çıkarılan kişilerin bu projedeki görev atamaları boşaltılır.
        await tx.task.updateMany({
          where: { projectId: id, assigneeId: { notIn: memberIds } },
          data: { assigneeId: null },
        });
      }
      return tx.project.update({
        where: { id },
        data: {
          ...projectFieldsToData(dto),
          members: memberIds
            ? { create: memberIds.map((uid) => ({ userId: uid })) }
            : undefined,
        },
        include: PROJECT_MEMBERS_INCLUDE,
      });
    });

    this.events.emitToTeam(teamId, 'project:updated', project);

    await this.logActivity(
      `"${project.name}" projesi güncellendi`,
      userId,
      teamId,
    );

    return project;
  }

  async findByTeam(teamId: string, userId: string) {
    await this.membership.assertMember(userId, teamId);

    return this.prisma.project.findMany({
      where: { teamId },
      include: {
        ...PROJECT_MEMBERS_INCLUDE,
        // Proje kartlarındaki tamamlanma oranı: arşivlenenler sayılmaz.
        tasks: {
          where: { archivedAt: null },
          select: { id: true, status: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(id);
    await this.membership.assertMember(userId, teamId);

    return this.prisma.project.findUniqueOrThrow({
      where: { id },
      include: {
        ...PROJECT_MEMBERS_INCLUDE,
        tasks: {
          where: { archivedAt: null },
          include: {
            assignee: { select: publicUserSelect },
            creator: { select: publicUserSelect },
          },
        },
      },
    });
  }

  /** Projenin üyeleri ve ekipteki rolleri. */
  async findMembers(id: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(id);
    await this.membership.assertMember(userId, teamId);

    const members = await this.prisma.projectMember.findMany({
      where: { projectId: id },
      select: {
        user: {
          select: {
            ...publicUserSelect,
            teamMemberships: { where: { teamId }, select: { role: true } },
          },
        },
      },
    });
    return members.map(({ user: { teamMemberships, ...user } }) => ({
      ...user,
      role: teamMemberships[0]?.role ?? null,
    }));
  }

  /** Projeyi yalnızca ekibin PM'i silebilir. */
  async remove(id: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(id);
    await this.membership.assertRole(userId, teamId, [TeamRole.PM]);

    const project = await this.prisma.project.delete({ where: { id } });
    this.events.emitToTeam(teamId, 'project:deleted', { id, teamId });
    await this.logActivity(`"${project.name}" projesi silindi`, userId, teamId);
    return { message: 'Proje silindi.' };
  }

  /** Proje üyeleri yalnızca projenin ekibinden seçilebilir (değilse 400). */
  private async assertTeamMembers(
    memberIds: string[] | undefined,
    teamId: string,
  ) {
    if (!memberIds || memberIds.length === 0) return;
    const count = await this.prisma.teamMember.count({
      where: { teamId, userId: { in: memberIds } },
    });
    if (count !== memberIds.length) {
      throw new BadRequestException(
        'Proje üyeleri yalnızca ekibin üyeleri arasından seçilebilir.',
      );
    }
  }

  private async logActivity(action: string, userId: string, teamId: string) {
    await this.prisma.activityLog.create({ data: { action, userId, teamId } });
  }
}
