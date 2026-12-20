'use strict';
/* Plans dessinés : murs, pièces, portes, fenêtres, texte, dessin libre. Unité = cm. */
const SNAP = 25;
const fl = { plan: null, tool: 'select', sel: -1, z: 0.5, ox: 0, oy: 0, tmp: null, undo: [], redo: [], ptrs: new Map(), gest: null, saveT: 0 };
const fc = $('#floor-canvas'), fx = fc.getContext('2d'), stage = $('#floor-stage');

const fmtLen = (cm) => (cm / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' m';
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/* ---------- Rendu ---------- */
function shapeColors() { return { ink: css('--label'), acc: css('--accent'), bg: css('--bg-2'), dim: css('--label-2') }; }

function drawShape(c, s, z, col, hot) {
  const ink = hot ? col.acc : col.ink;
  c.lineCap = 'square'; c.lineJoin = 'round'; c.strokeStyle = ink; c.fillStyle = ink;
  const label = (a, b, off = 1) => {
    const len = dist(a, b); if (len < 1) return;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
    c.save(); c.font = `${12 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = col.dim; c.fillText(fmtLen(len), mx + nx * 16 / z * off, my + ny * 16 / z * off); c.restore();
  };
  if (s.t === 'wall') {
    c.lineWidth = 12; c.beginPath(); c.moveTo(...s.a); c.lineTo(...s.b); c.stroke(); label(s.a, s.b);
  } else if (s.t === 'rect') {
    const [x1, y1] = s.a, [x2, y2] = s.b;
    c.fillStyle = hot ? col.acc + '22' : col.dim + '18'; c.fillRect(x1, y1, x2 - x1, y2 - y1);
    c.lineWidth = 12; c.strokeRect(x1, y1, x2 - x1, y2 - y1);
    label([x1, y1], [x2, y1], -1); label([x1, y1], [x1, y2], 1);
    if (Math.abs(x2 - x1) > 150 && Math.abs(y2 - y1) > 150) {
      c.save(); c.font = `${13 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.fillStyle = col.dim;
      c.fillText(((Math.abs(x2 - x1) * Math.abs(y2 - y1)) / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' m²', (x1 + x2) / 2, (y1 + y2) / 2); c.restore();
    }
  } else if (s.t === 'door' || s.t === 'win') {
    const L = dist(s.a, s.b); if (L < 1) return;
    c.save(); c.lineCap = 'butt'; c.strokeStyle = col.bg; c.lineWidth = 18; c.beginPath(); c.moveTo(...s.a); c.lineTo(...s.b); c.stroke();
    c.strokeStyle = ink;
    if (s.t === 'win') {
      c.lineWidth = 12; c.beginPath(); c.moveTo(...s.a); c.lineTo(...s.b); c.stroke();
      c.strokeStyle = col.bg; c.lineWidth = 5; c.beginPath(); c.moveTo(...s.a); c.lineTo(...s.b); c.stroke();
    } else {
      const ang = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
      const ex = s.a[0] + Math.cos(ang - Math.PI / 2) * L, ey = s.a[1] + Math.sin(ang - Math.PI / 2) * L;
      c.lineWidth = 5; c.beginPath(); c.moveTo(...s.a); c.lineTo(ex, ey); c.stroke();
      c.lineWidth = 2.5; c.beginPath(); c.arc(s.a[0], s.a[1], L, ang - Math.PI / 2, ang); c.stroke();
    }
    c.restore();
  } else if (s.t === 'text') {
    c.save(); c.font = `600 ${s.size || 28}px -apple-system, system-ui, sans-serif`; c.textBaseline = 'middle'; c.fillText(s.s, s.p[0], s.p[1]); c.restore();
  } else if (s.t === 'pen') {
    c.lineCap = 'round'; c.lineWidth = 4; c.beginPath(); s.pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
    if (s.pts.length === 1) c.lineTo(s.pts[0][0] + .1, s.pts[0][1]); c.stroke();
  }
}

function drawGrid(c, w, h, z, ox, oy, col) {
  const x0 = -ox / z, y0 = -oy / z, x1 = (w - ox) / z, y1 = (h - oy) / z;
  for (const [step, a, lw] of [[SNAP * 2, .12, 1], [100, .28, 1]]) {
    if (step * z < 7) continue;
    c.strokeStyle = col.dim; c.globalAlpha = a; c.lineWidth = lw / z; c.beginPath();
    for (let x = Math.floor(x0 / step) * step; x < x1; x += step) { c.moveTo(x, y0); c.lineTo(x, y1); }
    for (let y = Math.floor(y0 / step) * step; y < y1; y += step) { c.moveTo(x0, y); c.lineTo(x1, y); }
    c.stroke();
  }
  c.globalAlpha = 1;
}

function fdraw() {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = stage.clientWidth, h = stage.clientHeight;
  if (fc.width !== Math.round(w * dpr) || fc.height !== Math.round(h * dpr)) { fc.width = Math.round(w * dpr); fc.height = Math.round(h * dpr); }
  const col = shapeColors(), { z, ox, oy } = fl;
  fx.setTransform(1, 0, 0, 1, 0, 0); fx.fillStyle = col.bg; fx.fillRect(0, 0, fc.width, fc.height);
  fx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
  drawGrid(fx, w, h, z, ox, oy, col);
  fl.plan.shapes.forEach((s, i) => drawShape(fx, s, z, col, i === fl.sel));
  if (fl.tmp) drawShape(fx, fl.tmp, z, col, false);
  $('#fl-scale').textContent = `Grille : ${SNAP * 2} cm · trait fort : 1 m`;
}
const fsched = (() => { let r = 0; return () => r || (r = requestAnimationFrame(() => { r = 0; fdraw(); })); })();

function bounds(shapes) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const add = (p) => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); };
  for (const s of shapes) { [s.a, s.b, s.p].forEach((p) => p && add(p)); s.pts && s.pts.forEach(add); if (s.t === 'text') add([s.p[0] + s.s.length * 16, s.p[1]]); }
  return x0 > x1 ? [-200, -150, 200, 150] : [x0, y0, x1, y1];
}
// Rend le plan entier (cadré) dans un canvas : miniature ou export
function renderFit(cv, shapes, pad = 20) {
  const c = cv.getContext('2d'), col = shapeColors(), [x0, y0, x1, y1] = bounds(shapes);
  const bw = Math.max(x1 - x0, 100), bh = Math.max(y1 - y0, 100), z = Math.min((cv.width - pad * 2) / bw, (cv.height - pad * 2) / bh);
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = col.bg; c.fillRect(0, 0, cv.width, cv.height);
  c.setTransform(z, 0, 0, z, (cv.width - bw * z) / 2 - x0 * z, (cv.height - bh * z) / 2 - y0 * z);
  shapes.forEach((s) => drawShape(c, s, z, col, false));
}
function fitView() {
  const [x0, y0, x1, y1] = bounds(fl.plan.shapes), w = stage.clientWidth, h = stage.clientHeight, p = 60;
  fl.z = Math.min(1.2, Math.max(0.1, Math.min((w - p * 2) / Math.max(x1 - x0, 300), (h - p * 2) / Math.max(y1 - y0, 300))));
  fl.ox = w / 2 - ((x0 + x1) / 2) * fl.z; fl.oy = h / 2 - ((y0 + y1) / 2) * fl.z;
}

