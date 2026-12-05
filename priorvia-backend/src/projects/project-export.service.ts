import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MembershipService } from '../membership/membership.service';
import { publicUserSelect } from '../common/public-user.select';
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TaskPriority,
  TaskStatus,
} from '../common/domain.constants';
import type { ExportFormat } from './dto/export-query.dto';

export interface ExportFile {
  filename: string;
  contentType: string;
  body: string;
}

/**
 * Projeyi görevleriyle (arşivdekiler dahil) dışa aktarır; ekibin her üyesi
 * kullanabilir.
 * - JSON: proje bilgileri ve görevler (ham durum/öncelik değerleriyle).
 * - CSV: Excel'in Türkçe karakterleri doğru açması için UTF-8 BOM ile başlar;
 *   Türkçe Excel'de virgül ondalık ayırıcı olduğundan alan ayırıcı ';'dir.
 *   Formül olarak çalıştırılabilecek hücreler (=, +, -, @ ile başlayan) başına
 *   ' eklenerek metne çevrilir (CSV enjeksiyonu).
 */
@Injectable()
export class ProjectExportService {
  constructor(
    private prisma: PrismaService,
    private membership: MembershipService,
  ) {}

  async export(
    projectId: string,
    userId: string,
    format: ExportFormat = 'csv',
  ): Promise<ExportFile> {
    const teamId = await this.membership.getTeamIdOfProject(projectId);
    await this.membership.assertMember(userId, teamId);

    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: {
        tasks: {
          include: {
            assignee: { select: publicUserSelect },
            creator: { select: publicUserSelect },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const date = new Date().toISOString().slice(0, 10);
    const base = `${slugify(project.name)}-${date}`;

    if (format === 'json') {
      const { tasks, ...info } = project;
      const body = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          project: info,
          tasks: tasks.map((t) => ({
            id: t.id,
            title: t.title,
            description: t.description,
            status: t.status,
            priority: t.priority,
            dueDate: t.dueDate,
            assignee: t.assignee,
            creator: t.creator,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            archivedAt: t.archivedAt,
            approvalRequested: t.approvalRequested,
          })),
        },
        null,
        2,
      );
      return {
        filename: `${base}.json`,
        contentType: 'application/json; charset=utf-8',
        body,
      };
    }

    const header = [
      'Başlık',
      'Açıklama',
      'Durum',
      'Öncelik',
      'Teslim Tarihi',
      'Atanan',
      'Atanan E-posta',
      'Oluşturan',
      'Oluşturulma',
      'Arşivlendi',
      'Arşiv Onayı Bekliyor',
    ];
    const rows = project.tasks.map((t) => [
      t.title,
      t.description ?? '',
      TASK_STATUS_LABELS[t.status as TaskStatus] ?? t.status,
      TASK_PRIORITY_LABELS[t.priority as TaskPriority] ?? t.priority,
      day(t.dueDate),
      t.assignee?.name ?? '',
      t.assignee?.email ?? '',
      t.creator?.name ?? '',
      day(t.createdAt),
      t.archivedAt ? day(t.archivedAt) : '',
      t.approvalRequested ? 'Evet' : 'Hayır',
    ]);
    const body =
      '﻿' +
      [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') +
      '\r\n';
    return {
      filename: `${base}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body,
    };
  }
}

function day(d: Date | null): string {
  return d ? d.toISOString().slice(0, 10) : '';
}

/** Tek CSV hücresi: formül enjeksiyonunu etkisizleştirir, gerekirse tırnaklar. */
export function csvCell(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Dosya adı için ASCII kısa ad ("Ödev Planı" → "odev-plani"). */
export function slugify(name: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
    Ç: 'c',
    Ğ: 'g',
    İ: 'i',
    I: 'i',
    Ö: 'o',
    Ş: 's',
    Ü: 'u',
  };
  const slug = name
    .replace(/[çğıöşüÇĞİIÖŞÜ]/g, (c) => map[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return slug || 'proje';
}
