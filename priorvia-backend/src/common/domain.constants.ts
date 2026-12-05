/**
 * Alan (domain) genelinde paylaşılan sabit değerler.
 * SQLite yerel enum desteklemediği için Prisma şemasında bu alanlar String
 * tutulur; geçerli değerler tek kaynak olarak burada tanımlanır.
 */

/** Görev durumları (arayüzde todo / inprogress / done sütunları). */
export const TaskStatus = {
  TODO: 'TODO',
  IN_PROGRESS: 'IN_PROGRESS',
  DONE: 'DONE',
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];
export const TASK_STATUSES: TaskStatus[] = Object.values(TaskStatus);
/** Aktivite akışında gösterilen durum adları (arayüzdeki sütun başlıkları). */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: 'Yapılacak',
  IN_PROGRESS: 'Devam Ediyor',
  DONE: 'Tamamlandı',
};

/** Hesabı silinen kişinin aktivite kayıtlarında adının yerine geçen metin (KVKK). */
export const DELETED_USER_LABEL = 'Silinmiş kullanıcı';

/**
 * Aktivite kayıtlarında kişi adı geçen metinler. Kayıt yazılırken ve hesap
 * silinince (eski kayıtları tam eşleşmeyle bulmak için) aynı kalıplar kullanılır.
 */
export const ACTIVITY_TEXT = {
  invited: (name: string) => `${name} ekibe davet edildi`,
  removed: (name: string) => `${name} ekipten çıkarıldı`,
  roleChanged: (name: string, role: string) =>
    `${name} kullanıcısının rolü ${role} olarak değiştirildi`,
  accountDeleted: (name: string) => `${name} hesabını sildi ve ekipten ayrıldı`,
};

/** Kişi adı geçen bildirim metinleri (ad her zaman başta). */
export const NOTIFICATION_TEXT = {
  assigned: (name: string, title: string) =>
    `${name} size "${title}" görevini atadı.`,
  approvalRequested: (name: string, title: string) =>
    `${name}, "${title}" görevi için arşiv onayı istiyor.`,
  approvalApproved: (name: string, title: string) =>
    `${name}, "${title}" görevinin arşivlenmesini onayladı.`,
  approvalRejected: (name: string, title: string) =>
    `${name}, "${title}" görevinin arşiv isteğini reddetti.`,
};

/** Görev öncelikleri. */
export const TaskPriority = {
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW',
} as const;
export type TaskPriority = (typeof TaskPriority)[keyof typeof TaskPriority];
export const TASK_PRIORITIES: TaskPriority[] = Object.values(TaskPriority);
/** Dışa aktarmada gösterilen öncelik adları (arayüzdeki etiketler). */
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  HIGH: 'Yüksek',
  MEDIUM: 'Orta',
  LOW: 'Düşük',
};

/** Ekip içi roller. Ekibi kuran kullanıcı PM olur. */
export const TeamRole = {
  PM: 'PM', // Proje Yöneticisi
  MEMBER: 'MEMBER', // Ekip Üyesi
  VIEWER: 'VIEWER', // Görüntüleyici
} as const;
export type TeamRole = (typeof TeamRole)[keyof typeof TeamRole];
export const TEAM_ROLES: TeamRole[] = Object.values(TeamRole);

/** Görev ve proje oluşturup değiştirebilen roller (VIEWER yalnızca okuyabilir). */
export const EDITOR_ROLES: readonly TeamRole[] = [TeamRole.PM, TeamRole.MEMBER];

/** Arayüzün desteklediği proje renkleri. */
export const PROJECT_COLORS = ['blue', 'green', 'orange', 'purple', 'red'];

/** Bildirim türleri. */
export const NotificationType = {
  TASK_ASSIGNED: 'TASK_ASSIGNED', // görev size atandı
  TASK_DUE_SOON: 'TASK_DUE_SOON', // teslim tarihine 24 saatten az kaldı
  APPROVAL_REQUESTED: 'APPROVAL_REQUESTED', // (PM'e) arşiv onayı istendi
  APPROVAL_APPROVED: 'APPROVAL_APPROVED', // (isteyene) görev arşive alındı
  APPROVAL_REJECTED: 'APPROVAL_REJECTED', // (isteyene) arşiv isteği reddedildi
} as const;
export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];
