'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PW = 800, PH = 1100; // taille logique d'une page
const COLORS = ['auto', '#ff3b30', '#ff9500', '#34c759', '#007aff', '#af52de', '#8e8e93'];
const COVERS = ['#007aff', '#ff3b30', '#ff9500', '#34c759', '#af52de', '#5856d6', '#30b0c7', '#8e8e93'];
const TEMPLATES = { blank: 'Uni', lined: 'Lignes', grid: 'Grille', dots: 'Points' };
const dark = matchMedia('(prefers-color-scheme: dark)');
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

const state = {
  nbs: [], nb: null, pi: 0,
  tool: 'pen', color: 'auto', size: 3,
  finger: localStorage.getItem('finger') === '1',
  hist: {}, // pageId -> { undo:[], redo:[] }
};
document.body.classList.toggle('finger', state.finger);

/* ---------- Dessin ---------- */
const inkColor = (c, tool) => (c === 'auto' ? (tool === 'highlighter' ? '#ffcc00' : css('--ink-auto')) : c);

function drawBackground(ctx, tpl, w, h, k) {
  ctx.fillStyle = css('--paper');
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = css('--paper-line');
  ctx.fillStyle = css('--paper-line');
  ctx.lineWidth = Math.max(1, k * 0.8);
  ctx.beginPath();
  if (tpl === 'lined') for (let y = 90; y < PH; y += 34) { ctx.moveTo(0, y * k); ctx.lineTo(w, y * k); }
  if (tpl === 'grid') {
    for (let y = 30; y < PH; y += 30) { ctx.moveTo(0, y * k); ctx.lineTo(w, y * k); }
    for (let x = 30; x < PW; x += 30) { ctx.moveTo(x * k, 0); ctx.lineTo(x * k, h); }
  }
  ctx.stroke();
  if (tpl === 'dots') for (let y = 30; y < PH; y += 30) for (let x = 30; x < PW; x += 30) {
    ctx.beginPath(); ctx.arc(x * k, y * k, 1.4 * k, 0, 7); ctx.fill();
  }
}

function drawStroke(ctx, s, k) {
  const p = s.pts; if (!p.length) return;
  const hl = s.tool === 'highlighter', straight = s.tool === 'line';
  ctx.strokeStyle = ctx.fillStyle = inkColor(s.color, s.tool);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.globalAlpha = hl ? 0.35 : 1;
  const base = s.size * (hl ? 4 : 1) * k;
  if (s.dash) ctx.setLineDash([Math.max(base * 1.5, 6 * k), base * 2.2 + 6 * k]);
  if (p.length === 1) {
    ctx.beginPath(); ctx.arc(p[0][0] * k, p[0][1] * k, base / 2, 0, 7); ctx.fill();
  } else if (hl || straight || s.dash) { // épaisseur constante, un seul tracé
    ctx.lineWidth = base; if (hl) ctx.lineCap = 'square';
    ctx.beginPath(); ctx.moveTo(p[0][0] * k, p[0][1] * k);
    if (straight) for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0] * k, p[i][1] * k);
    else {
      for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0] * k, p[i][1] * k, (p[i][0] + p[i + 1][0]) / 2 * k, (p[i][1] + p[i + 1][1]) / 2 * k);
      ctx.lineTo(p[p.length - 1][0] * k, p[p.length - 1][1] * k);
    }
    ctx.stroke();
  } else { // stylo : épaisseur selon la pression
    let sx = p[0][0], sy = p[0][1];
    for (let i = 1; i < p.length; i++) {
      const last = i === p.length - 1;
      const ex = last ? p[i][0] : (p[i][0] + p[i + 1][0]) / 2;
      const ey = last ? p[i][1] : (p[i][1] + p[i + 1][1]) / 2;
      ctx.lineWidth = base * (0.4 + 1.2 * (p[i][2] ?? 0.5));
      ctx.beginPath(); ctx.moveTo(sx * k, sy * k);
      ctx.quadraticCurveTo(p[i][0] * k, p[i][1] * k, ex * k, ey * k);
      ctx.stroke();
      sx = ex; sy = ey;
    }
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;
}

