/* StudyDesk · Orbit theme: keeps the app in dark mode and draws a slow star field behind it. */
(function () {
  var root = document.documentElement;
  var force = function () { if (root.getAttribute('data-theme') !== 'dark') root.setAttribute('data-theme', 'dark'); };
  force();
  var themeWatch = new MutationObserver(force);
  themeWatch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function start() {
    var cv = document.createElement('canvas');
    cv.id = 'sd-sky';
    cv.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(cv, document.body.firstChild);
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    var W = 0, H = 0, stars = [], meteor = null, nextMeteor = 0, last = 0, raf = 0;

    function rand(seed) { return function () { seed = seed * 16807 % 2147483647; return seed / 2147483647; }; }

    function size() {
      var dpr = Math.min(1.5, window.devicePixelRatio || 1);
      W = window.innerWidth; H = window.innerHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var r = rand(20261207);
      var n = Math.min(520, Math.round(W * H / 2800));
      stars = [];
      for (var i = 0; i < n; i++) {
        stars.push({ x: r() * W, y: r() * H, r: r() * 1.25 + 0.2, p: r() * 6.283, s: r() * 0.8 + 0.3, c: r() < 0.12 ? '#bfefff' : (r() < 0.06 ? '#ffd2c8' : '#ffffff') });
      }
      paint(performance.now());
    }

    // The reader has a full-screen layout (.h-screen): stars stay still there, so long reading costs nothing.
    function calm() { return still || document.hidden || !!document.querySelector('#root .h-screen'); }

    function paint(t) {
      ctx.clearRect(0, 0, W, H);
      var moving = !calm();
      for (var i = 0; i < stars.length; i++) {
        var s = stars[i];
        ctx.globalAlpha = moving ? 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(s.p + t * 0.001 * s.s)) : 0.5;
        ctx.fillStyle = s.c;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
      }
      if (meteor) {
        var k = (t - meteor.t0) / meteor.d;
        if (k >= 1) meteor = null;
        else {
          var x = meteor.x + meteor.dx * k, y = meteor.y + meteor.dy * k;
          var g = ctx.createLinearGradient(x, y, x - meteor.dx * 0.18, y - meteor.dy * 0.18);
          g.addColorStop(0, 'rgba(210,245,255,.9)'); g.addColorStop(1, 'rgba(62,224,255,0)');
          ctx.globalAlpha = Math.sin(k * Math.PI);
          ctx.strokeStyle = g; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - meteor.dx * 0.18, y - meteor.dy * 0.18); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    function loop(t) {
      raf = 0;
      if (calm()) { paint(t); return; }
      if (t - last > 33) {
        last = t;
        if (!meteor && t > nextMeteor) {
          if (nextMeteor) meteor = { x: W * (0.35 + Math.random() * 0.6), y: H * Math.random() * 0.35, dx: -(220 + Math.random() * 180), dy: 120 + Math.random() * 90, t0: t, d: 900 };
          nextMeteor = t + 18000 + Math.random() * 24000;
        }
        paint(t);
      }
      raf = requestAnimationFrame(loop);
    }
    function wake() { if (!raf && !calm()) raf = requestAnimationFrame(loop); }

    var resizeWatch = new ResizeObserver(size);
    resizeWatch.observe(root);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('hashchange', function () { setTimeout(function () { paint(performance.now()); wake(); }, 60); });
    size();
    wake();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
