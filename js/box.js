'use strict';
/* 3D : chaque face est dessinée sur sa feuille, les faces sont reliées par leurs côtés,
   puis l'app génère les encoches (assemblage à doigts) et exporte un SVG par face. Unité = mm. */
const BSNAP = 5;
const LINK_COLORS = ['#007aff', '#ff9500', '#34c759', '#af52de', '#ff2d55', '#30b0c7', '#ffcc00', '#a2845e'];
const BX = {
  p: null, mode: 'faces', fi: 0, tool: 'select', z: 2, ox: 0, oy: 0, tmp: null, hover: null,
  selV: -1, selE: -1, selH: -1, pick: null, selLink: -1, joints: true, undo: [], redo: [], ptrs: new Map(), gest: null, saveT: 0,
  rot: { yaw: -0.7, pitch: 0.55, zoom: 1 },
};
const bc = $('#box-canvas'), bx = bc.getContext('2d'), bstage = $('#box-stage');

/* ---------- Géométrie ---------- */
const area = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const edgeOf = (f, i) => [f.pts[i], f.pts[(i + 1) % f.pts.length]];
const edgeLen = (f, i) => Geo.dist(...edgeOf(f, i));
const faceById = (proj, id) => proj.faces.find((f) => f.id === id);
const linkIdx = (proj, fid, e) => proj.links.findIndex((l) => (l.a.f === fid && l.a.e === e) || (l.b.f === fid && l.b.e === e));
function bboxPts(pts) {
  if (!pts.length) return [0, 0, 60, 40];
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])];
  return b;
}
function lineX(p, d, q, e) {
  const den = d[0] * e[1] - d[1] * e[0]; if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den; return [p[0] + d[0] * t, p[1] + d[1] * t];
}
/* Découpes intérieures : { t:'rect', a, b } | { t:'circle', c, r } | { t:'poly', pts } */
const CIRC_N = 64;
function holePts(h) {
  if (h.t === 'rect') { const x0 = Math.min(h.a[0], h.b[0]), x1 = Math.max(h.a[0], h.b[0]), y0 = Math.min(h.a[1], h.b[1]), y1 = Math.max(h.a[1], h.b[1]); return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }
  if (h.t === 'circle') return Array.from({ length: CIRC_N }, (_, i) => [h.c[0] + h.r * Math.cos(i / CIRC_N * 2 * Math.PI), h.c[1] + h.r * Math.sin(i / CIRC_N * 2 * Math.PI)]);
  return area(h.pts) < 0 ? h.pts.slice().reverse() : h.pts;
}
function holeHandles(h) {
  if (h.t === 'rect') return [h.a, h.b, [h.a[0], h.b[1]], [h.b[0], h.a[1]]];
  if (h.t === 'circle') return [[h.c[0] + h.r, h.c[1]]];
  return h.pts;
}
function setHoleHandle(h, i, p, raw) {
  if (h.t === 'rect') { if (i === 0) h.a = p; else if (i === 1) h.b = p; else if (i === 2) { h.a = [p[0], h.a[1]]; h.b = [h.b[0], p[1]]; } else { h.b = [p[0], h.b[1]]; h.a = [h.a[0], p[1]]; } }
  else if (h.t === 'circle') h.r = Math.max(0.5, Math.round(Geo.dist(raw, h.c) * 2) / 2);
  else h.pts[i] = p;
}
function moveHole(h, dx, dy) {
  for (const k of ['a', 'b', 'c']) if (h[k]) h[k] = [h[k][0] + dx, h[k][1] + dy];
  if (h.pts) h.pts = h.pts.map((q) => [q[0] + dx, q[1] + dy]);
}
/* Décalage d'un contour (aire > 0) : dd > 0 vers l'extérieur. Sert à compenser le kerf du laser. */
function offsetPoly(pts, dd) {
  if (!dd || pts.length < 3) return pts;
  const lines = [];
  for (let i = 0; i < pts.length; i++) {
    const P = pts[i], Q = pts[(i + 1) % pts.length], L = Geo.dist(P, Q); if (L < 1e-9) continue;
    const d = [(Q[0] - P[0]) / L, (Q[1] - P[1]) / L];
    lines.push({ p: [P[0] + d[1] * dd, P[1] - d[0] * dd], d });
  }
  return lines.map((cur, i) => { const prev = lines[(i - 1 + lines.length) % lines.length]; return lineX(prev.p, prev.d, cur.p, cur.d) || cur.p; });
}
// Contours réellement découpés (encoches + découpes + kerf)
function cutShapes(f, proj) {
  const k = (proj.kerf || 0) / 2, base = proj.thickness > 0 ? jointPoly(f, proj) : (area(f.pts) < 0 ? f.pts.slice().reverse() : f.pts);
  return {
    outer: offsetPoly(base, k),
    holes: (f.holes || []).map((h) => (h.t === 'circle' ? { c: h.c, r: Math.max(0.05, h.r - k) } : { pts: offsetPoly(holePts(h), -k) })),
  };
}
const fmtMm = (v) => (Math.round(v * 10) / 10).toLocaleString('fr-FR') + ' mm';

// Nombre de doigts (impair) partagé par les deux côtés d'un lien
function fingerCount(L, proj) {
  const fw = proj.finger > 0 ? proj.finger : proj.thickness * 3;
  let n = Math.max(1, Math.round(L / Math.max(fw, 0.5)));
  if (n % 2 === 0) n -= 1;
  return Math.max(1, n);
}

/* Contour découpé d'une face : sur chaque côté relié, alternance doigts / encoches de profondeur = épaisseur.
   Le côté « a » du lien a des doigts aux extrémités, le côté « b » des encoches (complémentaires). */
function jointPoly(face, proj) {
  const T = proj.thickness, m = face.pts.length, edges = [];
  if (m < 3) return face.pts.slice();
  for (let i = 0; i < m; i++) {
    const [P, Q] = edgeOf(face, i), L = Geo.dist(P, Q); if (L < 1e-6) continue;
    const d = [(Q[0] - P[0]) / L, (Q[1] - P[1]) / L], nr = [-d[1], d[0]]; // nr : normale intérieure (faces orientées aire > 0)
    let depths = [0], n = 1;
    const li = T > 0 ? linkIdx(proj, face.id, i) : -1;
    if (li >= 0) {
      const l = proj.links[li], isA = l.a.f === face.id && l.a.e === i, o = isA ? l.b : l.a, of = faceById(proj, o.f);
      n = fingerCount(Math.min(L, of && of.pts.length > o.e ? edgeLen(of, o.e) : L), proj);
      depths = Array.from({ length: n }, (_, k) => (isA ? (k % 2 ? T : 0) : (k % 2 ? 0 : T)));
    }
    const s = L / n, at = (t, dp) => [P[0] + d[0] * t + nr[0] * dp, P[1] + d[1] * t + nr[1] * dp];
    const pts = [at(0, depths[0])];
    for (let k = 1; k < n; k++) if (depths[k] !== depths[k - 1]) pts.push(at(k * s, depths[k - 1]), at(k * s, depths[k]));
    pts.push(at(L, depths[n - 1]));
    edges.push({ pts, d });
  }
  for (let i = 0; i < edges.length; i++) { // coins : intersection des côtés décalés
    const e1 = edges[i], e2 = edges[(i + 1) % edges.length], a = e1.pts[e1.pts.length - 1], b = e2.pts[0];
    if (Geo.dist(a, b) < 1e-9) continue;
    const X = lineX(a, e1.d, b, e2.d);
    if (X) { e1.pts[e1.pts.length - 1] = X; e2.pts[0] = X; }
  }
  const out = [];
  for (const e of edges) for (const p of e.pts) { const l = out[out.length - 1]; if (!l || Geo.dist(l, p) > 1e-6) out.push(p); }
  if (out.length > 1 && Geo.dist(out[0], out[out.length - 1]) < 1e-6) out.pop();
  return out;
}