function renderPage(ctx, page, w, h, live) {
  const k = w / PW;
  drawBackground(ctx, page.template, w, h, k);
  for (const s of page.strokes) drawStroke(ctx, s, k);
  if (live) drawStroke(ctx, live, k);
}

/* ---------- Navigation ---------- */
function show(view) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  document.body.classList.toggle('editing', view === 'editor' || view === 'floored' || view === 'box');
  if ((view === 'library' || view === 'floors' || view === 'boxes') && typeof Backup !== 'undefined') Backup.auto();
  if (view === 'library') renderLibrary();
  if (view === 'floors') renderFloors();
  if (view === 'boxes') renderBoxes();
}
$$('#tabbar button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));

/* ---------- Feuille modale ---------- */
function openSheet(html, mount) {
  const sh = $('#sheet');
  sh.innerHTML = html; sh.hidden = false; $('#sheet-backdrop').hidden = false;
  mount && mount(sh);
  return sh;
}
function closeSheet() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#sheet').innerHTML = ''; }
$('#sheet-backdrop').addEventListener('click', closeSheet);
function pickOpts(container, onPick) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', container).forEach((x) => x.classList.toggle('on', x === b));
    onPick(b.dataset.v);
  });
}

/* ---------- Bibliothèque ---------- */
const fmtDate = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

async function renderLibrary() {
  state.nbs = (await DB.all('notebooks')).sort((a, b) => b.updated - a.updated);
  const g = $('#notebook-grid');
  g.innerHTML = state.nbs.map((n) => `
    <button class="nb" data-id="${n.id}">
      <div class="cover" style="background:${n.color}"><strong>${esc(n.name)}</strong></div>
      <div class="name">${esc(n.name)}</div>
      <div class="meta">${n.pages.length} page${n.pages.length > 1 ? 's' : ''} · ${fmtDate(n.updated)}</div>
    </button>`).join('');
  $('#library-empty').hidden = state.nbs.length > 0;
}
$('#notebook-grid').addEventListener('click', (e) => {
  const b = e.target.closest('.nb'); if (b) openNotebook(b.dataset.id);
});

$('#btn-new-notebook').addEventListener('click', () => {
  let color = COVERS[0], tpl = 'lined';
  openSheet(`
    <h3>Nouveau carnet</h3>
    <input class="field" id="nb-name" placeholder="Titre" maxlength="60" autocomplete="off">
    <label class="lbl">Couverture</label>
    <div class="opts" id="o-cover">${COVERS.map((c, i) => `<button data-v="${c}" style="background:${c}" class="${i ? '' : 'on'}" aria-label="${c}"></button>`).join('')}</div>
    <label class="lbl">Papier</label>
    <div class="opts tpl" id="o-tpl">${Object.entries(TEMPLATES).map(([k, v]) => `<button data-v="${k}" class="${k === tpl ? 'on' : ''}">${v}</button>`).join('')}</div>
    <button class="btn-primary" id="nb-ok">Créer</button>`, (sh) => {
    pickOpts($('#o-cover', sh), (v) => (color = v));
    pickOpts($('#o-tpl', sh), (v) => (tpl = v));
    $('#nb-ok', sh).onclick = async () => {
      const nb = { id: uid(), created: Date.now(), name: $('#nb-name', sh).value.trim() || 'Sans titre', color, template: tpl, updated: Date.now(),
        pages: [{ id: uid(), template: tpl, strokes: [] }] };
      await DB.put('notebooks', nb); closeSheet(); openNotebook(nb.id);
    };
    $('#nb-name', sh).focus();
  });
});