/* ---------- Liste ---------- */
async function renderFloors() {
  const list = (await DB.all('floors')).sort((a, b) => b.updated - a.updated);
  $('#floor-grid').innerHTML = list.map((p) => `
    <button class="nb" data-id="${p.id}"><div class="cover plan"><canvas width="320" height="240"></canvas></div>
    <div class="name">${esc(p.name)}</div><div class="meta">${p.shapes.length} élément${p.shapes.length > 1 ? 's' : ''} · ${fmtDate(p.updated)}</div></button>`).join('');
  $$('#floor-grid .nb').forEach((b, i) => renderFit($('canvas', b), list[i].shapes));
  $('#floors-empty').hidden = list.length > 0;
}
$('#floor-grid').addEventListener('click', async (e) => {
  const b = e.target.closest('.nb'); if (b) openFloor(await DB.get('floors', b.dataset.id));
});
$('#btn-new-floor').onclick = () => {
  openSheet(`<h3>Nouveau plan</h3><input class="field" id="fp-name" placeholder="Nom (ex. Appartement)" maxlength="60" autocomplete="off">
    <button class="btn-primary" id="fp-ok">Créer</button>`, (sh) => {
    $('#fp-ok', sh).onclick = async () => {
      const p = { id: uid(), name: $('#fp-name', sh).value.trim() || 'Sans titre', updated: Date.now(), shapes: [] };
      await DB.put('floors', p); closeSheet(); openFloor(p);
    };
    $('#fp-name', sh).focus();
  });
};