/* ---------- Placement 3D (pliage à 90° le long des côtés reliés) ---------- */
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], len: (a) => Math.hypot(a[0], a[1], a[2]),
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
};
const map3 = (F, q) => v3.add(F.O, v3.add(v3.mul(F.U, q[0]), v3.mul(F.V, q[1])));
function place3D(proj) {
  const fr = {}, faces = proj.faces.filter((f) => f.pts.length >= 3);
  let offX = 0;
  for (const root of faces) {
    if (fr[root.id]) continue;
    fr[root.id] = { O: [0, 0, 0], U: [1, 0, 0], V: [0, 0, -1] }; // face posée à plat, normale vers le haut
    const comp = [root.id], q = [root.id];
    while (q.length) {
      const aid = q.shift(), A = fr[aid], fa = faceById(proj, aid);
      for (const l of proj.links) {
        let me, ot;
        if (l.a.f === aid) { me = l.a; ot = l.b; } else if (l.b.f === aid) { me = l.b; ot = l.a; } else continue;
        const fb = faceById(proj, ot.f);
        if (fr[ot.f] || !fb || fb.pts.length < 3 || me.e >= fa.pts.length || ot.e >= fb.pts.length) continue;
        const [P1, P2] = edgeOf(fa, me.e), A1 = map3(A, P1), A2 = map3(A, P2), L = v3.len(v3.sub(A1, A2)); if (L < 1e-9) continue;
        const E3 = v3.mul(v3.sub(A1, A2), 1 / L), NA = v3.cross(A.U, A.V), M3 = l.flip ? v3.mul(NA, -1) : NA;
        const [Q1, Q2] = edgeOf(fb, ot.e), Lb = Geo.dist(Q1, Q2); if (Lb < 1e-9) continue;
        const eb = [(Q2[0] - Q1[0]) / Lb, (Q2[1] - Q1[1]) / Lb], mb = [-eb[1], eb[0]];
        const U = v3.add(v3.mul(E3, eb[0]), v3.mul(M3, mb[0])), V = v3.add(v3.mul(E3, eb[1]), v3.mul(M3, mb[1]));
        fr[ot.f] = { O: v3.sub(A2, v3.add(v3.mul(U, Q1[0]), v3.mul(V, Q1[1]))), U, V };
        comp.push(ot.f); q.push(ot.f);
      }
    }
    // décale chaque groupe de faces non reliées pour qu'ils ne se chevauchent pas
    let x0 = Infinity, x1 = -Infinity;
    for (const id of comp) for (const p of faceById(proj, id).pts) { const P = map3(fr[id], p); x0 = Math.min(x0, P[0]); x1 = Math.max(x1, P[0]); }
    for (const id of comp) fr[id].O = v3.add(fr[id].O, [offX - x0, 0, 0]);
    offX += x1 - x0 + 30;
  }
  return fr;
}

/* ---------- Disposition à plat (assemblage, miniatures, SVG groupé) ---------- */
function layoutFaces(faces, polyOf = (f) => f.pts) {
  const bbs = faces.map((f) => bboxPts(polyOf(f))), tot = bbs.reduce((s, b) => s + (b[2] - b[0]) * (b[3] - b[1]), 0);
  const gap = Math.max(25, Math.sqrt(tot) * 0.16), maxW = Math.max(Math.sqrt(tot) * 1.7, ...bbs.map((b) => b[2] - b[0]));
  let x = 0, y = 0, rowH = 0; const pos = {};
  faces.forEach((f, i) => {
    const [x0, y0, x1, y1] = bbs[i], w = x1 - x0, h = y1 - y0;
    if (x > 0 && x + w > maxW) { x = 0; y += rowH + gap; rowH = 0; }
    pos[f.id] = [x - x0, y - y0]; x += w + gap; rowH = Math.max(rowH, h);
  });
  return pos;
}

