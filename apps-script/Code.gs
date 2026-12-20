/**
 * Carnet Muscu — synchronisation Google Sheets
 * --------------------------------------------
 * Script à rattacher au tableur « CALENDRIER SPORTIF 2027 » (Extensions → Apps Script).
 *
 * Déploiement :
 *   1. Remplacer SYNC_TOKEN ci-dessous par un jeton secret (ex. `openssl rand -hex 24`).
 *   2. Déployer → Nouveau déploiement → Type : Application web
 *        - Exécuter en tant que : moi
 *        - Qui a accès : Tout le monde
 *   3. Copier l'URL du déploiement (elle finit par /exec) et le jeton dans l'app
 *      (bouton en haut à droite → Synchro Google Sheets).
 *
 * Le script crée/actualise uniquement les onglets « Carnet_* » et ne touche à aucun
 * autre onglet du classeur. L'app envoie une photo complète des données à chaque
 * synchronisation ; les onglets Carnet_Entrées, Carnet_Exercices, Carnet_Séances et
 * Carnet_Sync sont donc régénérés (ne pas les modifier à la main).
 */

const SYNC_TOKEN = 'REMPLACER_PAR_VOTRE_JETON';
const TZ = 'Europe/Paris';

const T_ENTREES  = 'Carnet_Entrées';
const T_EXOS     = 'Carnet_Exercices';
const T_SEANCES  = 'Carnet_Séances';
const T_SYNC     = 'Carnet_Sync';
const T_GARMIN   = 'Garmin_Seances';

/* ============================================================
   POINTS D'ENTRÉE WEB
   ============================================================ */
