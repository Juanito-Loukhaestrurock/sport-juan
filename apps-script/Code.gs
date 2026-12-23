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
const T_ANALYSE  = 'Carnet_Analyse';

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
    if (payload.action === 'restore') {
      const ssR = SpreadsheetApp.getActiveSpreadsheet();
      return json_({
        ok: true,
        exercises: readExercices_(ssR),
        entries: readCarnetEntries_(ssR),
        garmin: readGarmin_(ssR),
        updatedAt: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX")
      });
    }
    if (Array.isArray(payload.garmin)) {
      if (payload.garmin.length > 5000) return json_({ok: false, error: 'Trop de séances Garmin'});
      lock.waitLock(20000);
      const ssG = SpreadsheetApp.getActiveSpreadsheet();
      const listG = buildGarmin_(payload.garmin);
      writeGarmin_(ssG, listG);
      try {
        writeAnalyse_(ssG, readCarnetEntries_(ssG), listG);
      } catch (errA) {}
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
    try {
      writeAnalyse_(ss, model.entries, readGarmin_(ss));
    } catch (errA) {}

    return json_({
      ok: true,
      updatedAt: Utilities.formatDate(now, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"),
      entries: model.entries.length,
      exercises: model.exercises.length,
      sessions: model.sessions.length,
      garmin: readGarmin_(ss),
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

/* Les dates sont écrites en texte ISO (AAAA-MM-JJ) pour éviter tout décalage
   de fuseau entre le script et le classeur. */
function fmtStamp_(s) {
  return s ? String(s).replace('T', ' ').slice(0, 19) : '';
}

function toIsoDate_(v, tz) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, tz || TZ, 'yyyy-MM-dd');
  }
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : String(v || '');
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
      e.date, e.exerciseName, e.exerciseId, e.type, e.charge,
      e.perSide ? 'par côté (×2)' : 'totale', e.bar, e.total, e.sets, e.reps,
      e.rir === '' ? '' : e.rir, e.amplitude, e.volume, e.rm,
      e.approx ? '~ indicatif (>12 reps)' : '', e.note,
      fmtStamp_(e.createdAt), fmtStamp_(e.updatedAt), e.id
    ];
  });
  writeTable_(ss, T_ENTREES, headers, rows, {
    1: '@', 5: '0.##', 7: '0.##', 8: '0.##', 13: '#,##0.##', 14: '0.##',
    17: '@', 18: '@'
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
      s.count, s.first || '', s.last || '',
      s.count ? s.maxTotal : '', s.count ? s.maxRM : ''
    ];
  });
  writeTable_(ss, T_EXOS, headers, rows, {
    5: '0.##', 8: '@', 9: '@', 10: '0.##', 11: '0.##'
  });
}

function writeSeances_(ss, model) {
  const headers = [
    'Date', 'Nb entrées', 'Séries totales', 'Volume total (kg)',
    'Charge totale max (kg)', '1RM estimé max (kg)', 'RIR moyen', 'Exercices'
  ];
  const rows = model.sessions.map(function (s) {
    return [
      s.date, s.count, s.sets, s.volume, s.maxTotal, s.maxRM,
      s.avgRir === '' ? '' : s.avgRir, s.names
    ];
  });
  writeTable_(ss, T_SEANCES, headers, rows, {
    1: '@', 4: '#,##0.##', 5: '0.##', 6: '0.##', 7: '0.##'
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
      g.date,
      fmtStamp_(g.start),
      g.name, g.type, g.durationMin, g.avgHR, g.maxHR, g.calories,
      g.aerobicTE, g.anaerobicTE, g.trainingLoad, g.activityId
    ];
  });
  writeTable_(ss, T_GARMIN, headers, rows, {
    1: '@', 2: '@', 5: '#,##0.##', 6: '0', 7: '0',
    8: '#,##0.##', 9: '0.0', 10: '0.0', 11: '0.0'
  });
}

function writeSync_(ss, model, now) {
  const sh = getOrCreateSheet_(ss, T_SYNC);
  sh.clearContents();
  const stamp = Utilities.formatDate(now, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  const rows = [
    ['Dernière synchro', stamp],
    ['Entrées', model.entries.length],
    ['Exercices', model.exercises.length],
    ['Séances', model.sessions.length],
    ['Source', 'Carnet Muscu (application mobile)']
  ];
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1, rows.length, 1).setFontWeight('bold');
  try { sh.setColumnWidth(1, 160); sh.setColumnWidth(2, 320); } catch (err) {}
}

/* ============================================================
   ANALYSE CROISÉE (Carnet × Garmin)
   ============================================================ */
