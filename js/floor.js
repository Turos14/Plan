'use strict';
/* Plans dessinés : murs, pièces, lignes, pointillés, portes, fenêtres, texte, stylo, gomme. Unité = cm. */
const SNAP = 25;
const FCOLORS = [null, '#ff3b30', '#ff9500', '#34c759', '#007aff', '#af52de', '#8e8e93'];
const DEF_W = { wall: 12, rect: 12, line: 4, pen: 4 };
const fl = {
  plan: null, tool: 'select', lastDraw: 'wall', sel: -1, z: 0.5, ox: 0, oy: 0, tmp: null, undo: [], redo: [],
  ptrs: new Map(), gest: null, saveT: 0, cursor: null,
  emode: localStorage.getItem('fl-emode') || 'object', esize: +(localStorage.getItem('fl-esize') || 30),
};
const fc = $('#floor-canvas'), fx = fc.getContext('2d'), stage = $('#floor-stage');

const fmtLen = (cm) => (cm / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' m';
const dist = Geo.dist;
const LINEAR = ['wall', 'line', 'door', 'win'];
const wOf = (s) => s.w ?? DEF_W[s.t] ?? 4;

/* ---------- Rendu ---------- */
function shapeColors() { return { ink: css('--label'), acc: css('--accent'), bg: css('--bg-2'), dim: css('--label-2') }; }

function drawShape(c, s, z, col, hot) {
  const ink = hot ? col.acc : (s.color || col.ink), w = wOf(s);
  c.lineCap = 'square'; c.lineJoin = 'round'; c.strokeStyle = ink; c.fillStyle = ink;
  const dash = (on) => c.setLineDash(on ? [Math.max(w * 2, 6 / z), Math.max(w * 2, 6 / z) + w] : []);
  const label = (a, b, off = 1) => {
    const len = dist(a, b); if (len < 1) return;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
    c.save(); c.font = `${12 / z}px -apple-system, system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = col.dim; c.fillText(fmtLen(len), mx + nx * (w / 2 + 12 / z) * off, my + ny * (w / 2 + 12 / z) * off); c.restore();
  };
  if (s.t === 'wall' || s.t === 'line') {
    c.lineWidth = w; if (s.t === 'line') c.lineCap = 'round'; dash(s.dash);
    c.beginPath(); c.moveTo(...s.a); c.lineTo(...s.b); c.stroke(); c.setLineDash([]);
    if (s.t === 'wall' || s.cote) label(s.a, s.b);
  } else if (s.t === 'rect') {
    const [x1, y1] = s.a, [x2, y2] = s.b;
    c.fillStyle = (s.color || (hot ? col.acc : col.dim)) + (hot ? '26' : '18'); c.fillRect(x1, y1, x2 - x1, y2 - y1);
    c.lineWidth = w; dash(s.dash); c.strokeRect(x1, y1, x2 - x1, y2 - y1); c.setLineDash([]);
    label([x1, Math.min(y1, y2)], [x2, Math.min(y1, y2)], x2 > x1 ? -1 : 1); label([Math.min(x1, x2), y1], [Math.min(x1, x2), y2], y2 > y1 ? 1 : -1);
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
      const ang = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]), sg = s.flip ? 1 : -1;
      const ex = s.a[0] + Math.cos(ang + sg * Math.PI / 2) * L, ey = s.a[1] + Math.sin(ang + sg * Math.PI / 2) * L;
      c.lineWidth = 5; c.beginPath(); c.moveTo(...s.a); c.lineTo(ex, ey); c.stroke();
      c.lineWidth = 2.5; c.beginPath(); c.arc(s.a[0], s.a[1], L, ang + sg * Math.PI / 2, ang, s.flip); c.stroke();
    }
    c.restore();
  } else if (s.t === 'text') {
    c.save(); c.font = `600 ${s.size || 28}px -apple-system, system-ui, sans-serif`; c.textBaseline = 'middle'; c.fillText(s.s, s.p[0], s.p[1]); c.restore();
  } else if (s.t === 'pen') {
    c.lineCap = 'round'; c.lineWidth = w; dash(s.dash); c.beginPath(); s.pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
    if (s.pts.length === 1) c.lineTo(s.pts[0][0] + .1, s.pts[0][1]); c.stroke(); c.setLineDash([]);
  }
}

// Poignées d'édition de la forme sélectionnée
function handles(s) {
  if (!s) return [];
  if (LINEAR.includes(s.t)) return [s.a, s.b];
  if (s.t === 'rect') return [s.a, s.b, [s.a[0], s.b[1]], [s.b[0], s.a[1]]];
  return [];
}

function drawGrid(c, w, h, z, ox, oy, col) {
  const x0 = -ox / z, y0 = -oy / z, x1 = (w - ox) / z, y1 = (h - oy) / z;
  for (const [step, a] of [[SNAP * 2, .12], [100, .28]]) {
    if (step * z < 7) continue;
    c.strokeStyle = col.dim; c.globalAlpha = a; c.lineWidth = 1 / z; c.beginPath();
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
  for (const p of handles(fl.plan.shapes[fl.sel])) {
    fx.fillStyle = col.bg; fx.strokeStyle = col.acc; fx.lineWidth = 2.5 / z;
    fx.beginPath(); fx.arc(p[0], p[1], 8 / z, 0, 7); fx.fill(); fx.stroke();
  }
  if (fl.cursor && isFlEraser()) {
    fx.strokeStyle = col.dim; fx.lineWidth = 1.5 / z; fx.beginPath(); fx.arc(fl.cursor[0], fl.cursor[1], fl.esize, 0, 7); fx.stroke();
  }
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
      const p = { id: uid(), created: Date.now(), name: $('#fp-name', sh).value.trim() || 'Sans titre', updated: Date.now(), shapes: [] };
      await DB.put('floors', p); closeSheet(); openFloor(p);
    };
    $('#fp-name', sh).focus();
  });
};

/* ---------- Édition ---------- */
function openFloor(p) {
  fl.plan = p; fl.sel = -1; fl.tmp = null; fl.undo = []; fl.redo = []; flSetTool('select');
  $('#fl-title').textContent = p.name; show('floored');
  requestAnimationFrame(() => { if (p.locked && p.view) Object.assign(fl, p.view); else fitView(); flApplyLock(); fdraw(); fupdate(); });
}
// Verrouillage : plus de déplacement ni de zoom (doigts, molette, outil Main), le dessin reste possible
function flApplyLock() {
  const L = !!fl.plan.locked;
  $('#fl-lock').classList.toggle('on', L);
  $('#fl-lock').setAttribute('aria-label', L ? 'Déverrouiller le plan' : 'Verrouiller le plan');
}
$('#fl-lock').onclick = () => {
  const p = fl.plan; p.locked = !p.locked;
  if (p.locked) p.view = { z: fl.z, ox: fl.ox, oy: fl.oy }; else delete p.view;
  flApplyLock(); fsave(); toast(p.locked ? 'Plan verrouillé' : 'Plan déverrouillé');
};
const flLocked = () => { if (fl.plan && fl.plan.locked) { toast('Plan verrouillé'); return true; } return false; };
function fsave() { clearTimeout(fl.saveT); fl.saveT = setTimeout(() => { fl.plan.updated = Date.now(); DB.put('floors', fl.plan); }, 400); }
const fsnap = () => JSON.stringify(fl.plan.shapes);
function fpush(before) { fl.undo.push(before); if (fl.undo.length > 100) fl.undo.shift(); fl.redo = []; }
function commit() { fpush(fsnap()); } // à appeler avant toute modification
function fupdate() {
  $('#fl-undo').disabled = !fl.undo.length; $('#fl-redo').disabled = !fl.redo.length; $('#fl-del').disabled = fl.sel < 0;
  updateFlBar();
}
const isFlEraser = () => fl.tool === 'eraser' || (fl.gest && fl.gest.mode === 'erase');
function flSetTool(t) {
  if (!['select', 'eraser', 'hand'].includes(t)) fl.lastDraw = t;
  fl.tool = t; fl.sel = -1; fc.style.cursor = t === 'hand' ? 'grab' : ''; $$('#fl-tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); fupdate(); fsched();
}
function flToggleEraser() {
  flSetTool(fl.tool === 'eraser' ? fl.lastDraw : 'eraser');
  toast(fl.tool === 'eraser' ? `Gomme (${fl.emode === 'pixel' ? 'pixel' : 'objet'})` : $(`#fl-tools [data-tool="${fl.tool}"]`).textContent);
}
$('#fl-tools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) flSetTool(b.dataset.tool); });
$('#fl-undo').onclick = () => { if (!fl.undo.length) return; fl.redo.push(fsnap()); fl.plan.shapes = JSON.parse(fl.undo.pop()); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-redo').onclick = () => { if (!fl.redo.length) return; fl.undo.push(fsnap()); fl.plan.shapes = JSON.parse(fl.redo.pop()); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-del').onclick = () => { if (fl.sel < 0) return; commit(); fl.plan.shapes.splice(fl.sel, 1); fl.sel = -1; fupdate(); fdraw(); fsave(); };
$('#fl-back').onclick = async () => { clearTimeout(fl.saveT); fl.plan.updated = Date.now(); await DB.put('floors', fl.plan); show('floors'); };
addEventListener('keydown', (e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && $('#view-floored').classList.contains('active') && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) $('#fl-del').click(); });
addEventListener('resize', () => $('#view-floored').classList.contains('active') && fdraw());
dark.addEventListener('change', () => { $('#view-floored').classList.contains('active') && fdraw(); });
Geo.twoFingerTap(fc, flToggleEraser);

/* Barre flottante : options de la gomme, ou modification de la forme sélectionnée */
function updateFlBar() {
  const bar = $('#fl-bar'), s = fl.plan && fl.plan.shapes[fl.sel];
  if (fl.tool === 'eraser') {
    bar.hidden = false;
    bar.innerHTML = `<div class="seg txt"><button data-em="object" class="${fl.emode === 'object' ? 'on' : ''}">Objet</button><button data-em="pixel" class="${fl.emode === 'pixel' ? 'on' : ''}">Pixel</button></div>
      <span class="vsep"></span><span class="lbl-s">Taille</span><input type="range" id="fl-esize" min="5" max="150" value="${fl.esize}" aria-label="Taille de la gomme">`;
    return;
  }
  if (!s) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const thick = ['wall', 'rect', 'line', 'pen'].includes(s.t), dashable = ['wall', 'rect', 'line', 'pen'].includes(s.t);
  bar.innerHTML = `<div class="colors">${FCOLORS.map((c) => `<button data-c="${c || ''}" class="${(s.color || null) === c ? 'on' : ''}" style="background:${c || 'linear-gradient(135deg,#000 50%,#fff 50%)'}" aria-label="${c || 'auto'}"></button>`).join('')}</div>
    ${thick ? `<span class="vsep"></span><button class="icon-btn" data-a="thin" aria-label="Plus fin">−</button><span class="lbl-s">${wOf(s)} cm</span><button class="icon-btn" data-a="thick" aria-label="Plus épais">+</button>` : ''}
    ${dashable ? `<button class="chip ${s.dash ? 'on' : ''}" data-a="dash">${s.dash ? 'Pointillé' : 'Plein'}</button>` : ''}
    ${s.t === 'line' ? `<button class="chip ${s.cote ? 'on' : ''}" data-a="cote">Cote</button>` : ''}
    ${s.t === 'door' ? `<button class="chip" data-a="flip">Inverser</button>` : ''}
    ${s.t === 'text' ? `<button class="chip" data-a="edit">Modifier</button><button class="icon-btn" data-a="small">A−</button><button class="icon-btn" data-a="big">A+</button>` : ''}
    <button class="icon-btn" data-a="dup" aria-label="Dupliquer" title="Dupliquer">⧉</button>`;
}
$('#fl-bar').addEventListener('input', (e) => {
  if (e.target.id === 'fl-esize') { fl.esize = +e.target.value; localStorage.setItem('fl-esize', fl.esize); fl.cursor = fl.cursor || [(stage.clientWidth / 2 - fl.ox) / fl.z, (stage.clientHeight / 2 - fl.oy) / fl.z]; fsched(); }
});
$('#fl-bar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.em) { fl.emode = b.dataset.em; localStorage.setItem('fl-emode', fl.emode); updateFlBar(); return; }
  const s = fl.plan.shapes[fl.sel]; if (!s) return;
  const a = b.dataset.a, before = fsnap();
  if ('c' in b.dataset) { if (b.dataset.c) s.color = b.dataset.c; else delete s.color; }
  else if (a === 'thin' || a === 'thick') s.w = Math.max(1, Math.min(40, wOf(s) + (a === 'thin' ? -1 : 1) * (wOf(s) >= 10 ? 2 : 1)));
  else if (a === 'dash') s.dash = !s.dash;
  else if (a === 'cote') s.cote = !s.cote;
  else if (a === 'flip') s.flip = !s.flip;
  else if (a === 'small' || a === 'big') s.size = Math.max(12, Math.min(120, (s.size || 28) + (a === 'big' ? 6 : -6)));
  else if (a === 'edit') { const n = prompt('Texte', s.s); if (!n || !n.trim()) return; s.s = n.trim(); }
  else if (a === 'dup') { const d = JSON.parse(JSON.stringify(s)); translate(d, 50, 50); fl.plan.shapes.push(d); fl.sel = fl.plan.shapes.length - 1; }
  fpush(before); fupdate(); fdraw(); fsave();
});

$('#fl-menu').onclick = () => {
  openSheet(`<h3>${esc(fl.plan.name)}</h3>
    <button class="btn-row" id="f-fit">Recentrer la vue</button>
    <button class="btn-row" id="f-rename">Renommer</button>
    <button class="btn-row" id="f-export">Exporter (PNG)</button>
    <button class="btn-row" id="f-json">Exporter le plan (.json)</button>
    <button class="btn-row danger" id="f-clear">Tout effacer</button>
    <button class="btn-row danger" id="f-del">Supprimer le plan</button>`, (sh) => {
    $('#f-fit', sh).onclick = () => { if (flLocked()) return closeSheet(); fitView(); fdraw(); closeSheet(); };
    $('#f-rename', sh).onclick = () => { const n = prompt('Nom du plan', fl.plan.name); if (n && n.trim()) { fl.plan.name = n.trim(); $('#fl-title').textContent = fl.plan.name; fsave(); } closeSheet(); };
    $('#f-json', sh).onclick = () => { closeSheet(); Backup.exportItem('floors', fl.plan.id); };
    $('#f-export', sh).onclick = () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; renderFit(c, fl.plan.shapes, 60);
      const a = document.createElement('a'); a.download = fl.plan.name + '.png'; a.href = c.toDataURL('image/png'); a.click(); closeSheet();
    };
    $('#f-clear', sh).onclick = () => { if (!confirm('Tout effacer sur ce plan ?')) return; commit(); fl.plan.shapes = []; fl.sel = -1; fupdate(); fdraw(); fsave(); closeSheet(); };
    $('#f-del', sh).onclick = async () => { if (!confirm(`Supprimer « ${fl.plan.name} » ?`)) return; clearTimeout(fl.saveT); await DB.del('floors', fl.plan.id); closeSheet(); show('floors'); };
  });
};

