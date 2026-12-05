import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { EDITOR_ROLES, TeamRole } from '../common/domain.constants';
import { publicUserSelect } from '../common/public-user.select';
import { CreateProjectDto } from './dto/project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private membership: MembershipService,
  ) {}

  /** Proje oluşturma PM ve MEMBER'a açık; VIEWER oluşturamaz. */
  async create(dto: CreateProjectDto, userId: string) {
    await this.membership.assertRole(userId, dto.teamId, EDITOR_ROLES);

    const project = await this.prisma.project.create({
      data: dto,
      include: { team: true },
    });

    await this.prisma.activityLog.create({
      data: {
        action: `"${project.name}" projesi olusturuldu`,
        userId,
        teamId: dto.teamId,
      },
    });

    return project;
  }

  async findByTeam(teamId: string, userId: string) {
    await this.membership.assertMember(userId, teamId);

    return this.prisma.project.findMany({
      where: { teamId },
      include: { tasks: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, userId: string) {
    const teamId = await this.membership.getTeamIdOfProject(id);
    await this.membership.assertMember(userId, teamId);

    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        tasks: {
          include: {
            assignee: { select: publicUserSelect },
            creator: { select: publicUserSelect },
          },
        },
      },
    });
    if (!project) throw new NotFoundException('Proje bulunamadi.');
    return project;
  }

  /** Projeyi yalnızca ekibin PM'i silebilir. */
  async remove(id: string, userId: string) {
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new NotFoundException('Proje bulunamadi.');
    await this.membership.assertRole(userId, project.teamId, [TeamRole.PM]);
    await this.prisma.project.delete({ where: { id } });
    await this.prisma.activityLog.create({
      data: {
        action: `"${project.name}" projesi silindi`,
        userId,
        teamId: project.teamId,
      },
    });
    return { message: 'Proje silindi.' };
  }
}
