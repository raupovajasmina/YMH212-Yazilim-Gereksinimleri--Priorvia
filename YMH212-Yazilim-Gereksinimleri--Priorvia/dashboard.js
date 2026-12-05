/* ================================================
   PRIORVIA — dashboard.js  v3
   + Projeler (Kronolojik, Üyeler, Yeni Proje)
   + Görevlerim (Sadece atanan)
   + Takvim
   + Arşiv (PM Onayı)
   + Bildirimler (Tam Liste)
   + Gelişmiş Koyu Mod
   + Backend Auth Entegrasyonu
   ================================================ */

/* ── API / OTURUM ─────────────────────────────── */
/* API_BASE, apiRequest, oturum yardımcıları ve değer eşlemeleri api.js'te
   (homePage ile ortak). dashboard.html'de bu dosyadan önce yüklenir. */
if (!getToken()) {
  window.location.href = 'homePage.html';
}

/* Proje üyelerini backend'den getirir; UI biçimine (role: pm/member/viewer) çevirir. */
function fetchProjectMembers(projectId) {
  if (!projectId) return Promise.resolve(teamMembers);
  return apiRequest('GET', '/projects/' + projectId + '/members')
    .then(function(members) {
      return members.map(function(m) {
        return { id: m.id, name: m.name, email: m.email, role: ROLE_FROM_API[m.role] || 'member' };
      });
    })
    .catch(function() { return teamMembers; });
}

/* ── LOGOUT ───────────────────────────────────── */
document.addEventListener('DOMContentLoaded', function() {
  var logoutBtns = document.querySelectorAll('.db-logout-btn, a[href="homePage.html"]');
  logoutBtns.forEach(function(btn) {
    btn.addEventListener('click', function(e) {
      e.preventDefault();
      if (socket) socket.disconnect();
      clearSession();
      window.location.href = 'homePage.html';
    });
  });
});

/* ── STATE ──────────────────────────────────────────
   Sunucudan gelen veriler: ekipler, üyeler, projeler, görevler, arşiv ve PM
   onayı, istatistikler, aktivite akışı, bildirimler (backend + Socket.IO).

   YALNIZCA BU TARAYICIDA (localStorage) — backend henüz desteklemiyor:
   - Kapatılan uyarılar ..... 'priorvia_dismissed_alerts'  (bkz. ALERTS)
   - Görev ilerleme yüzdesi . 'priorvia_task_progress'     (bkz. GÖREVLER)
   - Görev yorumları ........ 'priorvia_comments'          (bkz. REVIEW YORUM SİSTEMİ)
   - Profil ek bilgileri .... 'priorvia_myprofile'         (telefon, GitHub, unvan; ad ve
                              e-posta backend'den: GET/PATCH /users/me)
   - Tercihler .............. 'priorvia_dark', 'priorvia_theme_mode', 'priorvia_lang',
                              'priorvia_notif_prefs', 'priorvia_col_labels',
                              'priorvia_tags', 'priorvia_team_id'
   Takvim ayrı veri tutmaz; backend'den gelen görevlerin bitiş tarihlerinden çizilir.
   Oturum: 'token' ve 'priorvia_user' ({ id, name, email }) — bkz. api.js. */
var tasks       = [];   /* aktif ekibin tüm projelerinin görevleri — backend'den (GET /tasks/project/:id) */
var activities  = [];   /* aktif ekibin aktivite akışı — backend'den (GET /stats/team/:teamId/activity) */
var teamMembers = [];   /* aktif ekibin üyeleri — backend'den (GET /teams/my) */
var projects    = [];   /* aktif ekibin projeleri — backend'den (GET /projects/team/:teamId) */
var archived    = [];   /* aktif ekibin arşivlenmiş görevleri — backend'den (GET /tasks/archive/team/:teamId) */
var notifications = [];   /* kendi bildirimlerim — backend'den (GET /notifications) */
var dragId      = null;
var editId      = null;
var calDate     = new Date();
var darkMode    = localStorage.getItem('priorvia_dark') === '1';

/* Aktif kullanıcı - backend'den gelir */
var _rawUser = localStorage.getItem('priorvia_user') || 'Kullanıcı';
var currentUser;
try {
  var _parsed = JSON.parse(_rawUser);
  currentUser = _parsed.name || _parsed.email || _rawUser;
} catch(e) {
  currentUser = _rawUser;
}

/* ── EKİPLER (backend) ────────────────────────── */
var myTeams     = [];     /* GET /teams/my */
var currentTeam = null;   /* aktif ekip */
var currentRole = null;   /* aktif ekipteki rolüm: 'pm' | 'member' | 'viewer' */
var TEAM_PREF_KEY = 'priorvia_team_id'; /* tercih: son seçilen ekip */

function mapMember(m) {
  return {
    id:       m.user.id,
    name:     m.user.name,
    email:    m.user.email,
    role:     ROLE_FROM_API[m.role] || 'member',
    joinedAt: m.joinedAt,
    phone:    '',
    github:   ''
  };
}

/** Ekipleri yükler ve tercih edilen (yoksa ilk) ekibi aktif yapar. */
function loadTeams(preferredId) {
  return apiRequest('GET', '/teams/my')
    .then(function(teams) {
      myTeams = teams;
      var wanted = preferredId || localStorage.getItem(TEAM_PREF_KEY);
      var team = teams.find(function(t){ return t.id === wanted; }) || teams[0] || null;
      setCurrentTeam(team);
      if (!team) openTeamDrawer(true);
    })
    .catch(function(err) { showSaveBar(err.message); });
}

function setCurrentTeam(team) {
  currentTeam = team;
  if (team) localStorage.setItem(TEAM_PREF_KEY, team.id);
  teamMembers = team ? team.members.map(mapMember) : [];
  var me = getSessionUser();
  var mine = me && teamMembers.find(function(m){ return m.id === me.id; });
  currentRole = mine ? mine.role : null;
  applyRoleVisibility();
  renderTeamSelector();
  updateUserInfo();
  renderTeam();
  loadProjects();
}

/* ── PROJELER (backend) ───────────────────────── */
function mapProject(p) {
  return {
    id:        p.id,
    name:      p.name,
    desc:      p.description || '',
    budget:    p.budget || 0,
    deadline:  p.deadline ? p.deadline.slice(0, 10) : '',
    color:     p.color || 'blue',
    members:   (p.members || []).map(function(m){ return m.user.id; }),
    createdAt: p.createdAt,
    taskSummary: p.tasks || []   /* [{ id, status }] — tamamlanma oranı için */
  };
}

/** Aktif ekibin projelerini yükler ve projeye bağlı görünümleri yeniler. */
/* Aktif ekibin projeleri yüklendi mi? Yüklenene kadar görev formu gönderilemez
   (proje seçim kutusu henüz dolmamış ya da önceki ekibin projelerini gösteriyor olabilir). */
var projectsLoaded = false;

function setProjectsLoaded(value) {
  projectsLoaded = value;
  updateTaskFormReady();
}