/* ---------- Rendu ---------- */
const faceHue = (i) => (210 + i * 67) % 360;
function bview() {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = bstage.clientWidth, h = bstage.clientHeight;
  if (bc.width !== Math.round(w * dpr) || bc.height !== Math.round(h * dpr)) { bc.width = Math.round(w * dpr); bc.height = Math.round(h * dpr); }
  return { dpr, w, h };
}
function bgrid(z, w, h, col) {
  const x0 = -BX.ox / z, y0 = -BX.oy / z, x1 = (w - BX.ox) / z, y1 = (h - BX.oy) / z;
  for (const [step, a] of [[BSNAP, .1], [50, .28]]) {
    if (step * z < 6) continue;
    bx.strokeStyle = col.dim; bx.globalAlpha = a; bx.lineWidth = 1 / z; bx.beginPath();
    for (let x = Math.floor(x0 / step) * step; x < x1; x += step) { bx.moveTo(x, y0); bx.lineTo(x, y1); }
    for (let y = Math.floor(y0 / step) * step; y < y1; y += step) { bx.moveTo(x0, y); bx.lineTo(x1, y); }
    bx.stroke();
  }
  bx.globalAlpha = 1;
}
const pathPoly = (c, pts, off = [0, 0]) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0] + off[0], p[1] + off[1]) : c.moveTo(p[0] + off[0], p[1] + off[1]))); c.closePath(); };
function edgeLabel(c, P, Q, txt, z, color, off = [0, 0]) {
  const L = Geo.dist(P, Q); if (L < 1e-6) return;
  const nx = (Q[1] - P[1]) / L, ny = -(Q[0] - P[0]) / L; // normale extérieure
  let ang = Math.atan2(Q[1] - P[1], Q[0] - P[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI; // texte toujours lisible
  c.save(); c.translate((P[0] + Q[0]) / 2 + nx * 11 / z + off[0], (P[1] + Q[1]) / 2 + ny * 11 / z + off[1]); c.rotate(ang);
  c.font = `${11 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color;
  c.fillText(txt, 0, 0); c.restore();
}
const linkColor = (i) => LINK_COLORS[i % LINK_COLORS.length];
const linkBad = (proj, l) => { const fa = faceById(proj, l.a.f), fb = faceById(proj, l.b.f); return !fa || !fb || Math.abs(edgeLen(fa, l.a.e) - edgeLen(fb, l.b.e)) > 0.5; };

// Dessine une face (contour, encoches, côtés reliés) à la position off
function drawFace2D(c, f, proj, z, col, off, opts = {}) {
  if (f.pts.length < 3) return;
  const hasLinks = proj.links.some((l) => l.a.f === f.id || l.b.f === f.id);
  pathPoly(c, f.pts, off); c.fillStyle = `hsla(${faceHue(proj.faces.indexOf(f))} 70% 55% / .12)`; c.fill();
  if (BX.joints && hasLinks && proj.thickness > 0) {
    c.setLineDash([4 / z, 4 / z]); c.strokeStyle = col.dim; c.lineWidth = 1 / z; pathPoly(c, f.pts, off); c.stroke(); c.setLineDash([]);
    c.strokeStyle = col.ink; c.lineWidth = 1.6 / z; pathPoly(c, jointPoly(f, proj), off); c.stroke();
  } else { c.strokeStyle = col.ink; c.lineWidth = 2 / z; pathPoly(c, f.pts, off); c.stroke(); }
  f.pts.forEach((_, i) => {
    const [P, Q] = edgeOf(f, i), li = linkIdx(proj, f.id, i);
    const picked = opts.pick && opts.pick.f === f.id && opts.pick.e === i;
    if (li >= 0 || picked || opts.selE === i) {
      const bad = li >= 0 && linkBad(proj, proj.links[li]);
      c.strokeStyle = picked || opts.selE === i ? col.acc : bad ? css('--red') : linkColor(li);
      c.lineWidth = ((li === BX.selLink && li >= 0) || picked ? 7 : 4.5) / z; c.lineCap = 'round';
      if (bad) c.setLineDash([6 / z, 5 / z]);
      c.beginPath(); c.moveTo(P[0] + off[0], P[1] + off[1]); c.lineTo(Q[0] + off[0], Q[1] + off[1]); c.stroke(); c.setLineDash([]);
    }
    const txt = opts.lengths ? fmtMm(Geo.dist(P, Q)) + (li >= 0 ? ` · ${li + 1}` : '') : li >= 0 ? `Lien ${li + 1}` : '';
    if (txt) edgeLabel(c, P, Q, txt, z, li >= 0 ? (linkBad(proj, proj.links[li]) ? css('--red') : linkColor(li)) : col.dim, off);
  });
  (f.holes || []).forEach((h, hi) => {
    const hp = holePts(h); pathPoly(c, hp, off); c.fillStyle = col.bg; c.fill();
    c.strokeStyle = hi === opts.selH ? col.acc : col.ink; c.lineWidth = (hi === opts.selH ? 2.5 : 1.4) / z; c.stroke();
    if (opts.lengths) {
      const b = bboxPts(hp), t = h.t === 'circle' ? `Ø ${fmtMm(h.r * 2)}` : `${fmtMm(b[2] - b[0])} × ${fmtMm(b[3] - b[1])}`;
      c.save(); c.font = `${10 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = hi === opts.selH ? col.acc : col.dim;
      c.fillText(t, (b[0] + b[2]) / 2 + off[0], (b[1] + b[3]) / 2 + off[1]); c.restore();
    }
  });
  if (opts.name) {
    const b = bboxPts(f.pts);
    c.save(); c.font = `600 ${13 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = col.ink;
    c.fillText(f.name, (b[0] + b[2]) / 2 + off[0], (b[1] + b[3]) / 2 + off[1]); c.restore();
  }
}

function bdraw() {
  if (!BX.p) return;
  const { dpr, w, h } = bview(), col = shapeColors();
  bx.setTransform(1, 0, 0, 1, 0, 0); bx.fillStyle = col.bg; bx.fillRect(0, 0, bc.width, bc.height);
  if (BX.mode === '3d') { draw3D(dpr, w, h, col); return updateInfo(); }
  const z = BX.z; bx.setTransform(dpr * z, 0, 0, dpr * z, dpr * BX.ox, dpr * BX.oy);
  if (BX.mode === 'faces') {
    bgrid(z, w, h, col);
    const f = curF();
    if (f) drawFace2D(bx, f, BX.p, z, col, [0, 0], { lengths: true, selE: BX.tool === 'select' ? BX.selE : -1, selH: BX.tool === 'select' ? BX.selH : -1 });
    if (BX.tmp && BX.tmp.t === 'poly') {
      const pts = BX.hover ? [...BX.tmp.pts, BX.hover] : BX.tmp.pts;
      bx.strokeStyle = col.acc; bx.lineWidth = 2 / z; bx.beginPath(); pts.forEach((p, i) => (i ? bx.lineTo(...p) : bx.moveTo(...p))); bx.stroke();
      for (let i = 1; i < pts.length; i++) edgeLabel(bx, pts[i - 1], pts[i], fmtMm(Geo.dist(pts[i - 1], pts[i])), z, col.acc);
      bx.fillStyle = col.acc; for (const p of BX.tmp.pts) { bx.beginPath(); bx.arc(p[0], p[1], 4 / z, 0, 7); bx.fill(); }
    } else if (BX.tmp && BX.tmp.t === 'hcircle') {
      bx.strokeStyle = col.acc; bx.lineWidth = 2 / z; bx.beginPath(); bx.arc(BX.tmp.c[0], BX.tmp.c[1], BX.tmp.r, 0, 7); bx.stroke();
      edgeLabel(bx, [BX.tmp.c[0] - BX.tmp.r, BX.tmp.c[1] - BX.tmp.r], [BX.tmp.c[0] + BX.tmp.r, BX.tmp.c[1] - BX.tmp.r], `Ø ${fmtMm(BX.tmp.r * 2)}`, z, col.acc);
    } else if (BX.tmp && (BX.tmp.t === 'rect' || BX.tmp.t === 'hrect')) {
      const [a, b] = [BX.tmp.a, BX.tmp.b];
      bx.strokeStyle = col.acc; bx.lineWidth = 2 / z; bx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
      edgeLabel(bx, [Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.min(a[1], b[1])], fmtMm(Math.abs(b[0] - a[0])), z, col.acc);
      edgeLabel(bx, [Math.max(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])], fmtMm(Math.abs(b[1] - a[1])), z, col.acc);
    }
    if (f && BX.tool === 'select' && BX.selH >= 0 && f.holes && f.holes[BX.selH]) holeHandles(f.holes[BX.selH]).forEach((p) => {
      bx.fillStyle = col.bg; bx.strokeStyle = col.acc; bx.lineWidth = 2 / z; bx.beginPath(); bx.arc(p[0], p[1], 6 / z, 0, 7); bx.fill(); bx.stroke();
    });
    if (f && BX.tool === 'select') f.pts.forEach((p, i) => {
      bx.fillStyle = i === BX.selV ? col.acc : col.bg; bx.strokeStyle = col.acc; bx.lineWidth = 2 / z;
      bx.beginPath(); bx.arc(p[0], p[1], 6 / z, 0, 7); bx.fill(); bx.stroke();
    });
  } else {
    const pos = layoutFaces(BX.p.faces);
    for (const f of BX.p.faces) drawFace2D(bx, f, BX.p, z, col, pos[f.id], { name: true, pick: BX.pick });
  }
  updateInfo();
}
const bsched = (() => { let r = 0; return () => r || (r = requestAnimationFrame(() => { r = 0; bdraw(); })); })();

function draw3D(dpr, w, h, col) {
  const fr = place3D(BX.p), polys = [];
  BX.p.faces.forEach((f, i) => {
    if (!fr[f.id]) return;
    const P = (BX.joints ? jointPoly(f, BX.p) : f.pts).map((q) => map3(fr[f.id], q));
    const H = (f.holes || []).map((h) => holePts(h).map((q) => map3(fr[f.id], q)));
    polys.push({ i, P, H, N: v3.cross(fr[f.id].U, fr[f.id].V), f });
  });
  bx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!polys.length) {
    bx.fillStyle = col.dim; bx.font = '15px -apple-system, system-ui, sans-serif'; bx.textAlign = 'center';
    bx.fillText('Dessine au moins une face pour voir la 3D', w / 2, h / 2); return;
  }
  let b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const q of p.P) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], q[k]); b[k + 3] = Math.max(b[k + 3], q[k]); }
  const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], R = Math.max(1, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
  const { yaw, pitch, zoom } = BX.rot, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const rot = (v) => { const x = cy * v[0] + sy * v[2], z1 = -sy * v[0] + cy * v[2]; return [x, cp * v[1] - sp * z1, sp * v[1] + cp * z1]; };
  const s = zoom * Math.min(w, h) * 0.42 / R, proj = (q) => { const r = rot(v3.sub(q, c)); return [w / 2 + r[0] * s, h / 2 - r[1] * s, r[2]]; };
  const L = [0.35, 0.8, -0.5], Ln = Math.hypot(...L);
  const drawn = polys.map((p) => { const S = p.P.map(proj), SH = p.H.map((h) => h.map(proj)); return { ...p, S, SH, depth: S.reduce((a, q) => a + q[2], 0) / S.length }; })
    .sort((a, b) => b.depth - a.depth);
  const dk = dark.matches;
  for (const p of drawn) {
    const n = rot(p.N), nl = Math.hypot(...n) || 1, li = Math.abs((n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / nl / Ln);
    bx.beginPath();
    for (const ring of [p.S, ...p.SH]) { ring.forEach((q, i) => (i ? bx.lineTo(q[0], q[1]) : bx.moveTo(q[0], q[1]))); bx.closePath(); }
    bx.fillStyle = `hsla(${faceHue(p.i)} 65% ${(dk ? 28 : 52) + li * (dk ? 24 : 30)}% / .92)`; bx.fill('evenodd');
    bx.strokeStyle = dk ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.55)'; bx.lineWidth = 1; bx.lineJoin = 'round'; bx.stroke();
  }
  // côtés reliés
  BX.p.links.forEach((l, i) => {
    const fa = faceById(BX.p, l.a.f); if (!fa || !fr[fa.id] || l.a.e >= fa.pts.length) return;
    const [P, Q] = edgeOf(fa, l.a.e).map((q) => proj(map3(fr[fa.id], q)));
    bx.strokeStyle = linkColor(i); bx.lineWidth = 2.5; bx.beginPath(); bx.moveTo(P[0], P[1]); bx.lineTo(Q[0], Q[1]); bx.stroke();
  });
}

function updateInfo() {
  const f = curF(); let t = '';
  if (BX.mode === 'faces') {
    if (f && f.pts.length >= 3) { const b = bboxPts(f.pts); t = `${f.name} · ${fmtMm(b[2] - b[0])} × ${fmtMm(b[3] - b[1])} · grille ${BSNAP} mm`; }
    else t = 'Choisis Rectangle ou Polygone pour dessiner la face';
  } else if (BX.mode === 'assembly') t = BX.pick ? 'Touche maintenant le côté d’une autre face' : 'Touche un côté, puis le côté d’une autre face pour les relier';
  else t = 'Glisse pour tourner · pince ou molette pour zoomer';
  $('#bx-info').textContent = t;
}

/* ---------- Liste des projets ---------- */
async function renderBoxes() {
  const list = (await DB.all('boxes')).sort((a, b) => b.updated - a.updated);
  $('#box-grid').innerHTML = list.map((p) => `
    <button class="nb" data-id="${p.id}"><div class="cover plan"><canvas width="320" height="240"></canvas></div>
    <div class="name">${esc(p.name)}</div><div class="meta">${p.faces.length} face${p.faces.length > 1 ? 's' : ''} · ${p.links.length} lien${p.links.length > 1 ? 's' : ''} · ${fmtDate(p.updated)}</div></button>`).join('');
  $$('#box-grid .nb').forEach((b, i) => thumb($('canvas', b), list[i]));
  $('#boxes-empty').hidden = list.length > 0;
}
function thumb(cv, proj) {
  const c = cv.getContext('2d'), col = shapeColors(), faces = proj.faces.filter((f) => f.pts.length >= 3);
  c.fillStyle = col.bg; c.fillRect(0, 0, cv.width, cv.height); if (!faces.length) return;
  const pos = layoutFaces(faces); let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of faces) { const q = bboxPts(f.pts), o = pos[f.id]; b = [Math.min(b[0], q[0] + o[0]), Math.min(b[1], q[1] + o[1]), Math.max(b[2], q[2] + o[0]), Math.max(b[3], q[3] + o[1])]; }
  const z = Math.min((cv.width - 30) / (b[2] - b[0] || 1), (cv.height - 30) / (b[3] - b[1] || 1));
  c.setTransform(z, 0, 0, z, (cv.width - (b[2] - b[0]) * z) / 2 - b[0] * z, (cv.height - (b[3] - b[1]) * z) / 2 - b[1] * z);
  const old = BX.joints; BX.joints = true;
  for (const f of faces) { for (const h of f.holes || []) { pathPoly(c, holePts(h), pos[f.id]); c.strokeStyle = col.ink; c.lineWidth = 1 / z; c.stroke(); } pathPoly(c, proj.thickness > 0 ? jointPoly(f, proj) : f.pts, pos[f.id]); c.fillStyle = `hsla(${faceHue(proj.faces.indexOf(f))} 70% 55% / .18)`; c.fill(); c.strokeStyle = col.ink; c.lineWidth = 1.2 / z; c.stroke(); }
  BX.joints = old; c.setTransform(1, 0, 0, 1, 0, 0);
}
$('#box-grid').addEventListener('click', async (e) => { const b = e.target.closest('.nb'); if (b) openBox(await DB.get('boxes', b.dataset.id)); });

// Modèle « boîte » : faces rectangulaires + liens déjà faits
function boxTemplate(Lx, Ly, H, closed) {
  const rect = (name, w, h) => ({ id: uid(), name, pts: [[0, 0], [w, 0], [w, h], [0, h]] });
  const B = rect('Fond', Lx, Ly), F = rect('Avant', Lx, H), R = rect('Droite', Ly, H), K = rect('Arrière', Lx, H), G = rect('Gauche', Ly, H);
  const faces = [B, F, R, K, G], ln = (a, ea, b, eb) => ({ a: { f: a.id, e: ea }, b: { f: b.id, e: eb }, flip: false });
  const links = [ln(B, 0, F, 0), ln(B, 1, R, 0), ln(B, 2, K, 0), ln(B, 3, G, 0), ln(F, 3, R, 1), ln(R, 3, K, 1), ln(K, 3, G, 1), ln(G, 3, F, 1)];
  if (closed) { const T = rect('Couvercle', Lx, Ly); faces.push(T); links.push(ln(F, 2, T, 0), ln(G, 2, T, 1), ln(K, 2, T, 2), ln(R, 2, T, 3)); }
  return { faces, links };
}
$('#btn-new-box').onclick = () => {
  let model = 'box-open';
  openSheet(`<h3>Nouveau projet 3D</h3>
    <input class="field" id="bp-name" placeholder="Nom (ex. Boîte à outils)" maxlength="60" autocomplete="off">
    <label class="lbl">Point de départ</label>
    <div class="opts tpl" id="bp-model"><button data-v="empty">Vide</button><button data-v="box-open" class="on">Boîte ouverte</button><button data-v="box-closed">Boîte fermée</button></div>
    <div id="bp-dims"><div class="row">
      <div><label class="lbl">Longueur</label><input class="field" id="bp-l" type="number" inputmode="decimal" value="200"></div>
      <div><label class="lbl">Largeur</label><input class="field" id="bp-w" type="number" inputmode="decimal" value="120"></div>
      <div><label class="lbl">Hauteur</label><input class="field" id="bp-h" type="number" inputmode="decimal" value="80"></div></div></div>
    <label class="lbl">Épaisseur du matériau (mm)</label><input class="field" id="bp-t" type="number" inputmode="decimal" value="3" step="0.1">
    <button class="btn-primary" id="bp-ok">Créer</button>`, (sh) => {
    pickOpts($('#bp-model', sh), (v) => { model = v; $('#bp-dims', sh).hidden = v === 'empty'; });
    $('#bp-ok', sh).onclick = async () => {
      const num = (id, d) => { const v = parseFloat($(id, sh).value.replace(',', '.')); return v > 0 ? v : d; };
      const p = { id: uid(), created: Date.now(), updated: Date.now(), name: $('#bp-name', sh).value.trim() || 'Sans titre',
        thickness: num('#bp-t', 3), finger: 0, faces: [{ id: uid(), name: 'Face 1', pts: [] }], links: [] };
      if (model !== 'empty') Object.assign(p, boxTemplate(num('#bp-l', 200), num('#bp-w', 120), num('#bp-h', 80), model === 'box-closed'));
      await DB.put('boxes', p); closeSheet(); openBox(p, model === 'empty' ? 'faces' : '3d');
    };
    $('#bp-name', sh).focus();
  });
};

/* ---------- Édition ---------- */
const curF = () => BX.p && BX.p.faces[BX.fi];
function openBox(p, mode = 'faces') {
  BX.p = p; BX.fi = 0; BX.undo = []; BX.redo = []; BX.tmp = null; BX.pick = null; BX.selLink = -1; BX.selV = -1; BX.selE = -1;
  BX.rot = { yaw: -0.7, pitch: 0.55, zoom: 1 };
  $('#bx-title').textContent = p.name; show('box');
  requestAnimationFrame(() => setMode(mode));
}
function bsave() { clearTimeout(BX.saveT); BX.saveT = setTimeout(() => { BX.p.updated = Date.now(); DB.put('boxes', BX.p); }, 400); }
const bsnap = () => JSON.stringify({ faces: BX.p.faces, links: BX.p.links, thickness: BX.p.thickness, finger: BX.p.finger, kerf: BX.p.kerf || 0 });
function bpush(before = bsnap()) { BX.undo.push(before); if (BX.undo.length > 100) BX.undo.shift(); BX.redo = []; }
function brestore(s) { Object.assign(BX.p, JSON.parse(s)); BX.fi = Math.min(BX.fi, BX.p.faces.length - 1); BX.selV = BX.selE = BX.selH = BX.selLink = -1; BX.pick = null; }
function bchanged() { bsave(); bupdate(); bsched(); }
$('#bx-undo').onclick = () => { if (!BX.undo.length) return; BX.redo.push(bsnap()); brestore(BX.undo.pop()); bchanged(); };
$('#bx-redo').onclick = () => { if (!BX.redo.length) return; BX.undo.push(bsnap()); brestore(BX.redo.pop()); bchanged(); };
$('#bx-back').onclick = async () => { clearTimeout(BX.saveT); BX.p.updated = Date.now(); await DB.put('boxes', BX.p); show('boxes'); };
addEventListener('resize', () => $('#view-box').classList.contains('active') && bdraw());
dark.addEventListener('change', () => { $('#view-box').classList.contains('active') && bdraw(); });

function fitBox() {
  const w = bstage.clientWidth, h = bstage.clientHeight, pad = 60;
  let b;
  if (BX.mode === 'faces') { const f = curF(); b = f && f.pts.length ? bboxPts(f.pts) : [0, 0, 200, 150]; }
  else {
    const pos = layoutFaces(BX.p.faces); b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of BX.p.faces) { const q = bboxPts(f.pts), o = pos[f.id]; b = [Math.min(b[0], q[0] + o[0]), Math.min(b[1], q[1] + o[1]), Math.max(b[2], q[2] + o[0]), Math.max(b[3], q[3] + o[1])]; }
  }
  BX.z = Math.max(0.05, Math.min(12, Math.min((w - pad * 2) / Math.max(b[2] - b[0], 40), (h - pad * 2 - 60) / Math.max(b[3] - b[1], 40))));
  BX.ox = w / 2 - (b[0] + b[2]) / 2 * BX.z; BX.oy = h / 2 - (b[1] + b[3]) / 2 * BX.z - 20;
}
function setMode(m) {
  BX.mode = m; BX.tmp = null; BX.pick = null; BX.selLink = -1; BX.selV = BX.selE = BX.selH = -1;
  $$('#bx-modes button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
  $('#bx-tools').hidden = m !== 'faces'; $('#bx-faces').hidden = m !== 'faces';
  bc.style.cursor = m === '3d' ? 'grab' : '';
  if (m !== '3d') fitBox();
  bupdate(); bdraw();
}
$('#bx-modes').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.m); });
function bSetTool(t) {
  BX.tool = t; BX.tmp = null; BX.selV = BX.selE = BX.selH = -1; bc.style.cursor = t === 'hand' ? 'grab' : '';
  $$('#bx-tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); bupdate(); bsched();
}
$('#bx-tools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) bSetTool(b.dataset.tool); });
$('#bx-faces').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.add) { bpush(); BX.p.faces.push({ id: uid(), name: `Face ${BX.p.faces.length + 1}`, pts: [] }); BX.fi = BX.p.faces.length - 1; bsave(); bSetTool('rect'); }
  else { BX.fi = +b.dataset.i; BX.selV = BX.selE = BX.selH = -1; BX.tmp = null; }
  fitBox(); bupdate(); bdraw();
});

// Liens : renumérote les côtés d'une face après ajout/suppression d'un point
function remapLinks(fid, fn) {
  BX.p.links = BX.p.links.filter((l) => { for (const s of [l.a, l.b]) if (s.f === fid) { const ne = fn(s.e); if (ne < 0) return false; s.e = ne; } return true; });
}
function setFacePts(pts) {
  const f = curF(); bpush();
  if (area(pts) < 0) pts = pts.slice().reverse(); // orientation commune pour toutes les faces
  const had = BX.p.links.some((l) => l.a.f === f.id || l.b.f === f.id);
  f.pts = pts.map((p) => [p[0], p[1]]); remapLinks(f.id, () => -1);
  if (had) toast('Les liens de cette face ont été supprimés');
  BX.tmp = null; bchanged();
}
function addHole(h) {
  const f = curF(); if (!f || f.pts.length < 3) { toast('Dessine d’abord le contour de la face'); return; }
  bpush(); (f.holes ||= []).push(h); BX.tmp = null;
  if (!holePts(h).every((p) => Geo.inPoly(p, f.pts))) toast('Attention : la découpe dépasse de la face');
  bchanged();
}
function holeDialog() {
  const f = curF(), h = f.holes[BX.selH], hp = holePts(h), bb = bboxPts(hp), r1 = (v) => Math.round(v * 10) / 10;
  const fields = h.t === 'circle' ? [['Centre X', r1(h.c[0])], ['Centre Y', r1(h.c[1])], ['Diamètre', r1(h.r * 2)]]
    : h.t === 'rect' ? [['Gauche (X)', r1(bb[0])], ['Haut (Y)', r1(bb[1])], ['Largeur', r1(bb[2] - bb[0])], ['Hauteur', r1(bb[3] - bb[1])]]
    : [['Gauche (X)', r1(bb[0])], ['Haut (Y)', r1(bb[1])]];
  openSheet(`<h3>Découpe</h3><div class="row" style="flex-wrap:wrap">${fields.map(([l, v], i) => `<div style="min-width:40%"><label class="lbl">${l} (mm)</label><input class="field" id="hd-${i}" type="number" inputmode="decimal" value="${v}"></div>`).join('')}</div>
    <p class="note">Repère : coin haut gauche de la grille (0, 0).</p><button class="btn-primary" id="hd-ok">Valider</button>`, (sh) => {
    $('#hd-ok', sh).onclick = () => {
      const v = fields.map((_, i) => parseFloat($(`#hd-${i}`, sh).value.replace(',', '.')));
      if (v.some((x) => !Number.isFinite(x))) return;
      bpush();
      if (h.t === 'circle') { if (!(v[2] > 0)) return; h.c = [v[0], v[1]]; h.r = v[2] / 2; }
      else if (h.t === 'rect') { if (!(v[2] > 0 && v[3] > 0)) return; h.a = [v[0], v[1]]; h.b = [v[0] + v[2], v[1] + v[3]]; }
      else moveHole(h, v[0] - bb[0], v[1] - bb[1]);
      closeSheet(); bchanged();
    };
  });
}
function rectDialog() {
  const f = curF(), b = f && f.pts.length ? bboxPts(f.pts) : [0, 0, 100, 60];
  openSheet(`<h3>Rectangle</h3><div class="row">
      <div><label class="lbl">Largeur (mm)</label><input class="field" id="rd-w" type="number" inputmode="decimal" value="${Math.round(b[2] - b[0])}"></div>
      <div><label class="lbl">Hauteur (mm)</label><input class="field" id="rd-h" type="number" inputmode="decimal" value="${Math.round(b[3] - b[1])}"></div></div>
    <button class="btn-primary" id="rd-ok">Valider</button>`, (sh) => {
    $('#rd-ok', sh).onclick = () => {
      const w = parseFloat($('#rd-w', sh).value.replace(',', '.')), h = parseFloat($('#rd-h', sh).value.replace(',', '.'));
      if (!(w > 0 && h > 0)) return; closeSheet(); setFacePts([[0, 0], [w, 0], [w, h], [0, h]]); fitBox(); bdraw();
    };
  });
}

