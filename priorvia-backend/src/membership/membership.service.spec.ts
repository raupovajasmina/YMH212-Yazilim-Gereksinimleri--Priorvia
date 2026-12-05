import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MembershipService } from './membership.service';
import { PrismaService } from '../prisma/prisma.service';
import { TeamRole } from '../common/domain.constants';

describe('MembershipService', () => {
  const prisma = {
    team: { findUnique: jest.fn() },
    teamMember: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    task: { findUnique: jest.fn() },
  };
  const service = new MembershipService(prisma as unknown as PrismaService);

  beforeEach(() => jest.resetAllMocks());

  describe('assertMember', () => {
    it('ekip yoksa 404', async () => {
      prisma.team.findUnique.mockResolvedValue(null);
      await expect(service.assertMember('u', 't')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('üye değilse 403', async () => {
      prisma.team.findUnique.mockResolvedValue({ id: 't' });
      prisma.teamMember.findUnique.mockResolvedValue(null);
      await expect(service.assertMember('u', 't')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('üyeyse rolünü döndürür', async () => {
      prisma.team.findUnique.mockResolvedValue({ id: 't' });
      prisma.teamMember.findUnique.mockResolvedValue({ role: TeamRole.VIEWER });
      await expect(service.assertMember('u', 't')).resolves.toBe(
        TeamRole.VIEWER,
      );
    });
  });

  describe('assertRole', () => {
    beforeEach(() => {
      prisma.team.findUnique.mockResolvedValue({ id: 't' });
    });

    it('rol izinli değilse 403', async () => {
      prisma.teamMember.findUnique.mockResolvedValue({ role: TeamRole.VIEWER });
      await expect(
        service.assertRole('u', 't', [TeamRole.PM, TeamRole.MEMBER]),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rol izinliyse geçer', async () => {
      prisma.teamMember.findUnique.mockResolvedValue({ role: TeamRole.PM });
      await expect(service.assertRole('u', 't', [TeamRole.PM])).resolves.toBe(
        TeamRole.PM,
      );
    });
  });

  describe('teamId yardımcıları', () => {
    it('proje yoksa 404, varsa teamId', async () => {
      prisma.project.findUnique.mockResolvedValueOnce(null);
      await expect(service.getTeamIdOfProject('p')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      prisma.project.findUnique.mockResolvedValueOnce({ teamId: 't1' });
      await expect(service.getTeamIdOfProject('p')).resolves.toBe('t1');
    });

    it('görev yoksa 404, varsa projesinin teamId’si', async () => {
      prisma.task.findUnique.mockResolvedValueOnce(null);
      await expect(service.getTeamIdOfTask('x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      prisma.task.findUnique.mockResolvedValueOnce({
        project: { teamId: 't2' },
      });
      await expect(service.getTeamIdOfTask('x')).resolves.toBe('t2');
    });
  });
});