/* ---------- Gomme ---------- */
function rectPoly(s) { const [x1, y1] = s.a, [x2, y2] = s.b; return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]; }
function flEraseAt(c) {
  const r = fl.esize, ss = fl.plan.shapes;
  if (fl.emode === 'object') {
    for (let i = ss.length - 1; i >= 0; i--) if (shapeDist(ss[i], c) < r + wOf(ss[i]) / 2) { ss.splice(i, 1); fl.gest.changed = true; }
    return;
  }
  // Gomme pixel : coupe murs, lignes, pièces (converties en murs) et traits de stylo
  const out = [];
  for (const s of ss) {
    const rr = r + wOf(s) / 2;
    const poly = s.t === 'wall' || s.t === 'line' ? [s.a, s.b] : s.t === 'pen' ? s.pts : s.t === 'rect' ? rectPoly(s) : null;
    const parts = poly && Geo.near(poly, c, rr) ? Geo.cut(poly, c, rr) : null;
    if (!parts) { out.push(s); continue; }
    fl.gest.changed = true;
    for (const p of parts) {
      if (s.t === 'pen') out.push({ ...s, pts: p });
      else if (s.t === 'rect') for (let i = 1; i < p.length; i++) {
        const piece = { t: 'wall', a: p[i - 1], b: p[i] }; for (const k of ['w', 'color', 'dash']) if (s[k] !== undefined) piece[k] = s[k];
        out.push(piece);
      } else out.push({ ...s, a: p[0], b: p[p.length - 1] });
    }
  }
  fl.plan.shapes = out;
}
function flEraseTo(c) {
  const g = fl.gest, from = g.last || c, n = Math.max(1, Math.ceil(dist(from, c) / Math.max(3, fl.esize / 2)));
  for (let i = 1; i <= n; i++) flEraseAt(Geo.lerp(from, c, i / n));
  g.last = c;
}