/* ---------- Édition ---------- */
function openFloor(p) {
  fl.plan = p; fl.sel = -1; fl.tmp = null; fl.undo = []; fl.redo = []; setTool('select');
  $('#fl-title').textContent = p.name; show('floored');
  requestAnimationFrame(() => { fitView(); fdraw(); fupdate(); });
}
function fsave() { clearTimeout(fl.saveT); fl.saveT = setTimeout(() => { fl.plan.updated = Date.now(); DB.put('floors', fl.plan); }, 400); }
function commit() { // à appeler avant toute modification
  fl.undo.push(JSON.stringify(fl.plan.shapes)); if (fl.undo.length > 100) fl.undo.shift(); fl.redo = [];
}
function fupdate() { $('#fl-undo').disabled = !fl.undo.length; $('#fl-redo').disabled = !fl.redo.length; $('#fl-del').disabled = fl.sel < 0; }
function setTool(t) { fl.tool = t; fl.sel = -1; $$('#fl-tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); fupdate(); fsched(); }
$('#fl-tools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTool(b.dataset.tool); });
$('#fl-undo').onclick = () => { if (!fl.undo.length) return; fl.redo.push(JSON.stringify(fl.plan.shapes)); fl.plan.shapes = JSON.parse(fl.undo.pop()); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-redo').onclick = () => { if (!fl.redo.length) return; fl.undo.push(JSON.stringify(fl.plan.shapes)); fl.plan.shapes = JSON.parse(fl.redo.pop()); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-del').onclick = () => { if (fl.sel < 0) return; commit(); fl.plan.shapes.splice(fl.sel, 1); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-back').onclick = async () => { clearTimeout(fl.saveT); fl.plan.updated = Date.now(); await DB.put('floors', fl.plan); show('floors'); };
addEventListener('keydown', (e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && $('#view-floored').classList.contains('active') && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) $('#fl-del').click(); });
addEventListener('resize', () => $('#view-floored').classList.contains('active') && fdraw());
dark.addEventListener('change', () => { $('#view-floored').classList.contains('active') && fdraw(); });

$('#fl-menu').onclick = () => {
  openSheet(`<h3>${esc(fl.plan.name)}</h3>
    <button class="btn-row" id="f-fit">Recentrer la vue</button>
    <button class="btn-row" id="f-rename">Renommer</button>
    <button class="btn-row" id="f-export">Exporter (PNG)</button>
    <button class="btn-row danger" id="f-clear">Tout effacer</button>
    <button class="btn-row danger" id="f-del">Supprimer le plan</button>`, (sh) => {
    $('#f-fit', sh).onclick = () => { fitView(); fdraw(); closeSheet(); };
    $('#f-rename', sh).onclick = () => { const n = prompt('Nom du plan', fl.plan.name); if (n && n.trim()) { fl.plan.name = n.trim(); $('#fl-title').textContent = fl.plan.name; fsave(); } closeSheet(); };
    $('#f-export', sh).onclick = () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; renderFit(c, fl.plan.shapes, 60);
      const a = document.createElement('a'); a.download = fl.plan.name + '.png'; a.href = c.toDataURL('image/png'); a.click(); closeSheet();
    };
    $('#f-clear', sh).onclick = () => { if (!confirm('Tout effacer sur ce plan ?')) return; commit(); fl.plan.shapes = []; fl.sel = -1; fupdate(); fdraw(); fsave(); closeSheet(); };
    $('#f-del', sh).onclick = async () => { if (!confirm(`Supprimer « ${fl.plan.name} » ?`)) return; clearTimeout(fl.saveT); await DB.del('floors', fl.plan.id); closeSheet(); show('floors'); };
  });
};

/* ---------- Saisie ---------- */
const toWorld = (e) => { const r = fc.getBoundingClientRect(); return [(e.clientX - r.left - fl.ox) / fl.z, (e.clientY - r.top - fl.oy) / fl.z]; };
const snap = (p) => [Math.round(p[0] / SNAP) * SNAP, Math.round(p[1] / SNAP) * SNAP];
const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
function shapeDist(s, p) {
  if (s.t === 'wall' || s.t === 'door' || s.t === 'win') return segDist(p, s.a, s.b);
  if (s.t === 'rect') {
    const [x1, y1] = s.a, [x2, y2] = s.b, c = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    const edge = Math.min(...c.map((q, i) => segDist(p, q, c[(i + 1) % 4])));
    const inside = p[0] > Math.min(x1, x2) && p[0] < Math.max(x1, x2) && p[1] > Math.min(y1, y2) && p[1] < Math.max(y1, y2);
    return inside ? Math.min(edge, 40 / fl.z) : edge;
  }
  if (s.t === 'text') return Math.abs(p[1] - s.p[1]) < 20 && p[0] > s.p[0] - 10 && p[0] < s.p[0] + s.s.length * 16 ? 0 : 1e9;
  if (s.t === 'pen') return Math.min(...s.pts.map((q, i) => (i ? segDist(p, s.pts[i - 1], q) : dist(p, q))));
  return 1e9;
}
function pick(p) {
  let best = -1, bd = 18 / fl.z;
  fl.plan.shapes.forEach((s, i) => { const d = shapeDist(s, p); if (d <= bd) { bd = d; best = i; } });
  return best;
}
function translate(s, dx, dy) {
  for (const k of ['a', 'b', 'p']) if (s[k]) s[k] = [s[k][0] + dx, s[k][1] + dy];
  if (s.pts) s.pts = s.pts.map((q) => [q[0] + dx, q[1] + dy]);
}
function twoFinger() {
  const [a, b] = [...fl.ptrs.values()], r = fc.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
}

fc.addEventListener('pointerdown', (e) => {
  e.preventDefault(); fc.setPointerCapture(e.pointerId);
  fl.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fl.ptrs.size === 2) { // pincement : annule le geste en cours
    fl.tmp = null; const t = twoFinger();
    fl.gest = { mode: 'pinch', d: t.d, z: fl.z, wx: (t.cx - fl.ox) / fl.z, wy: (t.cy - fl.oy) / fl.z }; fsched(); return;
  }
  if (fl.ptrs.size > 2) return;
  const raw = toWorld(e), p = snap(raw), r = fc.getBoundingClientRect();
  if (e.button === 1 || e.button === 2) { fl.gest = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: fl.ox, oy: fl.oy }; return; }
  const t = fl.tool;
  if (t === 'select') {
    const i = pick(raw); fl.sel = i; fupdate();
    if (i >= 0) fl.gest = { mode: 'move', start: p, orig: JSON.parse(JSON.stringify(fl.plan.shapes[i])), moved: false };
    else fl.gest = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: fl.ox, oy: fl.oy };
  } else if (t === 'text') {
    const s = prompt('Texte'); if (s && s.trim()) { commit(); fl.plan.shapes.push({ t: 'text', p, s: s.trim() }); fsave(); } fl.gest = null;
  } else if (t === 'pen') {
    fl.tmp = { t: 'pen', pts: [raw] }; fl.gest = { mode: 'draw' };
  } else {
    fl.tmp = { t, a: p, b: p }; fl.gest = { mode: 'draw' };
  }
  fsched();
});
fc.addEventListener('pointermove', (e) => {
  if (!fl.ptrs.has(e.pointerId)) return;
  fl.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = fl.gest; if (!g) return;
  if (g.mode === 'pinch' && fl.ptrs.size >= 2) {
    const t = twoFinger(); fl.z = Math.min(4, Math.max(0.05, g.z * t.d / g.d));
    fl.ox = t.cx - g.wx * fl.z; fl.oy = t.cy - g.wy * fl.z;
  } else if (g.mode === 'pan') { fl.ox = g.ox + e.clientX - g.sx; fl.oy = g.oy + e.clientY - g.sy; }
  else if (g.mode === 'move') {
    const p = snap(toWorld(e)), s = JSON.parse(JSON.stringify(g.orig)); translate(s, p[0] - g.start[0], p[1] - g.start[1]);
    if (p[0] !== g.start[0] || p[1] !== g.start[1]) { if (!g.moved) { g.moved = true; commit(); } fl.plan.shapes[fl.sel] = s; }
  } else if (g.mode === 'draw' && fl.tmp) {
    if (fl.tmp.t === 'pen') fl.tmp.pts.push(toWorld(e)); else fl.tmp.b = snap(toWorld(e));
  }
  fsched();
});
function fend(e) {
  fl.ptrs.delete(e.pointerId);
  const g = fl.gest;
  if (fl.ptrs.size === 1 && g && g.mode === 'pinch') { fl.gest = null; return; }
  if (fl.ptrs.size > 0) return;
  if (g && g.mode === 'draw' && fl.tmp) {
    const s = fl.tmp, ok = s.t === 'pen' ? s.pts.length > 1 : dist(s.a, s.b) >= SNAP;
    if (ok) { commit(); fl.plan.shapes.push(s); fsave(); }
  } else if (g && g.mode === 'move' && g.moved) fsave();
  fl.tmp = null; fl.gest = null; fupdate(); fsched();
}
fc.addEventListener('pointerup', fend);
fc.addEventListener('pointercancel', (e) => { fl.tmp = null; fl.gest = null; fl.ptrs.clear(); fsched(); });
fc.addEventListener('contextmenu', (e) => e.preventDefault());
fc.addEventListener('wheel', (e) => {
  e.preventDefault(); const r = fc.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
  const wx = (cx - fl.ox) / fl.z, wy = (cy - fl.oy) / fl.z;
  fl.z = Math.min(4, Math.max(0.05, fl.z * Math.exp(-e.deltaY * 0.002))); fl.ox = cx - wx * fl.z; fl.oy = cy - wy * fl.z; fsched();
}, { passive: false });
