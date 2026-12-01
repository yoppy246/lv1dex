/* 端末内永続化層（IndexedDB）
   設計方針:
   - 登録データは必ずこの端末内DBに保存し、静的サイトのソースには含めない
   - 初期CSVは「初回のみ」取り込む（meta: seed）。再読み込みで登録解除を取り消さない
   - 解除は物理削除ではなく deleted フラグ（将来の端末間同期で削除を伝播できる）
   - 日時が不明な過去データの日時は捏造せず、日付のみ／空として保持する */
window.Store = (function () {
  'use strict';

  var DB_NAME = 'lv1dex';
  var DB_VER = 1;
  var STORE_ENTRIES = 'entries';
  var STORE_HISTORY = 'history';
  var STORE_META = 'meta';
  var STORE_AVAIL = 'availability';

  var dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function (ev) {
        var db = req.result;
        // 既存ストアは削除しない（データ保護）
        if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
          var s = db.createObjectStore(STORE_ENTRIES, { keyPath: 'id' });
          s.createIndex('dex', 'dex', { unique: false });
          s.createIndex('deleted', 'deleted', { unique: false });
          s.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_HISTORY)) {
          var h = db.createObjectStore(STORE_HISTORY, { keyPath: 'seq', autoIncrement: true });
          h.createIndex('at', 'at', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_AVAIL)) {
          db.createObjectStore(STORE_AVAIL, { keyPath: 'dex' });
        }
        void ev;
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
    });
    return dbPromise;
  }

  function run(storeNames, mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(storeNames, mode);
        var out;
        tx.oncomplete = function () { resolve(out); };
        tx.onerror = function () { reject(tx.error || new Error('transaction failed')); };
        tx.onabort = function () { reject(tx.error || new Error('transaction aborted')); };
        try {
          out = fn(tx);
        } catch (e) {
          try { tx.abort(); } catch (e2) { void e2; }
          reject(e);
        }
      });
    });
  }

  function reqAsPromise(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  /* ---------- meta ---------- */
  function getRaw(db, store, key) {
    return reqAsPromise(db.transaction(store, 'readonly').objectStore(store).get(key));
  }

  function getMeta(key) {
    return openDb().then(function (db) { return getRaw(db, STORE_META, key); })
      .then(function (row) { return row ? row.value : undefined; });
  }

  function setMeta(key, value) {
    return run([STORE_META], 'readwrite', function (tx) {
      tx.objectStore(STORE_META).put({ key: key, value: value });
    });
  }

  /* ---------- entries ---------- */
  function getAllEntries() {
    return openDb().then(function (db) {
      return reqAsPromise(db.transaction(STORE_ENTRIES, 'readonly').objectStore(STORE_ENTRIES).getAll());
    }).then(function (rows) { return rows || []; });
  }

  function getEntry(id) {
    return openDb().then(function (db) { return getRaw(db, STORE_ENTRIES, id); });
  }

  function putEntries(entries) {
    if (!entries.length) return Promise.resolve(0);
    return run([STORE_ENTRIES], 'readwrite', function (tx) {
      var s = tx.objectStore(STORE_ENTRIES);
      entries.forEach(function (e) { s.put(e); });
      return entries.length;
    });
  }

  function putEntry(entry) {
    return putEntries([entry]);
  }

  /* ---------- history ---------- */
  function addHistory(rec) {
    return run([STORE_HISTORY], 'readwrite', function (tx) {
      tx.objectStore(STORE_HISTORY).put(rec);
    });
  }

  function getAllHistory() {
    return openDb().then(function (db) {
      return reqAsPromise(db.transaction(STORE_HISTORY, 'readonly').objectStore(STORE_HISTORY).getAll());
    }).then(function (rows) { return rows || []; });
  }

  /* ---------- availability ---------- */
  function getAvailability() {
    return openDb().then(function (db) {
      return reqAsPromise(db.transaction(STORE_AVAIL, 'readonly').objectStore(STORE_AVAIL).getAll());
    }).then(function (rows) {
      var map = {};
      (rows || []).forEach(function (r) { map[r.dex] = r; });
      return map;
    });
  }

  function setAvailability(dex, status) {
    return run([STORE_AVAIL], 'readwrite', function (tx) {
      var s = tx.objectStore(STORE_AVAIL);
      if (!status) s.delete(Number(dex));
      else s.put({ dex: Number(dex), status: status, updatedAt: new Date().toISOString() });
    });
  }

  /* ---------- helpers ---------- */
  function pad4(n) {
    var s = String(n);
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function makeKey(dex, name, form, stage, color, limited) {
    return [pad4(dex), name, form, stage, color, limited].join('|');
  }

  function todayLocal() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  function rowToEntry(r, origin) {
    var dex = parseInt(r[0], 10);
    var name = (r[1] || '').trim();
    var form = (r[2] || '通常').trim();
    var stage = (r[3] || '').trim();
    var color = (r[4] || '通常色').trim();
    var limited = (r[5] || 'なし').trim();
    var id = (r[10] || '').trim() || makeKey(dex, name, form, stage, color, limited);
    return {
      id: id,
      dex: dex,
      name: name,
      form: form,
      stage: stage,
      color: color,
      limited: limited,
      place: (r[6] || '').trim(),
      homeSent: (r[7] || '').trim(),
      registeredOn: (r[8] || '').trim(),   // CSV の登録日（日付のみ。時刻は不明なため保持しない）
      note: (r[9] || '').trim(),
      origin: origin,
      createdAt: '',                        // 取込元の登録日時は不明
      updatedAt: new Date().toISOString(),
      deleted: false,
      deletedAt: ''
    };
  }

  /* CSVの列見出し（エクスポートでも同じ順序を使う） */
  var CSV_HEADER = ['図鑑No.', 'ポケモン名', 'フォルム', '進化段階', '色', '限定要素',
                    '保管場所', 'HOME送付日', '登録日', '備考', '管理キー'];

  function entryToCsvRow(e) {
    return [String(e.dex), e.name, e.form, e.stage, e.color, e.limited,
            e.place || '', e.homeSent || '', e.registeredOn || '', e.note || '', e.id];
  }

  /* ---------- seed ----------
     このアプリは個人の所持データを公開ソースに含めない。
     登録内容は必ず利用者が手元のCSV／JSONから取り込む。
     ここでは「初期投入は行わない」ことだけを保証する。 */
  function ensureSeed() {
    return getMeta('seed').then(function (seed) {
      if (seed && seed.imported) return { seeded: false };
      return setMeta('seed', { imported: true, at: new Date().toISOString(), source: '(user import only)', count: 0 })
        .then(function () { return { seeded: false }; });
    });
  }

  /* ---------- register / unregister ----------
     どの操作も「変更前のレコード（無ければ null）」を返し、画面側の「取消」で元に戻せるようにする。 */
  function register(input) {
    var now = new Date().toISOString();
    var entry = {
      id: input.id || makeKey(input.dex, input.name, input.form, input.stage, input.color, input.limited),
      dex: input.dex,
      name: input.name,
      form: input.form || '通常',
      stage: input.stage || '',
      color: input.color || '通常色',
      limited: input.limited || 'なし',
      place: input.place || '不明',
      homeSent: input.homeSent || '不明',
      registeredOn: input.registeredOn || todayLocal(),
      note: input.note || '',
      origin: input.origin || 'app',
      createdAt: now,
      updatedAt: now,
      deleted: false,
      deletedAt: ''
    };
    return getEntry(entry.id).then(function (prev) {
      if (prev && !prev.deleted) return { entry: prev, prev: prev, unchanged: true };
      if (prev && prev.deleted) {
        // 解除済みのレコードを再登録するときは、取込元の項目（保管場所・備考など）を残したまま復活させる
        entry = clone(prev);
        entry.deleted = false;
        entry.deletedAt = '';
        entry.updatedAt = now;
      }
      return putEntry(entry).then(function () {
        return addHistory(historyRec(prev && prev.deleted ? 'reregister' : 'register', entry, now));
      }).then(function () { return { entry: entry, prev: prev || null }; });
    });
  }

  function unregister(id) {
    var now = new Date().toISOString();
    return getEntry(id).then(function (prev) {
      if (!prev) throw new Error('対象の登録が見つかりません');
      if (prev.deleted) return { entry: prev, prev: prev, unchanged: true };
      var entry = clone(prev);
      entry.deleted = true;
      entry.deletedAt = now;
      entry.updatedAt = now;
      return putEntry(entry).then(function () {
        return addHistory(historyRec('unregister', entry, now));
      }).then(function () { return { entry: entry, prev: prev }; });
    });
  }

  /* 直前の操作を取り消す。prev が null（新規登録の取消）の場合は解除状態にする（物理削除はしない）。 */
  function revert(after, prev) {
    var now = new Date().toISOString();
    var entry;
    if (prev) {
      entry = clone(prev);
    } else {
      entry = clone(after);
      entry.deleted = true;
      entry.deletedAt = now;
    }
    entry.updatedAt = now;
    return putEntry(entry).then(function () {
      var rec = historyRec('undo', entry, now);
      rec.detail = entry.deleted ? '登録を取り消し' : '解除を取り消し';
      return addHistory(rec);
    }).then(function () { return entry; });
  }

  function historyRec(type, e, at) {
    return {
      type: type, at: at, entryId: e.id, dex: e.dex, name: e.name,
      form: e.form, color: e.color, limited: e.limited, detail: ''
    };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- import (CSV / JSON) ----------
     「新規のみ追加」。既存（有効）・解除済みのレコードは変更しない。 */
  function isHeaderRow(r) {
    return r && (r[0] || '').trim() === CSV_HEADER[0] && (r[1] || '').trim() === CSV_HEADER[1];
  }

  function validateEntry(e, line) {
    if (!e.dex || isNaN(e.dex) || e.dex < 1 || e.dex > 1025) return line + '行目: 図鑑No.が不正です（' + (e.rawDex == null ? '' : e.rawDex) + '）';
    if (!e.name) return line + '行目: ポケモン名が空です';
    return '';
  }

  function previewRows(rows, origin) {
    var body = rows.slice();
    var hadHeader = false;
    if (isHeaderRow(body[0])) { body.shift(); hadHeader = true; }
    return getAllEntries().then(function (all) {
      var byId = {};
      all.forEach(function (e) { byId[e.id] = e; });
      var seen = {};
      var out = { origin: origin, total: body.length, fresh: [], existing: 0, deleted: 0, dup: 0, errors: [] };
      body.forEach(function (r, i) {
        var line = i + (hadHeader ? 2 : 1);
        if (r.length < 11) {
          out.errors.push(line + '行目: 列が足りません（' + r.length + '列／11列）');
          return;
        }
        var e = rowToEntry(r, origin);
        e.rawDex = r[0];
        var err = validateEntry(e, line);
        delete e.rawDex;
        if (err) { out.errors.push(err); return; }
        if (seen[e.id]) { out.dup++; return; }
        seen[e.id] = true;
        var cur = byId[e.id];
        if (cur && cur.deleted) { out.deleted++; return; }
        if (cur) { out.existing++; return; }
        out.fresh.push(e);
      });
      return out;
    });
  }

  function previewCsv(text) {
    return previewRows(window.CSV.parse(text), 'csv');
  }

  /* JSONバックアップを「新規のみ追加」で取り込む（復元とは別。解除済み・履歴は持ち込まない） */
  function previewJsonImport(obj) {
    var bk = checkBackup(obj);
    var rows = bk.entries.filter(function (e) { return !e.deleted; }).map(entryToCsvRow);
    return previewRows(rows, 'import').then(function (p) {
      // JSON側の登録日時・更新日時は保持する
      var src = {};
      bk.entries.forEach(function (e) { src[e.id] = e; });
      p.fresh = p.fresh.map(function (e) {
        var s = src[e.id];
        if (s) { e.createdAt = s.createdAt || ''; }
        return e;
      });
      return p;
    });
  }

  function commitImport(preview) {
    var now = new Date().toISOString();
    return getAllEntries().then(function (all) {
      var ids = {};
      all.forEach(function (e) { ids[e.id] = true; });
      var add = preview.fresh.filter(function (e) { return !ids[e.id]; });
      add.forEach(function (e) { e.updatedAt = now; });
      return putEntries(add).then(function () {
        return addHistory({
          type: 'import', at: now, entryId: '', dex: 0, name: '', form: '', color: '', limited: '',
          detail: (preview.origin === 'csv' ? 'CSV' : 'JSON') + 'から' + add.length + '件を追加' +
            (preview.existing ? '・既存' + preview.existing + '件は変更なし' : '') +
            (preview.deleted ? '・解除済み' + preview.deleted + '件は復活させず' : '')
        });
      }).then(function () { return add.length; });
    });
  }

  /* ---------- export / backup / restore ---------- */
  function exportCsv() {
    return getAllEntries().then(function (all) {
      var rows = all.filter(function (e) { return !e.deleted; })
        .sort(function (a, b) { return a.dex - b.dex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); })
        .map(entryToCsvRow);
      // Excel で文字化けしないよう BOM を付ける
      return '\ufeff' + window.CSV.stringify([CSV_HEADER].concat(rows));
    });
  }

  function getAllMeta() {
    return openDb().then(function (db) {
      return reqAsPromise(db.transaction(STORE_META, 'readonly').objectStore(STORE_META).getAll());
    }).then(function (rows) { return rows || []; });
  }

  function exportBackup(settings) {
    return Promise.all([getAllEntries(), getAllHistory(), getAvailability(), getAllMeta()]).then(function (res) {
      var avail = Object.keys(res[2]).map(function (k) { return res[2][k]; });
      var exportedAt = new Date().toISOString();
      var data = {
        app: 'lv1dex',
        format: 1,
        exportedAt: exportedAt,
        entries: res[0],
        history: res[1].map(function (h) { var c = clone(h); delete c.seq; return c; }),
        availability: avail,
        meta: res[3].filter(function (m) { return m.key !== 'lastBackup'; }),
        settings: settings || {}
      };
      return setMeta('lastBackup', exportedAt).then(function () { return data; });
    });
  }

  function checkBackup(obj) {
    if (!obj || typeof obj !== 'object' || obj.app !== 'lv1dex' || !Array.isArray(obj.entries)) {
      throw new Error('Lv1図鑑メモのJSONバックアップではありません');
    }
    var bad = obj.entries.filter(function (e) { return !e || !e.id || !e.dex; }).length;
    if (bad) throw new Error('バックアップに壊れたレコードが ' + bad + ' 件あります');
    return {
      entries: obj.entries,
      history: Array.isArray(obj.history) ? obj.history : [],
      availability: Array.isArray(obj.availability) ? obj.availability : [],
      settings: obj.settings || {},
      exportedAt: obj.exportedAt || ''
    };
  }

  function newer(a, b) { return String(a || '') > String(b || ''); }

  function histKey(h) { return [h.at, h.type, h.entryId, h.detail].join('\u0001'); }

  /* mode: 'merge'（統合: レコードごとに updatedAt が新しい方を採用）／'replace'（置き換え） */
  function restoreBackup(obj, mode) {
    var bk = checkBackup(obj);
    var now = new Date().toISOString();
    return Promise.all([getAllEntries(), getAllHistory(), getAvailability()]).then(function (cur) {
      var entries, history, avail;
      var stat = { added: 0, updated: 0, kept: 0 };
      if (mode === 'replace') {
        entries = bk.entries.map(clone);
        history = bk.history.map(clone);
        avail = bk.availability.map(clone);
        stat.added = entries.filter(function (e) { return !e.deleted; }).length;
        stat.deleted = entries.length - stat.added;
      } else {
        var map = {};
        cur[0].forEach(function (e) { map[e.id] = e; });
        entries = [];
        bk.entries.forEach(function (e) {
          var c = map[e.id];
          if (!c) { entries.push(clone(e)); stat.added++; }
          else if (newer(e.updatedAt, c.updatedAt)) { entries.push(clone(e)); stat.updated++; }
          else stat.kept++;
        });
        var hk = {};
        cur[1].forEach(function (h) { hk[histKey(h)] = true; });
        history = bk.history.filter(function (h) { return !hk[histKey(h)]; }).map(clone);
        avail = bk.availability.filter(function (a) {
          var c = cur[2][a.dex];
          return !c || newer(a.updatedAt, c.updatedAt);
        }).map(clone);
      }
      history.forEach(function (h) { delete h.seq; });
      return run([STORE_ENTRIES, STORE_HISTORY, STORE_AVAIL], 'readwrite', function (tx) {
        var se = tx.objectStore(STORE_ENTRIES);
        var sh = tx.objectStore(STORE_HISTORY);
        var sa = tx.objectStore(STORE_AVAIL);
        if (mode === 'replace') { se.clear(); sh.clear(); sa.clear(); }
        entries.forEach(function (e) { se.put(e); });
        history.sort(function (a, b) { return String(a.at || '') < String(b.at || '') ? -1 : 1; })
          .forEach(function (h) { sh.put(h); });
        avail.forEach(function (a) { a.dex = Number(a.dex); sa.put(a); });
        sh.put({
          type: 'restore', at: now, entryId: '', dex: 0, name: '', form: '', color: '', limited: '',
          detail: (mode === 'replace' ? '置き換え' : '統合') + 'で復元（' +
            (mode === 'replace' ? '登録' + entries.filter(function (e) { return !e.deleted; }).length + '件・解除済み' + entries.filter(function (e) { return e.deleted; }).length + '件' : '追加' + stat.added + '件・更新' + stat.updated + '件・変更なし' + stat.kept + '件') + '）'
        });
      }).then(function () { return { stat: stat, settings: bk.settings }; });
    });
  }

  function wipeAll() {
    return run([STORE_ENTRIES, STORE_HISTORY, STORE_AVAIL, STORE_META], 'readwrite', function (tx) {
      [STORE_ENTRIES, STORE_HISTORY, STORE_AVAIL, STORE_META].forEach(function (s) { tx.objectStore(s).clear(); });
    }).then(ensureSeed);
  }

  return {
    CSV_HEADER: CSV_HEADER,
    open: openDb,
    ensureSeed: ensureSeed,
    getMeta: getMeta,
    setMeta: setMeta,
    getAllEntries: getAllEntries,
    getEntry: getEntry,
    getAllHistory: getAllHistory,
    getAvailability: getAvailability,
    setAvailability: setAvailability,
    makeKey: makeKey,
    register: register,
    unregister: unregister,
    revert: revert,
    previewCsv: previewCsv,
    previewJsonImport: previewJsonImport,
    commitImport: commitImport,
    exportCsv: exportCsv,
    exportBackup: exportBackup,
    checkBackup: checkBackup,
    restoreBackup: restoreBackup,
    wipeAll: wipeAll
  };
})();
