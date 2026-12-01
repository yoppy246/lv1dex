/* Service Worker: 初回読み込み後はオフラインで動作させる
   - アプリシェルとマスターデータを precache
   - 画面遷移は network-first（更新を拾いやすい）、静的資産は stale-while-revalidate
   - キャッシュ名はバージョン管理し、更新時に古いキャッシュを破棄する */
var CACHE = 'lv1dex-v1.3.0';
var SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/csv.js',
  'js/master.js',
  'js/store.js',
  'js/zip.js',
  'js/app.js',
  'README.md',
  'manifest.webmanifest',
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

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(SHELL).catch(function () { /* 一部欠けても致命的にしない */ });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put('index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('index.html').then(function (hit) {
          return hit || caches.match('./');
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (hit) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    })
  );
});
