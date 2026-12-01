/* ソースコード一式をZIPで書き出す（外部ライブラリ不要・無圧縮STORE形式）
   - 同じオリジンから各ファイルを取得してZIPを組み立てる
   - 個人の所持データ（IndexedDB）はZIPに含めない
   - ファイル名はUTF-8フラグ付きで格納（Windows/macOSの標準解凍に対応） */
window.SourceZip = (function () {
  'use strict';

  var ROOT = 'lv1dex-source/';

  /* 配布するファイル一覧（ファイルを追加したらここにも追記する） */
  var FILES = [
    'README.md',
    'index.html',
    'manifest.webmanifest',
    'sw.js',
    'css/app.css',
    'js/csv.js',
    'js/master.js',
    'js/store.js',
    'js/zip.js',
    'js/app.js',
    'icons/icon.svg',
    'icons/icon-maskable.svg',
    'data/pokemon-ja.json',
    'data/pokeapi/pokemon_species.csv',
    'data/pokeapi/pokemon_forms.csv',
    'data/pokeapi/pokemon_form_names.csv',
    'data/pokeapi/pokemon.csv',
    'data/pokeapi/generations.csv',
    'tests/fixtures/sample-import.csv',
    'tests/master.test.js'
  ];

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function dosTime(d) {
    return ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff;
  }
  function dosDate(d) {
    return (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  }

  function build(entries) {
    var enc = new TextEncoder();
    var now = new Date();
    var time = dosTime(now);
    var date = dosDate(now);
    var parts = [];
    var central = [];
    var offset = 0;

    entries.forEach(function (f) {
      var name = enc.encode(ROOT + f.path);
      var data = f.data;
      var crc = crc32(data);

      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);      // UTF-8 ファイル名
      lh.setUint16(8, 0, true);           // 無圧縮
      lh.setUint16(10, time, true);
      lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);

      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true);
      ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true);
      ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);

      offset += 30 + name.length + data.length;
    });

    var cdSize = central.reduce(function (s, p) { return s + p.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);

    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }

  /* 全ファイルを取得してZIPを返す。取得できないファイルがあれば失敗させる（欠けたZIPを作らない） */
  function create() {
    return Promise.all(FILES.map(function (path) {
      return fetch(path, { cache: 'no-cache' }).then(function (res) {
        if (!res.ok) throw new Error(path + ' を取得できませんでした（' + res.status + '）');
        return res.arrayBuffer();
      }).then(function (buf) {
        return { path: path, data: new Uint8Array(buf) };
      });
    })).then(function (entries) {
      return { blob: build(entries), count: entries.length };
    });
  }

  return { create: create, FILES: FILES, crc32: crc32 };
})();

