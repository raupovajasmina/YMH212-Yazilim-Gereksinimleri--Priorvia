import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TeamRole } from '../common/domain.constants';

/**
 * Ekip üyeliğine dayalı yetkilendirme kuralları.
 * Kayıt yoksa 404 (NotFoundException), kullanıcının yetkisi yoksa
 * 403 (ForbiddenException) fırlatır. Diğer modüllerin servisleri,
 * işlem yapmadan önce bu servisle yetki kontrolü yapar.
 */
@Injectable()
export class MembershipService {
  constructor(private prisma: PrismaService) {}

  /** Kullanıcının ekipteki rolünü döndürür; üye değilse null. */
  async getRole(userId: string, teamId: string): Promise<TeamRole | null> {
    const member = await this.prisma.teamMember.findUnique({
      where: { userId_teamId: { userId, teamId } },
      select: { role: true },
    });
    return member ? (member.role as TeamRole) : null;
  }

  async isMember(userId: string, teamId: string): Promise<boolean> {
    return (await this.getRole(userId, teamId)) !== null;
  }

  /** Kullanıcı projenin üyesi mi (ProjectMember)? */
  async isProjectMember(userId: string, projectId: string): Promise<boolean> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { id: true },
    });
    return member !== null;
  }

  /** Ekip yoksa 404, kullanıcı üye değilse 403. Kullanıcının rolünü döndürür. */
  async assertMember(userId: string, teamId: string): Promise<TeamRole> {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true },
    });
    if (!team) throw new NotFoundException('Takım bulunamadı.');

    const role = await this.getRole(userId, teamId);
    if (!role) throw new ForbiddenException('Bu takımın üyesi değilsiniz.');
    return role;
  }

  /** assertMember'a ek olarak rolün izin verilen roller arasında olmasını şart koşar. */
  async assertRole(
    userId: string,
    teamId: string,
    roles: readonly TeamRole[],
  ): Promise<TeamRole> {
    const role = await this.assertMember(userId, teamId);
    if (!roles.includes(role)) {
      throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    }
    return role;
  }

  /** Projenin bağlı olduğu ekibi bulur; proje yoksa 404. */
  async getTeamIdOfProject(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { teamId: true },
    });
    if (!project) throw new NotFoundException('Proje bulunamadı.');
    return project.teamId;
  }

  /** Görevin projesinin bağlı olduğu ekibi bulur; görev yoksa 404. */
  async getTeamIdOfTask(taskId: string): Promise<string> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { project: { select: { teamId: true } } },
    });
    if (!task) throw new NotFoundException('Görev bulunamadı.');
    return task.project.teamId;
  }
}
