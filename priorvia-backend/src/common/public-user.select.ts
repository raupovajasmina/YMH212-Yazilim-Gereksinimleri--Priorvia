import type { Prisma } from '@prisma/client';

/**
 * API yanıtlarında bir kullanıcıdan dışarı verilebilecek alanlar.
 * Şifre hash'inin hiçbir yanıta sızmaması için kullanıcı ilişkileri
 * (user / assignee / creator) her zaman bu seçimle sorgulanır.
 */
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;