function doGet(e) {
  try {
    const token = (e && e.parameter && e.parameter.token) || '';
    if (!tokenValid_(token)) return json_({ok: false, error: 'Jeton invalide'});
    return json_(Object.assign({ok: true}, readMeta_()));
  } catch (err) {
    return json_({ok: false, error: String((err && err.message) || err)});
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({ok: false, error: 'Corps de requête vide'});
    }
    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (err) {
      return json_({ok: false, error: 'JSON invalide'});
    }
    if (!tokenValid_(payload.token)) return json_({ok: false, error: 'Jeton invalide'});
    if (payload.test === true) {
      return json_(Object.assign({ok: true, test: true}, readMeta_()));
    }
    if (Array.isArray(payload.garmin)) {
      if (payload.garmin.length > 5000) return json_({ok: false, error: 'Trop de séances Garmin'});
      lock.waitLock(20000);
      const ssG = SpreadsheetApp.getActiveSpreadsheet();
      const listG = buildGarmin_(payload.garmin);
      writeGarmin_(ssG, listG);
      return json_({
        ok: true,
        garmin: listG.length,
        updatedAt: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"),
        sheet: ssG.getUrl()
      });
    }
    if (!Array.isArray(payload.exercises) || !Array.isArray(payload.entries)) {
      return json_({ok: false, error: 'Données invalides'});
    }
    if (payload.exercises.length > 500 || payload.entries.length > 20000) {
      return json_({ok: false, error: 'Volume de données trop important'});
    }

    lock.waitLock(20000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const model = buildModel_(payload.exercises, payload.entries);
    const now = new Date();

    writeEntrees_(ss, model);
    writeExercices_(ss, model);
    writeSeances_(ss, model);
    writeSync_(ss, model, now);

    return json_({
      ok: true,
      updatedAt: Utilities.formatDate(now, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"),
      entries: model.entries.length,
      exercises: model.exercises.length,
      sessions: model.sessions.length,
      sheet: ss.getUrl()
    });
  } catch (err) {
    return json_({ok: false, error: String((err && err.message) || err)});
  } finally {
    try { lock.releaseLock(); } catch (err) {}
  }
}

/* ============================================================
   OUTILS
   ============================================================ */
function tokenValid_(token) {
  const expected = String(SYNC_TOKEN || '');
  return expected.length >= 12 && String(token || '') === expected;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function num_(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

function sum_(list, fn) {
  let s = 0;
  for (let i = 0; i < list.length; i++) s += fn(list[i]);
  return s;
}

function round2_(n) {
  return Math.round(n * 100) / 100;
}

function dateCell_(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function stampCell_(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return s || '';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4]), Number(m[5]), Number(m[6] || 0));
}

/* ============================================================
   MODÈLE (mêmes formules que l'app)
   ============================================================ */
function buildModel_(rawExercises, rawEntries) {
  const exercises = rawExercises
    .filter(function (x) { return x && x.id && x.name; })
    .map(function (x, i) {
      return {
        id: String(x.id),
        name: String(x.name),
        type: String(x.type || 'Machine'),
        perSide: !!x.perSide,
        bar: round2_(num_(x.bar)),
        order: (x.order != null && isFinite(Number(x.order))) ? Number(x.order) : i + 1
      };
    });

  const byId = {};
  exercises.forEach(function (ex) { byId[ex.id] = ex; });

  const entries = rawEntries
    .filter(function (x) { return x && x.exerciseId && x.date && byId[x.exerciseId]; })
    .map(function (x, i) {
      const ex = byId[x.exerciseId];
      const perSide = x.perSide != null ? !!x.perSide : ex.perSide;
      const bar = x.bar != null ? num_(x.bar) : ex.bar;
      const charge = round2_(num_(x.charge));
      const total = (x.total != null && isFinite(Number(x.total)))
        ? round2_(Number(x.total))
        : round2_(bar + charge * (perSide ? 2 : 1));
      const sets = Math.max(0, Math.round(num_(x.sets)));
      const reps = Math.max(0, Math.round(num_(x.reps)));
      const rir = (x.rir == null || x.rir === '' || !isFinite(Number(x.rir))) ? '' : Number(x.rir);
      return {
        id: String(x.id || ('e' + i)),
        date: String(x.date).slice(0, 10),
        exerciseId: ex.id,
        exerciseName: ex.name,
        type: ex.type,
        charge: charge,
        perSide: perSide,
        bar: round2_(bar),
        total: total,
        sets: sets,
        reps: reps,
        rir: rir,
        amplitude: x.amplitude ? String(x.amplitude) : '',
        note: x.note ? String(x.note) : '',
        createdAt: x.createdAt || '',
        updatedAt: x.updatedAt || '',
        volume: round2_(sets * reps * total),
        rm: round2_(total * (1 + reps / 30)),
        approx: reps > 12
      };
    })
    .sort(function (a, b) {
      return a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt));
    });

  const sessionsMap = {};
  entries.forEach(function (e) {
    if (!sessionsMap[e.date]) sessionsMap[e.date] = [];
    sessionsMap[e.date].push(e);
  });
  const sessions = Object.keys(sessionsMap).sort().map(function (date) {
    const list = sessionsMap[date];
    const rirs = list
      .filter(function (e) { return e.rir !== '' && isFinite(e.rir); })
      .map(function (e) { return e.rir; });
    return {
      date: date,
      count: list.length,
      sets: sum_(list, function (e) { return e.sets; }),
      volume: round2_(sum_(list, function (e) { return e.volume; })),
      maxTotal: Math.max.apply(null, list.map(function (e) { return e.total; })),
      maxRM: Math.max.apply(null, list.map(function (e) { return e.rm; })),
      avgRir: rirs.length ? round2_(sum_(rirs, function (v) { return v; }) / rirs.length) : '',
      names: list.map(function (e) { return e.exerciseName; }).join(', ')
    };
  });

  const stats = {};
  exercises.forEach(function (ex) {
    stats[ex.id] = {count: 0, first: '', last: '', maxTotal: 0, maxRM: 0};
  });
  entries.forEach(function (e) {
    const s = stats[e.exerciseId];
    s.count++;
    if (!s.first || e.date < s.first) s.first = e.date;
    if (!s.last || e.date > s.last) s.last = e.date;
    if (e.total > s.maxTotal) s.maxTotal = e.total;
    if (e.rm > s.maxRM) s.maxRM = e.rm;
  });

  return {exercises: exercises, entries: entries, sessions: sessions, stats: stats};
}