/* Barre flottante contextuelle */
function bupdate() {
  $('#bx-undo').disabled = !BX.undo.length; $('#bx-redo').disabled = !BX.redo.length;
  if (BX.mode === 'faces') $('#bx-faces').innerHTML = BX.p.faces.map((f, i) => `<button class="chip ${i === BX.fi ? 'on' : ''}" data-i="${i}">${esc(f.name)}</button>`).join('') + '<button class="chip" data-add="1">＋ Face</button>';
  const bar = $('#bx-bar'), f = curF(); let html = '';
  if (BX.mode === 'faces') {
    if ((BX.tool === 'poly' || BX.tool === 'hpoly') && BX.tmp) html = `<span class="lbl-s">${BX.tmp.pts.length} point(s)</span><button class="chip on" data-a="close">Terminer</button><button class="chip" data-a="cancel">Annuler</button>`;
    else if (BX.tool === 'rect') html = `<button class="chip" data-a="dims">Dimensions…</button>`;
    else if (BX.tool === 'select' && BX.selH >= 0 && f && f.holes && f.holes[BX.selH]) html = `<span class="lbl-s">Découpe ${f.holes[BX.selH].t === 'circle' ? 'ronde' : f.holes[BX.selH].t === 'rect' ? 'rectangulaire' : 'polygone'}</span><button class="chip" data-a="hdims">Dimensions…</button><button class="chip" data-a="hdup">Dupliquer</button><button class="icon-btn danger" data-a="hdel" aria-label="Supprimer la découpe">🗑</button>`;
    else if (BX.tool === 'hrect' || BX.tool === 'hcircle') html = `<span class="lbl-s">Glisse pour dessiner la découpe</span>`;
    else if (BX.tool === 'select' && BX.selV >= 0 && f) html = `<span class="lbl-s">Point ${BX.selV + 1}</span><button class="chip" data-a="delv">Supprimer le point</button>`;
    else if (BX.tool === 'select' && BX.selE >= 0 && f) html = `<button class="chip" data-a="len">Longueur : ${fmtMm(edgeLen(f, BX.selE))}</button><button class="chip" data-a="split">Ajouter un point</button>`;
  } else if (BX.mode === 'assembly') {
    html = `<span class="lbl-s">Épaisseur</span><input class="num" id="bx-t" type="number" inputmode="decimal" step="0.1" min="0" value="${BX.p.thickness}"><span class="lbl-s">mm</span>
      <span class="vsep"></span><span class="lbl-s">Doigts</span><input class="num" id="bx-fw" type="number" inputmode="decimal" step="0.5" min="0" placeholder="auto" value="${BX.p.finger || ''}"><span class="lbl-s">mm</span>
      <span class="vsep"></span><span class="lbl-s">Kerf</span><input class="num" id="bx-k" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0" value="${BX.p.kerf || ''}"><span class="lbl-s">mm</span>
      <button class="chip ${BX.joints ? 'on' : ''}" data-a="joints">Encoches</button>`;
    const l = BX.p.links[BX.selLink];
    if (l) {
      const fa = faceById(BX.p, l.a.f), fb = faceById(BX.p, l.b.f), la = edgeLen(fa, l.a.e), lb = edgeLen(fb, l.b.e);
      html += `<span class="vsep"></span><span class="lbl-s" style="color:${linkColor(BX.selLink)}">Lien ${BX.selLink + 1}</span>
        ${Math.abs(la - lb) > 0.5 ? `<span class="lbl-s danger">${fmtMm(la)} ≠ ${fmtMm(lb)}</span>` : ''}
        <button class="chip" data-a="flip">Inverser le pli</button><button class="icon-btn danger" data-a="unlink" aria-label="Supprimer le lien">🗑</button>`;
    }
  } else html = `<span class="lbl-s">Kerf</span><input class="num" id="bx-k" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0" value="${BX.p.kerf || ''}"><span class="lbl-s">mm</span><span class="vsep"></span><button class="chip ${BX.joints ? 'on' : ''}" data-a="joints">Encoches</button><button class="chip" data-a="reset">Vue initiale</button><button class="chip on" data-a="svg">Exporter les SVG</button>`;
  bar.hidden = !html; bar.innerHTML = html;
}
$('#bx-bar').addEventListener('change', (e) => {
  const v = parseFloat(String(e.target.value).replace(',', '.'));
  if (e.target.id === 'bx-t') { bpush(); BX.p.thickness = v >= 0 ? v : 0; bchanged(); }
  if (e.target.id === 'bx-k') { bpush(); BX.p.kerf = v > 0 ? v : 0; bchanged(); toast(BX.p.kerf ? `Kerf ${BX.p.kerf} mm appliqué à l’export SVG` : 'Kerf désactivé'); }
  if (e.target.id === 'bx-fw') { bpush(); BX.p.finger = v > 0 ? v : 0; bchanged(); }
});
$('#bx-bar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const a = b.dataset.a, f = curF();
  if (a === 'close') { if (BX.tmp.pts.length < 3) toast('Il faut au moins 3 points'); else if (BX.tmp.hole) addHole({ t: 'poly', pts: BX.tmp.pts }); else setFacePts(BX.tmp.pts); }
  else if (a === 'hdims') holeDialog();
  else if (a === 'hdup') { bpush(); const h = JSON.parse(JSON.stringify(f.holes[BX.selH])); moveHole(h, 10, 10); f.holes.push(h); BX.selH = f.holes.length - 1; bchanged(); }
  else if (a === 'hdel') { bpush(); f.holes.splice(BX.selH, 1); BX.selH = -1; bchanged(); }
  else if (a === 'cancel') { BX.tmp = null; bupdate(); bsched(); }
  else if (a === 'dims') rectDialog();
  else if (a === 'delv') {
    if (f.pts.length <= 3) return toast('Une face garde au moins 3 points');
    bpush(); const v = BX.selV, m = f.pts.length; f.pts.splice(v, 1);
    remapLinks(f.id, (e2) => (e2 === v || e2 === (v - 1 + m) % m ? -1 : e2 > v ? e2 - 1 : e2)); BX.selV = -1; bchanged();
  } else if (a === 'split') {
    bpush(); const i = BX.selE, [P, Q] = edgeOf(f, i); f.pts.splice(i + 1, 0, [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2]);
    remapLinks(f.id, (e2) => (e2 === i ? -1 : e2 > i ? e2 + 1 : e2)); BX.selE = -1; BX.selV = i + 1; bchanged();
  } else if (a === 'len') {
    const i = BX.selE, [P, Q] = edgeOf(f, i), L = Geo.dist(P, Q), n = parseFloat((prompt('Longueur du côté (mm)', Math.round(L * 10) / 10) || '').replace(',', '.'));
    if (!(n > 0)) return; bpush();
    f.pts[(i + 1) % f.pts.length] = [P[0] + (Q[0] - P[0]) / L * n, P[1] + (Q[1] - P[1]) / L * n]; bchanged();
  } else if (a === 'joints') { BX.joints = !BX.joints; bupdate(); bsched(); }
  else if (a === 'flip') { bpush(); BX.p.links[BX.selLink].flip = !BX.p.links[BX.selLink].flip; bchanged(); toast('Pli inversé (visible en 3D)'); }
  else if (a === 'unlink') { bpush(); BX.p.links.splice(BX.selLink, 1); BX.selLink = -1; bchanged(); }
  else if (a === 'reset') { BX.rot = { yaw: -0.7, pitch: 0.55, zoom: 1 }; bsched(); }
  else if (a === 'svg') exportSVGs();
});