/* ---------- Éditeur ---------- */
const canvas = $('#canvas');
const ctx = canvas.getContext('2d');
let live = null, raf = 0, saveT = 0;
// g = geste en cours : { mode: 'draw'|'erase'|'lasso'|'move', ... }
let g = null, lasso = null, sel = [], cursor = null;
state.esize = +(localStorage.getItem('esize') || 14);
state.emode = localStorage.getItem('emode') || 'object';
state.lastDraw = 'pen';

const page = () => state.nb.pages[state.pi];
const hist = () => (state.hist[page().id] ||= { undo: [], redo: [] });
const snapshot = () => JSON.stringify(page().strokes);
function pushUndo(before) { const h = hist(); h.undo.push(before); if (h.undo.length > 80) h.undo.shift(); h.redo = []; }

async function openNotebook(id) {
  state.nb = await DB.get('notebooks', id); state.pi = 0; sel = []; setTool(state.tool);
  $('#ed-title').textContent = state.nb.name;
  show('editor');
  requestAnimationFrame(() => { layout(); updateUI(); applyLock(); $('#page-scroll').scrollTop = page().scroll || 0; });
}

function layout() {
  const w = $('#page-wrap').clientWidth, dpr = Math.min(devicePixelRatio || 1, 3);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * dpr * PH / PW);
  draw();
}
function selBox() {
  if (!sel.length) return null;
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const i of sel) { const s = page().strokes[i], q = Geo.bbox(s.pts), m = s.size * (s.tool === 'highlighter' ? 2 : 0.5);
    b = [Math.min(b[0], q[0] - m), Math.min(b[1], q[1] - m), Math.max(b[2], q[2] + m), Math.max(b[3], q[3] + m)]; }
  return [b[0] - 8, b[1] - 8, b[2] + 8, b[3] + 8];
}
function draw() {
  renderPage(ctx, page(), canvas.width, canvas.height, live);
  const k = canvas.width / PW, acc = css('--accent');
  ctx.save(); ctx.strokeStyle = acc; ctx.lineWidth = 1.5 * k * 1.5; ctx.setLineDash([6 * k, 5 * k]);
  if (lasso && lasso.length > 1) {
    ctx.fillStyle = acc + '14'; ctx.beginPath(); lasso.forEach((p, i) => (i ? ctx.lineTo(p[0] * k, p[1] * k) : ctx.moveTo(p[0] * k, p[1] * k)));
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  const b = selBox();
  if (b) { ctx.fillStyle = acc + '10'; ctx.fillRect(b[0] * k, b[1] * k, (b[2] - b[0]) * k, (b[3] - b[1]) * k); ctx.strokeRect(b[0] * k, b[1] * k, (b[2] - b[0]) * k, (b[3] - b[1]) * k); }
  ctx.setLineDash([]);
  if (cursor && isEraser()) { ctx.lineWidth = 1.5 * k; ctx.strokeStyle = css('--label-2'); ctx.beginPath(); ctx.arc(cursor[0] * k, cursor[1] * k, state.esize * k, 0, 7); ctx.stroke(); }
  ctx.restore();
}
function schedule() { raf || (raf = requestAnimationFrame(() => { raf = 0; draw(); })); }
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { state.nb.updated = Date.now(); DB.put('notebooks', state.nb); }, 400);
}
function updateUI() {
  const h = hist();
  $('#undo').disabled = !h.undo.length; $('#redo').disabled = !h.redo.length;
  $('#pg-count').textContent = `${state.pi + 1} / ${state.nb.pages.length}`;
  $('#pg-prev').disabled = state.pi === 0;
  $('#pg-next').textContent = state.pi === state.nb.pages.length - 1 ? '+' : '›';
  updateSelBar();
}
function gotoPage(i) {
  state.pi = i; live = null; sel = []; lasso = null; layout(); updateUI(); $('#page-scroll').scrollTop = page().scroll || 0; applyLock();
}
// Verrouillage de la page : plus aucun défilement (doigt, molette, outil Main), le dessin reste possible
function applyLock() {
  const L = !!page().locked;
  $('#view-editor').classList.toggle('locked', L);
  $('#ed-lock').classList.toggle('on', L);
  $('#ed-lock').setAttribute('aria-label', L ? 'Déverrouiller la page' : 'Verrouiller la page');
}
$('#ed-lock').onclick = () => {
  const p = page(); p.locked = !p.locked;
  if (p.locked) p.scroll = $('#page-scroll').scrollTop; else delete p.scroll;
  applyLock(); save(); toast(p.locked ? 'Page verrouillée' : 'Page déverrouillée');
};
function addPage() {
  state.nb.pages.push({ id: uid(), template: state.nb.template, strokes: [] }); save(); gotoPage(state.nb.pages.length - 1);
}
$('#pg-prev').onclick = () => gotoPage(state.pi - 1);
$('#pg-next').onclick = () => (state.pi === state.nb.pages.length - 1 ? addPage() : gotoPage(state.pi + 1));
$('#ed-back').onclick = async () => { if (!state.nb) return show('library'); clearTimeout(saveT); state.nb.updated = Date.now(); await DB.put('notebooks', state.nb); show('library'); };
addEventListener('resize', () => state.nb && $('#view-editor').classList.contains('active') && layout());
dark.addEventListener('change', () => { $('#view-editor').classList.contains('active') && draw(); });

