// Gestionnaire de notifications locales pour "just for school" (V3.0+).
// - Aucun serveur, aucun mot de passe stocké.
// - Détecte les changements à l'ouverture / actualisation de l'app :
//     1) Nouvelles notes ajoutées
//     2) Nouveaux devoirs + rappel des devoirs pour le lendemain
//     3) Cours annulés ou modifiés dans l'emploi du temps
// - Utilise @capacitor/local-notifications sur Android si disponible,
//   sinon l'API Notification du navigateur + toast + historique interne.
(function () {
  'use strict';

  const PREFS_KEY = 'jfs_notif_prefs_v1';
  const HISTORY_KEY = 'jfs_notif_history_v1';
  const SNAPSHOT_PREFIX = 'jfs_notif_snapshot_v1_';
  const REMINDER_DAY_KEY = 'jfs_notif_reminder_day_v1';
  const MAX_HISTORY = 30;
  const HW_REMINDER_ID = 9001;

  const DEFAULT_PREFS = {
    enabled: true,
    grades: true,
    homework: true,
    homeworkReminder: true,
    reminderTime: '18:00',
    timetable: true,
  };

  let memoryReminderTimer = null;
  let toastHandler = null;
  let changeHandler = null;
  let idCounter = 1000;

  function safeStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (_) {}
    return null;
  }

  function readJson(key, fallback) {
    const s = safeStorage();
    if (!s) return fallback;
    try {
      const raw = s.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    const s = safeStorage();
    if (!s) return;
    try {
      s.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function getPrefs() {
    const saved = readJson(PREFS_KEY, {});
    const prefs = Object.assign({}, DEFAULT_PREFS, saved || {});
    if (!/^\d{2}:\d{2}$/.test(String(prefs.reminderTime || ''))) {
      prefs.reminderTime = DEFAULT_PREFS.reminderTime;
    }
    prefs.enabled = Boolean(prefs.enabled);
    prefs.grades = Boolean(prefs.grades);
    prefs.homework = Boolean(prefs.homework);
    prefs.homeworkReminder = Boolean(prefs.homeworkReminder);
    prefs.timetable = Boolean(prefs.timetable);
    return prefs;
  }

  function savePrefs(partial) {
    const next = Object.assign({}, getPrefs(), partial || {});
    writeJson(PREFS_KEY, next);
    if (changeHandler) changeHandler();
    return next;
  }

  function getHistory() {
    const list = readJson(HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function getUnreadCount() {
    return getHistory().filter(function (item) { return !item.read; }).length;
  }

  function markAllRead() {
    const list = getHistory().map(function (item) {
      return Object.assign({}, item, { read: true });
    });
    writeJson(HISTORY_KEY, list);
    if (changeHandler) changeHandler();
  }

  function clearHistory() {
    writeJson(HISTORY_KEY, []);
    if (changeHandler) changeHandler();
  }

  function pushHistory(entry) {
    const list = getHistory();
    list.unshift({
      id: entry.id || ('n-' + Date.now() + '-' + (++idCounter)),
      category: entry.category || 'info',
      title: String(entry.title || 'just for school'),
      body: String(entry.body || ''),
      timestamp: Date.now(),
      read: false,
    });
    writeJson(HISTORY_KEY, list.slice(0, MAX_HISTORY));
    if (changeHandler) changeHandler();
  }

  function getLocalNotifsPlugin() {
    try {
      const cap = window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.LocalNotifications) {
        return cap.Plugins.LocalNotifications;
      }
    } catch (_) {}
    return null;
  }

  function isNativePlatform() {
    try {
      return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch (_) {
      return false;
    }
  }

  async function requestPermission() {
    const plugin = getLocalNotifsPlugin();
    if (plugin && isNativePlatform()) {
      try {
        const res = await plugin.requestPermissions();
        return res && res.display === 'granted';
      } catch (_) {
        return false;
      }
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (Notification.permission === 'granted') return true;
        if (Notification.permission === 'denied') return false;
        const perm = await Notification.requestPermission();
        return perm === 'granted';
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function getPermissionStatus() {
    if (getLocalNotifsPlugin() && isNativePlatform()) return 'native';
    if (typeof window !== 'undefined' && 'Notification' in window) return Notification.permission;
    return 'unsupported';
  }

  async function showSystemNotification(title, body, scheduleAt) {
    const plugin = getLocalNotifsPlugin();
    if (plugin && isNativePlatform()) {
      try {
        const nid = Math.floor((Date.now() % 100000000) + (++idCounter % 999));
        const notif = {
          id: scheduleAt ? HW_REMINDER_ID : nid,
          title: String(title),
          body: String(body),
        };
        if (scheduleAt instanceof Date) {
          notif.schedule = { at: scheduleAt };
        }
        await plugin.schedule({ notifications: [notif] });
        return true;
      } catch (_) {
        return false;
      }
    }

    if (!scheduleAt && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(String(title), { body: String(body) });
        return true;
      } catch (_) {}
    }
    return false;
  }

  async function notify(entry, opts) {
    const options = opts || {};
    pushHistory(entry);
    if (!options.silentToast && toastHandler) {
      toastHandler(entry.title + (entry.body ? ' — ' + entry.body : ''));
    }
    if (!options.skipSystem) {
      await showSystemNotification(entry.title, entry.body);
    }
  }

  function formatGradeValue(g) {
    if (g.statusLabel) return String(g.statusLabel);
    if (typeof g.value === 'number' && Number.isFinite(g.value)) {
      const val = String(Math.round(g.value * 100) / 100).replace('.', ',');
      const outOf = typeof g.outOf === 'number' && Number.isFinite(g.outOf)
        ? String(Math.round(g.outOf * 100) / 100).replace('.', ',')
        : '20';
      return val + '/' + outOf;
    }
    return 'Nouvelle note';
  }

  function lessonSignature(lesson) {
    const start = lesson.startDate instanceof Date ? lesson.startDate.getTime() : 0;
    const end = lesson.endDate instanceof Date ? lesson.endDate.getTime() : 0;
    const rooms = Array.isArray(lesson.classrooms) ? lesson.classrooms.join(',') : '';
    return [
      lesson.canceled ? '1' : '0',
      String(lesson.status || ''),
      String(start),
      String(end),
      rooms,
    ].join('|');
  }

  function dayKey(date) {
    const d = date instanceof Date ? date : new Date(date);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function formatTime(date) {
    const d = date instanceof Date ? date : new Date(date);
    return String(d.getHours()).padStart(2, '0') + 'h' + String(d.getMinutes()).padStart(2, '0');
  }

  function truncate(str, maxLen) {
    const s = String(str || '').replace(/\s+/g, ' ').trim();
    return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
  }

  function getTomorrowAssignments(assignments) {
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const key = dayKey(tomorrow);
    return (Array.isArray(assignments) ? assignments : []).filter(function (a) {
      if (!a || a.done || !(a.deadline instanceof Date)) return false;
      return dayKey(a.deadline) === key;
    });
  }

  function nextReminderDate(timeStr) {
    const parts = String(timeStr || '18:00').split(':');
    const hh = Math.min(23, Math.max(0, Number(parts[0]) || 18));
    const mm = Math.min(59, Math.max(0, Number(parts[1]) || 0));
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
    if (target.getTime() <= now.getTime() + 1000) {
      target.setDate(target.getDate() + 1);
    }
    return target;
  }

  async function scheduleHomeworkReminder(assignments) {
    if (memoryReminderTimer) {
      clearTimeout(memoryReminderTimer);
      memoryReminderTimer = null;
    }

    const plugin = getLocalNotifsPlugin();
    if (plugin && isNativePlatform()) {
      try {
        await plugin.cancel({ notifications: [{ id: HW_REMINDER_ID }] });
      } catch (_) {}
    }

    const prefs = getPrefs();
    if (!prefs.enabled || !prefs.homeworkReminder) return;

    const todoTomorrow = getTomorrowAssignments(assignments);
    if (!todoTomorrow.length) return;

    const subjects = Array.from(new Set(todoTomorrow.map(function (a) { return a.subjectName; }).filter(Boolean)));
    const title = todoTomorrow.length === 1
      ? 'Rappel devoir pour demain'
      : 'Rappel : ' + todoTomorrow.length + ' devoirs pour demain';
    const body = subjects.length
      ? subjects.join(', ')
      : truncate(todoTomorrow[0].description, 90);

    const target = nextReminderDate(prefs.reminderTime);

    if (plugin && isNativePlatform()) {
      await showSystemNotification(title, body, target);
      return;
    }

    const delay = target.getTime() - Date.now();
    if (delay > 0 && delay < 24 * 60 * 60 * 1000) {
      memoryReminderTimer = setTimeout(function () {
        const s = safeStorage();
        const today = dayKey(new Date());
        if (s && s.getItem(REMINDER_DAY_KEY) === today) return;
        if (s) s.setItem(REMINDER_DAY_KEY, today);
        notify({ category: 'homework', title: title, body: body });
      }, delay);
    }
  }

  function accountKey(user) {
    const raw = user && (user.name || user.className) ? [user.name || '', user.className || ''].join('|') : 'default';
    return raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'default';
  }

  async function processSyncData(payload) {
    const prefs = getPrefs();
    if (!prefs.enabled || !payload) return;

    const key = SNAPSHOT_PREFIX + accountKey(payload.user);
    const prev = readJson(key, null);

    const grades = payload.periodData && Array.isArray(payload.periodData.grades)
      ? payload.periodData.grades
      : [];
    const assignments = Array.isArray(payload.assignments) ? payload.assignments : [];
    const lessons = Array.isArray(payload.lessons) ? payload.lessons : [];

    const nextSnapshot = {
      grades: grades.map(function (g) { return g.id; }),
      assignments: assignments.map(function (a) { return a.id; }),
      lessons: {},
    };
    for (const l of lessons) {
      if (l && l.id) nextSnapshot.lessons[l.id] = lessonSignature(l);
    }

    const isDemo = Boolean(payload.isDemo);
    const emitted = [];

    if (!prev) {
      // Première synchro : on mémorise la base sans spamer les anciennes données.
      // En mode démo, on affiche 3 notifications d'exemple pour illustrer le rendu.
      if (isDemo) {
        if (prefs.grades && grades.length) {
          const g = grades[grades.length - 1];
          emitted.push({
            category: 'grade',
            title: 'Nouvelle note · ' + g.subjectName,
            body: formatGradeValue(g) + (g.comment ? ' — ' + truncate(g.comment, 70) : ''),
          });
        }
        if (prefs.homeworkReminder) {
          const tomorrow = getTomorrowAssignments(assignments);
          const pick = tomorrow.length ? tomorrow : assignments.filter(function (a) { return !a.done; }).slice(0, 1);
          if (pick.length) {
            emitted.push({
              category: 'homework',
              title: pick.length === 1 ? 'Rappel devoir pour demain' : pick.length + ' devoirs pour demain',
              body: pick[0].subjectName + ' : ' + truncate(pick[0].description, 70),
            });
          }
        }
        if (prefs.timetable) {
          const changed = lessons.find(function (l) { return l.canceled || l.status; });
          if (changed) {
            emitted.push({
              category: 'timetable',
              title: (changed.canceled ? 'Cours annulé · ' : 'Cours modifié · ') + changed.subjectName,
              body: [changed.status || '', formatTime(changed.startDate)].filter(Boolean).join(' — '),
            });
          }
        }
      } else if (prefs.homeworkReminder) {
        const tomorrow = getTomorrowAssignments(assignments);
        const s = safeStorage();
        const today = dayKey(new Date());
        if (tomorrow.length && (!s || s.getItem(REMINDER_DAY_KEY) !== today)) {
          if (s) s.setItem(REMINDER_DAY_KEY, today);
          emitted.push({
            category: 'homework',
            title: tomorrow.length === 1 ? 'Devoir pour demain' : tomorrow.length + ' devoirs pour demain',
            body: Array.from(new Set(tomorrow.map(function (a) { return a.subjectName; }).filter(Boolean))).join(', '),
          });
        }
      }
    } else {
      if (prefs.grades) {
        const prevGradeIds = new Set(Array.isArray(prev.grades) ? prev.grades : []);
        const newGrades = grades.filter(function (g) { return g && g.id && !prevGradeIds.has(g.id); });
        if (newGrades.length === 1) {
          const g = newGrades[0];
          emitted.push({
            category: 'grade',
            title: 'Nouvelle note · ' + g.subjectName,
            body: formatGradeValue(g) + (g.comment ? ' — ' + truncate(g.comment, 70) : ''),
          });
        } else if (newGrades.length > 1) {
          emitted.push({
            category: 'grade',
            title: newGrades.length + ' nouvelles notes',
            body: newGrades.slice(0, 3).map(function (g) { return g.subjectName + ' ' + formatGradeValue(g); }).join(' · '),
          });
        }
      }

      if (prefs.homework) {
        const prevHwIds = new Set(Array.isArray(prev.assignments) ? prev.assignments : []);
        const newHw = assignments.filter(function (a) { return a && a.id && !prevHwIds.has(a.id); });
        if (newHw.length === 1) {
          const a = newHw[0];
          emitted.push({
            category: 'homework',
            title: 'Nouveau devoir · ' + a.subjectName,
            body: truncate(a.description, 80),
          });
        } else if (newHw.length > 1) {
          emitted.push({
            category: 'homework',
            title: newHw.length + ' nouveaux devoirs',
            body: Array.from(new Set(newHw.map(function (a) { return a.subjectName; }).filter(Boolean))).slice(0, 4).join(', '),
          });
        }
      }

      if (prefs.timetable && prev.lessons && typeof prev.lessons === 'object') {
        const changedLessons = lessons.filter(function (l) {
          if (!l || !l.id || !prev.lessons[l.id]) return false;
          return prev.lessons[l.id] !== lessonSignature(l);
        });
        if (changedLessons.length === 1) {
          const l = changedLessons[0];
          emitted.push({
            category: 'timetable',
            title: (l.canceled ? 'Cours annulé · ' : 'Cours modifié · ') + l.subjectName,
            body: [l.status || '', formatTime(l.startDate)].filter(Boolean).join(' — '),
          });
        } else if (changedLessons.length > 1) {
          emitted.push({
            category: 'timetable',
            title: changedLessons.length + ' cours modifiés',
            body: Array.from(new Set(changedLessons.map(function (l) { return l.subjectName; }).filter(Boolean))).slice(0, 3).join(', '),
          });
        }
      }
    }

    writeJson(key, nextSnapshot);

    // Envoie au max 3 notifications groupées pour éviter tout spam.
    for (let i = 0; i < emitted.length; i++) {
      await notify(emitted[i], { silentToast: i > 0 });
    }

    await scheduleHomeworkReminder(assignments);
  }

  async function sendTestNotification() {
    await requestPermission();
    await notify({
      category: 'test',
      title: 'Notification de test',
      body: 'Les notifications de just for school fonctionnent bien !',
    });
  }

  function setHandlers(handlers) {
    if (handlers && typeof handlers.onToast === 'function') toastHandler = handlers.onToast;
    if (handlers && typeof handlers.onChange === 'function') changeHandler = handlers.onChange;
  }

  function formatRelativeTime(ts) {
    const diffMin = Math.floor((Date.now() - Number(ts || 0)) / 60000);
    if (diffMin < 1) return "À l'instant";
    if (diffMin < 60) return 'Il y a ' + diffMin + ' min';
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return 'Il y a ' + diffH + ' h';
    const d = new Date(ts);
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  }

  window.JustForSchoolNotifs = {
    getPrefs: getPrefs,
    savePrefs: savePrefs,
    getHistory: getHistory,
    getUnreadCount: getUnreadCount,
    markAllRead: markAllRead,
    clearHistory: clearHistory,
    requestPermission: requestPermission,
    getPermissionStatus: getPermissionStatus,
    processSyncData: processSyncData,
    scheduleHomeworkReminder: scheduleHomeworkReminder,
    sendTestNotification: sendTestNotification,
    setHandlers: setHandlers,
    formatRelativeTime: formatRelativeTime,
  };
})();