function loadProjects() {
  if (!currentTeam) {
    projects = [];
    refreshProjectViews();
    setProjectsLoaded(true);
    return Promise.resolve();
  }
  var teamId = currentTeam.id;
  setProjectsLoaded(false);
  return apiRequest('GET', '/projects/team/' + teamId)
    .then(function(list) {
      if (!currentTeam || currentTeam.id !== teamId) return; /* bu arada ekip değişti */
      projects = list.map(mapProject);
      refreshProjectViews();
      setProjectsLoaded(true);
      joinLiveProjects();
      return loadTasks();
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/* ── GÖREVLER (backend) ───────────────────────── */
/* İlerleme yüzdesi backend'de yok: YALNIZCA bu tarayıcıda (localStorage) tutulur. */
var TASK_PROGRESS_KEY = 'priorvia_task_progress';

function getTaskProgressMap() {
  try { return JSON.parse(localStorage.getItem(TASK_PROGRESS_KEY) || '{}'); }
  catch (e) { return {}; }
}
function saveTaskProgress(id, value) {
  var map = getTaskProgressMap();
  if (value > 0) map[id] = value; else delete map[id];
  localStorage.setItem(TASK_PROGRESS_KEY, JSON.stringify(map));
}

/** Backend görevini arayüz biçimine çevirir (durum/öncelik eşlemeleri api.js'te). */
function mapTask(t) {
  return {
    id:            t.id,
    title:         t.title,
    desc:          t.description || '',
    priority:      PRIORITY_FROM_API[t.priority] || 'med',
    status:        STATUS_FROM_API[t.status] || 'todo',
    date:          t.dueDate ? t.dueDate.slice(0, 10) : '',
    projectId:     t.projectId,
    assigneeId:    t.assignee ? t.assignee.id : '',
    assignee:      t.assignee ? t.assignee.name : '',
    assigneeEmail: t.assignee ? t.assignee.email : '',
    creatorId:     t.creatorId,
    archivedAt:    t.archivedAt || null,
    /* PM onayı bekleyen arşiv isteği (yalnızca tamamlanan görevlerde) */
    approvalRequested:   !!t.approvalRequested,
    approvalRequestedBy: t.approvalRequestedBy ? t.approvalRequestedBy.name : '',
    createdAt:     t.createdAt,
    updatedAt:     t.updatedAt,
    progress:      getTaskProgressMap()[t.id] || 0
  };
}

/** Aktif ekibin tüm projelerinin (arşivlenmemiş) görevlerini ve ekibin arşivini yükler. */
function loadTasks() {
  if (!currentTeam) {
    tasks = [];
    archived = [];
    refreshTaskViews();
    renderArchive();
    return Promise.resolve();
  }
  var teamId = currentTeam.id;
  return Promise.all([
    Promise.all(projects.map(function(p) {
      return apiRequest('GET', '/tasks/project/' + p.id);
    })),
    apiRequest('GET', '/tasks/archive/team/' + teamId)
  ])
    .then(function(res) {
      if (!currentTeam || currentTeam.id !== teamId) return; /* bu arada ekip değişti */
      tasks = [].concat.apply([], res[0]).map(mapTask);
      archived = res[1].map(mapTask);
      refreshTaskViews();
      renderArchive();
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/**
 * Backend'den gelen görevi listeye ekler ya da günceller; arayüz görevini döndürür.
 * Arşivlenen görev panodan çıkıp arşive, geri yüklenen görev arşivden panoya geçer.
 */
function upsertTask(apiTask) {
  var task = mapTask(apiTask);
  var wasArchived = archived.some(function(t){ return t.id === task.id; });
  if (task.archivedAt) {
    tasks = tasks.filter(function(t){ return t.id !== task.id; });
    archived = archived.filter(function(t){ return t.id !== task.id; });
    archived.unshift(task);
    archived.sort(function(x, y){ return x.archivedAt < y.archivedAt ? 1 : -1; });
  } else {
    archived = archived.filter(function(t){ return t.id !== task.id; });
    var i = tasks.findIndex(function(t){ return t.id === task.id; });
    if (i === -1) tasks.push(task); else tasks[i] = task;
  }
  if (task.archivedAt || wasArchived) renderArchive();
  return task;
}

/** Görevi hem panodan hem arşivden çıkarır (yalnızca yerel liste). */
function removeTaskLocal(id) {
  tasks = tasks.filter(function(t){ return t.id !== id; });
  archived = archived.filter(function(t){ return t.id !== id; });
}

/** Görevlere bağlı tüm görünümleri yeniler. */
function refreshTaskViews() {
  /* Proje kartlarındaki tamamlanma oranı görevlerden hesaplanır */
  projects.forEach(function(p) {
    p.taskSummary = tasks
      .filter(function(t){ return t.projectId === p.id; })
      .map(function(t){ return { id: t.id, status: STATUS_TO_API[t.status] }; });
  });
  render();
  renderMyTasks();
  renderProjects();
  renderCalendar();
  renderTeam();
  clearDismissedAlerts();
  updateAlerts();
  loadActivity();
  if (typeof renderDashChart === 'function') renderDashChart();
}

/* ── CANLI GÜNCELLEME (Socket.IO) ─────────────────
   Pano açılınca token ile bağlanılır (handshake auth.token) ve aktif ekibin
   her projesi için 'join:project' gönderilir. Başka bir kullanıcının görev
   değişiklikleri (task:created / task:updated / task:deleted) sayfa
   yenilenmeden panoya yansır. Bağlantı ekip odalarına (team:<id>) otomatik
   katılır: yeni/değişen/silinen projeler ve ekip üyeliği değişiklikleri de
   canlı gelir; yeni projenin odasına hemen 'join:project' gönderilir. Bağlantı ya da odaya katılma hatası
   #liveBanner'da gösterilir. */
var SOCKET_URL = API_BASE.replace(/\/api\/?$/, '');
var socket = null;
var liveConnectedOnce = false;

function setLiveBanner(msg) {
  var el = document.getElementById('liveBanner');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

/** İstemci kütüphanesini backend'den yükler; sürümü sunucuyla her zaman aynıdır. */
function loadSocketClient() {
  if (window.io) return Promise.resolve();
  return new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = SOCKET_URL + '/socket.io/socket.io.js';
    s.onload = function() { resolve(); };
    s.onerror = function() {
      reject(new Error('Canlı güncelleme istemcisi yüklenemedi (' + SOCKET_URL + '). Backend çalışıyor mu? Değişiklikler sayfa yenilenince görünür.'));
    };
    document.head.appendChild(s);
  });
}

function connectLive() {
  if (socket || !getToken()) return;
  loadSocketClient()
    .then(function() {
      if (socket) return;
      socket = io(SOCKET_URL, { auth: { token: getToken() } });

      socket.on('connect', function() {
        setLiveBanner('');
        joinLiveProjects();
        /* Bağlantı koptuysa arada kaçan değişiklikleri al */
        if (liveConnectedOnce) { loadTasks(); loadNotifications(); }
        liveConnectedOnce = true;
      });
      socket.on('connect_error', function(err) {
        setLiveBanner('Canlı güncelleme bağlantısı kurulamadı: ' + err.message +
          ' Diğer üyelerin değişiklikleri sayfa yenilenince görünür.');
      });
      socket.on('disconnect', function(reason) {
        if (reason === 'io client disconnect') return;
        setLiveBanner('Canlı güncelleme bağlantısı koptu, yeniden bağlanılıyor...');
      });
      socket.on('join:error', function(data) {
        var p = projects.find(function(x){ return x.id === data.projectId; });
        setLiveBanner((p ? '"' + p.name + '"' : 'Bir proje') +
          ' için canlı güncellemeye katılınamadı: ' + data.message);
      });

      socket.on('notification:new', onLiveNotification);
      socket.on('task:created', onLiveTask);
      socket.on('task:updated', onLiveTask);
      socket.on('task:deleted', function(data) {
        var inArchive = archived.some(function(t){ return t.id === data.id; });
        if (!inArchive && !tasks.some(function(t){ return t.id === data.id; })) return;
        removeTaskLocal(data.id);
        if (inArchive) renderArchive(); else refreshTaskViews();
      });

      /* Rol değişince / ekipten çıkarılınca sunucu bizi o ekibin odalarından
         çıkarır: ekipleri yeniden yükle (roller, düğmeler ve odalar yenilenir). */
      socket.on('membership:changed', function() {
        showSaveBar('Ekipteki rolünüz değişti.');
        loadTeams(currentTeam && currentTeam.id);
      });
      socket.on('membership:removed', function() {
        showSaveBar('Bir ekipten çıkarıldınız.');
        loadTeams();
      });
      socket.on('membership:added', function() {
        showSaveBar('Yeni bir ekibe eklendiniz.');
        loadTeams(currentTeam && currentTeam.id);
      });

      /* Ekip odası (team:<id>): bağlanınca sunucu otomatik katar. */
      socket.on('project:created', function(p) {
        if (!isCurrentTeam(p.teamId)) return;
        if (!projects.some(function(x){ return x.id === p.id; })) {
          projects.unshift(mapProject(p));
        }
        refreshProjectViews();
        socket.emit('join:project', p.id);
        loadProjectTasks(p.id); /* katılmadan önce eklenmiş görev olabilir */
      });
      socket.on('project:updated', function(p) {
        if (!isCurrentTeam(p.teamId)) return;
        var i = projects.findIndex(function(x){ return x.id === p.id; });
        if (i === -1) projects.unshift(mapProject(p)); else projects[i] = mapProject(p);
        refreshProjectViews();
        loadProjectTasks(p.id); /* projeden çıkan üyelerin görev atamaları boşalmış olabilir */
      });
      socket.on('project:deleted', function(data) {
        if (!isCurrentTeam(data.teamId)) return;
        projects = projects.filter(function(x){ return x.id !== data.id; });
        tasks = tasks.filter(function(t){ return t.projectId !== data.id; });
        archived = archived.filter(function(t){ return t.projectId !== data.id; });
        if (dashSelectedProject === data.id) dashSelectedProject = '';
        renderArchive();
        refreshProjectViews();
        refreshTaskViews();
      });
      /* Ekip üyeleri değişti: üye listesi, roller ve proje üyelikleri yeniden yüklenir */
      ['member:added', 'member:removed', 'member:updated'].forEach(function(ev) {
        socket.on(ev, function(data) {
          if (isCurrentTeam(data.teamId)) loadTeams(currentTeam.id);
        });
      });
      socket.on('auth:expired', function() {
        setLiveBanner('Oturum süresi doldu, giriş sayfasına yönlendiriliyorsunuz...');
        setTimeout(handleUnauthorized, 2500);
      });
    })
    .catch(function(err) { setLiveBanner(err.message); });
}

/** Aktif ekibin projelerinin odalarına katılır (zaten katılınmış odada etkisizdir). */
function joinLiveProjects() {
  if (!socket || !socket.connected) return;
  projects.forEach(function(p) { socket.emit('join:project', p.id); });
}

function isCurrentTeam(teamId) {
  return !!currentTeam && currentTeam.id === teamId;
}

/** Tek projenin görevlerini yükleyip listeye ekler/günceller. */
function loadProjectTasks(projectId) {
  var teamId = currentTeam && currentTeam.id;
  return apiRequest('GET', '/tasks/project/' + projectId)
    .then(function(list) {
      if (!isCurrentTeam(teamId)) return;
      list.forEach(upsertTask);
      refreshTaskViews();
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/** task:created / task:updated: yalnızca aktif ekibin projelerindeki görevler işlenir. */
function onLiveTask(apiTask) {
  if (!projects.some(function(p){ return p.id === apiTask.projectId; })) return;
  upsertTask(apiTask);
  refreshTaskViews();
}

function refreshProjectViews() {
  renderProjects();
  populateProjectDropdown(); /* görev formunda yapılmış seçim korunur */
  populateDashProjectFilter();
  populateExportProjects();
  renderTeam();
}

/** Role göre düğmeleri gösterir/gizler (bkz. priorvia.css: .requires-pm, .requires-editor). */
function applyRoleVisibility() {
  if (currentRole) document.body.dataset.role = currentRole;
  else delete document.body.dataset.role;
}
function isPM()       { return currentRole === 'pm'; }
function canEdit()    { return currentRole === 'pm' || currentRole === 'member'; }

function renderTeamSelector() {
  var sel = document.getElementById('teamSelect');
  if (!sel) return;
  sel.innerHTML = myTeams.length
    ? myTeams.map(function(t) {
        return '<option value="' + escHtml(t.id) + '"' + (currentTeam && t.id === currentTeam.id ? ' selected' : '') + '>' +
          escHtml(t.name) + '</option>';
      }).join('')
    : '<option value="">Ekip yok</option>';
  sel.disabled = myTeams.length === 0;
  setText('teamPageSub', currentTeam
    ? '"' + currentTeam.name + '" ekibinin üyelerini yönet ve davet et'
    : 'Henüz bir ekibe üye değilsiniz. Yeni bir ekip oluşturun.');
}

function initTeamSwitch() {
  document.getElementById('teamSelect').addEventListener('change', function() {
    var team = myTeams.find(function(t){ return t.id === this.value; }, this);
    if (team) setCurrentTeam(team);
  });
  document.getElementById('newTeamBtn').addEventListener('click', function(){ openTeamDrawer(false); });
  document.getElementById('teamDrawerClose').addEventListener('click', closeTeamDrawer);
  document.getElementById('teamCancel').addEventListener('click', closeTeamDrawer);
  document.getElementById('teamSave').addEventListener('click', saveTeam);
}

function openTeamDrawer(isFirst) {
  setText('teamDrawerTitle', isFirst ? 'İlk ekibinizi oluşturun' : 'Yeni Ekip');
  document.getElementById('teamNameInput').value = '';
  setText('teamError', '');
  document.getElementById('teamDrawer').classList.add('open');
  document.getElementById('dbOverlay').classList.add('open');
  document.getElementById('teamNameInput').focus();
}

function closeTeamDrawer() {
  document.getElementById('teamDrawer').classList.remove('open');
  document.getElementById('dbOverlay').classList.remove('open');
}

function saveTeam() {
  var name = document.getElementById('teamNameInput').value.trim();
  if (!name) { setText('teamError', 'Ekip adı zorunludur.'); return; }
  var btn = document.getElementById('teamSave');
  btn.disabled = true;
  apiRequest('POST', '/teams', { name: name })
    .then(function(team) {
      closeTeamDrawer();
      showSaveBar('"' + team.name + '" ekibi oluşturuldu.');
      return loadTeams(team.id);
    })
    .catch(function(err) { setText('teamError', err.message); })
    .then(function() { btn.disabled = false; });
}

/* ── INIT ─────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', function() {
  applyTheme();
  initSidebar();
  initDropdowns();
  initDrawer();
  initInviteDrawer();
  initTeamSwitch();
  initProjectDrawer();
  initFilters();
  initNavViews();
  initThemeToggle();
  initCalendar();
  render();
  renderTeam();
  renderProjects();
  renderMyTasks();
  renderNotificationsFull();
  renderArchive();
  renderMyProfile();
  updateWelcome();
  updateUserInfo();
  /* Aktivite zamanlarını ("5 dk önce") dakikada bir tazele */
  setInterval(renderActivity, 60 * 1000);
  loadMe();
  loadTeams();
  loadNotifications();
  connectLive();
});

/* ── THEME ────────────────────────────────────── */
function applyTheme() {
  if (darkMode) {
    document.body.classList.add('dark-mode');
    setThemeIcon(true);
  }
}

function setThemeIcon(isDark) {
  var icon = document.getElementById('themeIcon');
  if (!icon) return;
  if (isDark) {
    icon.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
  } else {
    icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  }
}

function initThemeToggle() {
  document.getElementById('themeToggle').addEventListener('click', function() {
    darkMode = !darkMode;
    localStorage.setItem('priorvia_dark', darkMode ? '1' : '0');
    document.body.classList.toggle('dark-mode', darkMode);
    setThemeIcon(darkMode);
  });
}

/* ── USER INFO ────────────────────────────────── */
function updateUserInfo() {
  var profile = getMyProfile();
  var displayName = profile.name || currentUser;
  var ini = displayName.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  setText('sidebarAvatar', ini);
  setText('sidebarName', displayName);
  var roleLabels = { pm:'Proje Yöneticisi', member:'Ekip Üyesi', viewer:'Görüntüleyici' };
  setText('sidebarRole', currentRole ? roleLabels[currentRole] : 'Ekip seçilmedi');
  setText('topbarAvatar', ini);
  setText('topbarName', displayName.split(' ')[0]);
}

/* ── PROFİL (backend + yerel ek bilgiler) ───────────
   Ad ve e-posta sunucudadır (GET/PATCH /users/me) ve oturum özetinde
   ('priorvia_user') tutulur; e-posta değiştirilemez. Telefon, GitHub ve unvan
   [YEREL] ('priorvia_myprofile'). Rol, aktif ekipteki roldür. */
function readLocalProfile() {
  try { return JSON.parse(localStorage.getItem('priorvia_myprofile') || 'null') || {}; }
  catch (e) { return {}; }
}

function getMyProfile() {
  var local = readLocalProfile();
  var me = getSessionUser();
  return {
    id:     me ? me.id : '',
    name:   me ? me.name : (local.name || currentUser),
    email:  me ? me.email : '',
    phone:  local.phone  || '',
    github: local.github || '',
    title:  local.title  || '',
    role:   currentRole  || ''
  };
}

/** Oturum özetini sunucudaki kullanıcıyla günceller (ad başka cihazda değişmiş olabilir). */
function applyMe(me) {
  saveSession(getToken(), me);
  currentUser = me.name;
  updateUserInfo();
}

function loadMe() {
  if (!getToken()) return Promise.resolve();
  return apiRequest('GET', '/users/me')
    .then(function(me) {
      applyMe(me);
      var view = document.getElementById('viewMyprofile');
      if (view && view.style.display !== 'none') renderMyProfile();
    })
    .catch(function() { /* oturum hatası api.js'te ele alınır */ });
}

/**
 * Profili kaydeder: telefon/GitHub/unvan yerelde, ad değiştiyse sunucuda
 * (PATCH /users/me). Başarılıysa true veren bir Promise döndürür; hata
 * mesajı kaydetme çubuğunda gösterilir.
 */
function saveMyProfile(data) {
  var name = (data.name || '').trim();
  if (!name) { alert('Ad Soyad zorunludur.'); return Promise.resolve(false); }
  var local = readLocalProfile();
  ['phone', 'github', 'title'].forEach(function(k) {
    if (data[k] !== undefined) local[k] = data[k];
  });
  delete local.name; delete local.email; delete local.role; delete local.id;
  localStorage.setItem('priorvia_myprofile', JSON.stringify(local));

  var me = getSessionUser();
  if (me && me.name === name) { updateUserInfo(); return Promise.resolve(true); }
  return apiRequest('PATCH', '/users/me', { name: name })
    .then(function(updated) {
      applyMe(updated);
      return true;
    })
    .catch(function(err) {
      showSaveBar(err.message);
      return false;
    });
}

/* ── NAV VIEWS ────────────────────────────────── */
function initNavViews() {
  document.querySelectorAll('.db-nav-item[data-view]').forEach(function(item) {
    item.addEventListener('click', function(e) {
      e.preventDefault();
      showView(this.dataset.view);
    });
  });
}

function showView(view) {
  document.querySelectorAll('.db-drawer').forEach(function(d){ d.classList.remove('open'); });
  document.getElementById('dbOverlay').classList.remove('open');
  editId = null;

  var allViewIds = [
    'viewDashboard','viewProjects','viewMyTasks','viewTeam',
    'viewNotifications','viewCalendar','viewArchive','viewMyprofile','viewSettings'
  ];
  allViewIds.forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });

  document.querySelectorAll('.db-nav-item').forEach(function(i){ i.classList.remove('active'); });
  var navEl = document.querySelector('.db-nav-item[data-view="' + view + '"]');
  if (navEl) navEl.classList.add('active');

  var labels = {
    dashboard:     'Dashboard',
    projects:      'Projeler',
    mytasks:       'Görevlerim',
    team:          'Ekip & Yetkiler',
    notifications: 'Bildirimler',
    calendar:      'Takvim',
    archive:       'Arşiv',
    myprofile:     'Profilim',
    settings:      'Ayarlar'
  };
  setText('breadcrumbCurrent', labels[view] || view);

  var viewMap = {
    dashboard:     'viewDashboard',
    projects:      'viewProjects',
    mytasks:       'viewMyTasks',
    team:          'viewTeam',
    notifications: 'viewNotifications',
    calendar:      'viewCalendar',
    archive:       'viewArchive',
    myprofile:     'viewMyprofile',
    settings:      'viewSettings'
  };
  var el = document.getElementById(viewMap[view]);
  if (el) el.style.display = '';

  if (view === 'projects')      renderProjects();
  if (view === 'mytasks')       renderMyTasks();
  if (view === 'dashboard')     { renderDashChart(); populateDashProjectFilter(); }
  if (view === 'team')          renderTeam();
  if (view === 'notifications') renderNotificationsFull();
  if (view === 'calendar')      renderCalendar();
  if (view === 'archive')       renderArchive();
  if (view === 'myprofile')     renderMyProfile();
  if (view === 'settings')      renderSettings();
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ── SIDEBAR ──────────────────────────────────── */
function initSidebar() {
  var sidebar = document.getElementById('dbSidebar');
  var main    = document.getElementById('dbMain');
  var btn     = document.getElementById('collapseBtn');
  if (!btn) return;
  btn.addEventListener('click', function() {
    sidebar.classList.toggle('collapsed');
    main.classList.toggle('collapsed');
  });
}

/* ── DROPDOWNS ────────────────────────────────── */
function initDropdowns() {
  setupToggle('notifToggle',   'notifDropdown');
  setupToggle('profileToggle', 'profileDropdown');
  document.addEventListener('click', function(e) {
    if (!e.target.closest('.db-icon-wrap')) closeAllDropdowns();
  });
}
function setupToggle(btnId, dropId) {
  var btn = document.getElementById(btnId);
  if (!btn) return;
  btn.addEventListener('click', function(e) {
    e.stopPropagation();
    var drop = document.getElementById(dropId);
    var wasOpen = drop.classList.contains('open');
    closeAllDropdowns();
    if (!wasOpen) drop.classList.add('open');
  });
}
function closeAllDropdowns() {
  document.querySelectorAll('.db-dropdown').forEach(function(d){ d.classList.remove('open'); });
}

/* ── TASK DRAWER ──────────────────────────────── */
function initDrawer() {
  document.getElementById('newTaskBtn').addEventListener('click', function(){ openDrawer('todo'); });
  document.getElementById('drawerClose').addEventListener('click', closeDrawer);
  document.getElementById('drawerCancel').addEventListener('click', closeDrawer);
  document.getElementById('dbOverlay').addEventListener('click', closeAllDrawers);

  document.getElementById('fStatus').addEventListener('change', function(e) {
    var pg = document.getElementById('progressGroup');
    if (pg) pg.style.display = e.target.value === 'inprogress' ? 'flex' : 'none';
  });
  document.getElementById('fProject').addEventListener('change', function() {
    var currentAssignee = document.getElementById('fAssignee').value;
    populateAssigneeSelect(currentAssignee, this.value);
  });
  document.getElementById('fProgress').addEventListener('input', function(e) {
    document.getElementById('progressVal').textContent = e.target.value;
  });
  document.getElementById('drawerSave').addEventListener('click', saveTask);
  document.getElementById('fTitle').addEventListener('input', function() {
    this.classList.remove('err');
    document.getElementById('fTitleErr').classList.remove('show');
  });
}

/** Proje seçim kutusunu doldurur. selectedId verilmezse mevcut seçim korunur
    (proje listesi canlı olaylarla yenilenirken açık formdaki seçim kaybolmasın). */
function populateProjectDropdown(selectedId) {
  var sel = document.getElementById('fProject');
  if (!sel) return;
  if (selectedId === undefined) selectedId = sel.value;
  sel.innerHTML = '<option value="">' + (projectsLoaded ? '— Proje Seçin —' : 'Projeler yükleniyor...') + '</option>';
  projects.forEach(function(p) {
    var opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  });
}
function populateAssigneeSelect(selectedValue, projectId) {
  var sel = document.getElementById('fAssignee');
  if (!sel || sel.tagName !== 'SELECT') return;
 
  sel.innerHTML = '<option value="">— Kişi Seçin —</option>';
  sel.disabled = true;
 
  fetchProjectMembers(projectId).then(function(members) {
    sel.innerHTML = '<option value="">— Kişi Seçin —</option>';
 
    if (!members || members.length === 0) {
      sel.disabled = false;
      return;
    }
 
    /* Önce mevcut profilin sahibini (PM) ekle */
    var myProfile = getMyProfile();
    var myId      = myProfile.id || 'me';
 
    members.forEach(function(m) {
      var name   = m.name || m.email || m;
      var id     = m.id   || name;
      var email  = m.email || '';
      /* value: "memberId|memberName|memberEmail" — ayırıcı pipe */
      var val    = id + '|' + name + '|' + email;
      var opt    = document.createElement('option');
      opt.value  = val;
 
      var ini = name.split(' ').map(function(w){ return w[0] || ''; }).join('').toUpperCase().slice(0, 2);
      opt.textContent = ini + '  ' + name + (email ? ' (' + email + ')' : '');
 
      /* Seçimi hem ID hem isimle eşleştir (geriye dönük uyum) */
      if (selectedValue === id || selectedValue === name || selectedValue === val) {
        opt.selected = true;
      }
 
      sel.appendChild(opt);
    });
 
    sel.disabled = false;
  });
}

function openDrawer(defaultStatus) {
  if (!canEdit()) return; /* VIEWER görev oluşturamaz (düğmeler de gizli) */
  defaultStatus = defaultStatus || 'todo';
  editId = null;
  document.getElementById('editTaskId').value = '';
  document.getElementById('drawerTitle').textContent = 'Yeni Görev';
  document.getElementById('fTitle').value    = '';
  document.getElementById('fDesc').value     = '';
  document.getElementById('fPriority').value = 'med';
  document.getElementById('fDate').value     = '';
  document.getElementById('fStatus').value   = defaultStatus;
  document.getElementById('fProgress').value = 0;
  document.getElementById('progressVal').textContent = '0';
  document.getElementById('progressGroup').style.display = defaultStatus === 'inprogress' ? 'flex' : 'none';
  document.getElementById('fTitle').classList.remove('err');
  document.getElementById('fTitleErr').classList.remove('show');
  clearTaskFormErrors();
  /* Panoda proje filtresi seçiliyse yeni görev o projeye açılır */
  populateProjectDropdown(dashSelectedProject || '');
  document.getElementById('fProject').disabled = false;

  /* Assignee select'i doldur */
  var projId = document.getElementById('fProject').value || '';
  populateAssigneeSelect('', projId);

  updateTaskFormReady();
  document.getElementById('taskDrawer').classList.add('open');
  document.getElementById('dbOverlay').classList.add('open');
  document.getElementById('fTitle').focus();
}

function openEditDrawer(id) {
  if (!canEdit()) return; /* VIEWER görev düzenleyemez */
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task) return;
  clearTaskFormErrors();
  editId = id;
  document.getElementById('editTaskId').value = id;
  document.getElementById('drawerTitle').textContent = 'Görevi Düzenle';
  document.getElementById('fTitle').value    = task.title;
  document.getElementById('fDesc').value     = task.desc || '';
  document.getElementById('fPriority').value = task.priority;
  document.getElementById('fDate').value     = task.date || '';
  document.getElementById('fStatus').value   = task.status;
  document.getElementById('fProgress').value = task.progress || 0;
  document.getElementById('progressVal').textContent = task.progress || 0;
  document.getElementById('progressGroup').style.display = task.status === 'inprogress' ? 'flex' : 'none';
  populateProjectDropdown(task.projectId || '');
  /* Backend görevin projesini değiştirmeyi desteklemiyor */
  document.getElementById('fProject').disabled = true;
  populateAssigneeSelect(task.assigneeId || '', task.projectId || '');
 
  updateTaskFormReady();
  document.getElementById('taskDrawer').classList.add('open');
  document.getElementById('dbOverlay').classList.add('open');
  document.getElementById('fTitle').focus();
}

function closeDrawer() {
  document.getElementById('taskDrawer').classList.remove('open');
  document.getElementById('dbOverlay').classList.remove('open');
  editId = null;
}

function closeAllDrawers() {
  document.querySelectorAll('.db-drawer').forEach(function(d){ d.classList.remove('open'); });
  document.getElementById('dbOverlay').classList.remove('open');
  editId = null;
}

/** Görev formunun Kaydet düğmesi: projeler yüklenene ve kayıt sürerken kapalı. */
var taskSaving = false;
function updateTaskFormReady() {
  var btn = document.getElementById('drawerSave');
  if (btn) btn.disabled = !projectsLoaded || taskSaving;
  populateProjectDropdown();
}

function clearTaskFormErrors() {
  document.getElementById('fProject').classList.remove('err');
  document.getElementById('fProjectErr').classList.remove('show');
  setText('taskError', '');
}

function saveTask() {
  if (!projectsLoaded || taskSaving) return; /* projeler yüklenmeden gönderilmez */
  var title = document.getElementById('fTitle').value.trim();
  var projectId = document.getElementById('fProject').value;
  clearTaskFormErrors();
  if (!title) {
    document.getElementById('fTitle').classList.add('err');
    document.getElementById('fTitleErr').classList.add('show');
    return;
  }
  if (!editId && !projectId) {
    document.getElementById('fProject').classList.add('err');
    document.getElementById('fProjectErr').classList.add('show');
    return;
  }

  /* Atanan kişi seçeneğinin değeri: "id|ad|e-posta" */
  var assigneeId = document.getElementById('fAssignee').value.split('|')[0] || '';
  var desc       = document.getElementById('fDesc').value.trim();
  var date       = document.getElementById('fDate').value;
  var status     = document.getElementById('fStatus').value;
  var progress   = parseInt(document.getElementById('fProgress').value) || 0;

  /* Düzenlemede boş bırakılan alan null gönderilir → backend'de silinir */
  var clear = editId ? null : undefined;
  var body = {
    title:       title,
    description: desc || clear,
    priority:    PRIORITY_TO_API[document.getElementById('fPriority').value],
    status:      STATUS_TO_API[status],
    dueDate:     date || clear,
    assigneeId:  assigneeId || clear
  };
  if (!editId) body.projectId = projectId;

  var isEdit = !!editId;
  taskSaving = true;
  updateTaskFormReady();
  apiRequest(isEdit ? 'PATCH' : 'POST', isEdit ? '/tasks/' + editId : '/tasks', body)
    .then(function(saved) {
      saveTaskProgress(saved.id, status === 'inprogress' ? progress : 0);
      upsertTask(saved);
      if (isEdit) {
        showSaveBar('Görev güncellendi.');
      } else {
        showSaveBar('Görev oluşturuldu.');
      }
      refreshTaskViews();
      closeDrawer();
    })
    .catch(function(err) { setText('taskError', err.message); })
    .then(function() { taskSaving = false; updateTaskFormReady(); });
}

/* ── ARŞİV VE PM ONAYI (backend) ───────────────────
   Tamamlanan görev için MEMBER arşiv onayı ister (POST /tasks/:id/approval-request);
   PM onaylarsa görev arşive gider (/approve), reddederse istek kalkar (/reject).
   PM tamamlanan görevi istek olmadan da doğrudan arşivleyebilir (/approve).
   Arşiv ekibin tüm üyelerine görünür; geri yükleme (/restore) ve kalıcı silme
   (DELETE /tasks/:id) PM'indir. Arşivlenen görevler Kanban'da ve istatistiklerde
   sayılmaz. Değişiklikler diğer üyelere 'task:updated' ile canlı yansır. */

/** Görevin arayüzdeki durumu: onay bekleyen tamamlanmış görev 'pending_approval' görünür. */
function displayStatus(task) {
  return task.status === 'done' && task.approvalRequested ? 'pending_approval' : task.status;
}

function findAnyTask(id) {
  return tasks.find(function(t){ return t.id === id; }) ||
         archived.find(function(t){ return t.id === id; });
}

/** Arşiv uç noktalarını çağırır; dönen görev panoya/arşive işlenir. */
function archiveAction(id, action, doneMsg) {
  return apiRequest('POST', '/tasks/' + id + '/' + action)
    .then(function(apiTask) {
      upsertTask(apiTask);
      refreshTaskViews();
      showSaveBar(doneMsg);
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/** MEMBER (veya PM): tamamlanan görev için arşiv onayı ister. */
function requestArchiveApproval(id) {
  if (!canEdit()) return;
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task || task.status !== 'done' || task.approvalRequested) return;
  return archiveAction(id, 'approval-request', 'Arşiv onayı istendi; PM onayı bekleniyor.');
}

/** PM: görevi arşive alır (bekleyen istek varsa onaylar). */
function archiveTask(id) {
  if (!isPM()) return;
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task || task.status !== 'done') return;
  var q = task.approvalRequested
    ? '"' + task.title + '" için arşiv isteği onaylanacak ve görev arşive taşınacak. Devam edilsin mi?'
    : '"' + task.title + '" arşive taşınacak. PM olarak onaylıyor musunuz?';
  if (!confirm(q)) return;
  return archiveAction(id, 'approve', 'Görev arşive taşındı.');
}

/** PM: bekleyen arşiv isteğini reddeder; görev panoda kalır. */
function rejectArchive(id) {
  if (!isPM()) return;
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task || !task.approvalRequested) return;
  if (!confirm('"' + task.title + '" için arşiv isteği reddedilecek. Devam edilsin mi?')) return;
  return archiveAction(id, 'reject', 'Arşiv isteği reddedildi.');
}

/** PM: görevi arşivden panoya geri yükler. */
function restoreArchivedTask(id) {
  if (!isPM()) return;
  var task = archived.find(function(t){ return t.id === id; });
  if (!task) return;
  return archiveAction(id, 'restore', 'Görev arşivden geri yüklendi.');
}

/** PM: arşivdeki görevi kalıcı olarak siler. */
function deleteArchivedTask(id) {
  if (!isPM()) return;
  var task = archived.find(function(t){ return t.id === id; });
  if (!task) return;
  if (!confirm('"' + task.title + '" arşivden kalıcı olarak silinecek. Bu işlem geri alınamaz. Emin misiniz?')) return;
  return apiRequest('DELETE', '/tasks/' + id)
    .then(function() {
      removeTaskLocal(id);
      saveTaskProgress(id, 0);
      renderArchive();
      showSaveBar('Görev arşivden kalıcı olarak silindi.');
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/** Kart ve listelerde tamamlanan görevin arşiv/onay düğmeleri (rol ve onay durumuna göre). */
function archiveButtonsHTML(task, variant) {
  if (task.status !== 'done') return '';
  var id = task.id;
  var pill = variant === 'pill';
  var icon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/></svg>';
  var xIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  var checkIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>';
  if (isPM()) {
    if (task.approvalRequested) {
      return pill
        ? '<button class="db-action-pill db-action-archive" onclick="archiveTask(\'' + id + '\')">Onayla ve Arşivle</button>' +
          '<button class="db-action-pill db-action-reject" onclick="rejectArchive(\'' + id + '\')">Reddet</button>'
        : '<button class="db-card-btn" title="Onayla ve Arşivle (PM)" onclick="archiveTask(\'' + id + '\')">' + checkIcon + '</button>' +
          '<button class="db-card-btn danger" title="Arşiv isteğini reddet (PM)" onclick="rejectArchive(\'' + id + '\')">' + xIcon + '</button>';
    }
    return pill
      ? '<button class="db-action-pill db-action-archive" onclick="archiveTask(\'' + id + '\')">Arşivle (PM)</button>'
      : '<button class="db-card-btn" title="Arşivle (PM)" onclick="archiveTask(\'' + id + '\')">' + icon + '</button>';
  }
  if (canEdit() && !task.approvalRequested) {
    return pill
      ? '<button class="db-action-pill db-action-archive" onclick="requestArchiveApproval(\'' + id + '\')">Arşiv Onayı İste</button>'
      : '<button class="db-card-btn" title="Arşiv onayı iste" onclick="requestArchiveApproval(\'' + id + '\')">' + icon + '</button>';
  }
  return '';
}

/* ── ARŞİV RENDER ───────────────────────────────────────────────────────── */
function renderArchive() {
  var list = document.getElementById('archiveList');
  if (!list) return;
  if (archived.length === 0) {
    list.innerHTML = '<div class="db-empty-state"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg><p>Arşivde henüz görev yok.</p><span>Tamamlanan görevler PM onayıyla arşive taşınır.</span></div>';
    return;
  }

  var fmt = function(iso, withYear) {
    var o = { day: 'numeric', month: 'short' };
    if (withYear) o.year = 'numeric';
    return new Date(iso).toLocaleDateString('tr-TR', o);
  };

  var html = '<div class="db-archive-table">';
  html += '<div class="db-archive-header"><span>GÖREV</span><span>ATANAN</span><span>PROJE</span><span>TESLİM</span><span>ARŞİVLENME</span><span></span></div>';

  archived.forEach(function(t) {
    var proj = projects.find(function(p){ return p.id === t.projectId; });
    html += '<div class="db-archive-row" data-task-id="' + escHtml(t.id) + '">' +
      '<div class="db-archive-task"><span class="db-archive-check">✓</span><div><div class="db-archive-title">' + escHtml(t.title) + '</div>' +
      (t.desc ? '<div class="db-archive-desc">' + escHtml(t.desc.substring(0,60)) + (t.desc.length>60?'...':'') + '</div>' : '') +
      '</div></div>' +
      '<div>' + (t.assignee ? '<span class="db-card-assignee">' + escHtml(initials(t.assignee)) + '</span> ' + escHtml(t.assignee) : '—') + '</div>' +
      '<div>' + (proj ? '<span class="db-proj-badge db-proj-' + proj.color + '">' + escHtml(proj.name) + '</span>' : '—') + '</div>' +
      '<div class="db-archive-date">' + (t.date ? fmt(t.date) : '—') + '</div>' +
      '<div class="db-archive-date">' + fmt(t.archivedAt, true) + '</div>' +
      '<div class="db-archive-actions requires-pm">' +
        '<button class="db-remove-btn" title="Geri Yükle" onclick="restoreArchivedTask(\'' + t.id + '\')">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.93"/></svg>' +
        '</button>' +
        '<button class="db-remove-btn" title="Kalıcı Olarak Sil" onclick="deleteArchivedTask(\'' + t.id + '\')">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
            '<polyline points="3 6 5 6 21 6"/>' +
            '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
            '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>' +
          '</svg>' +
        '</button>' +
      '</div>' +
    '</div>';
  });
  html += '</div>';
  list.innerHTML = html;
}

/* ── PROJECTS ─────────────────────────────────── */
function initProjectDrawer() {
  document.getElementById('newProjectBtn').addEventListener('click', openProjectDrawer);
  document.getElementById('projectDrawerClose').addEventListener('click', closeProjectDrawer);
  document.getElementById('projectDrawerCancel').addEventListener('click', closeProjectDrawer);
  document.getElementById('projectDrawerSave').addEventListener('click', saveProject);
}

function openProjectDrawer(editProjId) {
  var isEdit = typeof editProjId === 'string';
  var proj = isEdit ? projects.find(function(p){ return p.id === editProjId; }) : null;

  document.getElementById('projectDrawerTitle').textContent = isEdit ? 'Projeyi Düzenle' : 'Yeni Proje';
  document.getElementById('editProjectId').value = isEdit ? editProjId : '';
  document.getElementById('pName').value     = proj ? proj.name : '';
  document.getElementById('pDesc').value     = proj ? proj.desc || '' : '';
  document.getElementById('pBudget').value   = proj ? proj.budget || '' : '';
  document.getElementById('pDeadline').value = proj ? proj.deadline || '' : '';
  document.getElementById('pColor').value    = proj ? proj.color || 'blue' : 'blue';

  var cl = document.getElementById('memberCheckList');
  cl.innerHTML = '';
  teamMembers.forEach(function(m) {
    var checked = proj && proj.members && proj.members.indexOf(m.id) !== -1;
    var label = document.createElement('label');
    label.className = 'db-member-check' + (checked ? ' checked' : '');
    label.innerHTML = '<input type="checkbox" value="' + m.id + '"' + (checked ? ' checked' : '') + '> ' +
      '<span class="db-team-avatar" style="width:24px;height:24px;font-size:10px">' + escHtml(initials(m.name)) + '</span>' +
      escHtml(m.name);
    label.querySelector('input').addEventListener('change', function() {
      label.classList.toggle('checked', this.checked);
    });
    cl.appendChild(label);
  });
  if (teamMembers.length === 0) {
    cl.innerHTML = '<p style="font-size:12px;color:var(--text-muted)">Önce ekip üyesi ekleyin.</p>';
  }

  document.getElementById('projectDrawer').classList.add('open');
  document.getElementById('dbOverlay').classList.add('open');
  document.getElementById('pName').focus();
}

function closeProjectDrawer() {
  document.getElementById('projectDrawer').classList.remove('open');
  document.getElementById('dbOverlay').classList.remove('open');
}

function saveProject() {
  var name = document.getElementById('pName').value.trim();
  if (!name) { alert('Proje adı zorunludur.'); return; }
  if (!currentTeam) { alert('Önce bir ekip seçin veya oluşturun.'); return; }

  var memberIds = [];
  document.querySelectorAll('#memberCheckList input[type=checkbox]:checked').forEach(function(cb) {
    memberIds.push(cb.value);
  });

  var editProjId = document.getElementById('editProjectId').value;
  var deadline = document.getElementById('pDeadline').value;
  var payload = {
    name:        name,
    description: document.getElementById('pDesc').value.trim(),
    budget:      parseInt(document.getElementById('pBudget').value, 10) || 0,
    color:       document.getElementById('pColor').value,
    memberIds:   memberIds,
    deadline:    deadline || null   /* boş bırakılırsa backend tarihi siler */
  };

  var request = editProjId
    ? apiRequest('PATCH', '/projects/' + editProjId, payload)
    : apiRequest('POST', '/projects', Object.assign({ teamId: currentTeam.id }, payload));

  var btn = document.getElementById('projectDrawerSave');
  btn.disabled = true;
  request
    .then(function() {
      if (editProjId) {
        showSaveBar('Proje güncellendi.');
      } else {
        showSaveBar('Proje oluşturuldu.');
      }
      closeProjectDrawer();
      return loadProjects();
    })
    .catch(function(err) { alert(err.message); })
    .then(function() { btn.disabled = false; render(); });
}

/* Projeyi yalnızca PM silebilir; görevleri de silinir. */
function deleteProject(id) {
  var proj = projects.find(function(p){ return p.id === id; });
  if (!proj) return;
  if (!confirm('"' + proj.name + '" projesi ve tüm görevleri silinecek. Emin misiniz?')) return;
  apiRequest('DELETE', '/projects/' + id)
    .then(function() {
      showSaveBar('Proje silindi.');
      return loadProjects();
    })
    .catch(function(err) { alert(err.message); });
}

function renderProjects() {
  var list = document.getElementById('projectsList');
  if (!list) return;

  var sorted = projects.slice().sort(function(a, b) {
    return new Date(b.createdAt) - new Date(a.createdAt);
  });

  setText('projectCount', projects.length);
  setText('projectsDoneCount', projects.length + ' proje aktif');

  if (sorted.length === 0) {
    list.innerHTML = '<div class="db-empty-state"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg><p>Henüz proje yok.</p><span>Yeni proje oluşturmak için butona tıklayın.</span></div>';
    return;
  }

  var colorMap = { blue:'#3b82f6', green:'#22c55e', orange:'#f59e0b', purple:'#8b5cf6', red:'#ef4444' };
  var html = '';

  sorted.forEach(function(p) {
    var projTasks = p.taskSummary;
    var doneTasks = projTasks.filter(function(t){ return t.status === 'DONE'; });
    var completion = projTasks.length > 0 ? Math.round((doneTasks.length / projTasks.length) * 100) : 0;
    var color = colorMap[p.color] || colorMap.blue;

    var memberHtml = '';
    var projMembers = teamMembers.filter(function(m){ return p.members && p.members.indexOf(m.id) !== -1; });
    projMembers.slice(0,4).forEach(function(m) {
      memberHtml += '<div class="db-proj-avatar" title="' + escHtml(m.name) + '">' + escHtml(initials(m.name)) + '</div>';
    });
    if (projMembers.length > 4) memberHtml += '<div class="db-proj-avatar db-proj-more">+' + (projMembers.length-4) + '</div>';

    var createdDate = new Date(p.createdAt).toLocaleDateString('tr-TR', {day:'numeric', month:'short', year:'numeric'});

    html += '<div class="db-proj-row">' +
      '<div class="db-proj-info">' +
        '<div class="db-proj-icon" style="background:' + color + '22;color:' + color + '">' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>' +
        '</div>' +
        '<div>' +
          '<div class="db-proj-name">' + escHtml(p.name) + '</div>' +
          '<div class="db-proj-meta">' + projTasks.length + ' görev · ' + createdDate + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="db-proj-members">' + (memberHtml || '<span style="color:var(--text-muted);font-size:12px">—</span>') + '</div>' +
      '<div class="db-proj-budget">' + (p.budget > 0 ? '$' + p.budget.toLocaleString() : '<span style="color:#f59e0b;font-size:12px">Belirlenmedi</span>') + '</div>' +
      '<div class="db-proj-completion">' +
        '<div class="db-proj-progress-bar"><div class="db-proj-progress-fill" style="width:' + completion + '%;background:' + color + '"></div></div>' +
        '<span class="db-proj-pct" style="color:' + color + '">%' + completion + '</span>' +
      '</div>' +
      '<div class="db-proj-actions">' +
        '<button class="db-card-btn" title="CSV olarak indir (Excel)" onclick="exportProject(\'' + p.id + '\', \'csv\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>' +
        '<button class="db-card-btn requires-editor" title="Düzenle" onclick="openProjectDrawer(\'' + p.id + '\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>' +
        '<button class="db-card-btn danger requires-pm" title="Sil" onclick="deleteProject(\'' + p.id + '\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>' +
      '</div>' +
    '</div>';
  });

  list.innerHTML = html;
}

function renderMyTasks() {
  var list = document.getElementById('myTasksList');
  if (!list) return;
 
  var profile = getMyProfile();
  var me      = getSessionUser();
 
  /* ── 1. Filtrele: bana (oturumdaki kullanıcı id'si) atanan görevler ── */
  var myTasks = tasks.filter(function(t) {
    return me && t.assigneeId === me.id;
  });
 
  setText('myTaskCount', myTasks.length);
 
  if (myTasks.length === 0) {
    list.innerHTML = '<div class="db-empty-state">' +
      '<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>' +
      '<p>Size atanan görev yok.</p>' +
      '<span>Atanan kişi olarak "' + escHtml(profile.name || currentUser) + '" seçildiğinde görevler burada görünür.</span>' +
    '</div>';
    return;
  }
 
  /* ── 2. Akıllı sıralama ── */
  var priorityOrder = { high: 0, med: 1, low: 2 };
  var statusOrder   = { todo: 0, inprogress: 0, pending_approval: 1, done: 2 };
  var BIG = 99999999999999;
 
  myTasks.sort(function(a, b) {
    var sDiff = (statusOrder[a.status] || 0) - (statusOrder[b.status] || 0);
    if (sDiff !== 0) return sDiff;
    var aDate = a.date ? new Date(a.date).getTime() : BIG;
    var bDate = b.date ? new Date(b.date).getTime() : BIG;
    if (aDate !== bDate) return aDate - bDate;
    var aPri = priorityOrder[a.priority] !== undefined ? priorityOrder[a.priority] : 99;
    var bPri = priorityOrder[b.priority] !== undefined ? priorityOrder[b.priority] : 99;
    return aPri - bPri;
  });
 
  /* ── 3. Render ── */
  var today    = new Date(); today.setHours(0, 0, 0, 0);
  var tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
 
  var html = '<div class="db-mytasks-grid">';
  html += '<div class="db-mytasks-sort-info">' +
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>' +
    myTasks.length + ' görev' +
  '</div>';
 
  myTasks.forEach(function(task) {
    var proj        = projects.find(function(p){ return p.id === task.projectId; });
    var pLabel      = { high:'YÜKSEK', med:'ORTA', low:'DÜŞÜK' }[task.priority] || 'ORTA';
    var shownStatus = displayStatus(task);
    var statusLabel = { todo:'Yapılacak', inprogress:'Devam Ediyor', done:'Tamamlandı', pending_approval:'PM Onayı Bekliyor' }[shownStatus] || shownStatus;
    var statusCls   = { todo:'db-mt-todo', inprogress:'db-mt-prog', done:'db-mt-done', pending_approval:'db-mt-pending' }[shownStatus] || 'db-mt-todo';
 
    var dateHtml   = '';
    var isOverdue  = false;
    var isToday    = false;
    var isTomorrow = false;
 
    if (task.date) {
      var d = new Date(task.date); d.setHours(0, 0, 0, 0);
      isOverdue  = d < today && task.status !== 'done';
      isToday    = d.getTime() === today.getTime();
      isTomorrow = d.getTime() === tomorrow.getTime();
 
      var dateLabel = isOverdue  ? '⚠ Gecikmiş — ' + formatDate(d) :
                      isToday    ? '🔴 Bugün teslim' :
                      isTomorrow ? '🟡 Yarın teslim' :
                      formatDate(d);
 
      dateHtml = '<span class="db-card-date' + (isOverdue ? ' overdue' : isToday ? ' today-due' : '') + '">' +
        '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' +
        dateLabel + '</span>';
    } else {
      dateHtml = '<span style="font-size:11.5px;color:var(--text-muted)">Tarih belirlenmedi</span>';
    }
 
    var borderColor = { high:'#ef4444', med:'#f59e0b', low:'var(--green-600)' }[task.priority] || 'transparent';
 
    html += '<div class="db-mytask-card' + (task.status === 'done' ? ' db-card-done' : '') + '" style="border-left-color:' + borderColor + '">' +
      '<div class="db-card-top">' +
        '<span class="priority-tag ' + task.priority + '">' + pLabel + '</span>' +
        '<span class="db-mt-status ' + statusCls + '">' + statusLabel + '</span>' +
      '</div>' +
      '<div class="db-card-title" style="margin:8px 0">' + escHtml(task.title) + '</div>' +
      (task.desc ? '<div class="db-mytask-desc">' + escHtml(task.desc.substring(0, 100)) + (task.desc.length > 100 ? '...' : '') + '</div>' : '') +
      (task.status === 'inprogress' && task.progress > 0
        ? '<div class="db-card-progress" style="margin-bottom:8px">' +
            '<div class="db-card-prog-bar"><div class="db-card-prog-fill" style="width:' + task.progress + '%"></div></div>' +
            '<span class="db-card-prog-label">%' + task.progress + '</span>' +
          '</div>'
        : '') +
      '<div class="db-card-meta" style="margin-top:6px;flex-wrap:wrap;gap:6px">' +
        dateHtml +
        (proj ? '<span class="db-proj-badge db-proj-' + proj.color + '">' + escHtml(proj.name) + '</span>' : '') +
      '</div>' +
      '<div class="db-mytask-actions">' +
        '<button class="db-action-pill db-action-edit requires-editor" onclick="openEditDrawer(\'' + task.id + '\')">Düzenle</button>' +
        (task.status === 'done'
          ? '<button class="db-action-pill db-action-review" onclick="openReviewModal(\'' + task.id + '\')">👁 Review</button>'
          : '') +
        archiveButtonsHTML(task, 'pill') +
      '</div>' +
    '</div>';
  });
 
  html += '</div>';
  list.innerHTML = html;
}
/* ── NOTIFICATIONS (backend) ─────────────────────────
   GET /notifications ile yüklenir; yenileri socket'ten 'notification:new' ile
   gelir (kişisel "user:<id>" odası). Okundu/sil işlemleri backend'de yapılır.
   Bildirim tercihleri (Ayarlar) [YEREL] kalır ve henüz bildirim üretimini
   etkilemez. Yaklaşan/gecikmiş teslimler ayrıca "Uyarılar" panelindedir. */
var NOTIF_UI_TYPE = {
  TASK_ASSIGNED:      'new',
  TASK_DUE_SOON:      'warn',
  APPROVAL_REQUESTED: 'archive',
  APPROVAL_APPROVED:  'archive',
  APPROVAL_REJECTED:  'update'
};

function mapNotification(n) {
  return {
    id:     n.id,
    text:   n.message,
    type:   NOTIF_UI_TYPE[n.type] || 'info',
    time:   new Date(n.createdAt).getTime(),
    read:   n.read,
    taskId: n.taskId
  };
}

function loadNotifications() {
  return apiRequest('GET', '/notifications')
    .then(function(list) {
      notifications = list.map(mapNotification);
      refreshNotifViews();
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/** Socket'ten gelen yeni bildirim. */
function onLiveNotification(n) {
  if (notifications.some(function(x){ return x.id === n.id; })) return;
  notifications.unshift(mapNotification(n));
  refreshNotifViews();
  showSaveBar('🔔 ' + n.message);
}

function refreshNotifViews() {
  updateNotifBadge();
  renderNotificationsFull();
}

/** "Tümünü okundu say": PATCH /notifications/read-all */
function clearNotifs() {
  apiRequest('PATCH', '/notifications/read-all')
    .then(function() {
      notifications.forEach(function(n){ n.read = true; });
      refreshNotifViews();
      showSaveBar('Tüm bildirimler okundu olarak işaretlendi.');
    })
    .catch(function(err) { showSaveBar(err.message); });
}

function markNotifRead(id) {
  var n = notifications.find(function(x){ return x.id === id; });
  if (!n || n.read) return;
  apiRequest('PATCH', '/notifications/' + id + '/read')
    .then(function() { n.read = true; refreshNotifViews(); })
    .catch(function(err) { showSaveBar(err.message); });
}

function updateNotifBadge() {
  var unread = notifications.filter(function(n){ return !n.read; }).length;

  setText('notifBadge', unread);
  var dot = document.getElementById('notifDot');
  if (dot) dot.style.display = unread > 0 ? 'block' : 'none';
  setText('notifDropCount', unread);

  var notifList = document.getElementById('notifList');
  if (!notifList) return;

  var unreadList = notifications.filter(function(n){ return !n.read; });
  if (unreadList.length === 0) {
    notifList.innerHTML = '<p class="db-empty-sm">Okunmamış bildirim yok.</p>';
    return;
  }

  var typeIcon = {
    new:     { icon: '✦', cls: 'db-ni-green' },
    update:  { icon: '✎', cls: 'db-ni-blue' },
    warn:    { icon: '⚠', cls: 'db-ni-orange' },
    archive: { icon: '▦', cls: 'db-ni-purple' },
    info:    { icon: 'ℹ', cls: 'db-ni-blue' }
  };

  notifList.innerHTML = unreadList.slice(0,8).map(function(n) {
    var ti = typeIcon[n.type] || typeIcon.info;
    return '<div class="db-notif-item unread" onclick="markNotifRead(\'' + escHtml(n.id) + '\')">' +
      '<div class="db-notif-icon ' + ti.cls + '">' + ti.icon + '</div>' +
      '<div><div class="db-notif-title">' + escHtml(n.text) + '</div>' +
      '<div class="db-notif-time">' + timeAgo(n.time) + '</div></div></div>';
  }).join('');
}

function renderNotificationsFull() {
  var list = document.getElementById('notifFullList');
  if (!list) return;

  if (notifications.length === 0) {
    list.innerHTML = '<div class="db-empty-state"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg><p>Bildirim yok.</p></div>';
    return;
  }

  var typeIcon  = { new:'✦', update:'✎', warn:'⚠', archive:'▦', info:'ℹ' };
  var typeCls   = { new:'db-ni-green', update:'db-ni-blue', warn:'db-ni-orange', archive:'db-ni-purple', info:'db-ni-blue' };
  var typeLabel = { new:'Atama', update:'Güncelleme', warn:'Teslim', archive:'Arşiv', info:'Bilgi' };

  var toolbar = '<div class="db-notif-toolbar" id="notifToolbar">' +
    '<label class="db-notif-select-all">' +
      '<input type="checkbox" id="notifSelectAll" onchange="toggleSelectAllNotifs(this)" />' +
      '<span>Tümünü Seç</span>' +
    '</label>' +
    '<span class="db-notif-sel-count" id="notifSelCount" style="display:none">0 seçildi</span>' +
    '<button class="stt-danger-btn" id="notifDeleteSelBtn" style="display:none;padding:6px 13px;font-size:12px" onclick="deleteSelectedNotifs()">' +
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>' +
      'Seçilenleri Sil' +
    '</button>' +
  '</div>';

  var rows = notifications.map(function(n) {
    var ti = typeIcon[n.type] || 'ℹ';
    var tc = typeCls[n.type] || 'db-ni-blue';
    var tl = typeLabel[n.type] || 'Bilgi';
    return '<div class="db-notif-full-row' + (n.read?'':' unread') + '" data-id="' + escHtml(n.id) + '">' +
      '<label class="db-notif-cb-wrap" onclick="event.stopPropagation()">' +
        '<input type="checkbox" class="db-notif-cb" value="' + escHtml(n.id) + '" onchange="onNotifCbChange()" />' +
      '</label>' +
      '<div class="db-notif-icon ' + tc + '" style="width:36px;height:36px;font-size:16px">' + ti + '</div>' +
      '<div style="flex:1" onclick="markNotifRead(\'' + escHtml(n.id) + '\')">' +
        '<div class="db-notif-title">' + escHtml(n.text) + '</div>' +
        '<div style="display:flex;gap:8px;margin-top:3px">' +
          '<span class="db-role-badge" style="background:var(--green-100);color:var(--green-700)">' + tl + '</span>' +
          '<span class="db-notif-time">' + timeAgo(n.time) + '</span>' +
        '</div>' +
      '</div>' +
      (!n.read ? '<div class="db-unread-dot"></div>' : '') +
      '<button class="db-notif-del-btn" title="Sil" onclick="event.stopPropagation();deleteSingleNotif(\'' + escHtml(n.id) + '\')">' +
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
      '</button>' +
    '</div>';
  }).join('');

  list.innerHTML = toolbar + '<div class="db-notif-full-grid">' + rows + '</div>';
}

/* ── Bildirim seçim yardımcıları ─────────────────────────────────────────── */
function onNotifCbChange() {
  var cbs  = document.querySelectorAll('.db-notif-cb');
  var sel  = document.querySelectorAll('.db-notif-cb:checked');
  var all  = document.getElementById('notifSelectAll');
  var cnt  = document.getElementById('notifSelCount');
  var btn  = document.getElementById('notifDeleteSelBtn');
  if (all) all.checked = sel.length > 0 && sel.length === cbs.length;
  if (cnt) { cnt.textContent = sel.length + ' seçildi'; cnt.style.display = sel.length > 0 ? '' : 'none'; }
  if (btn)   btn.style.display = sel.length > 0 ? '' : 'none';
}

function toggleSelectAllNotifs(masterCb) {
  document.querySelectorAll('.db-notif-cb').forEach(function(cb){ cb.checked = masterCb.checked; });
  onNotifCbChange();
}

function deleteNotifications(ids) {
  return Promise.all(ids.map(function(id) {
    return apiRequest('DELETE', '/notifications/' + id).then(function() { return id; });
  }))
    .then(function(deleted) {
      notifications = notifications.filter(function(n){ return deleted.indexOf(n.id) === -1; });
      refreshNotifViews();
      return deleted.length;
    });
}

function deleteSingleNotif(id) {
  deleteNotifications([id])
    .then(function() { showSaveBar('Bildirim silindi.'); })
    .catch(function(err) { showSaveBar(err.message); loadNotifications(); });
}

function deleteSelectedNotifs() {
  var selected = Array.from(document.querySelectorAll('.db-notif-cb:checked')).map(function(cb){ return cb.value; });
  if (selected.length === 0) return;
  if (!confirm(selected.length + ' bildirim silinecek. Emin misiniz?')) return;
  deleteNotifications(selected)
    .then(function(count) { showSaveBar(count + ' bildirim silindi.'); })
    .catch(function(err) { showSaveBar(err.message); loadNotifications(); });
}

/* ── CALENDAR ───────────────────────────────────────
   Takvim backend'den gelen görevlerin bitiş tarihlerini gösterir; takvime
   özel etkinlik/hatırlatma desteği backend'de yok. */
function initCalendar() {
  var monthNames = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];

  var mSel = document.getElementById('calMonthSelect');
  monthNames.forEach(function(name, i) {
    var opt = document.createElement('option');
    opt.value = i;
    opt.textContent = name;
    mSel.appendChild(opt);
  });

  var ySel = document.getElementById('calYearSelect');
  var currentYear = new Date().getFullYear();
  for (var y = currentYear - 5; y <= currentYear + 5; y++) {
    var opt = document.createElement('option');
    opt.value = y;
    opt.textContent = y;
    ySel.appendChild(opt);
  }

  mSel.value = calDate.getMonth();
  ySel.value = calDate.getFullYear();

  mSel.addEventListener('change', function() {
    calDate.setMonth(parseInt(this.value));
    renderCalendar();
  });
  ySel.addEventListener('change', function() {
    calDate.setFullYear(parseInt(this.value));
    renderCalendar();
  });

  document.getElementById('calPrev').addEventListener('click', function() {
    calDate.setMonth(calDate.getMonth() - 1);
    renderCalendar();
  });
  document.getElementById('calNext').addEventListener('click', function() {
    calDate.setMonth(calDate.getMonth() + 1);
    renderCalendar();
  });
}

function renderCalendar() {
  var grid = document.getElementById('calendarGrid');
  if (!grid) return;

  var year = calDate.getFullYear();
  var month = calDate.getMonth();
  var monthNames = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
  var dayNames = ['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];

  var mSel = document.getElementById('calMonthSelect');
  var ySel = document.getElementById('calYearSelect');
  if (mSel) mSel.value = month;
  if (ySel) {
    if (!ySel.querySelector('option[value="' + year + '"]')) {
      var opt = document.createElement('option');
      opt.value = year; opt.textContent = year;
      ySel.appendChild(opt);
      var opts = Array.from(ySel.options).sort(function(a,b){ return a.value - b.value; });
      ySel.innerHTML = '';
      opts.forEach(function(o){ ySel.appendChild(o); });
    }
    ySel.value = year;
  }

  setText('calendarMonthLabel', monthNames[month] + ' ' + year);

  var firstDay = new Date(year, month, 1).getDay();
  var startOffset = (firstDay === 0) ? 6 : firstDay - 1;
  var daysInMonth = new Date(year, month + 1, 0).getDate();

  var today = new Date();
  today.setHours(0,0,0,0);

  var tasksByDate = {};
  tasks.forEach(function(t) {
    if (!t.date) return;
    var d = new Date(t.date);
    if (d.getFullYear() === year && d.getMonth() === month) {
      var key = d.getDate();
      if (!tasksByDate[key]) tasksByDate[key] = [];
      tasksByDate[key].push(t);
    }
  });

  var html = '<div class="db-cal-daynames">';
  dayNames.forEach(function(d){ html += '<div class="db-cal-dayname">' + d + '</div>'; });
  html += '</div><div class="db-cal-grid">';

  for (var i = 0; i < startOffset; i++) {
    html += '<div class="db-cal-cell db-cal-empty"></div>';
  }

  for (var day = 1; day <= daysInMonth; day++) {
    var dayTasks = tasksByDate[day] || [];
    var cellDate = new Date(year, month, day);
    var isToday = cellDate.getTime() === today.getTime();
    var cls = 'db-cal-cell' + (isToday ? ' db-cal-today' : '') + (dayTasks.length > 0 ? ' db-cal-has-tasks' : '');

    html += '<div class="' + cls + '">';
    html += '<span class="db-cal-day-num' + (isToday ? ' today-num' : '') + '">' + day + '</span>';

    dayTasks.slice(0,3).forEach(function(t) {
      var color = { high:'#ef4444', med:'#f59e0b', low:'#22c55e' }[t.priority] || '#94a3b8';
      html += '<div class="db-cal-task-dot" style="border-left:3px solid ' + color + '" title="' + escHtml(t.title) + '">' +
        escHtml(t.title.substring(0,22)) + (t.title.length>22?'...':'') + '</div>';
    });
    if (dayTasks.length > 3) {
      html += '<div class="db-cal-more">+' + (dayTasks.length-3) + ' daha</div>';
    }
    html += '</div>';
  }

  html += '</div>';
  grid.innerHTML = html;
}

/* ── RENDER KANBAN ────────────────────────────── */
function render() {
  var priority = (document.getElementById('filterPriority')||{}).value || '';
  var assignee = (document.getElementById('filterAssignee')||{}).value || '';
  var filtered = tasks.slice();
  if (priority) filtered = filtered.filter(function(t){ return t.priority === priority; });
  if (assignee) filtered = filtered.filter(function(t){ return t.assignee === assignee; });

  ['todo','inprogress','done'].forEach(function(col) {
    var list  = document.getElementById('list-' + col);
    var empty = document.getElementById('empty-' + col);
    var count = document.getElementById('cnt-' + col);
    if (!list) return;
    var colTasks = filtered.filter(function(t){ return t.status === col; });
    if (count) count.textContent = colTasks.length;
    list.querySelectorAll('.db-task-card').forEach(function(el){ el.remove(); });
    if (colTasks.length === 0) { if (empty) empty.style.display = 'block'; }
    else { if (empty) empty.style.display = 'none'; colTasks.forEach(function(task){ list.appendChild(buildCard(task)); }); }
  });

  updateAssigneeFilter();
  updateAlerts();
  updateNotifBadge();
}

function buildCard(task) {
  var card = document.createElement('div');
  card.className = 'db-task-card' + (task.status === 'done' ? ' db-card-done' : '');
  card.dataset.id       = task.id;
  card.dataset.priority = task.priority;
  card.draggable = canEdit(); /* VIEWER kart taşıyamaz */
  card.addEventListener('dragstart', function(){ dragId = task.id; });

  var pLabel = { high:'YÜKSEK', med:'ORTA', low:'DÜŞÜK' }[task.priority] || '';
  var today = new Date(); today.setHours(0,0,0,0);
  var isOverdue = task.date && new Date(task.date) < today && task.status !== 'done';
  if (isOverdue) card.classList.add('overdue');

  var overdueHTML = isOverdue
  ? '<span class="db-overdue-badge" style="font-size:10.5px;font-weight:700;color:#dc2626;background:#fee2e2;padding:2px 7px;border-radius:20px;margin-left:4px">⚠ GECİKMİŞ</span>'
  : '';

  var progressHTML = '';
  if (task.status === 'inprogress' && task.progress > 0) {
    progressHTML = '<div class="db-card-progress"><div class="db-card-prog-bar"><div class="db-card-prog-fill" style="width:' + task.progress + '%"></div></div><span class="db-card-prog-label">%' + task.progress + '</span></div>';
  }
  var dateHTML = '';
  if (task.date) {
    var d = new Date(task.date);
    var today = new Date(); today.setHours(0,0,0,0);
    var isOverdue = d < today && task.status !== 'done';
    dateHTML = '<span class="db-card-date' + (isOverdue ? ' overdue' : '') + '"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' + formatDate(d) + (isOverdue ? ' ⚠' : '') + '</span>';
  }

  var proj = projects.find(function(p){ return p.id === task.projectId; });
  var projHTML = proj ? '<span class="db-proj-badge db-proj-' + proj.color + '">' + escHtml(proj.name.substring(0,12)) + '</span>' : '';
  var assigneeHTML = task.assignee ? '<span class="db-card-assignee">' + escHtml(initials(task.assignee)) + '</span>' : '';
  var archiveBtn = archiveButtonsHTML(task, 'icon');
  var pendingHTML = task.approvalRequested
    ? '<span class="db-pending-badge" title="' + escHtml(task.approvalRequestedBy ? task.approvalRequestedBy + ' arşiv onayı istedi' : 'Arşiv onayı istendi') + '">PM Onayı Bekliyor</span>'
    : '';

  card.innerHTML =
    '<div class="db-card-top"><span class="priority-tag ' + task.priority + '">' + pLabel + '</span>' +
    overdueHTML + pendingHTML +
   '<div class="db-card-actions">' + archiveBtn +
      '<button class="db-card-btn requires-editor" title="Düzenle" onclick="openEditDrawer(\'' + task.id + '\')"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>' +
      '<button class="db-card-btn danger requires-editor" title="Sil" onclick="deleteTask(\'' + task.id + '\')"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg></button>' +
    '</div></div>' +
    '<div class="db-card-title">' + escHtml(task.title) + '</div>' +
    progressHTML +
    '<div class="db-card-meta">' + dateHTML + '<div style="display:flex;gap:4px;align-items:center">' + projHTML + assigneeHTML + '</div></div>';

  return card;
}

/* ── DRAG & DROP ──────────────────────────────────
   Sürükle-bırak = PATCH /tasks/:id { status }. Kart hemen taşınır;
   backend reddederse eski sütuna geri döner. */
function onDrop(e, col) {
  e.preventDefault();
  var id = dragId;
  dragId = null;
  if (!id || !canEdit()) return;
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task || task.status === col) return;
  var prevStatus = task.status;
  task.status = col;
  render();

  apiRequest('PATCH', '/tasks/' + id, { status: STATUS_TO_API[col] })
    .then(function(updated) {
      upsertTask(updated);
      refreshTaskViews();
      showSaveBar('Görev taşındı.');
    })
    .catch(function(err) {
      var current = tasks.find(function(t){ return t.id === id; });
      if (current) current.status = prevStatus;
      refreshTaskViews();
      showSaveBar(err.message);
    });
}

/* ── DELETE ───────────────────────────────────── */
function deleteTask(id) {
  if (!canEdit()) return;
  var task = tasks.find(function(t){ return t.id === id; });
  if (!task) return;
  if (!confirm('"' + task.title + '" silinecek. Emin misiniz?')) return;
  apiRequest('DELETE', '/tasks/' + id)
    .then(function() {
      removeTaskLocal(id);
      saveTaskProgress(id, 0);
      refreshTaskViews();
      showSaveBar('Görev silindi.');
    })
    .catch(function(err) { showSaveBar(err.message); });
}

/* ── ALERTS ─────────────────────────────────────────
   Uyarılar backend görevlerinden hesaplanır; kapatılanlar [YEREL]
   ('priorvia_dismissed_alerts'). */
function updateAlerts() {
  var list = document.getElementById('alertList');
  if (!list) return;

  var now = new Date();
  var in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  /* Kapatılmış uyarıları oku */
  var dismissed = JSON.parse(localStorage.getItem('priorvia_dismissed_alerts') || '[]');

  var urgent = tasks.filter(function(t) {
    if (t.status === 'done') return false;
    if (!t.date) return false;
    var deadline = new Date(t.date);
    deadline.setHours(23, 59, 59, 0);
    /* Teslim tarihi geçmiş veya 24 saat içinde olan, kapatılmamış görevler */
    return deadline <= in24h && dismissed.indexOf(t.id) === -1;
  });

  if (urgent.length === 0) {
    list.innerHTML = '<p class="db-empty-sm">Yaklaşan teslim tarihi yok.</p>';
    return;
  }

  list.innerHTML = urgent.map(function(t) {
    var deadline = new Date(t.date);
    deadline.setHours(23, 59, 59, 0);
    var isOverdue = deadline < now;
    var isToday   = deadline.toDateString() === now.toDateString();

    var label = isOverdue ? '⚠ Gecikmiş — ' + Math.floor((now - deadline) / 86400000) + ' gün önce doldu' 
            : isToday ? 'Bugün teslim' 
            : 'Yarın teslim';
    var dotCls = isOverdue ? 'db-dot-red' : 'db-dot-orange';

    return '<div class="db-alert-item">' +
      '<div class="db-alert-dot ' + dotCls + '"></div>' +
      '<div style="flex:1">' +
        '<div class="db-alert-title">' + escHtml(t.title) + '</div>' +
        '<div class="db-alert-sub">' + label + ': <strong>' + formatDate(deadline) + '</strong></div>' +
      '</div>' +
      '<button class="db-alert-dismiss" title="Uyarıyı kapat" onclick="dismissAlert(\'' + t.id + '\')">' +
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
      '</button>' +
    '</div>';
  }).join('');
}

function dismissAlert(taskId) {
  var dismissed = JSON.parse(localStorage.getItem('priorvia_dismissed_alerts') || '[]');
  if (dismissed.indexOf(taskId) === -1) dismissed.push(taskId);
  localStorage.setItem('priorvia_dismissed_alerts', JSON.stringify(dismissed));
  updateAlerts();
  updateNotifBadge();
}

function clearDismissedAlerts() {
  var dismissed = JSON.parse(localStorage.getItem('priorvia_dismissed_alerts') || '[]');
  var activeIds = tasks.map(function(t){ return t.id; });
  /* Silinen task'ların dismiss kaydını temizle */
  dismissed = dismissed.filter(function(id){ return activeIds.indexOf(id) !== -1; });
  /* Tamamlanan görevleri otomatik olarak dismiss listesine ekle */
  tasks.forEach(function(t){
    if (t.status === 'done' && dismissed.indexOf(t.id) === -1) {
      dismissed.push(t.id);
    }
  });
  localStorage.setItem('priorvia_dismissed_alerts', JSON.stringify(dismissed));
}

/* ── AKTİVİTE AKIŞI (backend) ─────────────────────
   Kayıtları backend tutar (görev, proje ve ekip işlemleri).
   Yerel arşiv işlemleri backend'de olmadığından akışta görünmez (Aşama 4). */
var ACTIVITY_LIMIT = 8;
var _activitySeq = 0;
var _activityTimer = null;

/** Aktivite akışını yeniler (art arda çağrılar tek isteğe indirilir). */
function loadActivity() {
  clearTimeout(_activityTimer);
  _activityTimer = setTimeout(fetchActivity, 100);
}

function fetchActivity() {
  var seq = ++_activitySeq;
  if (!currentTeam) {
    activities = [];
    renderActivity();
    return;
  }
  apiRequest('GET', '/stats/team/' + currentTeam.id + '/activity?limit=' + ACTIVITY_LIMIT)
    .then(function(list) {
      if (seq !== _activitySeq) return; /* daha yeni bir istek var */
      activities = list;
      renderActivity();
    })
    .catch(function(err) { if (seq === _activitySeq) showSaveBar(err.message); });
}

function activityColor(action) {
  if (/silindi|çıkarıldı/.test(action)) return 'orange';
  if (/oluşturuldu|eklendi|davet/.test(action)) return 'green';
  return 'blue';
}

function renderActivity() {
  var list = document.getElementById('activityList');
  if (!list) return;
  if (activities.length === 0) {
    list.innerHTML = '<p class="db-empty-sm">Henüz aktivite yok.</p>';
    return;
  }
  list.innerHTML = activities.map(function(a) {
    var who = a.user ? a.user.name : 'Silinmiş kullanıcı'; /* hesabı silinen kişi (KVKK) */
    return '<div class="db-activity-item">' +
      '<div class="db-act-dot db-act-' + activityColor(a.action) + '"></div>' +
      '<div style="flex:1"><div style="font-size:12.5px;color:var(--text-primary)">' + escHtml(a.action) + '</div>' +
      '<div class="db-act-time">' + escHtml(who) + (who ? ' · ' : '') + timeAgo(new Date(a.createdAt).getTime()) + '</div></div>' +
    '</div>';
  }).join('');
}

/* ── ASSIGNEE FILTER ──────────────────────────── */
function updateAssigneeFilter() {
  var select = document.getElementById('filterAssignee');
  if (!select) return;
  var current = select.value;
  var names = [];
  tasks.forEach(function(t){ if (t.assignee && names.indexOf(t.assignee) === -1) names.push(t.assignee); });
  select.innerHTML = '<option value="">Tüm Kişiler</option>' +
    names.map(function(n){ return '<option value="' + escHtml(n) + '"' + (n===current?' selected':'') + '>' + escHtml(n) + '</option>'; }).join('');
}

/* ── FILTERS ──────────────────────────────────── */
function initFilters() {
  var fp = document.getElementById('filterPriority');
  var fa = document.getElementById('filterAssignee');
  var gs = document.getElementById('globalSearch');
  if (fp) fp.addEventListener('change', render);
  if (fa) fa.addEventListener('change', render);
  if (gs) gs.addEventListener('input', function(e) {
    var q = e.target.value.toLowerCase();
    document.querySelectorAll('.db-task-card').forEach(function(card) {
      var title = (card.querySelector('.db-card-title')||{}).textContent || '';
      card.style.display = title.toLowerCase().includes(q) ? '' : 'none';
    });
  });
}

/* ================================================
   EKİP & YETKİLER — DÜZELTME
   Bu fonksiyonları dashboard.js içindeki mevcut
   renderTeam() ve initInviteDrawer() ile değiştir.
   ================================================ */

/* ── TEAM RENDER ──────────────────────────────── */
function initInviteDrawer() {
  var inviteBtn = document.getElementById('inviteBtn');
  if (inviteBtn) inviteBtn.addEventListener('click', openInviteDrawer);
  document.getElementById('inviteDrawerClose').addEventListener('click', closeInviteDrawer);
  document.getElementById('inviteCancel').addEventListener('click', closeInviteDrawer);
  document.getElementById('inviteSave').addEventListener('click', saveInvite);
}

function openInviteDrawer() {
  if (!currentTeam) { openTeamDrawer(true); return; }
  document.getElementById('inviteEmail').value = '';
  document.getElementById('inviteRole').value  = 'member';
  setText('inviteError', '');
  document.getElementById('inviteDrawer').classList.add('open');
  document.getElementById('dbOverlay').classList.add('open');
  document.getElementById('inviteEmail').focus();
}

function closeInviteDrawer() {
  document.getElementById('inviteDrawer').classList.remove('open');
  document.getElementById('dbOverlay').classList.remove('open');
}

/* Davet: yalnızca e-posta + rol; kişi Priorvia'ya kayıtlı olmalı (yalnızca PM). */
function saveInvite() {
  var email = document.getElementById('inviteEmail').value.trim();
  var role  = document.getElementById('inviteRole').value;
  if (!email) { setText('inviteError', 'E-posta zorunludur.'); return; }

  var btn = document.getElementById('inviteSave');
  btn.disabled = true;
  apiRequest('POST', '/teams/' + currentTeam.id + '/invite', { email: email, role: ROLE_TO_API[role] })
    .then(function(member) {
      closeInviteDrawer();
      showSaveBar('"' + member.user.name + '" ekibe eklendi.');
      return loadTeams(currentTeam.id);
    })
    .catch(function(err) {
      setText('inviteError', err.status === 404
        ? 'Bu e-posta ile kayıtlı bir kullanıcı yok. Kişinin önce Priorvia\'ya kaydolması gerekir.'
        : err.message);
    })
    .then(function() { btn.disabled = false; });
}

/* Üyeyi ekipten çıkarır (yalnızca PM; son PM çıkarılamaz). */
function removeMember(id) {
  var m = teamMembers.find(function(x){ return x.id === id; });
  if (!m || !currentTeam) return;
  if (!confirm('"' + m.name + '" ekipten çıkarılacak. Emin misiniz?')) return;

  apiRequest('DELETE', '/teams/' + currentTeam.id + '/members/' + id)
    .then(function() {
      showSaveBar('Üye çıkarıldı.');
      return loadTeams(currentTeam.id);
    })
    .catch(function(err) { alert(err.message); });
}

/* Üyenin rolünü değiştirir (yalnızca PM; son PM'in rolü düşürülemez). */
function changeMemberRole(id, role) {
  var m = teamMembers.find(function(x){ return x.id === id; });
  if (!m || !currentTeam || m.role === role) return;

  apiRequest('PATCH', '/teams/' + currentTeam.id + '/members/' + id, { role: ROLE_TO_API[role] })
    .then(function() {
      showSaveBar('"' + m.name + '" rolü güncellendi.');
      return loadTeams(currentTeam.id);
    })
    .catch(function(err) {
      alert(err.message);
      renderTeam(); /* seçimi eski role geri al */
    });
}

/* ── Proje Filtresi Doldur ────────────────────── */
function populateTeamProjectFilter() {
  var sel = document.getElementById('teamProjectFilter');
  if (!sel) return;
  var current = sel.value;

  /* Tekil üye sayısını hesapla */
var uniqueCount = [];
var seenK = {};
teamMembers.forEach(function(m) {
  var k = (m.email || m.name || m.id).toLowerCase().trim();
  if (!seenK[k]) { seenK[k] = true; uniqueCount.push(m); }
});
sel.innerHTML = '<option value="">👥 Tüm Üyeler (' + uniqueCount.length + ')</option>';

  projects.forEach(function(p) {
    var opt = document.createElement('option');
    opt.value = p.id;
    var memberCount = p.members ? p.members.filter(function(mid){
      return teamMembers.some(function(m){ return m.id === mid; });
    }).length : 0;
    opt.textContent = p.name + ' — ' + memberCount + ' üye';
    if (p.id === current) opt.selected = true;
    sel.appendChild(opt);
  });

  /* Change event — sadece bir kez bağla */
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1';
    sel.addEventListener('change', function() {
      renderTeam();
    });
  }
}

/* ── Ana Render Fonksiyonu ───────────────────── */
function renderTeam() {
  var list = document.getElementById('teamMemberList');
  if (!list) return;


  /* Proje filtresini doldur (her renderda güncelle) */
  populateTeamProjectFilter();

  /* Seçili proje */
  var sel = document.getElementById('teamProjectFilter');
  var selProjId = sel ? sel.value : '';

  /* Filtreye göre üyeleri belirle */
  /* Çift kaydı önle: aynı e-posta VEYA aynı isimden yalnızca birini göster */
var uniqueMembers = [];
var seenKeys = {};
teamMembers.forEach(function(m) {
  var key = (m.email || m.name || m.id).toLowerCase().trim();
  if (!seenKeys[key]) {
    seenKeys[key] = true;
    uniqueMembers.push(m);
  }
});
  /* Sayaçlar — uniqueMembers'a göre */
  var pms     = uniqueMembers.filter(function(m){ return m.role === 'pm'; }).length;
  var members = uniqueMembers.filter(function(m){ return m.role === 'member'; }).length;
  setText('teamTotalCount',  uniqueMembers.length);
  setText('teamPMCount',     pms);
  setText('teamMemberCount', members);

var filteredMembers;
if (!selProjId) {
  filteredMembers = uniqueMembers;
}else {
  var selProj = projects.find(function(p){ return p.id === selProjId; });
  if (selProj && selProj.members && selProj.members.length > 0) {
    filteredMembers = uniqueMembers.filter(function(m){
      return selProj.members.indexOf(m.id) !== -1;
    });
  } else {
    filteredMembers = [];
  }
  }

  /* Hint metni güncelle */
  var hintEl = document.getElementById('teamProjHint');
  if (hintEl) {
    if (selProjId) {
      var sp = projects.find(function(p){ return p.id === selProjId; });
      hintEl.textContent = sp
        ? ('"' + sp.name + '" projesinde ' + filteredMembers.length + ' üye gösteriliyor')
        : 'Proje bulunamadı';
      hintEl.style.color = 'var(--green-700)';
    } else {
      hintEl.textContent = 'Projeye göre üye listesini filtreleyin';
      hintEl.style.color = '';
    }
  }

  /* Boş durumlar */
  if (!currentTeam) {
    list.innerHTML = '<p class="db-empty-sm" style="padding:24px 0">' +
      'Henüz bir ekibe üye değilsiniz. Üst çubuktaki + düğmesiyle yeni bir ekip oluşturun.</p>';
    return;
  }

  if (filteredMembers.length === 0 && selProjId) {
    var spName = '';
    var spObj = projects.find(function(p){ return p.id === selProjId; });
    if (spObj) spName = spObj.name;

    list.innerHTML = '<div class="db-empty-state" style="border:none;box-shadow:none;padding:40px 24px">' +
      '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5">' +
        '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>' +
        '<path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>' +
      '</svg>' +
      '<p>"' + escHtml(spName) + '" projesinde üye yok.</p>' +
      '<span>Bu projeyi düzenleyerek üye ekleyebilirsiniz.</span>' +
      '</div>';
    return;
  }

  /* Tablo render */
  var roleLabel = { pm:'Proje Yöneticisi', member:'Ekip Üyesi', viewer:'Görüntüleyici' };
  var roleCls   = { pm:'db-role-pm', member:'db-role-member', viewer:'db-role-viewer' };

  var html = '<table class="db-team-table">' +
    '<thead><tr>' +
    '<th>Üye</th>' +
    '<th>Rol</th>' +
    '<th>' + (selProjId ? 'Proje Görevi / Toplam' : 'Görev Sayısı') + '</th>' +
    '<th>Projeler</th>' +
    '<th>Katılım</th>' +
    '<th></th>' +
    '</tr></thead><tbody>';

  filteredMembers.forEach(function(m) {
    var totalTaskCount = tasks.filter(function(t){ return t.assigneeId === m.id; }).length;

    var projTaskCount = selProjId
      ? tasks.filter(function(t){ return t.assigneeId === m.id && t.projectId === selProjId; }).length
      : totalTaskCount;
    var ini    = m.name.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
    var joined = !m.joinedAt ? '—' : new Date(m.joinedAt).toLocaleDateString('tr-TR', {
      day:'numeric', month:'short', year:'numeric'
    });

    /* Üyenin projelerini bul */
    var memberProjects = projects.filter(function(p){
      return p.members && p.members.indexOf(m.id) !== -1;
    });
    var projBadgesHtml = memberProjects.slice(0,3).map(function(p){
      var isCurrent = p.id === selProjId;
      return '<span class="db-proj-badge db-proj-' + p.color + '" style="margin-right:3px;' +
        (isCurrent ? 'outline:1.5px solid var(--green-600);outline-offset:1px;' : '') + '">' +
        escHtml(p.name.substring(0,12)) + '</span>';
    }).join('');
    if (memberProjects.length > 3) {
      projBadgesHtml += '<span style="font-size:11px;color:var(--text-muted)">+' + (memberProjects.length-3) + '</span>';
    }
    if (memberProjects.length === 0) {
      projBadgesHtml = '<span style="font-size:12px;color:var(--text-muted)">—</span>';
    }

    /* Görev sayısı gösterimi */
    var taskCountHtml;
    if (selProjId) {
      taskCountHtml = '<span style="font-weight:700;color:var(--green-700)">' + projTaskCount + '</span>' +
        '<span style="font-size:11px;color:var(--text-muted)"> / ' + totalTaskCount + '</span>';
    } else {
      taskCountHtml = '<span style="font-weight:600;color:var(--text-primary)">' + totalTaskCount + '</span>' +
        '<span style="font-size:11px;color:var(--text-muted);margin-left:3px">görev</span>';
    }

    html += '<tr>' +
      '<td><div class="db-member-cell">' +
        '<div class="db-team-avatar">' + escHtml(ini) + '</div>' +
        '<div>' +
          '<div class="db-member-name db-member-clickable" ' +
            'onclick="openMemberProfile(\'' + m.id + '\')" title="Profili Gör">' +
            escHtml(m.name) +
          '</div>' +
          (m.email ? '<div class="db-member-email">' + escHtml(m.email) + '</div>' : '') +
        '</div>' +
      '</div></td>' +
      '<td>' + roleCellHtml(m, roleLabel, roleCls) + '</td>' +
      '<td>' + taskCountHtml + '</td>' +
      '<td>' + projBadgesHtml + '</td>' +
      '<td>' + joined + '</td>' +
      '<td><button class="db-remove-btn requires-pm" onclick="removeMember(\'' + m.id + '\')" title="Üyeyi Çıkar">' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
          '<polyline points="3 6 5 6 21 6"/>' +
          '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
        '</svg>' +
      '</button></td>' +
    '</tr>';
  });

  html += '</tbody></table>';
  list.innerHTML = html;
}

/* PM rol seçici görür; diğerleri yalnızca rozet. */
function roleCellHtml(m, roleLabel, roleCls) {
  if (!isPM()) {
    return '<span class="db-role-badge ' + (roleCls[m.role]||'db-role-member') + '">' +
      (roleLabel[m.role]||m.role) + '</span>';
  }
  return '<select class="db-select db-role-select" aria-label="Rol" ' +
    'onchange="changeMemberRole(\'' + m.id + '\', this.value)">' +
    ['pm','member','viewer'].map(function(r) {
      return '<option value="' + r + '"' + (r === m.role ? ' selected' : '') + '>' + roleLabel[r] + '</option>';
    }).join('') +
    '</select>';
}

/* ── PROFİL MODAL ───────────────────────────────────
   [YEREL] Profil ayarları backend'de yok ('priorvia_myprofile'): görünen ad,
   telefon ve GitHub yalnızca bu tarayıcıda değişir; diğer üyeler sunucudaki
   adı görür. Üyelerin telefon/GitHub bilgisi yoktur. */
var profileModalMode = 'view';

function openMyProfile() {
  var profile = getMyProfile();
  var ini = profile.name.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  var me         = getSessionUser();
  var myTasks    = tasks.filter(function(t){ return me && t.assigneeId === me.id; });
  var myDone     = myTasks.filter(function(t){ return t.status === 'done'; }).length;
  var myProjects = projects.filter(function(p){ return p.members && p.members.length > 0; }).length;

  setText('prfModalTitle', 'Profilim');
  setText('prfViewAvatar', ini); setText('prfEditAvatar', ini);
  setText('prfViewName', profile.name);
  setText('prfViewRole', 'Proje Yöneticisi');
  setText('prfViewEmail', profile.email || 'Belirtilmedi');
  setText('prfViewPhone', profile.phone || 'Belirtilmedi');
  setText('prfStatTasks', myTasks.length);
  setText('prfStatDone', myDone);
  setText('prfStatProjects', myProjects);

  var ghEl = document.getElementById('prfViewGithub');
  if (ghEl) { ghEl.textContent = profile.github || 'Belirtilmedi'; ghEl.href = profile.github || '#'; }

  document.getElementById('prfViewMode').style.display = '';
  document.getElementById('prfEditMode').style.display = 'none';
  document.getElementById('prfEditBtn').style.display  = '';
  document.getElementById('prfEditBtn').innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Düzenle';
  document.getElementById('prfEditBtn').onclick = toggleProfileEdit;

  profileModalMode = 'view';
  document.getElementById('prfModal').classList.add('open');
  document.getElementById('prfOverlay').classList.add('open');
}

function openMemberProfile(id) {
  var m = teamMembers.find(function(x){ return x.id === id; });
  if (!m) return;
  var roleLabel = { pm:'Proje Yöneticisi', member:'Ekip Üyesi', viewer:'Görüntüleyici' };
  var ini = m.name.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  var mTasks    = tasks.filter(function(t){ return t.assigneeId === m.id; });
  var mDone     = mTasks.filter(function(t){ return t.status === 'done'; }).length;
  var mProjects = projects.filter(function(p){ return p.members && p.members.indexOf(m.id) !== -1; }).length;

  setText('prfModalTitle', m.name + ' — Profil');
  setText('prfViewAvatar', ini);
  setText('prfViewName', m.name);
  setText('prfViewRole', roleLabel[m.role] || m.role);
  setText('prfViewEmail', m.email || 'Belirtilmedi');
  setText('prfViewPhone', m.phone || 'Belirtilmedi');
  setText('prfStatTasks', mTasks.length);
  setText('prfStatDone', mDone);
  setText('prfStatProjects', mProjects);

  var ghEl = document.getElementById('prfViewGithub');
  if (ghEl) { ghEl.textContent = m.github || 'Belirtilmedi'; ghEl.href = m.github || '#'; }

  document.getElementById('prfViewMode').style.display = '';
  document.getElementById('prfEditMode').style.display = 'none';
  document.getElementById('prfEditBtn').style.display  = 'none';

  document.getElementById('prfModal').classList.add('open');
  document.getElementById('prfOverlay').classList.add('open');
}

function toggleProfileEdit() {
  var profile = getMyProfile();
  var isEdit = document.getElementById('prfEditMode').style.display !== 'none';

  if (!isEdit) {
    document.getElementById('prfName').value   = profile.name   || '';
    document.getElementById('prfEmail').value  = profile.email  || '';
    document.getElementById('prfPhone').value  = profile.phone  || '';
    document.getElementById('prfGithub').value = profile.github || '';
    var ini = (profile.name||'').split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
    setText('prfEditAvatar', ini);
    document.getElementById('prfViewMode').style.display = 'none';
    document.getElementById('prfEditMode').style.display = '';
    document.getElementById('prfEditBtn').innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Kaydet';
    document.getElementById('prfEditBtn').onclick = saveProfileFromModal;
  }
}

function saveProfileFromModal() {
  return saveMyProfile({
    name:   document.getElementById('prfName').value.trim(),
    phone:  document.getElementById('prfPhone').value.trim(),
    github: document.getElementById('prfGithub').value.trim()
  }).then(function(ok) {
    if (ok) showProfileModalSaved(getMyProfile());
  });
}

/** Profil penceresini kaydedilmiş bilgilerle görüntüleme moduna döndürür. */
function showProfileModalSaved(data) {
  var name = data.name;
  var ini = name.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  setText('prfViewAvatar', ini);
  setText('prfViewName', name);
  setText('prfViewEmail', data.email || 'Belirtilmedi');
  setText('prfViewPhone', data.phone || 'Belirtilmedi');
  var ghEl = document.getElementById('prfViewGithub');
  if (ghEl) { ghEl.textContent = data.github || 'Belirtilmedi'; ghEl.href = data.github || '#'; }
  document.getElementById('prfViewMode').style.display = '';
  document.getElementById('prfEditMode').style.display = 'none';
  document.getElementById('prfEditBtn').innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Düzenle';
  document.getElementById('prfEditBtn').onclick = toggleProfileEdit;
  showSaveBar('Profil güncellendi.');
}

function closeProfileModal() {
  document.getElementById('prfModal').classList.remove('open');
  document.getElementById('prfOverlay').classList.remove('open');
}

/* ── PROFİLİM VIEW ──────────────────────────────────
   [YEREL] bkz. PROFİL MODAL. */
function renderMyProfile() {
  var profile = getMyProfile();
  var roleLabels = { pm:'Proje Yöneticisi', member:'Ekip Üyesi', viewer:'Görüntüleyici' };
  var roleLabel  = roleLabels[profile.role] || profile.title || 'Ekip seçilmedi';
  var ini = (profile.name || '?').split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2) || '?';

  /* ── Sol panel ── */
  setText('mprfAvatarDisp', ini);
  setText('mprfNameDisp',   profile.name || '—');

  var badgeEl = document.querySelector('#viewMyprofile .mprf-badge');
  if (badgeEl) badgeEl.textContent = roleLabel;

  setText('mprfListName',  profile.name  || '—');
  setText('mprfListEmail', profile.email || '—');
  setText('mprfListPhone', profile.phone || '—');

  var ghEl = document.getElementById('mprfListGithub');
  if (ghEl) {
    ghEl.textContent = profile.github || '—';
    ghEl.href        = profile.github || '#';
  }

  /* ── Sağ panel: formu doldur ── */
  var nameEl   = document.getElementById('mprfName');
  var emailEl  = document.getElementById('mprfEmail');
  var phoneEl  = document.getElementById('mprfPhone');
  var githubEl = document.getElementById('mprfGithub');
  if (nameEl)   nameEl.value   = profile.name   || '';
  if (emailEl)  emailEl.value  = profile.email  || '';
  if (phoneEl)  phoneEl.value  = profile.phone  || '';
  if (githubEl) githubEl.value = profile.github || '';
}

function saveMyProfileFromView() {
  var nameEl = document.getElementById('mprfName');
  if (!nameEl) return Promise.resolve();
  return saveMyProfile({
    name:   nameEl.value.trim(),
    phone:  ((document.getElementById('mprfPhone')  || {}).value || '').trim(),
    github: ((document.getElementById('mprfGithub') || {}).value || '').trim()
  }).then(function(ok) {
    if (!ok) return;
    renderMyProfile();
    showSaveBar('Profil güncellendi.');
  });
}

/* ── WELCOME ──────────────────────────────────── */
function updateWelcome() {
  var h = new Date().getHours();
  setText('welcomeMsg', (h<12?'Günaydın':h<18?'İyi günler':'İyi akşamlar') + ', ' + currentUser.split(' ')[0] + ' 👋');
}


/* ── SAVE BAR ─────────────────────────────────── */
var saveBarTimer = null;
function showSaveBar(msg) {
  var bar = document.getElementById('saveBar');
  document.getElementById('saveBarMsg').textContent = msg || 'Değişiklikler kaydedildi.';
  bar.classList.add('show');
  clearTimeout(saveBarTimer);
  saveBarTimer = setTimeout(function(){ bar.classList.remove('show'); }, 2600);
}

/* ── HELPERS ──────────────────────────────────── */
function setText(id, val) { var el = document.getElementById(id); if (el) el.textContent = val; }
function escHtml(str) { return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function initials(name) { return String(name).split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2); }
function colLabel(col) { return {todo:'Yapılacak',inprogress:'Devam Ediyor',done:'Tamamlandı'}[col]||col; }
function formatDate(d) {
  var today = new Date(); today.setHours(0,0,0,0);
  var tomorrow = new Date(today); tomorrow.setDate(today.getDate()+1);
  var dd = new Date(d); dd.setHours(0,0,0,0);
  if (dd.getTime()===today.getTime()) return 'Bugün';
  if (dd.getTime()===tomorrow.getTime()) return 'Yarın';
  return dd.toLocaleDateString('tr-TR',{day:'numeric',month:'short'});
}
function timeAgo(ts) {
  var diff = Date.now()-ts;
  if (diff<60000) return 'Az önce';
  if (diff<3600000) return Math.floor(diff/60000)+' dk önce';
  if (diff<86400000) return Math.floor(diff/3600000)+' saat önce';
  return Math.floor(diff/86400000)+' gün önce';
}
/* ================================================
   AYARLAR — settings.js — dashboard.js sonuna ekle
   [YEREL] Tüm ayarlar (profil, tema, dil, bildirim tercihleri, sütun ve
   etiket adları) yalnızca bu tarayıcıda saklanır; backend'de karşılığı yok.
   ================================================ */

/* ── Sekme Geçişi ─────────────────────────────── */
function sttTab(btn, tabId) {
  document.querySelectorAll('.stt-nav-item').forEach(function(b){ b.classList.remove('active'); });
  document.querySelectorAll('.stt-tab').forEach(function(t){ t.style.display = 'none'; });
  btn.classList.add('active');
  var tab = document.getElementById('stt-' + tabId);
  if (tab) tab.style.display = '';
}

/* ── Profil Yükle / Kaydet ────────────────────── */
function sttLoadProfile() {
  var p = getMyProfile();
  var ini = p.name.split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  var nameEl   = document.getElementById('sttName');
  var emailEl  = document.getElementById('sttEmail');
  var phoneEl  = document.getElementById('sttPhone');
  var ghEl     = document.getElementById('sttGithub');
  var avEl     = document.getElementById('sttAvatar');
  var anEl     = document.getElementById('sttAvatarName');
  var titleEl  = document.getElementById('sttTitle');
  var roleEl   = document.getElementById('sttRoleSelect');
  if (nameEl)  nameEl.value  = p.name   || '';
  if (emailEl) emailEl.value = p.email  || '';
  if (phoneEl) phoneEl.value = p.phone  || '';
  if (ghEl)    ghEl.value    = p.github || '';
  if (avEl)    avEl.textContent = ini || '?';
  if (anEl)    anEl.textContent = p.name || '—';
  if (titleEl) titleEl.value = p.title  || '';
  if (roleEl)  roleEl.value  = p.role   || 'member'; /* aktif ekipteki rol; buradan değiştirilemez */
}

function sttSaveProfile() {
  var nameEl = document.getElementById('sttName');
  if (!nameEl) return Promise.resolve();
  var titleEl = document.getElementById('sttTitle');
  return saveMyProfile({
    name:   nameEl.value.trim(),
    phone:  ((document.getElementById('sttPhone')  || {}).value || '').trim(),
    github: ((document.getElementById('sttGithub') || {}).value || '').trim(),
    title:  titleEl ? titleEl.value.trim() : undefined
  }).then(function(ok) {
    if (!ok) return;
    sttLoadProfile();
    showSaveBar('Profil güncellendi.');
  });
}
 

/* ── Şifre Değiştir (PATCH /users/me/password) ─── */
function sttChangePassword() {
  var old  = (document.getElementById('sttOldPw')  || {}).value || '';
  var nw   = (document.getElementById('sttNewPw')  || {}).value || '';
  var nw2  = (document.getElementById('sttNewPw2') || {}).value || '';
  setText('sttPwError', '');
  if (!old || !nw || !nw2) { setText('sttPwError', 'Tüm şifre alanlarını doldurun.'); return Promise.resolve(); }
  if (nw !== nw2) { setText('sttPwError', 'Yeni şifreler eşleşmiyor.'); return Promise.resolve(); }
  if (nw.length < 6) { setText('sttPwError', 'Şifre en az 6 karakter olmalıdır.'); return Promise.resolve(); }
  return apiRequest('PATCH', '/users/me/password', { currentPassword: old, newPassword: nw })
    .then(function() {
      document.getElementById('sttOldPw').value  = '';
      document.getElementById('sttNewPw').value  = '';
      document.getElementById('sttNewPw2').value = '';
      showSaveBar('Şifre güncellendi.');
    })
    .catch(function(err) { setText('sttPwError', err.message); });
}

/* ── Hesabı Sil (DELETE /users/me, şifre onayıyla) ─
   Başka üyeleri olan bir ekibin tek PM'iyseniz önce PM rolünü devretmeniz
   gerekir (sunucu 409 ve açıklayıcı mesaj döner). Başarılıysa oturum ve bu
   tarayıcıdaki kişisel veriler silinir, giriş sayfasına dönülür. */
function sttDeleteAccount() {
  var pwEl = document.getElementById('sttDeletePw');
  var pw = pwEl ? pwEl.value : '';
  setText('sttDeleteError', '');
  if (!pw) { setText('sttDeleteError', 'Hesabı silmek için şifrenizi girin.'); return Promise.resolve(); }
  if (!confirm('Hesabınız kalıcı olarak silinecek. Bu işlem geri alınamaz. Emin misiniz?')) return Promise.resolve();
  return apiRequest('DELETE', '/users/me', { password: pw })
    .then(function() {
      if (socket) socket.disconnect();
      clearSession();
      ['priorvia_myprofile', TEAM_PREF_KEY, TASK_PROGRESS_KEY, 'priorvia_comments',
       'priorvia_dismissed_alerts'].forEach(function(k){ localStorage.removeItem(k); });
      window.location.href = 'homePage.html';
    })
    .catch(function(err) {
      if (pwEl) pwEl.value = '';
      setText('sttDeleteError', err.message);
    });
}

/* ── Tema Uygula ──────────────────────────────── */
function sttApplyTheme(val) {
  if (val === 'dark') {
    darkMode = true;
    document.body.classList.add('dark-mode');
    setThemeIcon(true);
  } else if (val === 'light') {
    darkMode = false;
    document.body.classList.remove('dark-mode');
    setThemeIcon(false);
  } else {
    // system
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    darkMode = prefersDark;
    document.body.classList.toggle('dark-mode', prefersDark);
    setThemeIcon(prefersDark);
  }
  localStorage.setItem('priorvia_dark', darkMode ? '1' : '0');
  localStorage.setItem('priorvia_theme_mode', val);
  showSaveBar('Tema güncellendi.');
}

/* ── Dil Ayarı (simüle) ───────────────────────── */
function sttSetLang(lang) {
  localStorage.setItem('priorvia_lang', lang);
  var checkTR = document.getElementById('langCheckTR');
  var checkEN = document.getElementById('langCheckEN');
  if (checkTR) checkTR.style.display = lang === 'tr' ? '' : 'none';
  if (checkEN) checkEN.style.display = lang === 'en' ? '' : 'none';
  showSaveBar('Dil ayarı kaydedildi. Sayfa yenilenince uygulanır.');
}

/* ── Bildirim Tercihlerini Kaydet ─────────────── */
function sttSaveNotifPref() {
  var prefs = {
    notifNewTask:  (document.getElementById('notifNewTask')  || {}).checked,
    notifDone:     (document.getElementById('notifDone')     || {}).checked,
    notifDelete:   (document.getElementById('notifDelete')   || {}).checked,
    notifDeadline: (document.getElementById('notifDeadline') || {}).checked,
    emailDaily:    (document.getElementById('emailDaily')    || {}).checked,
    emailWeekly:   (document.getElementById('emailWeekly')   || {}).checked,
    actAdd:        (document.getElementById('actAdd')        || {}).checked,
    actUpdate:     (document.getElementById('actUpdate')     || {}).checked,
    actDelete:     (document.getElementById('actDelete')     || {}).checked,
  };
  localStorage.setItem('priorvia_notif_prefs', JSON.stringify(prefs));
  showSaveBar('Bildirim tercihleri kaydedildi.');
}

/* ── Sütun İsimleri ───────────────────────────── */
function sttSaveColumns() {
  var cols = {
    todo:       (document.getElementById('colTodo')   || {}).value || 'YAPILACAK',
    inprogress: (document.getElementById('colInprog') || {}).value || 'DEVAM EDİYOR',
    done:       (document.getElementById('colDone')   || {}).value || 'TAMAMLANDI'
  };
  localStorage.setItem('priorvia_col_labels', JSON.stringify(cols));
  // Kanban başlıklarını güncelle
  var todoTitle   = document.querySelector('.db-k-col[data-col="todo"] .db-k-title');
  var progTitle   = document.querySelector('.db-k-col[data-col="inprogress"] .db-k-title');
  var doneTitle   = document.querySelector('.db-k-col[data-col="done"] .db-k-title');
  if (todoTitle) todoTitle.textContent = cols.todo;
  if (progTitle) progTitle.textContent = cols.inprogress;
  if (doneTitle) doneTitle.textContent = cols.done;
  showSaveBar('Sütun isimleri güncellendi.');
}

/* ── Etiketler ────────────────────────────────── */
function sttSaveTags() {
  var tags = {
    high: (document.getElementById('tagHigh') || {}).value || 'YÜKSEK',
    med:  (document.getElementById('tagMed')  || {}).value || 'ORTA',
    low:  (document.getElementById('tagLow')  || {}).value || 'DÜŞÜK'
  };
  localStorage.setItem('priorvia_tags', JSON.stringify(tags));
  showSaveBar('Etiketler güncellendi.');
}

/* ── Dışa aktarma (backend) ───────────────────────
   GET /projects/:id/export?format=csv|json — ekibin her üyesi indirebilir.
   CSV Excel uyumludur (UTF-8 BOM, ';' ayırıcı); arşivdeki görevler de dahildir. */
function exportProject(projectId, format) {
  var proj = projects.find(function(p){ return p.id === projectId; });
  if (!proj) { showSaveBar('Önce bir proje seçin.'); return Promise.resolve(); }
  return apiDownload('/projects/' + projectId + '/export?format=' + format, 'proje.' + format)
    .then(function(name) { showSaveBar(name + ' indirildi.'); })
    .catch(function(err) { showSaveBar(err.message); });
}

/** Ayarlar > Veri: dışa aktarılacak proje listesi (seçim korunur). */
function populateExportProjects() {
  var sel = document.getElementById('sttExportProject');
  if (!sel) return;
  var prev = sel.value;
  sel.innerHTML = projects.length
    ? projects.map(function(p) {
        return '<option value="' + escHtml(p.id) + '">' + escHtml(p.name) + '</option>';
      }).join('')
    : '<option value="">Proje yok</option>';
  if (projects.some(function(p){ return p.id === prev; })) sel.value = prev;
}

function sttExportJSON() {
  return exportProject((document.getElementById('sttExportProject') || {}).value, 'json');
}

function sttExportCSV() {
  return exportProject((document.getElementById('sttExportProject') || {}).value, 'csv');
}

/* ── Tehlikeli İşlemler ───────────────────────── */
/** PM: ekibin arşivindeki tüm görevleri sunucudan kalıcı olarak siler. */
function sttClearArchive() {
  if (!isPM()) return;
  if (archived.length === 0) { showSaveBar('Arşiv zaten boş.'); return; }
  if (!confirm('Arşivdeki ' + archived.length + ' görev sunucudan kalıcı olarak silinecek. Bu işlem geri alınamaz. Emin misiniz?')) return;
  var ids = archived.map(function(t){ return t.id; });
  Promise.all(ids.map(function(id) {
    return apiRequest('DELETE', '/tasks/' + id).then(function() {
      removeTaskLocal(id);
      saveTaskProgress(id, 0);
    });
  }))
    .then(function() { showSaveBar('Arşiv temizlendi.'); })
    .catch(function(err) { showSaveBar(err.message); })
    .then(function() { renderArchive(); });
}

function sttResetAll() {
  /* Yalnızca yerel veriler: görev/proje/ekip sunucuda, buradan silinmez */
  if (!confirm('Bu tarayıcıdaki eski yerel kayıtlar silinecek. Sunucudaki görev, proje, ekip ve arşiv verileri etkilenmez. Devam edilsin mi?')) return;
  ['priorvia_tasks','priorvia_projects','priorvia_team','priorvia_archive',
   'priorvia_notifs','priorvia_activity'].forEach(function(k){ /* eski yerel anahtarlar */
    localStorage.removeItem(k);
  });
  loadTasks();
  showSaveBar('Yerel veriler sıfırlandı.');
}

/* ── Settings View render ─────────────────────── */
function renderSettings() {
  sttLoadProfile();
  populateExportProjects();

  // Tema radio'larını doğru ayarla
  var savedMode = localStorage.getItem('priorvia_theme_mode') || (darkMode ? 'dark' : 'light');
  document.querySelectorAll('input[name="sttTheme"]').forEach(function(r){
    r.checked = r.value === savedMode;
  });

  // Bildirim tercihlerini yükle
  var prefs = JSON.parse(localStorage.getItem('priorvia_notif_prefs') || 'null') || {};
  var defaults = { notifNewTask:true, notifDone:true, notifDeadline:true, emailWeekly:true, actAdd:true, actUpdate:true };
  var merged = Object.assign({}, defaults, prefs);
  Object.keys(merged).forEach(function(k) {
    var el = document.getElementById(k);
    if (el) el.checked = merged[k];
  });

  // Sütun isimlerini yükle
  var cols = JSON.parse(localStorage.getItem('priorvia_col_labels') || 'null') || {};
  if (document.getElementById('colTodo'))   document.getElementById('colTodo').value   = cols.todo       || 'YAPILACAK';
  if (document.getElementById('colInprog')) document.getElementById('colInprog').value = cols.inprogress || 'DEVAM EDİYOR';
  if (document.getElementById('colDone'))   document.getElementById('colDone').value   = cols.done       || 'TAMAMLANDI';

  // Etiketleri yükle
  var tags = JSON.parse(localStorage.getItem('priorvia_tags') || 'null') || {};
  if (document.getElementById('tagHigh')) document.getElementById('tagHigh').value = tags.high || 'YÜKSEK';
  if (document.getElementById('tagMed'))  document.getElementById('tagMed').value  = tags.med  || 'ORTA';
  if (document.getElementById('tagLow'))  document.getElementById('tagLow').value  = tags.low  || 'DÜŞÜK';

  // Dil
  var lang = localStorage.getItem('priorvia_lang') || 'tr';
  document.querySelectorAll('input[name="sttLang"]').forEach(function(r){ r.checked = r.value === lang; });
  var checkTR = document.getElementById('langCheckTR');
  var checkEN = document.getElementById('langCheckEN');
  if (checkTR) checkTR.style.display = lang === 'tr' ? '' : 'none';
  if (checkEN) checkEN.style.display = lang === 'en' ? '' : 'none';
}





/* ── DAVET LİNKİ ────────────────────────────────────
   [YEREL / DEMO] Backend'de davet bağlantısı yok; üretilen link kimseyi
   ekibe eklemez. Gerçek davet: Ekip → "Üye Davet Et" (POST /teams/:id/invite). */
function generateInviteLink() {
  var profile = getMyProfile();
  var inviteCode = btoa(JSON.stringify({
    invitedBy: profile.name,
    team: 'Priorvia',
    ts: Date.now()
  }));
  /* Local ortamda base URL */
  var base = window.location.origin + window.location.pathname.replace('dashboard.html', '');
  return base + 'homePage.html?invite=' + inviteCode;
}

function openInviteLinkModal() {
  var link = generateInviteLink();
  var modal = document.getElementById('inviteLinkModal');
  var input = document.getElementById('inviteLinkInput');
  if (input) input.value = link;
  if (modal) modal.classList.add('open');
  var overlay = document.getElementById('inviteLinkOverlay');
  if (overlay) overlay.classList.add('open');
}

function closeInviteLinkModal() {
  var modal = document.getElementById('inviteLinkModal');
  var overlay = document.getElementById('inviteLinkOverlay');
  if (modal) modal.classList.remove('open');
  if (overlay) overlay.classList.remove('open');
}

function copyInviteLink() {
  var input = document.getElementById('inviteLinkInput');
  if (!input) return;
  input.select();
  input.setSelectionRange(0, 99999);
  try {
    navigator.clipboard.writeText(input.value).then(function() {
      showCopyFeedback();
    }).catch(function() {
      document.execCommand('copy');
      showCopyFeedback();
    });
  } catch(e) {
    document.execCommand('copy');
    showCopyFeedback();
  }
}

function showCopyFeedback() {
  var btn = document.getElementById('copyLinkBtn');
  if (!btn) return;
  var orig = btn.innerHTML;
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> Kopyalandı!';
  btn.style.background = 'var(--green-600)';
  setTimeout(function() {
    btn.innerHTML = orig;
    btn.style.background = '';
  }, 2000);
  showSaveBar('Davet linki kopyalandı.');
}

function shareViaWhatsapp() {
  var link = generateInviteLink();
  var profile = getMyProfile();
  var text = profile.name + ' sizi Priorvia ekibine davet etti! ' + link;
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
}

function shareViaEmail() {
  var link = generateInviteLink();
  var subject = profile.name + " sizi Priorvia'ya davet etti";
  var subject = profile.name + " sizi Priorvia\u2019ya davet etti";
  var body = 'Merhaba,%0A%0A' + profile.name + ' sizi Priorvia proje yönetim ekibine davet etti.%0A%0ADavet linkiniz: ' + link + '%0A%0APriorvia ile görevlerinizi kolayca yönetin.';
  window.location.href = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + body;
}

/* ================================================
   ADIM 2 — Dashboard Proje Filtresi + Review + Chart
   ================================================ */

/* ── Proje Filtresi ─────────────────────────────── */
var dashSelectedProject = ''; /* '' = tüm projeler */

function initDashProjectFilter() {
  var sel = document.getElementById('dashProjectFilter');
  if (!sel) return;
  sel.addEventListener('change', function() {
    dashSelectedProject = this.value;
    render();
    renderDashChart();
  });
}

function populateDashProjectFilter() {
  var sel = document.getElementById('dashProjectFilter');
  if (!sel) return;
  var current = sel.value;
  sel.innerHTML = '<option value="">🗂 Tüm Projeler</option>';
  projects.forEach(function(p) {
    var opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === current) opt.selected = true;
    sel.appendChild(opt);
  });
  if (!sel.value) dashSelectedProject = '';
}

/* ── Render'ı proje filtresine göre güncelle ──────
   Mevcut render() fonksiyonu task'ları filtreler,
   biz sadece projectId filtresini ekleyeceğiz.
   Bunun için mevcut render()'ı wrap'liyoruz.        */
var _origRender = render;
render = function() {
  _origRender();
  applyProjectFilter();
  populateDashProjectFilter();
  updateDashStats();
};

function applyProjectFilter() {
  if (!dashSelectedProject) return; /* tüm projeler — dokunma */
  document.querySelectorAll('.db-task-card').forEach(function(card) {
    var id   = card.dataset.id;
    var task = tasks.find(function(t){ return t.id === id; });
    if (!task) return;
    var match = task.projectId === dashSelectedProject;
    card.style.display = match ? '' : 'none';
  });
  /* Boş kolon mesajlarını güncelle */
  ['todo','inprogress','done'].forEach(function(col) {
    var list    = document.getElementById('list-' + col);
    var empty   = document.getElementById('empty-' + col);
    var count   = document.getElementById('cnt-' + col);
    if (!list || !empty) return;
    var visible = list.querySelectorAll('.db-task-card:not([style*="display: none"])').length;
    empty.style.display = visible === 0 ? 'block' : 'none';
    if (count) count.textContent = visible;
  });
}

/* ── PANO İSTATİSTİKLERİ (backend) ────────────────
   Proje seçiliyse GET /stats/project/:id, değilse GET /stats/team/:teamId.
   Not: yalnızca bu tarayıcıda arşivlenen görevler (Aşama 4) sayıma dahildir. */
var _statsSeq = 0;
var _statsTimer = null;

function updateDashStats() {
  var proj = projects.find(function(p){ return p.id === dashSelectedProject; });
  setText('chartProjLabel', proj ? proj.name : 'Tüm Projeler');
  clearTimeout(_statsTimer);
  _statsTimer = setTimeout(fetchDashStats, 100); /* art arda render'lar tek istek */
}

function fetchDashStats() {
  var seq = ++_statsSeq;
  if (!currentTeam) { showDashStats({ total: 0, inProgress: 0, done: 0, rate: 0 }); return; }
  var req = dashSelectedProject
    ? apiRequest('GET', '/stats/project/' + dashSelectedProject).then(function(s) {
        return { total: s.total, inProgress: s.inProgress, done: s.done, rate: s.completionRate };
      })
    : apiRequest('GET', '/stats/team/' + currentTeam.id).then(function(s) {
        return { total: s.totalTasks, inProgress: s.inProgressTasks, done: s.completedTasks, rate: s.completionRate };
      });
  req
    .then(function(st) { if (seq === _statsSeq) showDashStats(st); })
    .catch(function(err) { if (seq === _statsSeq) showSaveBar(err.message); });
}

function showDashStats(st) {
  setText('statTotal',      st.total);
  setText('statInProgress', st.inProgress);
  setText('statDone',       st.done);
  setText('statRate',       '%' + st.rate);
  var bar = document.getElementById('miniProgressFill');
  if (bar) bar.style.width = st.rate + '%';
}

var _reviewTaskId = null;

function openReviewModal(taskId) {
  var task = tasks.find(function(t){ return t.id === taskId; });
  if (!task) return;

  _reviewTaskId = taskId;

  var pLabel    = { high:'YÜKSEK', med:'ORTA', low:'DÜŞÜK' }[task.priority] || 'ORTA';
  var statusMap = { todo:'Yapılacak', inprogress:'Devam Ediyor', done:'Tamamlandı', pending_approval:'PM Onayı Bekliyor' };
  var statusCls = { todo:'db-mt-todo', inprogress:'db-mt-prog', done:'db-mt-done', pending_approval:'db-mt-pending' };
  var proj = projects.find(function(p){ return p.id === task.projectId; });

  var prEl = document.getElementById('rvPriority');
  if (prEl) { prEl.textContent = pLabel; prEl.className = 'priority-tag ' + task.priority; }
  var stEl = document.getElementById('rvStatus');
  var shown = displayStatus(task);
  if (stEl) { stEl.textContent = statusMap[shown] || shown; stEl.className = 'db-mt-status ' + (statusCls[shown] || 'db-mt-done'); }

  setText('rvTitle',    task.title);
  setText('rvAssignee', task.assignee || 'Atanmadı');
  setText('rvDate',     task.date ? formatDate(new Date(task.date)) : 'Tarih yok');
  setText('rvProject',  proj ? proj.name : 'Proje yok');
  setText('rvProgress', task.progress > 0 ? '%' + task.progress + ' tamamlandı' : 'İlerleme girilmedi');

  var descEl = document.getElementById('rvDesc');
  if (descEl) {
    if (task.desc) { descEl.textContent = task.desc; descEl.style.display = ''; }
    else { descEl.style.display = 'none'; }
  }

  var profile = getMyProfile();
  var ini = (profile.name || currentUser).split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
  setText('rvMyAvatar', ini);

  var inp = document.getElementById('rvCommentInput');
  var charCount = document.getElementById('rvCharCount');
  if (inp) {
    inp.value = '';
    inp.oninput = function() {
      if (charCount) charCount.textContent = inp.value.length + ' / 500';
    };
    inp.onkeydown = function(e) {
      if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); submitReviewComment(); }
    };
  }
  if (charCount) charCount.textContent = '0 / 500';

  renderReviewComments(task.id);

  var editBtn = document.getElementById('rvEditBtn');
  if (editBtn) editBtn.onclick = function() { closeReviewModal(); openEditDrawer(task.id); };

  var archBtn = document.getElementById('rvArchiveBtn');
  if (archBtn) {
    /* PM: arşivle / isteği onayla; MEMBER: onay iste; aksi hâlde gizli */
    var label = isPM()
      ? (task.approvalRequested ? 'Onayla ve Arşivle' : 'Arşivle (PM)')
      : 'Arşiv Onayı İste';
    var show = task.status === 'done' && (isPM() || (canEdit() && !task.approvalRequested));
    archBtn.style.display = show ? '' : 'none';
    var lbl = archBtn.querySelector('.rv-archive-label');
    if (lbl) lbl.textContent = label;
    archBtn.onclick = function() {
      closeReviewModal();
      if (isPM()) archiveTask(task.id); else requestArchiveApproval(task.id);
    };
  }

  document.getElementById('reviewModal').classList.add('open');
  document.getElementById('reviewOverlay').classList.add('open');


  setTimeout(function() { if (inp) inp.focus(); }, 300);
}

function closeReviewModal() {
  document.getElementById('reviewModal').classList.remove('open');
  document.getElementById('reviewOverlay').classList.remove('open');
  _reviewTaskId = null;
}

/* ── CHART.JS — Burndown + Donut ────────────────── */
var _burndownChart = null;
var _donutChart    = null;

function loadChartJS(cb) {
  if (window.Chart) { cb(); return; }
  var s = document.createElement('script');
  s.src = 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js';
  s.onload = cb;
  document.head.appendChild(s);
}

function renderDashChart() {
  loadChartJS(function() {
    renderBurndownChart();
    renderDonutChart();
  });
}

function getChartColors() {
  var dark = document.body.classList.contains('dark-mode');
  return {
    gridColor:  dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)',
    textColor:  dark ? '#8ab89a' : '#6B8F7B',
    lineColor:  dark ? '#4ade80' : '#40916C',
    areaColor:  dark ? 'rgba(74,222,128,0.12)' : 'rgba(64,145,108,0.10)',
    todoColor:  dark ? '#4b5563' : '#94a3b8',
    progColor:  dark ? '#f59e0b' : '#f59e0b',
    doneColor:  dark ? '#4ade80' : '#22c55e'
  };
}

function renderBurndownChart() {
  var canvas = document.getElementById('burndownChart');
  if (!canvas) return;

  var filtered = dashSelectedProject
    ? tasks.filter(function(t){ return t.projectId === dashSelectedProject; })
    : tasks;

  /* Son 7 günün tamamlanma verisini hesapla */
  var labels = [];
  var dataPoints = [];
  for (var i = 6; i >= 0; i--) {
    var d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(23, 59, 59, 0);
    var dayLabel = d.toLocaleDateString('tr-TR', { day:'numeric', month:'short' });
    labels.push(dayLabel);

    /* O güne kadar tamamlanan görev sayısı */
    var doneCount = filtered.filter(function(t) {
      if (t.status !== 'done') return false;
      /* createdAt'i kaba tamamlanma tarihi olarak kullan */
      var taskDate = new Date(t.updatedAt || t.createdAt || Date.now());
      return taskDate <= d;
    }).length;
    var total = filtered.length || 1;
    dataPoints.push(Math.round((doneCount / total) * 100));
  }

  var c = getChartColors();
  var ctx = canvas.getContext('2d');

  if (_burndownChart) { _burndownChart.destroy(); _burndownChart = null; }

  _burndownChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels,
      datasets: [{
        label: 'Tamamlanma %',
        data: dataPoints,
        borderColor: c.lineColor,
        backgroundColor: c.areaColor,
        borderWidth: 2,
        pointBackgroundColor: c.lineColor,
        pointRadius: 4,
        pointHoverRadius: 6,
        fill: true,
        tension: 0.35
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) { return ' %' + ctx.parsed.y + ' tamamlandı'; }
          }
        }
      },
      scales: {
        x: {
          grid: { color: c.gridColor },
          ticks: { color: c.textColor, font: { size: 11 } }
        },
        y: {
          min: 0, max: 100,
          grid: { color: c.gridColor },
          ticks: {
            color: c.textColor, font: { size: 11 },
            callback: function(v) { return '%' + v; }
          }
        }
      }
    }
  });
}