/* ---------- Export SVG ---------- */
const svgNum = (v) => (Math.round(v * 1000) / 1000).toString();
function svgDoc(w, h, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${svgNum(w)}mm" height="${svgNum(h)}mm" viewBox="0 0 ${svgNum(w)} ${svgNum(h)}">\n${body}</svg>\n`;
}
const svgPath = (pts, off) => `<path d="M${pts.map((p) => `${svgNum(p[0] + off[0])} ${svgNum(p[1] + off[1])}`).join(' L')} Z" fill="none" stroke="#ff0000" stroke-width="0.1"/>\n`;
const svgShapes = (s, off) => svgPath(s.outer, off) + s.holes.map((h) => (h.c
  ? `<circle cx="${svgNum(h.c[0] + off[0])}" cy="${svgNum(h.c[1] + off[1])}" r="${svgNum(h.r)}" fill="none" stroke="#ff0000" stroke-width="0.1"/>\n`
  : svgPath(h.pts, off))).join('');
function faceSVG(f, proj) {
  const s = cutShapes(f, proj), b = bboxPts(s.outer), m = 1;
  return svgDoc(b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m, svgShapes(s, [m - b[0], m - b[1]]));
}
function allSVG(proj) {
  const faces = proj.faces.filter((f) => f.pts.length >= 3), sh = Object.fromEntries(faces.map((f) => [f.id, cutShapes(f, proj)]));
  const pos = layoutFaces(faces, (f) => sh[f.id].outer); let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of faces) { const q = bboxPts(sh[f.id].outer), o = pos[f.id]; b = [Math.min(b[0], q[0] + o[0]), Math.min(b[1], q[1] + o[1]), Math.max(b[2], q[2] + o[0]), Math.max(b[3], q[3] + o[1])]; }
  const m = 2; return svgDoc(b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m, faces.map((f) => svgShapes(sh[f.id], [pos[f.id][0] - b[0] + m, pos[f.id][1] - b[1] + m])).join(''));
}
async function exportSVGs(single = false) {
  const faces = BX.p.faces.filter((f) => f.pts.length >= 3); if (!faces.length) return toast('Aucune face dessinée');
  const bad = BX.p.links.filter((l) => linkBad(BX.p, l)).length;
  if (bad && !confirm(`${bad} lien(s) relient des côtés de longueurs différentes : les encoches ne s’emboîteront pas. Exporter quand même ?`)) return;
  const base = Backup.clean(BX.p.name), mk = (name, txt) => new File([txt], name, { type: 'image/svg+xml' });
  await Backup.deliverFiles(single ? [mk(`${base}.svg`, allSVG(BX.p))] : faces.map((f) => mk(`${base} - ${Backup.clean(f.name)}.svg`, faceSVG(f, BX.p))));
}