/* ---------- Saisie ---------- */
const toWorld = (e) => { const r = fc.getBoundingClientRect(); return [(e.clientX - r.left - fl.ox) / fl.z, (e.clientY - r.top - fl.oy) / fl.z]; };
const gridSnap = (p) => [Math.round(p[0] / SNAP) * SNAP, Math.round(p[1] / SNAP) * SNAP];
// Aimant : extrémités des formes existantes en priorité, sinon la grille
function snap(p, skip = -1) {
  let best = null, bd = 14 / fl.z;
  fl.plan.shapes.forEach((s, i) => { if (i !== skip) for (const q of handles(s)) { const d = dist(p, q); if (d < bd) { bd = d; best = [q[0], q[1]]; } } });
  return best || gridSnap(p);
}
function shapeDist(s, p) {
  if (LINEAR.includes(s.t)) return Geo.segDist(p, s.a, s.b);
  if (s.t === 'rect') {
    const [x1, y1] = s.a, [x2, y2] = s.b, edge = Geo.polyDist(p, rectPoly(s));
    const inside = p[0] > Math.min(x1, x2) && p[0] < Math.max(x1, x2) && p[1] > Math.min(y1, y2) && p[1] < Math.max(y1, y2);
    return inside ? Math.min(edge, 40 / fl.z) : edge;
  }
  if (s.t === 'text') { const w = s.s.length * (s.size || 28) * 0.58, h = (s.size || 28) * 0.7; return Math.abs(p[1] - s.p[1]) < h && p[0] > s.p[0] - 10 && p[0] < s.p[0] + w ? 0 : 1e9; }
  if (s.t === 'pen') return Geo.polyDist(p, s.pts);
  return 1e9;
}
function pick(p) {
  let best = -1, bd = 18 / fl.z;
  fl.plan.shapes.forEach((s, i) => { const d = shapeDist(s, p); if (d <= bd) { bd = d; best = i; } });
  return best;
}
function pickHandle(p) {
  const hs = handles(fl.plan.shapes[fl.sel]);
  for (let i = 0; i < hs.length; i++) if (dist(p, hs[i]) < 22 / fl.z) return i;
  return -1;
}
function setHandle(s, h, p) {
  if (h === 0) s.a = p; else if (h === 1) s.b = p;
  else if (h === 2) { s.a = [p[0], s.a[1]]; s.b = [s.b[0], p[1]]; } // coin (a.x, b.y)
  else if (h === 3) { s.b = [p[0], s.b[1]]; s.a = [s.a[0], p[1]]; } // coin (b.x, a.y)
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
    if (fl.gest && fl.gest.before && fl.gest.changed) fl.plan.shapes = JSON.parse(fl.gest.before);
    fl.tmp = null;
    if (fl.plan.locked) { fl.gest = { mode: 'none' }; fsched(); return; } // verrouillé : pas de zoom
    const t = twoFinger();
    fl.gest = { mode: 'pinch', d: t.d, z: fl.z, wx: (t.cx - fl.ox) / fl.z, wy: (t.cy - fl.oy) / fl.z }; fsched(); return;
  }
  if (fl.ptrs.size > 2) return;
  const raw = toWorld(e), t = fl.tool;
  if (e.button === 1 || e.button === 2 || t === 'hand') { if (flLocked()) { fl.gest = null; return; } fl.gest = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: fl.ox, oy: fl.oy }; return; }
  if (t === 'eraser' || (e.pointerType === 'pen' && (e.buttons & 32))) { // bouton gomme d'un stylet
    fl.gest = { mode: 'erase', before: fsnap(), changed: false }; fl.cursor = raw; flEraseTo(raw);
  } else if (t === 'select') {
    const h = fl.sel >= 0 ? pickHandle(raw) : -1;
    if (h >= 0) fl.gest = { mode: 'handle', h, before: fsnap(), moved: false };
    else {
      const i = pick(raw); fl.sel = i; fupdate();
      if (i >= 0) fl.gest = { mode: 'move', start: gridSnap(raw), orig: JSON.parse(JSON.stringify(fl.plan.shapes[i])), moved: false };
      else fl.gest = null; // le déplacement de la page se fait uniquement avec l'outil Main
    }
  } else if (t === 'text') {
    const s = prompt('Texte'); if (s && s.trim()) { commit(); fl.plan.shapes.push({ t: 'text', p: gridSnap(raw), s: s.trim() }); fsave(); } fl.gest = null;
    fl.ptrs.clear(); fupdate();
  } else if (t === 'pen') {
    fl.tmp = { t: 'pen', pts: [raw] }; fl.gest = { mode: 'draw' };
  } else {
    const p = snap(raw);
    fl.tmp = t === 'dash' ? { t: 'line', dash: true, a: p, b: p } : { t, a: p, b: p }; fl.gest = { mode: 'draw' };
  }
  fsched();
});
fc.addEventListener('pointermove', (e) => {
  if (isFlEraser() && e.pointerType !== 'touch') { fl.cursor = toWorld(e); if (!fl.gest) fsched(); }
  if (!fl.ptrs.has(e.pointerId)) return;
  fl.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = fl.gest; if (!g) return;
  if (g.mode === 'pinch' && fl.ptrs.size >= 2) {
    const t = twoFinger(); fl.z = Math.min(4, Math.max(0.05, g.z * t.d / g.d));
    fl.ox = t.cx - g.wx * fl.z; fl.oy = t.cy - g.wy * fl.z;
  } else if (g.mode === 'pan') { fl.ox = g.ox + e.clientX - g.sx; fl.oy = g.oy + e.clientY - g.sy; }
  else if (g.mode === 'erase') { fl.cursor = toWorld(e); flEraseTo(fl.cursor); }
  else if (g.mode === 'handle') {
    const s = fl.plan.shapes[fl.sel], hs = handles(s), other = g.h < 2 ? hs[1 - g.h] : null;
    let p = snap(toWorld(e), fl.sel); if (other && dist(p, other) > 0) p = s.t !== 'rect' && !snapHit(p) ? gridSnap(Geo.snapAngle(other, p)) : p;
    if (!g.moved) { g.moved = true; fpush(g.before); }
    setHandle(s, g.h, p);
  } else if (g.mode === 'move') {
    const p = gridSnap(toWorld(e)), s = JSON.parse(JSON.stringify(g.orig)); translate(s, p[0] - g.start[0], p[1] - g.start[1]);
    if (p[0] !== g.start[0] || p[1] !== g.start[1]) { if (!g.moved) { g.moved = true; commit(); } fl.plan.shapes[fl.sel] = s; }
  } else if (g.mode === 'draw' && fl.tmp) {
    if (fl.tmp.t === 'pen') fl.tmp.pts.push(toWorld(e));
    else { const p = snap(toWorld(e)); fl.tmp.b = fl.tmp.t === 'rect' || snapHit(p) ? p : gridSnap(Geo.snapAngle(fl.tmp.a, p)); }
  }
  fsched();
});
// vrai si p est exactement sur une extrémité existante (aimant)
const snapHit = (p) => fl.plan.shapes.some((s) => handles(s).some((q) => q[0] === p[0] && q[1] === p[1]));
function fend(e) {
  fl.ptrs.delete(e.pointerId);
  const g = fl.gest;
  if (fl.ptrs.size === 1 && g && g.mode === 'pinch') { fl.gest = null; return; }
  if (fl.ptrs.size > 0) return;
  if (g && g.mode === 'draw' && fl.tmp) {
    const s = fl.tmp, ok = s.t === 'pen' ? s.pts.length > 1 : dist(s.a, s.b) >= SNAP;
    if (ok) { commit(); fl.plan.shapes.push(s); fsave(); }
  } else if (g && g.mode === 'erase') { if (g.changed) { fpush(g.before); fsave(); } if (e.pointerType === 'touch') fl.cursor = null; }
  else if (g && (g.mode === 'move' || g.mode === 'handle') && g.moved) fsave();
  fl.tmp = null; fl.gest = null; fupdate(); fsched();
}
fc.addEventListener('pointerup', fend);
fc.addEventListener('pointercancel', () => { fl.tmp = null; fl.gest = null; fl.ptrs.clear(); fsched(); });
fc.addEventListener('pointerleave', (e) => { if (!fl.gest && e.pointerType !== 'touch') { fl.cursor = null; fsched(); } });
fc.addEventListener('contextmenu', (e) => e.preventDefault());
fc.addEventListener('wheel', (e) => {
  e.preventDefault(); if (fl.plan.locked) return; const r = fc.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
  const wx = (cx - fl.ox) / fl.z, wy = (cy - fl.oy) / fl.z;
  fl.z = Math.min(4, Math.max(0.05, fl.z * Math.exp(-e.deltaY * 0.002))); fl.ox = cx - wx * fl.z; fl.oy = cy - wy * fl.z; fsched();
}, { passive: false });
