/*
 * Stub de https://connect.facebook.net/en_US/fbevents.js para el E2E local, SOLO
 * si no hay red para descargar el real. Procesa la cola de fbq igual que el
 * píxel (init / trackSingle / track), guarda cada llamada en window.__e2eFbq y
 * manda el evento a https://www.facebook.com/tr/ como GET (que Playwright
 * intercepta y anota: nunca sale a Meta).
 *
 * OJO: a diferencia del píxel real, este stub mezcla los datos de cada
 * fbq('init', id, userData) repetido. Con el stub, las comprobaciones de ud[…]
 * no prueban cómo se comporta el fbevents.js real.
 */
(function () {
  var f = window.fbq;
  if (!f) return;
  var users = {};
  var calls = (window.__e2eFbq = window.__e2eFbq || []);

  function send(id, ev, data, opts) {
    var p = new URLSearchParams();
    p.set('id', id);
    p.set('ev', ev);
    p.set('dl', location.href);
    p.set('ts', String(Date.now()));
    if (opts && opts.eventID) p.set('eid', opts.eventID);
    var ud = users[id] || {};
    Object.keys(ud).forEach(function (k) { p.set('ud[' + k + ']', ud[k]); });
    Object.keys(data || {}).forEach(function (k) { p.set('cd[' + k + ']', String(data[k])); });
    var m = document.cookie.match(/(?:^|; )_fbp=([^;]+)/);
    if (m) p.set('fbp', m[1]);
    new Image().src = 'https://www.facebook.com/tr/?' + p.toString();
  }

  function call() {
    var a = Array.prototype.slice.call(arguments);
    try { calls.push(JSON.parse(JSON.stringify(a))); } catch (e) { calls.push(String(a[0])); }
    var m = a[0];
    if (m === 'init') {
      var cur = users[a[1]] || {};
      var ud = a[2] || {};
      Object.keys(ud).forEach(function (k) { cur[k] = ud[k]; });
      users[a[1]] = cur;
    } else if (m === 'trackSingle') {
      send(a[1], a[2], a[3], a[4]);
    } else if (m === 'track') {
      Object.keys(users).forEach(function (id) { send(id, a[1], a[2], a[3]); });
    }
  }

  f.callMethod = call;
  var q = f.queue || [];
  f.queue = [];
  q.forEach(function (args) { call.apply(null, Array.prototype.slice.call(args)); });
  window.__e2eFbqStub = true;
})();