$('#bx-menu').onclick = () => {
  const f = curF();
  openSheet(`<h3>${esc(BX.p.name)}</h3>
    ${BX.mode === 'faces' && f ? `<label class="lbl">${esc(f.name)}</label>
      <button class="btn-row" id="o-fren">Renommer la face</button>
      <button class="btn-row" id="o-fdup">Dupliquer la face</button>
      <button class="btn-row danger" id="o-fdel">Supprimer la face</button><label class="lbl">Projet</label>` : ''}
    <button class="btn-row" id="o-svg">Exporter un SVG par face</button>
    <button class="btn-row" id="o-svg1">Exporter toutes les faces dans un SVG</button>
    <button class="btn-row" id="o-json">Exporter le projet (.json)</button>
    <button class="btn-row" id="o-ren">Renommer le projet</button>
    <button class="btn-row danger" id="o-del">Supprimer le projet</button>`, (sh) => {
    const on = (id, fn) => { const el = $(id, sh); if (el) el.onclick = fn; };
    on('#o-fren', () => { const n = prompt('Nom de la face', f.name); if (n && n.trim()) { bpush(); f.name = n.trim(); bchanged(); } closeSheet(); });
    on('#o-fdup', () => { bpush(); BX.p.faces.splice(BX.fi + 1, 0, { id: uid(), name: f.name + ' (copie)', pts: f.pts.map((p) => [...p]) }); BX.fi++; bchanged(); closeSheet(); });
    on('#o-fdel', () => {
      if (BX.p.faces.length < 2) return alert('Un projet garde au moins une face.');
      if (!confirm(`Supprimer « ${f.name} » et ses liens ?`)) return;
      bpush(); BX.p.faces.splice(BX.fi, 1); BX.p.links = BX.p.links.filter((l) => l.a.f !== f.id && l.b.f !== f.id); BX.fi = Math.max(0, BX.fi - 1); bchanged(); closeSheet();
    });
    on('#o-svg', () => { closeSheet(); exportSVGs(false); });
    on('#o-svg1', () => { closeSheet(); exportSVGs(true); });
    on('#o-json', () => { closeSheet(); Backup.exportItem('boxes', BX.p.id); });
    on('#o-ren', () => { const n = prompt('Nom du projet', BX.p.name); if (n && n.trim()) { BX.p.name = n.trim(); $('#bx-title').textContent = BX.p.name; bsave(); } closeSheet(); });
    on('#o-del', async () => { if (!confirm(`Supprimer « ${BX.p.name} » ?`)) return; clearTimeout(BX.saveT); await DB.del('boxes', BX.p.id); closeSheet(); show('boxes'); });
  });
};