/* ============================================================
   ÉCRITURE DES ONGLETS
   ============================================================ */
function getOrCreateSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function writeTable_(ss, name, headers, rows, formats, widths) {
  const sh = getOrCreateSheet_(ss, name);
  sh.clearContents();

  sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (rows.length) {
    sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }

  const head = sh.getRange(1, 1, 1, headers.length);
  head
    .setBackground('#c2410c')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  sh.setFrozenRows(1);

  if (formats) {
    Object.keys(formats).forEach(function (col) {
      const c = Number(col);
      if (rows.length) {
        sh.getRange(2, c, rows.length, 1).setNumberFormat(formats[col]);
      }
    });
  }

  try { sh.autoResizeColumns(1, headers.length); } catch (err) {}
  try { sh.setRowHeight(1, 36); } catch (err) {}
  if (widths) {
    widths.forEach(function (w, i) {
      if (w) sh.setColumnWidth(i + 1, w);
    });
  }
  return sh;
}

function writeEntrees_(ss, model) {
  const headers = [
    'Date', 'Exercice', 'ID exercice', 'Type', 'Charge saisie (kg)', 'Mode de saisie',
    'Barre (kg)', 'Charge totale (kg)', 'Séries', 'Reps', 'RIR', 'Amplitude',
    'Volume (kg)', '1RM estimé (kg)', 'Fiabilité 1RM', 'Note', 'Créé le', 'Modifié le', 'ID entrée'
  ];
  const rows = model.entries.map(function (e) {
    return [
      dateCell_(e.date), e.exerciseName, e.exerciseId, e.type, e.charge,
      e.perSide ? 'par côté (×2)' : 'totale', e.bar, e.total, e.sets, e.reps,
      e.rir === '' ? '' : e.rir, e.amplitude, e.volume, e.rm,
      e.approx ? '~ indicatif (>12 reps)' : '', e.note,
      stampCell_(e.createdAt), stampCell_(e.updatedAt), e.id
    ];
  });
  writeTable_(ss, T_ENTREES, headers, rows, {
    1: 'yyyy-mm-dd', 5: '0.##', 7: '0.##', 8: '0.##', 13: '#,##0.##', 14: '0.##',
    17: 'yyyy-mm-dd hh:mm:ss', 18: 'yyyy-mm-dd hh:mm:ss'
  });
}

function writeExercices_(ss, model) {
  const headers = [
    'ID', 'Nom', 'Type', 'Saisie par côté (×2)', 'Barre (kg)', 'Ordre',
    'Nb entrées', 'Première séance', 'Dernière séance', 'Charge totale max (kg)', '1RM estimé max (kg)'
  ];
  const exs = model.exercises.slice().sort(function (a, b) {
    return (a.order - b.order) || a.name.localeCompare(b.name, 'fr');
  });
  const rows = exs.map(function (ex) {
    const s = model.stats[ex.id];
    return [
      ex.id, ex.name, ex.type, ex.perSide ? 'Oui' : 'Non', ex.bar, ex.order,
      s.count, s.first ? dateCell_(s.first) : '', s.last ? dateCell_(s.last) : '',
      s.count ? s.maxTotal : '', s.count ? s.maxRM : ''
    ];
  });
  writeTable_(ss, T_EXOS, headers, rows, {
    5: '0.##', 8: 'yyyy-mm-dd', 9: 'yyyy-mm-dd', 10: '0.##', 11: '0.##'
  });
}

