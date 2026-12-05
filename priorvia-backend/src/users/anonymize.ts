import {
  ACTIVITY_TEXT,
  DELETED_USER_LABEL,
  NOTIFICATION_TEXT,
} from '../common/domain.constants';

/**
 * KVKK: hesabı silinen kişinin adını, kişi adı geçen metin kalıplarında
 * (ACTIVITY_TEXT, NOTIFICATION_TEXT) "Silinmiş kullanıcı" ile değiştirir.
 * Ad, kalıptaki yerinden (her zaman metnin başı) değiştirilir; böylece kişi
 * adını sonradan değiştirmiş olsa da (kayıtta eski adı geçer) ve ad metnin
 * başka bir parçasına (ör. görev başlığına) benzese de doğru çalışır.
 */

const NAME = '\u0000';
const ANY = '\u0001';
const escapeRegExp = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Kalıp metinlerinden, adı 1. grupta yakalayan ifadeler üretir. */
function patterns(templates: string[]): RegExp[] {
  return templates.map(
    (t) =>
      new RegExp(
        '^' +
          escapeRegExp(t)
            .replace(NAME, '([\\s\\S]+?)')
            .split(ANY)
            .join('[\\s\\S]*') +
          '$',
      ),
  );
}

const ACTIVITY_PATTERNS = patterns([
  ACTIVITY_TEXT.invited(NAME),
  ACTIVITY_TEXT.removed(NAME),
  ACTIVITY_TEXT.accountDeleted(NAME),
  ACTIVITY_TEXT.roleChanged(NAME, ANY),
]);

const NOTIFICATION_PATTERNS = patterns([
  NOTIFICATION_TEXT.assigned(NAME, ANY),
  NOTIFICATION_TEXT.approvalRequested(NAME, ANY),
  NOTIFICATION_TEXT.approvalApproved(NAME, ANY),
  NOTIFICATION_TEXT.approvalRejected(NAME, ANY),
]);

/** Kalıba uyan metindeki adı (bulunduğu yerden) döndürür; uymuyorsa null. */
function nameIn(text: string, list: RegExp[]): string | null {
  for (const re of list) {
    const m = re.exec(text);
    if (m) return m[1];
  }
  return null;
}

function anonymize(text: string, name: string, list: RegExp[]): string {
  const found = nameIn(text, list);
  if (found !== null) {
    return DELETED_USER_LABEL + text.slice(found.length);
  }
  // Kalıba uymayan metin (beklenmez): adın geçtiği yerler değiştirilir.
  return text.split(name).join(DELETED_USER_LABEL);
}

export const anonymizeActivityText = (action: string, name: string) =>
  anonymize(action, name, ACTIVITY_PATTERNS);

export const anonymizeNotificationText = (message: string, name: string) =>
  anonymize(message, name, NOTIFICATION_PATTERNS);

/** Eski (kişiye bağlanmamış) bildirim tam olarak bu adla mı yazılmış? */
export const isNotificationBy = (message: string, name: string) =>
  nameIn(message, NOTIFICATION_PATTERNS) === name;
