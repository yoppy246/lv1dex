/* 汎用CSVユーティリティ（RFC4180準拠の最小実装）
   - ダブルクォートで囲まれたフィールド、"" によるエスケープ、CRLF/LF混在に対応する。 */
window.CSV = (function () {
  'use strict';

  function parse(text) {
    var src = String(text == null ? '' : text);
    // Excel由来のUTF-8 BOMを除去する
    if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;

    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\r') {
        /* CRLF の CR は無視する */
      } else {
        field += ch;
      }
    }
    if (field !== '' || row.length) {
      row.push(field);
      rows.push(row);
    }
    // 完全な空行は除外する
    return rows.filter(function (r) {
      return r.length > 1 || (r.length === 1 && r[0] !== '');
    });
  }

  function needsQuote(value) {
    return /[",\n\r]/.test(value) || /^\s|\s$/.test(value);
  }

  function stringify(rows) {
    return rows.map(function (r) {
      return r.map(function (cell) {
        var v = cell == null ? '' : String(cell);
        return needsQuote(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n') + '\r\n';
  }

  return { parse: parse, stringify: stringify };
})();