// Outils
const isEraser = () => state.tool === 'eraser' || (g && g.mode === 'erase');
function setTool(t) {
  if (!['eraser', 'lasso', 'hand'].includes(t)) state.lastDraw = t;
  state.tool = t; sel = []; lasso = null;
  $$('#tools button').forEach((x) => x.classList.toggle('on', x.dataset.tool === t));
  const er = t === 'eraser';
  const nodraw = t === 'lasso' || t === 'hand';
  $('#colors').hidden = er || nodraw; $('#eraser-mode').hidden = !er; $('#size').hidden = nodraw;
  canvas.style.cursor = t === 'hand' ? 'grab' : '';
  $('#size').min = er ? 4 : 1; $('#size').max = er ? 60 : 24; $('#size').value = er ? state.esize : state.size;
  $$('#eraser-mode button').forEach((b) => b.classList.toggle('on', b.dataset.m === state.emode));
  updateSelBar(); schedule();
}
function toggleEraser() {
  setTool(state.tool === 'eraser' ? state.lastDraw : 'eraser');
  toast(state.tool === 'eraser' ? `Gomme (${state.emode === 'pixel' ? 'pixel' : 'objet'})` : 'Crayon');
}
$('#tools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTool(b.dataset.tool); });
$('#eraser-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.emode = b.dataset.m; localStorage.setItem('emode', state.emode); setTool('eraser');
});
function buildColors() {
  $('#colors').innerHTML = COLORS.map((c) => {
    const bg = c === 'auto' ? 'linear-gradient(135deg,#000 50%,#fff 50%)' : c;
    return `<button data-c="${c}" style="background:${bg}" class="${c === state.color ? 'on' : ''}" aria-label="${c}"></button>`;
  }).join('');
}
buildColors();
$('#colors').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.color = b.dataset.c; buildColors();
});
$('#size').addEventListener('input', (e) => {
  if (state.tool === 'eraser') { state.esize = +e.target.value; localStorage.setItem('esize', state.esize); cursor = cursor || [PW / 2, 200]; schedule(); }
  else state.size = +e.target.value;
});
Geo.twoFingerTap(canvas, toggleEraser);