function readCarnetEntries_(ss) {
  const sh = ss.getSheetByName(T_ENTREES);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 19).getValues();
  return vals
    .filter(function (r) { return r[0] && r[2]; })
    .map(function (r) {
      return {
        date: toIsoDate_(r[0], tz),
        exerciseId: String(r[2]),
        exerciseName: String(r[1]),
        type: String(r[3]),
        charge: num_(r[4]),
        perSide: String(r[5]).indexOf('par côté') >= 0,
        bar: num_(r[6]),
        total: num_(r[7]),
        sets: num_(r[8]),
        reps: num_(r[9]),
        rir: (r[10] === '' || r[10] == null) ? '' : Number(r[10]),
        amplitude: r[11] || '',
        volume: num_(r[12]),
        rm: num_(r[13]),
        note: r[15] || '',
        id: String(r[18])
      };
    });
}

function readExercices_(ss) {
  const sh = ss.getSheetByName(T_EXOS);
  if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  return vals
    .filter(function (r) { return r[0]; })
    .map(function (r, i) {
      return {
        id: String(r[0]),
        name: String(r[1]),
        type: String(r[2] || 'Machine'),
        perSide: String(r[3]).toLowerCase().indexOf('oui') === 0,
        bar: num_(r[4]),
        order: num_(r[5]) || (i + 1)
      };
    });
}

function readGarmin_(ss) {
  const sh = ss.getSheetByName(T_GARMIN);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 12).getValues();
  return vals
    .filter(function (r) { return r[0]; })
    .map(function (r) {
      const start = (r[1] instanceof Date)
        ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd HH:mm:ss')
        : String(r[1] || '');
      return {
        date: toIsoDate_(r[0], tz),
        start: start,
        name: String(r[2] || 'Musculation'),
        type: String(r[3] || 'strength_training'),
        durationMin: numOrBlank_(r[4]),
        avgHR: numOrBlank_(r[5]),
        maxHR: numOrBlank_(r[6]),
        calories: numOrBlank_(r[7]),
        aerobicTE: numOrBlank_(r[8]),
        anaerobicTE: numOrBlank_(r[9]),
        trainingLoad: numOrBlank_(r[10]),
        activityId: r[11] != null ? String(r[11]) : ''
      };
    });
}

function isoWeekStart_(dateStr) {
  const p = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (dow - 1));
  return d.toISOString().slice(0, 10);
}

