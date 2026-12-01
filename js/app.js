/* Lv1図鑑メモ — 画面ロジック
   方針:
   - 片手操作: 下部ナビ + 大きなタップ領域 + 画面遷移は同一ページ内の切り替えのみ
   - 登録状態は「Lv1登録済み」「未登録」の文字を必ず併記（色だけに依存しない）
   - 取り消し可能な操作はトーストの「取消」で戻せる
   - 破壊的な操作は必ず確認ダイアログを挟む */
(function () {
  'use strict';

  var APP_VERSION = '1.3.0';
  var THEME_KEY = 'lv1dex-theme';
  var PAGE_SIZE = 80;

  var state = {
    loaded: false,
    entries: [],
    byDex: {},
    byKey: {},
    registeredDex: {},
    history: [],
    availability: {},
    view: 'search',
    query: '',
    selectedDex: 0,
    status: 'all',
    gen: 0,
    limit: PAGE_SIZE,
    seeding: true,
    seedMissing: false,
    lastAction: null,
    pendingImport: null
  };

  /* ------------------------------------------------------------------ */
  /* DOM helpers                                                        */
  /* ------------------------------------------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function h(tag, opts, kids) {
    var n = document.createElement(tag);
    if (opts) {
      Object.keys(opts).forEach(function (k) {
        var v = opts[k];
        if (v == null || v === false) return;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'dataset') Object.keys(v).forEach(function (dk) { n.dataset[dk] = v[dk]; });
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : v);
      });
    }
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return n;
  }

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }

  function pad3(dex) {
    var s = String(dex);
    while (s.length < 3) s = '0' + s;
    return s;
  }

  function fmtDateOnly(iso) {
    if (!iso) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (m) return m[1] + '/' + m[2] + '/' + m[3];
    return iso;
  }

  function fmtDateTime(iso) {
    if (!iso) return '日時不明';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '日時不明';
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ------------------------------------------------------------------ */
  /* toast / modal                                                      */
  /* ------------------------------------------------------------------ */
  var toastTimer = null;

  function toast(message, actionLabel, actionFn) {
    var root = $('#toastRoot');
    clear(root);
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }

    var box = h('div', { class: 'toast', role: 'status' }, [
      h('span', { class: 'toast-msg', text: message })
    ]);
    if (actionLabel && actionFn) {
      box.appendChild(h('button', {
        type: 'button', text: actionLabel,
        onclick: function () { closeToast(); actionFn(); }
      }));
    }
    root.appendChild(box);
    toastTimer = setTimeout(closeToast, actionLabel ? 7000 : 4000);
  }

  function closeToast() {
    clear($('#toastRoot'));
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  }

  function confirmModal(opts) {
    return new Promise(function (resolve) {
      var root = $('#modalRoot');
      clear(root);
      var close = function (result) { clear(root); resolve(result); };
      var box = h('div', { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' }, [
        h('h3', { class: 'modal-title', text: opts.title }),
        h('p', { class: 'modal-msg', text: opts.message }),
        h('div', { class: 'modal-actions' }, [
          h('button', {
            class: 'btn', type: 'button', text: opts.cancelText || 'キャンセル',
            onclick: function () { close(false); }
          }),
          h('button', {
            class: 'btn ' + (opts.danger ? 'danger' : 'primary'), type: 'button',
            text: opts.confirmText || 'OK',
            onclick: function () { close(true); }
          })
        ])
      ]);
      var wrap = h('div', { class: 'modal' }, [box]);
      wrap.addEventListener('click', function (ev) { if (ev.target === wrap) close(false); });
      root.appendChild(wrap);
      var first = box.querySelector('.modal-actions .btn');
      if (first) first.focus();
    });
  }

  /* ------------------------------------------------------------------ */
  /* theme                                                              */
  /* ------------------------------------------------------------------ */
  function applyTheme(value) {
    var v = value === 'light' || value === 'dark' ? value : 'auto';
    document.documentElement.setAttribute('data-theme', v);
    try { localStorage.setItem(THEME_KEY, v); } catch (e) { void e; }
    $$('input[name="theme"]').forEach(function (r) { r.checked = r.value === v; });
  }

  function currentTheme() {
    try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) { return 'auto'; }
  }

  /* ------------------------------------------------------------------ */
  /* data refresh                                                       */
  /* ------------------------------------------------------------------ */
  function refreshData() {
    return Promise.all([Store.getAllEntries(), Store.getAllHistory(), Store.getAvailability()])
      .then(function (res) {
        var entries = res[0];
        state.entries = entries;
        state.history = res[1];
        state.availability = res[2];

        state.byDex = {};
        state.byKey = {};
        state.registeredDex = {};
        entries.forEach(function (e) {
          state.byKey[e.id] = e;
          if (e.deleted) return;
          (state.byDex[e.dex] = state.byDex[e.dex] || []).push(e);
          state.registeredDex[e.dex] = true;
        });
        state.loaded = true;
      });
  }

  function activeEntries() {
    return state.entries.filter(function (e) { return !e.deleted; });
  }

  function statsSnapshot() {
    var act = activeEntries();
    var types = Object.keys(state.registeredDex).length;
    var availYes = 0, availNo = 0, availYesReg = 0;
    for (var d = 1; d <= Master.MAX_DEX; d++) {
      var av = state.availability[d] && state.availability[d].status;
      if (av === 'yes') { availYes++; if (state.registeredDex[d]) availYesReg++; }
      else if (av === 'no') availNo++;
    }
    return {
      entryCount: act.length,
      typeCount: types,
      availYes: availYes,
      availNo: availNo,
      availYesReg: availYesReg,
      judged: availYes + availNo,
      rate: availYes > 0 ? Math.round((availYesReg / availYes) * 100) : null
    };
  }

  function availabilityOf(dex) {
    var rec = state.availability[dex];
    return rec ? rec.status : '';
  }

  function updateHeaderStat() {
    var s = statsSnapshot();
    $('#headerStat').textContent = '登録 ' + s.entryCount + '件・' + s.typeCount + '種類';
  }

  /* ------------------------------------------------------------------ */
  /* register / unregister                                              */
  /* ------------------------------------------------------------------ */
  function resolveStage(dex, form, color) {
    var probe = Object.keys(state.byKey).map(function (k) { return state.byKey[k]; });
    for (var i = 0; i < probe.length; i++) {
      var e = probe[i];
      if (e.dex === dex && e.form === form && e.color === color) return e.stage;
    }
    return Master.stage(dex);
  }

  function registerForm(dex, form) {
    var name = Master.name(dex);
    var stage = resolveStage(dex, form, '通常色');
    var input = {
      dex: dex, name: name, form: form, stage: stage,
      color: '通常色', limited: 'なし',
      place: '不明', homeSent: '不明', origin: 'app'
    };
    return Store.register(input).then(function (res) {
      if (res.unchanged) { toast('すでにLv1登録済みです'); return; }
      state.lastAction = { after: res.entry, prev: res.prev };
      return afterChange().then(function () {
        toast(name + '（' + form + '）をLv1登録しました', '取消', function () { undoLast(res.entry, res.prev); });
      });
    }).catch(showError);
  }

  function unregisterEntry(id) {
    var e = state.byKey[id];
    if (!e) return Promise.resolve();
    return confirmModal({
      title: '登録を解除しますか？',
      message: e.name + '（' + entryLabel(e) + '）のLv1登録を解除します。解除した直後なら「取消」で戻せます。',
      confirmText: '解除する', danger: true
    }).then(function (ok) {
      if (!ok) return;
      return Store.unregister(id).then(function (res) {
        if (res.unchanged) return;
        state.lastAction = { after: res.entry, prev: res.prev };
        return afterChange().then(function () {
          toast(e.name + '（' + entryLabel(e) + '）の登録を解除しました', '取消', function () { undoLast(res.entry, res.prev); });
        });
      });
    }).catch(showError);
  }

  function undoLast(after, prev) {
    return Store.revert(after, prev).then(function () {
      state.lastAction = null;
      return afterChange();
    }).then(function () { toast('取り消しました'); }).catch(showError);
  }

  function entryLabel(e) {
    var parts = [e.form || '通常'];
    if (e.color && e.color !== '通常色') parts.push(e.color);
    if (e.limited && e.limited !== 'なし') parts.push(e.limited);
    return parts.join('・');
  }

  function setAvailability(dex, status) {
    return Store.setAvailability(dex, status).then(afterChange).catch(showError);
  }

  function afterChange() {
    return refreshData().then(renderAll);
  }

  function showError(err) {
    console.error(err);
    toast('エラー: ' + (err && err.message ? err.message : String(err)));
  }

  /* ------------------------------------------------------------------ */
  /* common pieces                                                      */
  /* ------------------------------------------------------------------ */
  function statusBadge(registered) {
    return registered
      ? h('span', { class: 'badge ok', text: '✓ Lv1登録済み' })
      : h('span', { class: 'badge ng', text: '未登録' });
  }

  function availLabel(st) {
    return st === 'yes' ? '可能' : st === 'no' ? '不可' : '不明';
  }

  function statBox(label, value, unit) {
    return h('div', { class: 'stat' }, [
      h('div', { class: 'k', text: label }),
      h('div', { class: 'v' }, [String(value), unit ? h('small', { text: unit }) : null])
    ]);
  }

  function dexRow(dex, onclick, selected, opt) {
    opt = opt || {};
    var list = state.byDex[dex] || [];
    var reg = list.length > 0;
    var sub = 'No.' + pad3(dex) + '・第' + Master.gen(dex) + '世代・' + Master.stage(dex);
    if (list.length) sub += '・' + list.length + '件';
    var av = availabilityOf(dex);
    if (av) sub += '・Lv1入手' + availLabel(av);
    if (opt.branchFrom) sub = Master.name(opt.branchFrom) + 'から分岐・' + sub;
    var nameKids = [Master.name(dex)];
    if (opt.tag) nameKids.unshift(h('span', { class: 'rel-tag rel-' + opt.tagKind, text: opt.tag }));
    return h('button', {
      class: 'res-row' + (selected ? ' is-selected' : '') + (opt.cls ? ' ' + opt.cls : ''), type: 'button',
      style: opt.indent ? 'margin-left:' + opt.indent + 'px;width:calc(100% - ' + opt.indent + 'px)' : null,
      'aria-label': opt.tag ? Master.name(dex) + '（' + opt.tag + '）' + (reg ? 'Lv1登録済み' : '未登録') : null,
      onclick: function () { onclick(dex); }
    }, [
      h('span', { class: 'res-no', text: pad3(dex) }),
      h('span', { class: 'res-main' }, [
        h('span', { class: 'res-name' }, nameKids),
        h('span', { class: 'res-sub', text: sub })
      ]),
      statusBadge(reg)
    ]);
  }

  var REL_LABEL = { pre: '進化前', same: '同じ段階', post: '進化後' };

  /* ------------------------------------------------------------------ */
  /* search view                                                        */
  /* ------------------------------------------------------------------ */
  function renderSearch() {
    var q = state.query.trim();
    $('#clearSearch').hidden = !q;
    var showHome = !q && !state.selectedDex;
    $('#searchBody').hidden = !showHome;
    $('#searchResults').hidden = !q;
    if (showHome) renderHome();
    if (q) renderResults(q);
    renderFamily();
  }

  function renderHome() {
    var s = statsSnapshot();
    var box = $('#homeStats');
    clear(box);
    box.appendChild(statBox('登録件数（フォルム単位）', s.entryCount, '件'));
    box.appendChild(statBox('登録種類数（図鑑No.単位）', s.typeCount, '種類'));
    $('#homeCardSub').textContent = s.rate == null ? '' : '達成率 ' + s.rate + '%';

    var empty = state.entries.length === 0;
    $('#firstRunCard').hidden = !empty;

    var recent = activeEntries().filter(function (e) { return e.createdAt; })
      .sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; }).slice(0, 5);
    $('#recentBlock').hidden = recent.length === 0;
    var rl = $('#recentList');
    clear(rl);
    recent.forEach(function (e) {
      rl.appendChild(h('button', {
        class: 'res-row', type: 'button',
        onclick: function () { selectDex(e.dex); }
      }, [
        h('span', { class: 'res-no', text: pad3(e.dex) }),
        h('span', { class: 'res-main' }, [
          h('span', { class: 'res-name', text: e.name }),
          h('span', { class: 'res-sub', text: entryLabel(e) + '・' + fmtDateTime(e.createdAt) })
        ]),
        statusBadge(true)
      ]));
    });
  }

  /* 検索結果: 名前の完全一致・前方一致した種の直後に、その進化系統をまとめて表示する */
  function renderResults(q) {
    var list = $('#resultList');
    clear(list);
    var rows = Master.searchWithFamily(q, 60);
    if (!rows.length) {
      list.appendChild(h('div', { class: 'empty' }, [
        '「', h('strong', { text: q }), '」に一致するポケモンが見つかりません。カタカナ・ひらがな・図鑑番号で検索できます。'
      ]));
      return;
    }
    var group = null;
    rows.forEach(function (r) {
      if (r.kind !== 'family') {
        group = null;
        var row = dexRow(r.dex, selectDex, r.dex === state.selectedDex);
        var next = rows[rows.indexOf(r) + 1];
        if (next && next.kind === 'family') {
          // 一致した種と系統をひとまとまりにする
          group = h('div', { class: 'res-group', role: 'group', 'aria-label': Master.name(r.dex) + 'の進化系統' }, [row]);
          list.appendChild(group);
        } else {
          list.appendChild(row);
        }
        return;
      }
      // 系統メンバー: 段階ラベル＋階層（系統内の段階ぶん字下げ）。直系でない分岐は分岐元を明記する
      var famSiblings = Master.family(r.dex).filter(function (m) { return m.parent === r.parent; }).length;
      var branched = r.parent && famSiblings > 1;
      var row2 = dexRow(r.dex, selectDex, r.dex === state.selectedDex, {
        cls: 'is-family',
        tag: REL_LABEL[r.rel],
        tagKind: r.rel,
        indent: 8 + Math.min(r.depth, 3) * 10,
        branchFrom: branched ? r.parent : 0
      });
      (group || list).appendChild(row2);
    });
  }

  function selectDex(dex) {
    state.selectedDex = dex;
    state.query = '';
    $('#searchInput').value = '';
    showView('search');
    renderSearch();
    var panel = $('#familyPanel');
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ block: 'start' });
  }

  /* 図鑑No.ごとのフォルム行（候補フォルム + 既存データにあるフォルム）を作る */
  function formRows(dex) {
    var rows = [];
    var index = {};
    Master.forms(dex).forEach(function (f) {
      index[f.form] = rows.length;
      rows.push({ form: f.form, label: f.label, entries: [] });
    });
    (state.byDex[dex] || []).forEach(function (e) {
      var f = e.form || '通常';
      if (index[f] == null) {
        index[f] = rows.length;
        rows.push({ form: f, label: f, entries: [] });
      }
      rows[index[f]].entries.push(e);
    });
    return rows;
  }

  function renderFamily() {
    var panel = $('#familyPanel');
    clear(panel);
    var dex = state.selectedDex;
    if (!dex || state.query.trim()) { panel.hidden = true; return; }
    panel.hidden = false;

    var fam = Master.family(dex);
    var regCount = fam.filter(function (m) { return state.registeredDex[m.dex]; }).length;
    var head = h('div', { class: 'card' }, [
      h('h2', null, [Master.name(dex) + 'の進化系統',
        h('span', { class: 'sub', text: fam.length + '種類中 ' + regCount + '種類を登録済み' })]),
      h('button', {
        class: 'btn small ghost', type: 'button', text: '← 検索に戻る',
        onclick: function () { state.selectedDex = 0; renderSearch(); $('#searchInput').focus(); }
      })
    ]);
    panel.appendChild(head);

    var wrap = h('div', { class: 'fam' });
    fam.forEach(function (m) {
      var reg = !!state.registeredDex[m.dex];
      var av = availabilityOf(m.dex);
      var node = h('div', {
        class: 'fam-node' + (reg ? ' has-reg' : '') + (m.dex === dex ? ' is-focus' : ''),
        style: m.depth ? 'margin-left:' + Math.min(m.depth, 3) * 14 + 'px' : null
      });
      node.appendChild(h('div', { class: 'fam-head' }, [
        h('span', { class: 'fam-dex', text: 'No.' + pad3(m.dex) }),
        h('strong', { class: 'fam-name', text: Master.name(m.dex) }),
        h('span', { class: 'fam-stage', text: Master.stage(m.dex) }),
        h('button', {
          class: 'target-btn', type: 'button',
          'aria-pressed': av === 'yes' ? 'true' : 'false',
          'aria-label': 'Lv1入手可否: ' + availLabel(av) + '（タップで切り替え）',
          text: 'Lv1入手: ' + availLabel(av),
          onclick: function () {
            var next = av === '' ? 'yes' : av === 'yes' ? 'no' : '';
            setAvailability(m.dex, next);
          }
        })
      ]));
      var forms = h('div', { class: 'fam-forms' });
      formRows(m.dex).forEach(function (r) {
        var registered = r.entries.length > 0;
        var row = h('div', { class: 'form-row' }, [
          h('span', { class: 'form-label', text: r.label }),
          statusBadge(registered)
        ]);
        if (!registered) {
          row.appendChild(h('button', {
            class: 'btn small primary form-act', type: 'button', text: '登録',
            'aria-label': Master.name(m.dex) + '（' + r.label + '）をLv1登録',
            onclick: function () { registerForm(m.dex, r.form); }
          }));
        }
        forms.appendChild(row);
        r.entries.forEach(function (e) {
          var detail = [entryLabel(e)];
          if (e.place) detail.push(e.place);
          detail.push(e.registeredOn ? '登録日 ' + fmtDateOnly(e.registeredOn) : (e.createdAt ? fmtDateTime(e.createdAt) : '日時不明'));
          forms.appendChild(h('div', { class: 'form-row form-entry' }, [
            h('span', { class: 'res-sub form-detail', text: detail.join('・') + (e.note ? '（' + e.note + '）' : '') }),
            h('button', {
              class: 'btn small danger-ghost form-act', type: 'button', text: '解除',
              'aria-label': e.name + '（' + entryLabel(e) + '）の登録を解除',
              onclick: function () { unregisterEntry(e.id); }
            })
          ]));
        });
      });
      node.appendChild(forms);
      wrap.appendChild(node);
    });
    panel.appendChild(wrap);
  }

  /* ------------------------------------------------------------------ */
  /* dex / progress view                                                */
  /* ------------------------------------------------------------------ */
  function dexMatches(d) {
    if (state.gen && Master.gen(d) !== state.gen) return false;
    var reg = !!state.registeredDex[d];
    if (state.status === 'reg') return reg;
    if (state.status === 'unreg') return !reg;
    if (state.status === 'unknown') return !availabilityOf(d);
    return true;
  }

  function renderDex() {
    var s = statsSnapshot();
    var box = $('#dexStats');
    clear(box);
    box.appendChild(statBox('登録件数（フォルム単位）', s.entryCount, '件'));
    box.appendChild(statBox('登録種類数（図鑑No.単位）', s.typeCount, '種類'));
    box.appendChild(statBox('達成率（入手可能な種類）', s.rate == null ? '—' : s.rate, s.rate == null ? '' : '%'));
    box.appendChild(statBox('入手可否を判定済み', s.judged, '/ ' + Master.MAX_DEX + '種類'));
    $('#dexRateNote').textContent = s.availYes
      ? '達成率 = 「Lv1入手: 可能」と判定した ' + s.availYes + '種類のうち登録済み ' + s.availYesReg + '種類。不明・不可の種類は分母に含めません（不可 ' + s.availNo + '種類）。'
      : 'Lv1入手可否をまだ判定していないため、達成率は出していません。不明な種類は分母に含めません。各ポケモンの「Lv1入手」ボタンで判定できます。';

    $$('#dexStatusFilter .chipbtn').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.status === state.status ? 'true' : 'false');
    });
    $$('#dexGenFilter .chipbtn').forEach(function (b) {
      b.setAttribute('aria-pressed', Number(b.dataset.gen) === state.gen ? 'true' : 'false');
    });

    var all = [];
    for (var d = 1; d <= Master.MAX_DEX; d++) if (dexMatches(d)) all.push(d);
    $('#dexListNote').textContent = all.length + '種類を表示' + (all.length > state.limit ? '（' + state.limit + '件ずつ）' : '');
    var list = $('#dexList');
    clear(list);
    if (!all.length) list.appendChild(h('div', { class: 'empty', text: '条件に合うポケモンはいません。' }));
    all.slice(0, state.limit).forEach(function (dex) { list.appendChild(dexRow(dex, selectDex)); });
    $('#dexMoreWrap').hidden = all.length <= state.limit;
  }

  function buildGenFilter() {
    var box = $('#dexGenFilter');
    clear(box);
    var mk = function (gen, label) {
      return h('button', {
        class: 'chipbtn', type: 'button', text: label, 'aria-pressed': 'false',
        dataset: { gen: String(gen) },
        onclick: function () { state.gen = gen; state.limit = PAGE_SIZE; renderDex(); }
      });
    };
    box.appendChild(mk(0, '全世代'));
    for (var g = 1; g <= Master.GEN_RANGES.length; g++) box.appendChild(mk(g, '第' + g + '世代'));
  }

  /* ------------------------------------------------------------------ */
  /* history view                                                       */
  /* ------------------------------------------------------------------ */
  var HIST_LABEL = {
    register: '登録', reregister: '再登録', unregister: '解除', undo: '取消',
    import: 'インポート', restore: '復元'
  };

  function renderHistory() {
    var list = $('#histList');
    clear(list);
    var rows = state.history.slice().sort(function (a, b) {
      var c = String(b.at || '').localeCompare(String(a.at || ''));
      return c || (b.seq || 0) - (a.seq || 0);
    });
    if (!rows.length) {
      list.appendChild(h('div', { class: 'empty', text: 'まだ操作の記録はありません。' }));
      return;
    }
    rows.slice(0, state.histLimit).forEach(function (r) {
      var title = r.name ? r.name + '（' + entryLabel(r) + '）' : (r.detail || '');
      var sub = r.name && r.detail ? r.detail : '';
      list.appendChild(h('div', { class: 'hist-row hist-' + r.type }, [
        h('span', { class: 'hist-type', text: HIST_LABEL[r.type] || r.type }),
        h('span', { class: 'res-main' }, [
          h('span', { class: 'hist-title', text: title }),
          h('span', { class: 'res-sub', text: fmtDateTime(r.at) + (sub ? '・' + sub : '') })
        ])
      ]));
    });
    if (rows.length > state.histLimit) {
      list.appendChild(h('button', {
        class: 'btn block', type: 'button', text: 'さらに表示（残り' + (rows.length - state.histLimit) + '件）',
        onclick: function () { state.histLimit += 100; renderHistory(); }
      }));
    }
  }

  /* ------------------------------------------------------------------ */
  /* settings view                                                      */
  /* ------------------------------------------------------------------ */
  function renderSettings() {
    var dl = $('#dataStats');
    clear(dl);
    var s = statsSnapshot();
    var deleted = state.entries.length - s.entryCount;
    var pairs = [
      ['登録件数', s.entryCount + '件（' + s.typeCount + '種類）'],
      ['解除済み', deleted + '件（記録として保持）'],
      ['履歴', state.history.length + '件'],
      ['Lv1入手可否', '可能 ' + s.availYes + '・不可 ' + s.availNo + '・不明 ' + (Master.MAX_DEX - s.judged)],
      ['最終JSONバックアップ', state.lastBackup ? fmtDateTime(state.lastBackup) : 'まだありません']
    ];
    pairs.forEach(function (p) {
      dl.appendChild(h('dt', { text: p[0] }));
      dl.appendChild(h('dd', { text: p[1] }));
    });
    $('#appVersion').textContent = APP_VERSION;
  }

  function pickFile(mode) {
    var input = $('#fileInput');
    input.dataset.mode = mode;
    input.accept = mode === 'csv' ? '.csv,text/csv' : '.json,application/json';
    input.value = '';
    input.click();
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(r.error || new Error('ファイルを読めませんでした')); };
      r.readAsText(file, 'utf-8');
    });
  }

  function onFileChosen(ev) {
    var file = ev.target.files && ev.target.files[0];
    var mode = ev.target.dataset.mode;
    if (!file) return;
    readFile(file).then(function (text) {
      if (mode === 'restore') return startRestore(text);
      var p;
      if (mode === 'csv') p = Store.previewCsv(text);
      else p = Promise.resolve().then(function () { return Store.previewJsonImport(parseJson(text)); });
      return p.then(function (pv) { pv.fileName = file.name; showPreview(pv); });
    }).catch(showError);
  }

  function parseJson(text) {
    try { return JSON.parse(text); } catch (e) { throw new Error('JSONとして読めませんでした'); }
  }

  function showPreview(pv) {
    state.pendingImport = pv;
    var box = $('#importPreview');
    clear(box);
    box.hidden = false;
    var dl = h('dl', { class: 'kv' });
    [
      ['ファイル', pv.fileName],
      ['読み込み行数', pv.total + '行'],
      ['新規（取り込む）', pv.fresh.length + '件'],
      ['登録済み（変更なし）', pv.existing + '件'],
      ['解除済み（復活させない）', pv.deleted + '件'],
      ['ファイル内の重複', pv.dup + '件'],
      ['エラー', pv.errors.length + '件']
    ].forEach(function (p) {
      dl.appendChild(h('dt', { text: p[0] }));
      dl.appendChild(h('dd', { text: p[1] }));
    });
    var kids = [h('h3', { class: 'preview-title', text: '取り込みの確認' }), dl];
    if (pv.errors.length) {
      var ul = h('ul', { class: 'preview-errors' });
      pv.errors.slice(0, 5).forEach(function (m) { ul.appendChild(h('li', { text: m })); });
      if (pv.errors.length > 5) ul.appendChild(h('li', { text: 'ほか ' + (pv.errors.length - 5) + '件' }));
      kids.push(ul);
    }
    kids.push(h('div', { class: 'btn-row' }, [
      h('button', {
        class: 'btn primary', type: 'button', id: 'commitImport',
        text: '新規' + pv.fresh.length + '件を取り込む', disabled: pv.fresh.length === 0,
        onclick: commitImport
      }),
      h('button', { class: 'btn', type: 'button', text: 'やめる', onclick: hidePreview })
    ]));
    box.appendChild(h('div', { class: 'preview' }, kids));
    box.scrollIntoView && box.scrollIntoView({ block: 'nearest' });
  }

  function hidePreview() {
    state.pendingImport = null;
    var box = $('#importPreview');
    clear(box);
    box.hidden = true;
  }

  function commitImport() {
    var pv = state.pendingImport;
    if (!pv) return;
    Store.commitImport(pv).then(function (n) {
      hidePreview();
      return afterChange().then(function () { toast(n + '件を取り込みました'); });
    }).catch(showError);
  }

  function download(name, data, type) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: type });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  function stamp() {
    var d = new Date();
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function exportCsv() {
    Store.exportCsv().then(function (text) {
      download('Lv1_collection_' + stamp() + '.csv', text, 'text/csv;charset=utf-8');
      toast('CSVを書き出しました');
    }).catch(showError);
  }

  function exportJson() {
    Store.exportBackup({ theme: currentTheme() }).then(function (data) {
      state.lastBackup = data.exportedAt;
      download('lv1dex-backup-' + stamp() + '.json', JSON.stringify(data, null, 1), 'application/json');
      renderSettings();
      toast('JSONバックアップを保存しました（' + data.entries.length + '件）');
    }).catch(showError);
  }

  function exportZip() {
    var btn = $('#exportZip');
    btn.disabled = true;
    SourceZip.create().then(function (res) {
      download('lv1dex-source-' + stamp() + '.zip', res.blob);
      toast('ソースコード ' + res.count + 'ファイルをZIPで書き出しました');
    }).catch(showError).then(function () { btn.disabled = false; });
  }

  function choiceModal(opts) {
    return new Promise(function (resolve) {
      var root = $('#modalRoot');
      clear(root);
      var close = function (v) { clear(root); resolve(v); };
      var actions = opts.choices.map(function (c) {
        return h('button', { class: 'btn block ' + (c.cls || ''), type: 'button', text: c.label, onclick: function () { close(c.value); } });
      });
      actions.push(h('button', { class: 'btn block ghost', type: 'button', text: 'キャンセル', onclick: function () { close(null); } }));
      var box = h('div', { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' }, [
        h('h3', { class: 'modal-title', text: opts.title }),
        h('p', { class: 'modal-msg', text: opts.message }),
        h('div', { class: 'modal-actions stacked' }, actions)
      ]);
      var wrap = h('div', { class: 'modal' }, [box]);
      wrap.addEventListener('click', function (ev) { if (ev.target === wrap) close(null); });
      root.appendChild(wrap);
      actions[0].focus();
    });
  }

  function startRestore(text) {
    var obj = parseJson(text);
    var bk = Store.checkBackup(obj);
    var active = bk.entries.filter(function (e) { return !e.deleted; }).length;
    return choiceModal({
      title: 'JSONから復元',
      message: 'バックアップ（' + (bk.exportedAt ? fmtDateTime(bk.exportedAt) : '日時不明') + '）: 登録 ' + active + '件・解除済み ' +
        (bk.entries.length - active) + '件・履歴 ' + bk.history.length + '件。\n' +
        '統合: いまの端末のデータを残し、レコードごとに新しい方を採用します。\n置き換え: いまの端末のデータを消して、バックアップの内容にします。',
      choices: [
        { label: '統合する（推奨）', value: 'merge', cls: 'primary' },
        { label: '置き換える', value: 'replace', cls: 'danger-ghost' }
      ]
    }).then(function (mode) {
      if (!mode) return;
      var go = mode === 'replace'
        ? confirmModal({ title: '置き換えますか？', message: 'この端末の登録・履歴・入手可否はバックアップの内容で上書きされ、元に戻せません。', confirmText: '置き換える', danger: true })
        : Promise.resolve(true);
      return go.then(function (ok) {
        if (!ok) return;
        return Store.restoreBackup(obj, mode).then(function (res) {
          if (res.settings && res.settings.theme) applyTheme(res.settings.theme);
          state.lastAction = null;
          return afterChange().then(function () {
            var st = res.stat;
            toast(mode === 'replace' ? '置き換えで復元しました（登録' + st.added + '件・解除済み' + st.deleted + '件）'
              : '統合しました（追加' + st.added + '件・更新' + st.updated + '件・変更なし' + st.kept + '件）');
          });
        });
      });
    });
  }

  function wipe() {
    confirmModal({
      title: '端末内データを初期化しますか？',
      message: '登録・解除の記録・履歴・入手可否をすべて削除します。元に戻せないため、先にJSONバックアップを保存してください。',
      confirmText: '初期化する', danger: true
    }).then(function (ok) {
      if (!ok) return;
      return Store.wipeAll().then(function () {
        state.selectedDex = 0;
        state.lastBackup = '';
        return afterChange();
      }).then(function () { toast('端末内データを初期化しました'); });
    }).catch(showError);
  }

  /* ------------------------------------------------------------------ */
  /* navigation                                                         */
  /* ------------------------------------------------------------------ */
  function showView(view) {
    state.view = view;
    ['search', 'dex', 'history', 'settings'].forEach(function (v) {
      $('#view-' + v).hidden = v !== view;
    });
    $$('.tabbar .tab').forEach(function (t) {
      var on = t.dataset.view === view;
      t.classList.toggle('is-active', on);
      if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    renderView();
  }

  function renderView() {
    if (!state.loaded) return;
    if (state.view === 'search') renderSearch();
    else if (state.view === 'dex') renderDex();
    else if (state.view === 'history') renderHistory();
    else renderSettings();
  }

  function renderAll() {
    updateHeaderStat();
    renderView();
  }

  function bind() {
    $$('.tabbar .tab').forEach(function (t) {
      t.addEventListener('click', function () {
        if (t.dataset.view === state.view && state.view === 'search') {
          state.selectedDex = 0; state.query = ''; $('#searchInput').value = '';
        }
        showView(t.dataset.view);
        window.scrollTo(0, 0);
      });
    });
    var input = $('#searchInput');
    input.addEventListener('input', function () {
      state.query = input.value;
      if (state.query.trim()) state.selectedDex = 0;
      renderSearch();
    });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        var hits = Master.search(input.value, 1);
        if (hits.length) { selectDex(hits[0]); input.blur(); }
      }
    });
    $('#clearSearch').addEventListener('click', function () {
      input.value = ''; state.query = ''; renderSearch(); input.focus();
    });
    $('#gotoImport').addEventListener('click', function () { showView('settings'); pickFile('csv'); });

    $$('#dexStatusFilter .chipbtn').forEach(function (b) {
      b.addEventListener('click', function () { state.status = b.dataset.status; state.limit = PAGE_SIZE; renderDex(); });
    });
    $('#dexMore').addEventListener('click', function () { state.limit += PAGE_SIZE; renderDex(); });

    $$('input[name="theme"]').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) applyTheme(r.value); });
    });
    $('#fileInput').addEventListener('change', onFileChosen);
    $('#pickCsv').addEventListener('click', function () { pickFile('csv'); });
    $('#pickJson').addEventListener('click', function () { pickFile('json'); });
    $('#restoreJson').addEventListener('click', function () { pickFile('restore'); });
    $('#exportCsv').addEventListener('click', exportCsv);
    $('#exportJson').addEventListener('click', exportJson);
    $('#exportZip').addEventListener('click', exportZip);
    $('#wipeBtn').addEventListener('click', wipe);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && $('#modalRoot').firstChild) {
        var cancel = $('#modalRoot .modal-actions .btn');
        if (cancel) cancel.click();
      }
    });
  }

  function init() {
    state.histLimit = 100;
    applyTheme(currentTheme());
    bind();
    Master.load().then(function () {
      buildGenFilter();
      return Store.ensureSeed();
    }).then(function () {
      return Store.getMeta('lastBackup');
    }).then(function (lb) {
      state.lastBackup = lb || '';
      return refreshData();
    }).then(function () {
      renderAll();
      document.documentElement.dataset.ready = '1';
    }).catch(function (err) {
      showError(err);
      $('#headerStat').textContent = '読み込みに失敗しました';
    });

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW登録に失敗', e); });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