function renderDonutChart() {
  var canvas = document.getElementById('donutChart');
  if (!canvas) return;

  var filtered = dashSelectedProject
    ? tasks.filter(function(t){ return t.projectId === dashSelectedProject; })
    : tasks;

  var todo   = filtered.filter(function(t){ return t.status === 'todo'; }).length;
  var inprog = filtered.filter(function(t){ return t.status === 'inprogress'; }).length;
  var done   = filtered.filter(function(t){ return t.status === 'done'; }).length;

  var c = getChartColors();
  var ctx = canvas.getContext('2d');

  if (_donutChart) { _donutChart.destroy(); _donutChart = null; }

  var total = todo + inprog + done;
  if (total === 0) {
    /* Boş state */
    var legend = document.getElementById('donutLegend');
    if (legend) legend.innerHTML = '<span style="font-size:12px;color:var(--text-muted)">Henüz görev yok.</span>';
    return;
  }

  _donutChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Yapılacak', 'Devam Ediyor', 'Tamamlandı'],
      datasets: [{
        data: [todo, inprog, done],
        backgroundColor: [c.todoColor, c.progColor, c.doneColor],
        borderWidth: 0,
        hoverOffset: 6
      }]
    },
    options: {
      responsive: false,
      cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              var pct = Math.round((ctx.parsed / total) * 100);
              return ' ' + ctx.label + ': ' + ctx.parsed + ' (%' + pct + ')';
            }
          }
        }
      }
    }
  });

  /* Legend */
  var legend = document.getElementById('donutLegend');
  if (legend) {
    var items = [
      { label:'Yapılacak',    count:todo,   color:c.todoColor },
      { label:'Devam Ediyor', count:inprog, color:c.progColor },
      { label:'Tamamlandı',   count:done,   color:c.doneColor }
    ];
    legend.innerHTML = items.map(function(item) {
      return '<div class="db-donut-item">' +
        '<span class="db-donut-dot" style="background:' + item.color + '"></span>' +
        '<span>' + item.label + '</span>' +
        '<strong>' + item.count + '</strong>' +
      '</div>';
    }).join('');
  }
}

