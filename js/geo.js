'use strict';
/* Outils géométriques partagés entre les carnets et les plans */
const Geo = {
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
  len(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += Geo.dist(pts[i - 1], pts[i]); return l; },
  lerp(a, b, t) {
    const r = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (a.length > 2 || b.length > 2) r.push((a[2] ?? 0.5) + ((b[2] ?? 0.5) - (a[2] ?? 0.5)) * t);
    return r;
  },
  segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  },
  polyDist(p, pts) {
    if (pts.length === 1) return Geo.dist(p, pts[0]);
    let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, Geo.segDist(p, pts[i - 1], pts[i]));
    return d;
  },
  _bb: new WeakMap(),
  bbox(pts) { // mis en cache par tableau de points
    let b = Geo._bb.get(pts); if (b) return b;
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pts) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
    Geo._bb.set(pts, b); return b;
  },
  near(pts, c, r) { const b = Geo.bbox(pts); return c[0] > b[0] - r && c[0] < b[2] + r && c[1] > b[1] - r && c[1] < b[3] + r; },
  inPoly(p, poly) {
    let ins = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  },
  /* Gomme « pixel » : retire d'une polyligne la partie couverte par le cercle (c, r).
     Retourne null si rien n'est touché, sinon la liste des morceaux restants. */
  cut(pts, c, r) {
    const inside = (p) => Geo.dist(p, c) < r;
    if (pts.length === 1) return inside(pts[0]) ? [] : null;
    const out = []; let touched = inside(pts[0]), run = touched ? null : [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c[0], fy = a[1] - c[1];
      const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
      let s = 2, e = -1;
      if (A < 1e-9) { if (C < 0) { s = 0; e = 1; } }
      else { const D = B * B - 4 * A * C; if (D > 0) { const q = Math.sqrt(D); s = Math.max(0, (-B - q) / (2 * A)); e = Math.min(1, (-B + q) / (2 * A)); } }
      if (s >= e) { if (run) run.push(b); else run = [a, b]; continue; }
      touched = true;
      if (run) { if (s > 0) run.push(Geo.lerp(a, b, s)); out.push(run); }
      run = e < 1 ? [Geo.lerp(a, b, e), b] : null;
    }
    if (!touched) return null;
    if (run) out.push(run);
    return out.filter((p) => p.length > 1 && Geo.len(p) > 0.5);
  },
  // Accroche l'angle d'un segment à 0/45/90° s'il en est proche
  snapAngle(a, b, tol = 6) {
    const L = Geo.dist(a, b), ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
    const t = Math.round(ang / 45) * 45;
    if (Math.abs(ang - t) > tol) return b;
    return [a[0] + Math.cos(t * Math.PI / 180) * L, a[1] + Math.sin(t * Math.PI / 180) * L];
  },
  /* Tap à deux doigts (tap rapide, sans glisser) → callback */
  twoFingerTap(el, cb) {
    let start = null, t0 = 0, ok = false;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) { ok = true; t0 = performance.now(); start = [...e.touches].map((t) => [t.clientX, t.clientY]); }
      else if (e.touches.length > 2) ok = false;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (ok && start && [...e.touches].some((t, i) => start[i] && Math.hypot(t.clientX - start[i][0], t.clientY - start[i][1]) > 14)) ok = false;
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (ok && e.touches.length === 0) { ok = false; if (performance.now() - t0 < 350) cb(); }
    }, { passive: true });
  },
};

let toastT = 0;
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast glass'; document.body.append(t); }
  t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1100);
}
