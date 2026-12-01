// node tests/master.test.js — マスター・検索・CSVの単体確認（ブラウザ不要）
const fs = require('fs'), path = require('path'), assert = require('assert');
process.chdir(path.join(__dirname, '..'));
global.window = global;
global.fetch = async p => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')), text: async () => fs.readFileSync(p, 'utf8') });
eval(fs.readFileSync('js/csv.js', 'utf8'));
eval(fs.readFileSync('js/master.js', 'utf8'));
(async () => {
  await Master.load();
  const top = q => Master.search(q, 5)[0];
  assert.strictEqual(top('ピカチュウ'), 25);
  assert.strictEqual(top('ぴかちゅう'), 25);
  assert.strictEqual(top('ｶﾞﾙｰﾗ'), 115);
  assert.strictEqual(top('25'), 25);
  assert.strictEqual(top('025'), 25);
  assert.strictEqual(top('No.25'), 25);
  assert.strictEqual(top('#25'), 25);
  assert.strictEqual(top('ポリゴン2'), 233);   // 名前中の数字で図鑑番号検索しない
  assert.strictEqual(top('ぽりごん２'), 233);
  assert.deepStrictEqual(Master.search('ニドラン', 5), [29, 32]);
  assert.strictEqual(Master.family(133).length, 9);
  assert.strictEqual([...Array(1025).keys()].filter(i => Master.gen(i + 1) === 1).length, 151);
  assert.strictEqual(Master.stage(172), '未進化');
  assert.strictEqual(Master.stage(25), '中間進化');
  assert.strictEqual(Master.stage(128), '最終進化');
  assert.deepStrictEqual(Master.forms(52).map(f => f.form), ['通常', 'アローラ', 'ガラル']);
  assert.deepStrictEqual(CSV.parse('\ufeffa,"b,""c"""\r\n\r\n"x\ny",z'), [['a', 'b,"c"'], ['x\ny', 'z']]);
  const rows = CSV.parse(fs.readFileSync('tests/fixtures/sample-import.csv', 'utf8'));
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(CSV.parse(CSV.stringify(rows)), rows);

  // ---- 進化系統つき検索（v1.3.0）
  const fam = q => Master.searchWithFamily(q, 60);
  const names = rows => rows.map(r => Master.name(r.dex));
  let r = fam('リザードン');
  assert.strictEqual(r.length, 3);
  assert.deepStrictEqual(names(r), ['リザードン', 'ヒトカゲ', 'リザード']);
  assert.deepStrictEqual(r.map(x => x.rel), ['', 'pre', 'pre']);
  r = fam('イーブイ');
  assert.strictEqual(r.length, 9);
  assert.strictEqual(r[0].dex, 133);
  assert.ok(r.slice(1).every(x => x.kind === 'family' && x.rel === 'post' && x.depth === 1));
  r = fam('シャワーズ');                         // 分岐: 兄弟は「同じ段階」、イーブイは「進化前」
  assert.strictEqual(r.length, 9);
  assert.strictEqual(r.find(x => x.dex === 133).rel, 'pre');
  assert.ok(r.filter(x => x.dex !== 134 && x.dex !== 133).every(x => x.rel === 'same' && x.offLine));
  r = fam('ピカチュウ');
  assert.deepStrictEqual(names(r), ['ピカチュウ', 'ピチュー', 'ライチュウ']);
  assert.deepStrictEqual(r.map(x => x.rel), ['', 'pre', 'post']);
  r = fam('ポリゴン2');
  assert.strictEqual(r[0].dex, 233);
  assert.ok(!r.some(x => x.dex === 2));             // 2番（フシギソウ）と混ざらない
  assert.deepStrictEqual(names(r), ['ポリゴン２', 'ポリゴン', 'ポリゴンＺ']);
  r = fam('ぴか');                                   // 前方一致＋系統 → 部分一致の順
  assert.deepStrictEqual(names(r), ['ピカチュウ', 'ピチュー', 'ライチュウ', 'ズピカ']);
  r = fam('ﾘｻﾞｰﾄﾞﾝ');                                // 半角カナも従来どおり
  assert.strictEqual(r.length, 3);
  r = fam('25');                                     // 図鑑番号検索は系統を展開しない
  assert.ok(r.every(x => x.kind === 'number'));
  assert.deepStrictEqual(r.map(x => x.dex), Master.search('25', 60));
  r = fam('ゴン');                                   // 部分一致は系統を展開しない
  assert.ok(r.filter(x => x.kind === 'partial').length > 0);
  assert.ok(r.every((x, i) => x.kind !== 'partial' || r.slice(i).every(y => y.kind === 'partial')));
  const all = fam('ケムッソ');                       // 重複なし
  assert.strictEqual(new Set(all.map(x => x.dex)).size, all.length);
  console.log('OK: master/search/csv/family');
})().catch(e => { console.error(e); process.exit(1); });