/* Review butonunu buildCard'a ekle — done kartlarına */
var _origBuildCard = buildCard;
buildCard = function(task) {
  var card = _origBuildCard(task);
  if (task.status === 'done' || task.status === 'pending_approval') {
    /* Karta review butonu ekle */
    var actions = card.querySelector('.db-card-actions');
    if (actions) {
      var rvBtn = document.createElement('button');
      rvBtn.className = 'db-card-btn';
      rvBtn.title     = 'Review';
      rvBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
      rvBtn.style.opacity = '1';
      rvBtn.onclick = function(e) {
        e.stopPropagation();
        openReviewModal(task.id);
      };
      actions.insertBefore(rvBtn, actions.firstChild);
    }
  }
  return card;
};

/* DOMContentLoaded'a ekstra init'leri bağla */
document.addEventListener('DOMContentLoaded', function() {
  initDashProjectFilter();
  /* Dashboard açık geliyorsa chart'ı hemen çiz */
  setTimeout(renderDashChart, 400);
});

/* Theme toggle'da chart'ı yenile */
var _origThemeToggle = document.getElementById('themeToggle');
if (_origThemeToggle) {
  _origThemeToggle.addEventListener('click', function() {
    setTimeout(renderDashChart, 300);
  });
}
/* ── REVIEW YORUM SİSTEMİ ─────────────────────────────
   [YEREL] Görev yorumları backend'de yok ('priorvia_comments'): yalnızca bu
   tarayıcıda görünür, diğer üyelere iletilmez. */