// Barre de modification de la sélection (lasso)
function updateSelBar() {
  const bar = $('#sel-bar'); bar.hidden = !sel.length; if (!sel.length) return;
  const ss = sel.map((i) => page().strokes[i]), dash = ss.every((s) => s.dash);
  bar.innerHTML = `<div class="colors">${COLORS.map((c) => `<button data-c="${c}" style="background:${c === 'auto' ? 'linear-gradient(135deg,#000 50%,#fff 50%)' : c}" aria-label="${c}"></button>`).join('')}</div>
    <span class="vsep"></span>
    <button class="icon-btn" data-a="thin" aria-label="Plus fin">−</button><button class="icon-btn" data-a="thick" aria-label="Plus épais">+</button>
    <button class="chip ${dash ? 'on' : ''}" data-a="dash">${dash ? 'Pointillé' : 'Plein'}</button>
    <button class="icon-btn" data-a="dup" aria-label="Dupliquer" title="Dupliquer">⧉</button>
    <button class="icon-btn danger" data-a="del" aria-label="Supprimer" title="Supprimer">🗑</button>`;
}
$('#sel-bar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !sel.length) return;
  const before = snapshot(), ss = page().strokes, a = b.dataset.a;
  if (b.dataset.c) sel.forEach((i) => (ss[i].color = b.dataset.c));
  else if (a === 'thin' || a === 'thick') sel.forEach((i) => (ss[i].size = Math.max(1, Math.min(24, ss[i].size + (a === 'thin' ? -1 : 1)))));
  else if (a === 'dash') { const on = !sel.every((i) => ss[i].dash); sel.forEach((i) => (ss[i].dash = on)); }
  else if (a === 'dup') {
    const n = ss.length; sel.forEach((i) => ss.push({ ...ss[i], pts: ss[i].pts.map((p) => [p[0] + 20, p[1] + 20, ...p.slice(2)]) }));
    sel = sel.map((_, j) => n + j);
  } else if (a === 'del') { page().strokes = ss.filter((_, i) => !sel.includes(i)); sel = []; }
  pushUndo(before); draw(); updateUI(); save();
});

// Historique
$('#undo').onclick = () => {
  const h = hist(); if (!h.undo.length) return;
  h.redo.push(snapshot()); page().strokes = JSON.parse(h.undo.pop()); sel = []; draw(); updateUI(); save();
};
$('#redo').onclick = () => {
  const h = hist(); if (!h.redo.length) return;
  h.undo.push(snapshot()); page().strokes = JSON.parse(h.redo.pop()); sel = []; draw(); updateUI(); save();
};

// Gommes
const reach = (s) => (s.tool === 'highlighter' ? s.size * 2 : s.size / 2);
function eraseObject(c) {
  const ss = page().strokes, r = state.esize;
  for (let i = ss.length - 1; i >= 0; i--) {
    const rr = r + reach(ss[i]);
    if (Geo.near(ss[i].pts, c, rr) && Geo.polyDist(c, ss[i].pts) < rr) { ss.splice(i, 1); g.changed = true; }
  }
}
function erasePixel(c) {
  const out = []; let changed = false;
  for (const s of page().strokes) {
    const rr = state.esize + reach(s);
    const parts = Geo.near(s.pts, c, rr) ? Geo.cut(s.pts, c, rr) : null;
    if (!parts) { out.push(s); continue; }
    changed = true; for (const p of parts) out.push({ ...s, pts: p });
  }
  if (changed) { page().strokes = out; g.changed = true; }
}
function eraseTo(c) { // échantillonne entre deux positions pour ne rien rater
  const from = g.last || c, n = Math.max(1, Math.ceil(Geo.dist(from, c) / Math.max(2, state.esize / 2)));
  for (let i = 1; i <= n; i++) {
    const p = Geo.lerp(from, c, i / n);
    state.emode === 'pixel' ? erasePixel(p) : eraseObject(p);
  }
  g.last = c;
}

