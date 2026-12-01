/* ポケモンマスターデータ
   出典:
   - 日本語名       : https://github.com/sindresorhus/pokemon (data/ja.json / 全国図鑑番号順の配列)
   - 進化系統・世代  : PokeAPI v2 CSV (pokemon_species.csv) https://github.com/PokeAPI/pokeapi
   - リージョンフォーム: PokeAPI pokemon_forms.csv / pokemon_form_names.csv から抽出した地方別フォルム一覧
   いずれもアプリ内に同梱し、検索時に外部APIへはアクセスしない。
   所持データ（登録状況）はこのファイルには含めない。 */
window.Master = (function () {
  'use strict';

  var MAX_DEX = 1025;

  /* 全国図鑑の世代区切り（第1〜第9世代） */
  var GEN_RANGES = [
    [1, 151], [152, 251], [252, 386], [387, 493], [494, 649],
    [650, 721], [722, 809], [810, 905], [906, 1025]
  ];

  /* 地方別フォルム（PokeAPI の pokemon_forms から抽出。フォルム名は既存CSVの表記に合わせる） */
  var REGION_FORMS = [
    { form: 'アローラ', label: 'アローラのすがた',
      ids: [19, 20, 26, 27, 28, 37, 38, 50, 51, 52, 53, 74, 75, 76, 88, 89, 103, 105] },
    { form: 'ガラル', label: 'ガラルのすがた',
      ids: [52, 77, 78, 79, 80, 83, 110, 122, 144, 145, 146, 199, 222, 263, 264, 554, 555, 562, 618] },
    { form: 'ヒスイ', label: 'ヒスイのすがた',
      ids: [58, 59, 100, 101, 157, 211, 215, 503, 549, 570, 571, 628, 705, 706, 713, 724] },
    { form: 'パルデア', label: 'パルデアのすがた',
      ids: [128, 194] }
  ];

  /* リージョンフォーム以外の代表的な別フォルム（PokeAPI の日本語フォルム名および既存CSVの表記に基づく） */
  var EXTRA_FORMS = {
    422: ['にしのうみ', 'ひがしのうみ'],
    423: ['にしのうみ', 'ひがしのうみ'],
    550: ['あかすじのすがた', 'あおすじのすがた', 'しろすじのすがた'],
    585: ['はるのすがた', 'なつのすがた', 'あきのすがた', 'ふゆのすがた'],
    586: ['はるのすがた', 'なつのすがた', 'あきのすがた', 'ふゆのすがた'],
    670: ['あかいはな', 'きいろのはな', 'オレンジいろのはな', 'あおいはな', 'しろいはな'],
    671: ['あかいはな', 'きいろのはな', 'オレンジいろのはな', 'あおいはな', 'しろいはな'],
    676: ['あるがまま', 'ハートカット', 'スターカット', 'ダイヤカット', 'レディカット',
          'マダムカット', 'ジェントルカット', 'クイーンカット', 'カブキカット', 'キングダムカット'],
    745: ['まひるのすがた', 'まよなかのすがた', 'たそがれのすがた'],
    778: ['ばけたすがた'],
    854: ['しんさくフォルム'],
    855: ['しんさくフォルム'],
    875: ['アイスフェイス', 'ナイスフェイス'],
    876: ['オス', 'メス'],
    877: ['まんぷくもよう', 'はらぺこもよう'],
    916: ['オス', 'メス'],
    978: ['たれたすがた', 'そったすがた', 'のびすがた'],
    999: ['はこフォルム', 'とほフォルム']
  };
  // 978 シャリタツの公式表記に合わせて補正（のびたすがた）
  EXTRA_FORMS[978] = ['たれたすがた', 'そったすがた', 'のびたすがた'];

  var names = [];
  var parent = [];
  var children = {};
  var loaded = false;

  var regionIndex = {}; // dex -> [{form, label}]

  function buildRegionIndex() {
    regionIndex = {};
    REGION_FORMS.forEach(function (group) {
      group.ids.forEach(function (dex) {
        (regionIndex[dex] = regionIndex[dex] || []).push({ form: group.form, label: group.label });
      });
    });
  }

  function genOf(dex) {
    for (var i = 0; i < GEN_RANGES.length; i++) {
      if (dex >= GEN_RANGES[i][0] && dex <= GEN_RANGES[i][1]) return i + 1;
    }
    return 0;
  }

  function load() {
    if (loaded) return Promise.resolve(true);
    return Promise.all([
      fetch('data/pokemon-ja.json').then(function (r) {
        if (!r.ok) throw new Error('name master ' + r.status);
        return r.json();
      }),
      fetch('data/pokeapi/pokemon_species.csv').then(function (r) {
        if (!r.ok) throw new Error('species master ' + r.status);
        return r.text();
      })
    ]).then(function (res) {
      names = res[0];
      var rows = window.CSV.parse(res[1]);
      rows.shift(); // ヘッダー
      parent = new Array(MAX_DEX + 1).fill(0);
      children = {};
      rows.forEach(function (r) {
        var id = parseInt(r[0], 10);
        var from = r[3] ? parseInt(r[3], 10) : 0;
        if (!id || id > MAX_DEX) return;
        parent[id] = from || 0;
      });
      for (var d = 1; d <= MAX_DEX; d++) {
        if (parent[d]) (children[parent[d]] = children[parent[d]] || []).push(d);
      }
      buildRegionIndex();
      loaded = true;
      return true;
    });
  }

  function name(dex) {
    return names[dex - 1] || ('No.' + dex);
  }

  /* 進化段階は進化系統から算出する。
     既存CSVの表記（未進化／中間進化／最終進化）に合わせ、進化先の無い単独種は「最終進化」とする。 */
  function stage(dex) {
    var hasChild = !!(children[dex] && children[dex].length);
    var hasParent = !!parent[dex];
    if (hasChild && hasParent) return '中間進化';
    if (hasChild && !hasParent) return '未進化';
    return '最終進化';
  }

  /* 進化系統の全メンバーを図鑑番号順・階層付きで返す */
  function family(dex) {
    var root = dex;
    var guard = 0;
    while (parent[root] && guard < 12) { root = parent[root]; guard++; }
    var out = [];
    var seen = {};
    function walk(d, depth) {
      if (seen[d] || depth > 6) return;
      seen[d] = true;
      out.push({ dex: d, depth: depth, parent: parent[d] || 0 });
      var kids = (children[d] || []).slice().sort(function (a, b) { return a - b; });
      kids.forEach(function (k) { walk(k, depth + 1); });
    }
    walk(root, 0);
    return out;
  }

  /* 登録単位となるフォルム候補（通常 + リージョン + 代表的な別フォルム） */
  function forms(dex) {
    var list = [{ form: '通常', label: '通常' }];
    (regionIndex[dex] || []).forEach(function (f) { list.push(f); });
    (EXTRA_FORMS[dex] || []).forEach(function (f) { list.push({ form: f, label: f }); });
    return list;
  }

  function hiraToKata(s) {
    return s.replace(/[\u3041-\u3096]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 0x60);
    });
  }

  function normalize(s) {
    return String(s == null ? '' : s)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u3041-\u3096]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0x60); })
      .replace(/[\s\u3000・\-_.]/g, '');
  }

  /* 名前（カタカナ／ひらがな／部分一致）と図鑑番号で検索する */
  function search(query, limit) {
    var q = normalize(query);
    if (!q) return [];
    // 図鑑番号検索は「数字だけ」（先頭の No. は可）のときに限る。
    // 名前に数字を含む「ポリゴン2」などで 2 番（フシギソウ）が先頭に来るのを防ぐ。
    var numQ = q.replace(/^(no|#|＃)/, '');
    var digits = /^[0-9]+$/.test(numQ) ? numQ : '';
    var byName = [];
    var byNumber = [];
    for (var d = 1; d <= MAX_DEX; d++) {
      var nm = normalize(name(d));
      if (nm === q) byName.unshift({ dex: d, exact: 2 });
      else if (nm.indexOf(q) === 0) byName.push({ dex: d, exact: 1 });
      else if (nm.indexOf(q) > 0) byName.push({ dex: d, exact: 0 });
    }
    if (digits) {
      var dd = String(parseInt(digits, 10));
      for (var e = 1; e <= MAX_DEX; e++) {
        var es = String(e);
        if (es === dd) byNumber.push({ dex: e, exact: 3 });
        else if (es.indexOf(dd) === 0) byNumber.push({ dex: e, exact: 1 });
      }
    }
    var all = byNumber.concat(byName);
    all.sort(function (a, b) {
      if (a.exact !== b.exact) return b.exact - a.exact;
      return a.dex - b.dex;
    });
    var seen = {};
    var out = [];
    for (var i = 0; i < all.length && out.length < (limit || 40); i++) {
      if (seen[all[i].dex]) continue;
      seen[all[i].dex] = true;
      out.push(all[i].dex);
    }
    return out;
  }

  /* 検索結果に進化系統を含める。
     - 名前の完全一致・前方一致した種のすぐ後ろに、同じ系統の全メンバーを系統順（根から）で並べる
     - 順番: 完全一致＋その系統 → 前方一致＋その系統 → 部分一致（系統は展開しない）
     - 図鑑番号検索（数字のみ）は従来どおり。系統は展開しない
     返り値: [{ dex, kind, rel, depth, offLine, anchor, parent }]
       kind  : 'number' | 'exact' | 'prefix' | 'partial' | 'family'
       rel   : family のときのみ 'pre'（進化前）| 'same'（同じ段階）| 'post'（進化後）
       depth : 系統内の段階（根=0）。階層表示に使う
       offLine: 一致した種の直系（祖先・子孫）ではない別の分岐なら true */
  function searchWithFamily(query, limit) {
    var max = limit || 60;
    var q = normalize(query);
    if (!q) return [];
    var hits = search(query, MAX_DEX);
    var out = [];
    var seen = {};

    function kindOf(d) {
      var nm = normalize(name(d));
      if (nm === q) return 'exact';
      if (nm.indexOf(q) === 0) return 'prefix';
      if (nm.indexOf(q) > 0) return 'partial';
      return 'number';
    }

    function ancestors(d) {
      var a = {};
      var g = 0;
      while (parent[d] && g < 12) { d = parent[d]; a[d] = true; g++; }
      return a;
    }

    function push(row) {
      if (seen[row.dex] || out.length >= max) return;
      seen[row.dex] = true;
      out.push(row);
    }

    function pushWithFamily(d, kind) {
      if (seen[d]) return;
      var fam = family(d);
      var self = null;
      fam.forEach(function (m) { if (m.dex === d) self = m; });
      push({ dex: d, kind: kind, rel: '', depth: self ? self.depth : 0, offLine: false, anchor: 0, parent: parent[d] || 0 });
      if (fam.length < 2) return;
      var anc = ancestors(d);
      fam.forEach(function (m) {
        if (m.dex === d) return;
        var desc = !!ancestors(m.dex)[d];
        var rel = m.depth < self.depth ? 'pre' : m.depth > self.depth ? 'post' : 'same';
        push({
          dex: m.dex, kind: 'family', rel: rel, depth: m.depth,
          offLine: !(anc[m.dex] || desc), anchor: d, parent: m.parent
        });
      });
    }

    var kinds = hits.map(function (d) { return { dex: d, kind: kindOf(d) }; });
    // 図鑑番号検索は従来の並び（search の順）をそのまま使う
    if (kinds.length && kinds[0].kind === 'number') {
      kinds.forEach(function (k) { push({ dex: k.dex, kind: k.kind, rel: '', depth: 0, offLine: false, anchor: 0, parent: parent[k.dex] || 0 }); });
      return out;
    }
    ['exact', 'prefix'].forEach(function (want) {
      kinds.forEach(function (k) { if (k.kind === want) pushWithFamily(k.dex, k.kind); });
    });
    kinds.forEach(function (k) {
      if (k.kind !== 'exact' && k.kind !== 'prefix') push({ dex: k.dex, kind: k.kind, rel: '', depth: 0, offLine: false, anchor: 0, parent: parent[k.dex] || 0 });
    });
    return out;
  }

  return {
    MAX_DEX: MAX_DEX,
    GEN_RANGES: GEN_RANGES,
    load: load,
    isLoaded: function () { return loaded; },
    name: name,
    gen: genOf,
    stage: stage,
    family: family,
    forms: forms,
    normalize: normalize,
    hiraToKata: hiraToKata,
    search: search,
    searchWithFamily: searchWithFamily
  };
})();