/* Yorumları localStorage'dan oku */
function getTaskComments(taskId) {
  var all = JSON.parse(localStorage.getItem('priorvia_comments') || '{}');
  return all[taskId] || [];
}

/* Yorum kaydet */
function saveTaskComment(taskId, comment) {
  var all = JSON.parse(localStorage.getItem('priorvia_comments') || '{}');
  if (!all[taskId]) all[taskId] = [];
  all[taskId].push(comment);
  localStorage.setItem('priorvia_comments', JSON.stringify(all));
}

/* Yorumları render et */
function renderReviewComments(taskId) {
  var list    = document.getElementById('rvCommentsList');
  var countEl = document.getElementById('rvCommentCount');
  if (!list) return;

  var comments = getTaskComments(taskId);
  if (countEl) countEl.textContent = comments.length;

  if (comments.length === 0) {
    list.innerHTML = '<p class="db-empty-sm" style="padding:16px">Henüz yorum yok. İlk yorumu sen yap!</p>';
    return;
  }

  var profile = getMyProfile();
  list.innerHTML = comments.map(function(c) {
    var ini    = (c.author || '?').split(' ').map(function(w){ return w[0]||''; }).join('').toUpperCase().slice(0,2);
    var isMine = c.author === (profile.name || currentUser);
    return '<div class="rv-comment-item">' +
      '<div class="rv-comment-avatar" style="' + (isMine ? 'background:var(--green-800)' : '') + '">' + escHtml(ini) + '</div>' +
      '<div class="rv-comment-body">' +
        '<div class="rv-comment-meta">' +
          '<strong>' + escHtml(c.author) + '</strong>' +
          (isMine ? '<span style="background:var(--green-100);color:var(--green-700);font-size:10px;padding:1px 6px;border-radius:20px;font-weight:600">Sen</span>' : '') +
          '<span>' + timeAgo(c.time) + '</span>' +
        '</div>' +
        '<div class="rv-comment-text">' + escHtml(c.text) + '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  list.scrollTop = list.scrollHeight;
}

function submitReviewComment() {
  var inp  = document.getElementById('rvCommentInput');
  var text = inp ? inp.value.trim() : '';
  if (!text) {
    if (inp) { inp.style.borderBottom = '2px solid #ef4444'; inp.focus(); setTimeout(function(){ inp.style.borderBottom = ''; }, 1500); }
    return;
  }

  if (!_reviewTaskId) { alert('Görev bulunamadı.'); return; }
  var task = tasks.find(function(t){ return t.id === _reviewTaskId; });
  if (!task) { alert('Görev bulunamadı.'); return; }

  var profile = getMyProfile();
  var comment = {
    id:     Date.now().toString(),
    taskId: task.id,
    author: profile.name || currentUser,
    text:   text,
    time:   Date.now()
  };

  saveTaskComment(task.id, comment);
  renderReviewComments(task.id);

  if (inp) {
    inp.value = '';
    var charCount = document.getElementById('rvCharCount');
    if (charCount) charCount.textContent = '0 / 500';
  }

  showSaveBar('Yorum eklendi.');
}