/* ---------- Saisie ---------- */
const bWorld = (e) => { const r = bc.getBoundingClientRect(); return [(e.clientX - r.left - BX.ox) / BX.z, (e.clientY - r.top - BX.oy) / BX.z]; };
const bGrid = (p) => [Math.round(p[0] / BSNAP) * BSNAP, Math.round(p[1] / BSNAP) * BSNAP];
function bTwo() { const [a, b] = [...BX.ptrs.values()], r = bc.getBoundingClientRect(); return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top }; }
function hitEdgeAssembly(p) {
  const pos = layoutFaces(BX.p.faces); let best = null, bd = 14 / BX.z;
  for (const f of BX.p.faces) { const o = pos[f.id]; f.pts.forEach((_, i) => { const [P, Q] = edgeOf(f, i), d = Geo.segDist(p, [P[0] + o[0], P[1] + o[1]], [Q[0] + o[0], Q[1] + o[1]]); if (d < bd) { bd = d; best = { f: f.id, e: i }; } }); }
  return best;
}
function tapEdge(hit) {
  if (!hit) { BX.pick = null; BX.selLink = -1; return; }
  const li = linkIdx(BX.p, hit.f, hit.e);
  if (!BX.pick) { if (li >= 0) { BX.selLink = li; } else { BX.pick = hit; BX.selLink = -1; } return; }
  if (BX.pick.f === hit.f) { BX.pick = BX.pick.e === hit.e ? null : hit; if (BX.pick) toast('Choisis un côté d’une autre face'); return; }
  if (li >= 0) { toast('Ce côté est déjà relié'); return; }
  bpush(); BX.p.links.push({ a: BX.pick, b: hit, flip: false }); BX.selLink = BX.p.links.length - 1; BX.pick = null;
  if (linkBad(BX.p, BX.p.links[BX.selLink])) toast('Attention : les deux côtés n’ont pas la même longueur');
  bsave();
}