function isoWeekLabel_(mondayStr) {
  const p = mondayStr.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  const target = new Date(d.valueOf());
  const dayNr = (d.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() + 3 - dayNr);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((target - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return target.getUTCFullYear() + '-S' + (week < 10 ? '0' + week : week);
}

function buildAnalysis_(entries, garmin) {
  const sessions = {};
  entries.forEach(function (e) {
    if (!sessions[e.date]) sessions[e.date] = {carnet: [], garmin: []};
    sessions[e.date].carnet.push(e);
  });
  garmin.forEach(function (g) {
    if (!sessions[g.date]) sessions[g.date] = {carnet: [], garmin: []};
    sessions[g.date].garmin.push(g);
  });
  const dates = Object.keys(sessions).filter(function (d) {
    return /^\d{4}-\d{2}-\d{2}$/.test(d);
  }).sort();

  const garminOnly = [];
  const carnetOnly = [];
  let rirZero = 0;
  let rirKnown = 0;
  entries.forEach(function (e) {
    if (e.rir !== '' && isFinite(e.rir)) {
      rirKnown++;
      if (Number(e.rir) === 0) rirZero++;
    }
  });

  const sessionRows = dates.map(function (date) {
    const c = sessions[date].carnet;
    const g = sessions[date].garmin;
    const sets = sum_(c, function (e) { return e.sets || 0; });
    const vol = round2_(sum_(c, function (e) { return e.volume || 0; }));
    const maxRM = c.length ? Math.max.apply(null, c.map(function (e) { return e.rm || 0; })) : '';
    const rirs = c
      .filter(function (e) { return e.rir !== '' && isFinite(e.rir); })
      .map(function (e) { return e.rir; });
    const avgRir = rirs.length ? round2_(sum_(rirs, function (v) { return v; }) / rirs.length) : '';
    const rir0 = c.filter(function (e) { return e.rir !== '' && Number(e.rir) === 0; }).length;
    const gCount = g.length;
    const dur = round2_(sum_(g, function (x) { return Number(x.durationMin) || 0; }));
    const cal = round2_(sum_(g, function (x) { return Number(x.calories) || 0; }));
    const load = round2_(sum_(g, function (x) { return Number(x.trainingLoad) || 0; }));
    let hrNum = 0;
    let hrDen = 0;
    g.forEach(function (x) {
      const d = Number(x.durationMin) || 0;
      const hr = Number(x.avgHR);
      if (d > 0 && x.avgHR !== '' && x.avgHR != null && isFinite(hr)) {
        hrNum += hr * d;
        hrDen += d;
      }
    });
    const avgHR = hrDen > 0 ? Math.round(hrNum / hrDen) : '';
    const maxHRs = g
      .map(function (x) { return Number(x.maxHR); })
      .filter(function (v) { return isFinite(v) && v > 0; });
    const maxHR = maxHRs.length ? Math.max.apply(null, maxHRs) : '';
    const density = (dur > 0 && vol > 0) ? round2_(vol / dur) : '';
    const status = c.length && g.length ? 'Carnet + Garmin' : (c.length ? 'Carnet seul' : 'Garmin seul');
    if (g.length && !c.length) garminOnly.push(date);
    if (c.length && !g.length) carnetOnly.push(date);
    return [
      date, status,
      c.length || '', c.length ? sets : '', c.length ? vol : '', maxRM, avgRir, c.length ? rir0 : '',
      gCount || '', gCount ? dur : '', gCount ? avgHR : '', gCount ? maxHR : '',
      gCount ? cal : '', gCount ? (load || '') : '', density
    ];
  });

  const weekMap = {};
  dates.forEach(function (date) {
    const mon = isoWeekStart_(date);
    if (!weekMap[mon]) {
      weekMap[mon] = {
        carnetSessions: 0, garminActs: 0, volume: 0, sets: 0, duration: 0, cal: 0,
        hrNum: 0, hrDen: 0, rirVals: [], matchedVol: 0, matchedDur: 0, garminWithout: 0
      };
    }
    const w = weekMap[mon];
    const s = sessions[date];
    if (s.carnet.length) {
      w.carnetSessions++;
      w.volume += sum_(s.carnet, function (e) { return e.volume || 0; });
      w.sets += sum_(s.carnet, function (e) { return e.sets || 0; });
      s.carnet.forEach(function (e) {
        if (e.rir !== '' && isFinite(e.rir)) w.rirVals.push(e.rir);
      });
    }
    if (s.garmin.length) {
      w.garminActs += s.garmin.length;
      w.duration += sum_(s.garmin, function (x) { return Number(x.durationMin) || 0; });
      w.cal += sum_(s.garmin, function (x) { return Number(x.calories) || 0; });
      s.garmin.forEach(function (x) {
        const d = Number(x.durationMin) || 0;
        const hr = Number(x.avgHR);
        if (d > 0 && x.avgHR !== '' && x.avgHR != null && isFinite(hr)) {
          w.hrNum += hr * d;
          w.hrDen += d;
        }
      });
      if (!s.carnet.length) w.garminWithout++;
      if (s.carnet.length) {
        w.matchedVol += sum_(s.carnet, function (e) { return e.volume || 0; });
        w.matchedDur += sum_(s.garmin, function (x) { return Number(x.durationMin) || 0; });
      }
    }
  });
  const weekKeys = Object.keys(weekMap).sort();
  let prevVol = null;
  const weekRows = weekKeys.map(function (mon) {
    const w = weekMap[mon];
    const avgRir = w.rirVals.length
      ? round2_(sum_(w.rirVals, function (v) { return v; }) / w.rirVals.length)
      : '';
    const avgHR = w.hrDen > 0 ? Math.round(w.hrNum / w.hrDen) : '';
    const density = w.matchedDur > 0 ? round2_(w.matchedVol / w.matchedDur) : '';
    const evol = (prevVol != null && prevVol > 0) ? round2_((w.volume - prevVol) / prevVol * 100) : '';
    prevVol = w.volume;
    return [
      isoWeekLabel_(mon), mon, w.carnetSessions || '', w.garminActs || '',
      round2_(w.volume), round2_(w.sets), round2_(w.duration), round2_(w.cal),
      avgHR, avgRir, density, evol, w.garminWithout || ''
    ];
  });

  const exMap = {};
  entries.forEach(function (e) {
    const id = e.exerciseId;
    if (!exMap[id]) exMap[id] = {name: e.exerciseName, type: e.type, dates: {}, count: 0, volume: 0, byDate: {}};
    const x = exMap[id];
    x.name = e.exerciseName;
    x.type = e.type;
    x.count++;
    x.volume += e.volume || 0;
    x.dates[e.date] = true;
    const prev = x.byDate[e.date];
    if (!prev || (e.rm || 0) > prev) x.byDate[e.date] = e.rm || 0;
  });
  const exRows = Object.keys(exMap).map(function (id) {
    const x = exMap[id];
    const ds = Object.keys(x.byDate).sort();
    const current = x.byDate[ds[ds.length - 1]];
    const first = x.byDate[ds[0]];
    const record = Math.max.apply(null, ds.map(function (d) { return x.byDate[d]; }));
    const prog = (ds.length > 1 && first > 0) ? round2_((current - first) / first * 100) : '';
    return [
      x.name, x.type, Object.keys(x.dates).length, x.count, round2_(x.volume),
      round2_(current), round2_(record), prog, ds[ds.length - 1]
    ];
  }).sort(function (a, b) { return b[4] - a[4]; });

  const lastCarnet = dates.filter(function (d) { return sessions[d].carnet.length; }).pop() || '';
  const lastGarmin = dates.filter(function (d) { return sessions[d].garmin.length; }).pop() || '';
  const attentionRows = [
    ['Dernière séance carnet', lastCarnet || '—'],
    ['Dernière activité Garmin', lastGarmin || '—'],
    ['Séances Garmin sans carnet', garminOnly.length ? (garminOnly.length + ' : ' + garminOnly.join(', ')) : '0'],
    ['Séances carnet sans Garmin', carnetOnly.length ? (carnetOnly.length + ' : ' + carnetOnly.join(', ')) : '0'],
    ['Entrées à RIR 0', rirZero + ' / ' + rirKnown + ' entrées avec RIR renseigné']
  ];

  return {sessionRows: sessionRows, weekRows: weekRows, exRows: exRows, attentionRows: attentionRows};
}

function putAnalysisSection_(sh, startRow, title, headers, rows, formats) {
  sh.getRange(startRow, 1).setValue(title).setFontWeight('bold').setFontSize(12).setFontColor('#c2410c');
  const hr = startRow + 1;
  sh.getRange(hr, 1, 1, headers.length).setValues([headers])
    .setBackground('#c2410c').setFontColor('#ffffff').setFontWeight('bold')
    .setVerticalAlignment('middle');
  if (rows.length) {
    sh.getRange(hr + 1, 1, rows.length, headers.length).setValues(rows);
    if (formats) {
      formats.forEach(function (f, idx) {
        if (f) sh.getRange(hr + 1, idx + 1, rows.length, 1).setNumberFormat(f);
      });
    }
  } else {
    sh.getRange(hr + 1, 1).setValue('(aucune donnée)');
  }
  return hr + Math.max(rows.length, 0) + 3;
}

function writeAnalyse_(ss, entries, garmin) {
  const data = buildAnalysis_(entries || [], garmin || []);
  const sh = getOrCreateSheet_(ss, T_ANALYSE);
  sh.clearContents();
  const tz = ss.getSpreadsheetTimeZone();
  const stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
  sh.getRange(1, 1).setValue('Analyse — Carnet Muscu × Garmin Connect')
    .setFontWeight('bold').setFontSize(14).setFontColor('#c2410c');
  sh.getRange(2, 1, 1, 2).setValues([['Mise à jour', stamp]]);
  sh.getRange(2, 1).setFontWeight('bold');

  let row = 4;
  row = putAnalysisSection_(sh, row, '1. Séances (carnet × Garmin)',
    ['Date', 'Source', 'Entrées carnet', 'Séries', 'Volume (kg)', '1RM max (kg)',
      'RIR moyen', 'RIR 0', 'Activités Garmin', 'Durée Garmin (min)', 'FC moyenne (bpm)',
      'FC max (bpm)', 'Calories (kcal)', 'Charge Garmin', 'Densité (kg/min)'],
    data.sessionRows,
    ['@', '@', '0', '0', '#,##0', '0.0', '0.0', '0', '0', '#,##0.0', '0', '0', '#,##0', '0.0', '#,##0.0']);

  row = putAnalysisSection_(sh, row, '2. Synthèse hebdomadaire',
    ['Semaine', 'Lundi', 'Séances carnet', 'Activités Garmin', 'Volume (kg)', 'Séries',
      'Durée Garmin (min)', 'Calories (kcal)', 'FC moyenne (bpm)', 'RIR moyen',
      'Densité (kg/min)', 'Écart volume vs préc. (%)', 'Garmin sans carnet'],
    data.weekRows,
    ['@', '@', '0', '0', '#,##0', '0', '#,##0.0', '#,##0', '0', '0.0', '#,##0.0', '0.0', '0']);

  row = putAnalysisSection_(sh, row, '3. Progression par exercice',
    ['Exercice', 'Type', 'Séances', 'Entrées', 'Volume total (kg)', '1RM actuel (kg)',
      'Record (kg)', 'Progression vs 1re séance (%)', 'Dernière séance'],
    data.exRows,
    ['@', '@', '0', '0', '#,##0', '0.0', '0.0', '0.0', '@']);

  const attnRow = row;
  row = putAnalysisSection_(sh, row, '4. Points d\'attention',
    ['Indicateur', 'Valeur'], data.attentionRows, null);
  if (data.attentionRows.length) {
    try {
      sh.getRange(attnRow + 2, 2, data.attentionRows.length, 1)
        .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
    } catch (err) {}
  }

  const widths = [190, 170, 115, 115, 120, 115, 145, 145, 135, 140, 155, 125, 135, 120, 125];
  widths.forEach(function (w, i) {
    try { sh.setColumnWidth(i + 1, w); } catch (err) {}
  });
  return data;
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
