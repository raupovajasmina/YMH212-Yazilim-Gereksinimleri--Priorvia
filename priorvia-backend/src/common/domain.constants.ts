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

/** Görev öncelikleri. */
export const TaskPriority = {
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW',
} as const;
export type TaskPriority = (typeof TaskPriority)[keyof typeof TaskPriority];
export const TASK_PRIORITIES: TaskPriority[] = Object.values(TaskPriority);