function writeSeances_(ss, model) {
  const headers = [
    'Date', 'Nb entrées', 'Séries totales', 'Volume total (kg)',
    'Charge totale max (kg)', '1RM estimé max (kg)', 'RIR moyen', 'Exercices'
  ];
  const rows = model.sessions.map(function (s) {
    return [
      dateCell_(s.date), s.count, s.sets, s.volume, s.maxTotal, s.maxRM,
      s.avgRir === '' ? '' : s.avgRir, s.names
    ];
  });
  writeTable_(ss, T_SEANCES, headers, rows, {
    1: 'yyyy-mm-dd', 4: '#,##0.##', 5: '0.##', 6: '0.##', 7: '0.##'
  });
}

function numOrBlank_(v) {
  if (v == null || v === '') return '';
  const n = Number(v);
  return isFinite(n) ? n : '';
}

function buildGarmin_(raw) {
  return raw
    .filter(function (x) { return x && x.date; })
    .map(function (x) {
      return {
        date: String(x.date).slice(0, 10),
        start: x.start || '',
        name: x.name || 'Musculation',
        type: x.type || 'strength_training',
        durationMin: numOrBlank_(x.durationMin),
        avgHR: numOrBlank_(x.avgHR),
        maxHR: numOrBlank_(x.maxHR),
        calories: numOrBlank_(x.calories),
        aerobicTE: numOrBlank_(x.aerobicTE),
        anaerobicTE: numOrBlank_(x.anaerobicTE),
        trainingLoad: numOrBlank_(x.trainingLoad),
        activityId: x.activityId ? String(x.activityId) : ''
      };
    })
    .sort(function (a, b) {
      return a.date.localeCompare(b.date) || String(a.start).localeCompare(String(b.start));
    });
}

function writeGarmin_(ss, list) {
  const headers = [
    'Date', 'Début', 'Nom', 'Type', 'Durée (min)', 'FC moyenne (bpm)', 'FC max (bpm)',
    'Calories (kcal)', 'Effet aérobie', 'Effet anaérobie', 'Charge d\'entraînement', 'ID activité'
  ];
  const rows = list.map(function (g) {
    return [
      dateCell_(g.date),
      g.start ? stampCell_(g.start) : '',
      g.name, g.type, g.durationMin, g.avgHR, g.maxHR, g.calories,
      g.aerobicTE, g.anaerobicTE, g.trainingLoad, g.activityId
    ];
  });
  writeTable_(ss, T_GARMIN, headers, rows, {
    1: 'yyyy-mm-dd', 2: 'yyyy-mm-dd hh:mm', 5: '#,##0.##', 6: '0', 7: '0',
    8: '#,##0.##', 9: '0.0', 10: '0.0', 11: '0.0'
  });
}

function writeSync_(ss, model, now) {
  const sh = getOrCreateSheet_(ss, T_SYNC);
  sh.clearContents();
  const rows = [
    ['Dernière synchro', now],
    ['Entrées', model.entries.length],
    ['Exercices', model.exercises.length],
    ['Séances', model.sessions.length],
    ['Source', 'Carnet Muscu (application mobile)']
  ];
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 2).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sh.getRange(1, 1, rows.length, 1).setFontWeight('bold');
  try { sh.setColumnWidth(1, 160); sh.setColumnWidth(2, 320); } catch (err) {}
}

function readMeta_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(T_SYNC);
  if (!sh || sh.getLastRow() < 1) {
    return {updatedAt: null, entries: 0, exercises: 0, sessions: 0, sheet: ss.getUrl()};
  }
  const vals = sh.getRange(1, 1, Math.min(sh.getLastRow(), 4), 2).getValues();
  const map = {};
  vals.forEach(function (r) { map[String(r[0])] = r[1]; });
  let updatedAt = map['Dernière synchro'] || null;
  if (updatedAt instanceof Date) {
    updatedAt = Utilities.formatDate(updatedAt, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  return {
    updatedAt: updatedAt,
    entries: Number(map['Entrées']) || 0,
    exercises: Number(map['Exercices']) || 0,
    sessions: Number(map['Séances']) || 0,
    sheet: ss.getUrl()
  };
}