bc.addEventListener('pointerdown', (e) => {
  e.preventDefault(); bc.setPointerCapture(e.pointerId);
  BX.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (BX.ptrs.size === 2) {
    if (BX.gest && BX.gest.mode === 'drag' && BX.gest.moved) brestore(BX.undo.pop());
    if (BX.tmp && BX.tmp.t !== 'poly') BX.tmp = null;
    const t = bTwo(); BX.gest = { mode: 'pinch', d: t.d, z: BX.z, zoom: BX.rot.zoom, wx: (t.cx - BX.ox) / BX.z, wy: (t.cy - BX.oy) / BX.z }; bsched(); return;
  }
  if (BX.ptrs.size > 2) return;
  const raw = bWorld(e), pan = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: BX.ox, oy: BX.oy };
  if (BX.mode === '3d') { BX.gest = { mode: 'orbit', sx: e.clientX, sy: e.clientY, yaw: BX.rot.yaw, pitch: BX.rot.pitch }; return; }
  if (BX.mode === 'assembly' || e.button === 1 || e.button === 2) { BX.gest = { ...pan, tap: BX.mode === 'assembly' && e.button === 0, raw }; return; }
  const f = curF(), t = BX.tool;
  if (t === 'hand') BX.gest = pan;
  else if (t === 'select' && f) {
    const hsel = BX.selH >= 0 && f.holes && f.holes[BX.selH], hv = hsel ? holeHandles(hsel).findIndex((p) => Geo.dist(p, raw) < 16 / BX.z) : -1;
    const v = hv >= 0 ? -1 : f.pts.findIndex((p) => Geo.dist(p, raw) < 16 / BX.z);
    let hi = -1;
    if (hv < 0 && v < 0) (f.holes || []).forEach((h, i) => { const hp = holePts(h); if (Geo.inPoly(raw, hp) || Geo.polyDist(raw, [...hp, hp[0]]) < 10 / BX.z) hi = i; });
    if (hv >= 0) BX.gest = { mode: 'hdrag', i: hv, before: bsnap(), moved: false };
    else if (v >= 0) { BX.selV = v; BX.selE = BX.selH = -1; BX.gest = { mode: 'drag', v, before: bsnap(), moved: false }; }
    else if (hi >= 0) { BX.selH = hi; BX.selV = BX.selE = -1; BX.gest = { mode: 'hmove', start: bGrid(raw), orig: JSON.stringify(f.holes[hi]), before: bsnap(), moved: false }; }
    else {
      BX.selH = -1;
      let best = -1, bd = 12 / BX.z;
      f.pts.forEach((_, i) => { const d = Geo.segDist(raw, ...edgeOf(f, i)); if (d < bd) { bd = d; best = i; } });
      BX.selV = -1; BX.selE = best; BX.gest = null;
    }
    bupdate();
  } else if (t === 'poly' || t === 'hpoly') {
    const p = bGrid(raw);
    if (!BX.tmp) BX.tmp = { t: 'poly', pts: [p], hole: t === 'hpoly' };
    else if (BX.tmp.pts.length >= 3 && Geo.dist(raw, BX.tmp.pts[0]) < 16 / BX.z) { if (BX.tmp.hole) addHole({ t: 'poly', pts: BX.tmp.pts }); else { setFacePts(BX.tmp.pts); fitBox(); } }
    else if (Geo.dist(p, BX.tmp.pts[BX.tmp.pts.length - 1]) > 0) BX.tmp.pts.push(p);
    BX.gest = null; bupdate();
  } else if (t === 'rect' || t === 'hrect') { const p = bGrid(raw); BX.tmp = { t, a: p, b: p }; BX.gest = { mode: 'rect' }; }
  else if (t === 'hcircle') { BX.tmp = { t: 'hcircle', c: bGrid(raw), r: 0 }; BX.gest = { mode: 'circle' }; }
  bsched();
});
bc.addEventListener('pointermove', (e) => {
  if (BX.mode === 'faces' && (BX.tool === 'poly' || BX.tool === 'hpoly') && BX.tmp) { BX.hover = bGrid(bWorld(e)); bsched(); }
  if (!BX.ptrs.has(e.pointerId)) return;
  BX.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = BX.gest; if (!g) return;
  if (g.mode === 'pinch' && BX.ptrs.size >= 2) {
    const t = bTwo();
    if (BX.mode === '3d') BX.rot.zoom = Math.min(8, Math.max(0.2, g.zoom * t.d / g.d));
    else { BX.z = Math.min(40, Math.max(0.05, g.z * t.d / g.d)); BX.ox = t.cx - g.wx * BX.z; BX.oy = t.cy - g.wy * BX.z; }
  } else if (g.mode === 'orbit') {
    BX.rot.yaw = g.yaw + (e.clientX - g.sx) * 0.01; BX.rot.pitch = Math.max(-1.55, Math.min(1.55, g.pitch + (e.clientY - g.sy) * 0.01));
  } else if (g.mode === 'pan') {
    if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6) g.tap = false;
    if (!g.tap) { BX.ox = g.ox + e.clientX - g.sx; BX.oy = g.oy + e.clientY - g.sy; }
  } else if (g.mode === 'drag') {
    const p = bGrid(bWorld(e)), f = curF();
    if (p[0] !== f.pts[g.v][0] || p[1] !== f.pts[g.v][1]) { if (!g.moved) { g.moved = true; bpush(g.before); } f.pts[g.v] = p; }
  } else if (g.mode === 'rect' && BX.tmp) BX.tmp.b = bGrid(bWorld(e));
  else if (g.mode === 'circle' && BX.tmp) BX.tmp.r = Math.round(Geo.dist(bWorld(e), BX.tmp.c) * 2) / 2;
  else if (g.mode === 'hdrag' || g.mode === 'hmove') {
    const raw = bWorld(e), p = bGrid(raw), h = curF().holes[BX.selH];
    if (!g.moved) { g.moved = true; bpush(g.before); }
    if (g.mode === 'hdrag') setHoleHandle(h, g.i, p, raw);
    else { const o = JSON.parse(g.orig); moveHole(o, p[0] - g.start[0], p[1] - g.start[1]); curF().holes[BX.selH] = o; }
  }
  bsched();
});
function bend(e) {
  BX.ptrs.delete(e.pointerId);
  const g = BX.gest;
  if (BX.ptrs.size === 1 && g && g.mode === 'pinch') { BX.gest = null; return; }
  if (BX.ptrs.size > 0) return;
  if (g && g.mode === 'pan' && g.tap) { tapEdge(hitEdgeAssembly(g.raw)); bupdate(); }
  else if (g && g.mode === 'rect' && BX.tmp) {
    const [a, b] = [BX.tmp.a, BX.tmp.b];
    const t = BX.tmp.t; BX.tmp = null;
    if (Math.abs(b[0] - a[0]) >= BSNAP && Math.abs(b[1] - a[1]) >= BSNAP) {
      if (t === 'hrect') addHole({ t: 'rect', a, b }); else setFacePts([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]);
    }
  } else if (g && g.mode === 'circle' && BX.tmp) {
    const h = { t: 'circle', c: BX.tmp.c, r: BX.tmp.r }; BX.tmp = null; if (h.r >= 0.5) addHole(h);
  } else if (g && (g.mode === 'hdrag' || g.mode === 'hmove') && g.moved) { bsave();
  } else if (g && g.mode === 'drag' && g.moved) { if (area(curF().pts) < 0) toast('Attention : la face se croise elle-même'); bsave(); }
  BX.gest = null; bupdate(); bsched();
}
bc.addEventListener('pointerup', bend);
bc.addEventListener('pointercancel', () => { BX.gest = null; BX.ptrs.clear(); if (BX.tmp && BX.tmp.t !== 'poly') BX.tmp = null; bsched(); });
bc.addEventListener('pointerleave', () => { if (BX.hover) { BX.hover = null; bsched(); } });
bc.addEventListener('contextmenu', (e) => e.preventDefault());
bc.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (BX.mode === '3d') { BX.rot.zoom = Math.min(8, Math.max(0.2, BX.rot.zoom * Math.exp(-e.deltaY * 0.002))); return bsched(); }
  const r = bc.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top, wx = (cx - BX.ox) / BX.z, wy = (cy - BX.oy) / BX.z;
  BX.z = Math.min(40, Math.max(0.05, BX.z * Math.exp(-e.deltaY * 0.002))); BX.ox = cx - wx * BX.z; BX.oy = cy - wy * BX.z; bsched();
}, { passive: false });