// Saisie
const pos = (e) => {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width * PW, (e.clientY - r.top) / r.height * PH];
};
const pens = new Set();
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    pens.add(e.pointerId);
    if (!state.finger) return;
    if (pens.size > 1) { live = null; lasso = null; g = null; schedule(); return; } // 2 doigts : pas de tracé
  }
  if (e.button > 0 && !(e.buttons & 32)) return;
  e.preventDefault(); canvas.setPointerCapture(e.pointerId);
  const c = pos(e), t = state.tool;
  // bouton gomme d'un stylet (Surface Pen, Wacom…) : gomme temporaire
  if (t === 'eraser' || (e.pointerType === 'pen' && (e.buttons & 32))) {
    g = { mode: 'erase', before: snapshot(), changed: false }; cursor = c; eraseTo(c);
  } else if (t === 'hand') { // outil Main : déplace la page (sauf si verrouillée)
    if (page().locked) { toast('Page verrouillée'); return; }
    g = { mode: 'pan', sy: e.clientY, st: $('#page-scroll').scrollTop };
  } else if (t === 'lasso') {
    const b = selBox();
    if (b && c[0] > b[0] && c[0] < b[2] && c[1] > b[1] && c[1] < b[3]) {
      g = { mode: 'move', start: c, before: snapshot(), orig: sel.map((i) => page().strokes[i].pts) };
    } else { sel = []; lasso = [c]; g = { mode: 'lasso' }; updateSelBar(); }
  } else {
    const p = [c[0], c[1], e.pointerType === 'pen' ? e.pressure : 0.5];
    if (t === 'line' || t === 'dash') live = { tool: 'line', dash: t === 'dash', color: state.color, size: state.size, pts: [p, p] };
    else live = { tool: t, color: state.color, size: state.size, pts: [p] };
    g = { mode: 'draw' };
  }
  schedule();
});
canvas.addEventListener('pointermove', (e) => {
  if (isEraser() && e.pointerType !== 'touch') { cursor = pos(e); if (!g) schedule(); }
  if (!g) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of evs) {
    const c = pos(ev);
    if (g.mode === 'pan') { $('#page-scroll').scrollTop = g.st - (ev.clientY - g.sy); continue; }
    if (g.mode === 'erase') { cursor = c; eraseTo(c); }
    else if (g.mode === 'lasso') lasso.push(c);
    else if (g.mode === 'move') {
      const dx = c[0] - g.start[0], dy = c[1] - g.start[1];
      sel.forEach((i, j) => (page().strokes[i].pts = g.orig[j].map((p) => [p[0] + dx, p[1] + dy, ...p.slice(2)])));
      g.moved = true;
    } else if (live && live.tool === 'line') live.pts[1] = [...Geo.snapAngle(live.pts[0], c), 0.5];
    else if (live) live.pts.push([c[0], c[1], ev.pointerType === 'pen' ? ev.pressure : 0.5]);
  }
  schedule();
});
const end = (e) => {
  pens.delete(e.pointerId);
  if (!g) return;
  if (g.mode === 'pan') { g = null; return; }
  if (g.mode === 'draw' && live) {
    if (live.tool !== 'line' || Geo.dist(live.pts[0], live.pts[1]) > 2) { pushUndo(snapshot()); page().strokes.push(live); }
    live = null;
  } else if (g.mode === 'erase') { if (g.changed) pushUndo(g.before); if (e.pointerType === 'touch') cursor = null; }
  else if (g.mode === 'move') { if (g.moved) pushUndo(g.before); }
  else if (g.mode === 'lasso') {
    if (lasso.length > 2) sel = page().strokes.map((s, i) => [s, i]).filter(([s]) => {
      const pts = s.tool === 'line' ? [s.pts[0], Geo.lerp(s.pts[0], s.pts[s.pts.length - 1], 0.5), s.pts[s.pts.length - 1]] : s.pts;
      return pts.filter((p) => Geo.inPoly(p, lasso)).length / pts.length >= 0.5;
    }).map(([, i]) => i);
    lasso = null;
  }
  g = null; draw(); updateUI(); save();
};
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', (e) => { pens.delete(e.pointerId); live = null; lasso = null; g = null; draw(); });
canvas.addEventListener('pointerleave', (e) => { if (!g && e.pointerType !== 'touch') { cursor = null; schedule(); } });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Menus
function templateSheet() {
  openSheet(`<h3>Papier de la page</h3>
    <div class="opts tpl" id="o-tpl">${Object.entries(TEMPLATES).map(([k, v]) => `<button data-v="${k}" class="${k === page().template ? 'on' : ''}">${v}</button>`).join('')}</div>`, (sh) =>
    pickOpts($('#o-tpl', sh), (v) => { page().template = v; draw(); save(); closeSheet(); }));
}
function pagesSheet() {
  openSheet(`<h3>Pages</h3><div class="thumbs" id="thumbs"></div><button class="btn-primary" id="add-pg">Ajouter une page</button>`, (sh) => {
    const box = $('#thumbs', sh);
    state.nb.pages.forEach((p, i) => {
      const b = document.createElement('button'); b.className = i === state.pi ? 'on' : '';
      const c = document.createElement('canvas'); c.width = 160; c.height = Math.round(160 * PH / PW);
      renderPage(c.getContext('2d'), p, c.width, c.height);
      b.append(c, String(i + 1)); b.onclick = () => { closeSheet(); gotoPage(i); }; box.append(b);
    });
    $('#add-pg', sh).onclick = () => { closeSheet(); addPage(); };
  });
}
$('#ed-pages').onclick = pagesSheet;
$('#ed-menu').onclick = () => {
  openSheet(`<h3>${esc(state.nb.name)}</h3>
    <button class="btn-row toggle" id="m-finger"><span>Dessiner au doigt</span><span>${state.finger ? 'Activé' : 'Désactivé'}</span></button>
    <button class="btn-row" id="m-tpl">Changer le papier</button>
    <button class="btn-row" id="m-rename">Renommer le carnet</button>
    <button class="btn-row" id="m-export">Exporter la page (PNG)</button>
    <button class="btn-row" id="m-json">Exporter le carnet (.json)</button>
    <button class="btn-row danger" id="m-clear">Effacer la page</button>
    <button class="btn-row danger" id="m-delpg">Supprimer la page</button>
    <button class="btn-row danger" id="m-delnb">Supprimer le carnet</button>`, (sh) => {
    $('#m-finger', sh).onclick = () => {
      state.finger = !state.finger; localStorage.setItem('finger', state.finger ? '1' : '0');
      document.body.classList.toggle('finger', state.finger); closeSheet();
    };
    $('#m-tpl', sh).onclick = templateSheet;
    $('#m-rename', sh).onclick = () => {
      const n = prompt('Nom du carnet', state.nb.name);
      if (n && n.trim()) { state.nb.name = n.trim(); $('#ed-title').textContent = state.nb.name; save(); }
      closeSheet();
    };
    $('#m-json', sh).onclick = () => { closeSheet(); Backup.exportItem('notebooks', state.nb.id); };
    $('#m-export', sh).onclick = () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = Math.round(1600 * PH / PW);
      renderPage(c.getContext('2d'), page(), c.width, c.height);
      const a = document.createElement('a'); a.download = `${state.nb.name}-${state.pi + 1}.png`; a.href = c.toDataURL('image/png'); a.click(); closeSheet();
    };
    $('#m-clear', sh).onclick = () => {
      if (!confirm('Effacer tout le contenu de cette page ?')) return;
      if (page().strokes.length) pushUndo(snapshot());
      page().strokes = []; sel = []; draw(); updateUI(); save(); closeSheet();
    };
    $('#m-delpg', sh).onclick = () => {
      if (state.nb.pages.length < 2) { alert('Un carnet doit garder au moins une page.'); return; }
      if (!confirm('Supprimer cette page ?')) return;
      state.nb.pages.splice(state.pi, 1); save(); closeSheet(); gotoPage(Math.max(0, state.pi - 1));
    };
    $('#m-delnb', sh).onclick = async () => {
      if (!confirm(`Supprimer « ${state.nb.name} » définitivement ?`)) return;
      clearTimeout(saveT); await DB.del('notebooks', state.nb.id); closeSheet(); show('library');
    };
  });
};

/* ---------- Démarrage / PWA ---------- */
show('library');
addEventListener('DOMContentLoaded', () => { Backup.load(); $$('.btn-backup').forEach((b) => (b.onclick = Backup.sheet)); });
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
