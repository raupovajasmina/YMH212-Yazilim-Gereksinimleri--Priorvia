/* ================================================
   PRIORVIA — api.js
   homePage ve dashboard'un ortak API katmanı.
   - Tüm istekler API_BASE'e gider; JSON gönderir/alır.
   - Token (localStorage 'token') otomatik eklenir.
   - Hata durumunda backend'in mesajını taşıyan ApiError fırlatır.
   - 401 gelirse oturum silinir ve giriş sayfasına dönülür.
   localStorage'da yalnızca oturum (token, kullanıcı özeti) ve tercihler tutulur.
   ================================================ */

var API_BASE = 'http://localhost:4000/api';

var SESSION_TOKEN_KEY = 'token';
var SESSION_USER_KEY  = 'priorvia_user';

/* ── Oturum ───────────────────────────────────── */
function getToken() {
  return localStorage.getItem(SESSION_TOKEN_KEY);
}

/** Giriş yapan kullanıcı: { id, name, email } veya null. */
function getSessionUser() {
  try {
    var u = JSON.parse(localStorage.getItem(SESSION_USER_KEY) || 'null');
    return u && u.id ? u : null;
  } catch (e) {
    return null;
  }
}

function saveSession(token, user) {
  localStorage.setItem(SESSION_TOKEN_KEY, token);
  localStorage.setItem(SESSION_USER_KEY, JSON.stringify({
    id: user.id, name: user.name, email: user.email
  }));
}

function clearSession() {
  localStorage.removeItem(SESSION_TOKEN_KEY);
  localStorage.removeItem(SESSION_USER_KEY);
}

/* ── Hata tipi ────────────────────────────────── */
function ApiError(status, message, data) {
  this.name = 'ApiError';
  this.status = status;   /* 0 = sunucuya ulaşılamadı */
  this.message = message;
  this.data = data;
}
ApiError.prototype = Object.create(Error.prototype);
ApiError.prototype.constructor = ApiError;

var DEFAULT_ERROR_MESSAGES = {
  400: 'Geçersiz istek.',
  401: 'Oturumunuzun süresi doldu, lütfen tekrar giriş yapın.',
  403: 'Bu işlem için yetkiniz yok.',
  404: 'Kayıt bulunamadı.',
  409: 'İşlem mevcut durumla çakışıyor.'
};

/** Backend hata gövdesinden ({ message: string | string[] }) okunur mesaj çıkarır. */
function extractErrorMessage(data, status) {
  var msg = data && data.message;
  if (Array.isArray(msg)) msg = msg.join('\n');
  if (typeof msg === 'string' && msg) return msg;
  return DEFAULT_ERROR_MESSAGES[status] || ('Beklenmeyen bir hata oluştu (' + status + ').');
}

function handleUnauthorized() {
  clearSession();
  if (!/homePage\.html$/.test(window.location.pathname)) {
    window.location.href = 'homePage.html';
  }
}

/**
 * API isteği gönderir.
 * @param {string} method  GET | POST | PATCH | DELETE
 * @param {string} path    '/teams/my' gibi, API_BASE'e göre
 * @param {object} [body]  JSON gövde
 * @param {object} [options] { auth: false } → token eklenmez ve 401'de
 *                           oturuma dokunulmaz (giriş/kayıt istekleri için)
 * @returns {Promise<any>} başarılı yanıtın JSON gövdesi
 */
function apiRequest(method, path, body, options) {
  options = options || {};
  var useAuth = options.auth !== false;
  var headers = { 'Accept': 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  var tok = getToken();
  if (useAuth && tok) headers['Authorization'] = 'Bearer ' + tok;

  return fetch(API_BASE + path, {
    method: method,
    headers: headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
    .catch(function() {
      throw new ApiError(0, 'Sunucuya ulaşılamadı. Backend çalışıyor mu? (' + API_BASE + ')');
    })
    .then(function(res) {
      return res.text().then(function(text) {
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (e) { data = text; }
        }
        if (res.ok) return data;
        if (res.status === 401 && useAuth) handleUnauthorized();
        throw new ApiError(res.status, extractErrorMessage(data, res.status), data);
      });
    });
}

/* ── Değer eşlemeleri (arayüz ↔ backend) ──────── */
var STATUS_TO_API = { todo: 'TODO', inprogress: 'IN_PROGRESS', done: 'DONE',
                      pending_approval: 'DONE' /* Aşama 4'e kadar onay akışı yok */ };
var STATUS_FROM_API = { TODO: 'todo', IN_PROGRESS: 'inprogress', DONE: 'done' };
var PRIORITY_TO_API = { urgent: 'HIGH', high: 'HIGH', med: 'MEDIUM', low: 'LOW' };
var PRIORITY_FROM_API = { HIGH: 'high', MEDIUM: 'med', LOW: 'low' };
var ROLE_TO_API = { pm: 'PM', member: 'MEMBER', viewer: 'VIEWER' };
var ROLE_FROM_API = { PM: 'pm', MEMBER: 'member', VIEWER: 'viewer' };
