'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PW = 800, PH = 1100; // taille logique d'une page
const COLORS = ['auto', '#ff3b30', '#ff9500', '#34c759', '#007aff', '#af52de'];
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
  const hl = s.tool === 'highlighter';
  ctx.strokeStyle = ctx.fillStyle = inkColor(s.color, s.tool);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.globalAlpha = hl ? 0.35 : 1;
  const base = s.size * (hl ? 4 : 1) * k;
  if (p.length === 1) {
    ctx.beginPath(); ctx.arc(p[0][0] * k, p[0][1] * k, base / 2, 0, 7); ctx.fill();
  } else if (hl) {
    ctx.lineWidth = base; ctx.lineCap = 'square';
    ctx.beginPath(); ctx.moveTo(p[0][0] * k, p[0][1] * k);
    for (let i = 1; i < p.length - 1; i++) {
      ctx.quadraticCurveTo(p[i][0] * k, p[i][1] * k, (p[i][0] + p[i + 1][0]) / 2 * k, (p[i][1] + p[i + 1][1]) / 2 * k);
    }
    ctx.lineTo(p[p.length - 1][0] * k, p[p.length - 1][1] * k);
    ctx.stroke();
  } else {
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
  ctx.globalAlpha = 1;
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
  document.body.classList.toggle('editing', view === 'editor' || view === 'floored');
  if (view === 'library') renderLibrary();
  if (view === 'floors') renderFloors();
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
      const nb = { id: uid(), name: $('#nb-name', sh).value.trim() || 'Sans titre', color, template: tpl, updated: Date.now(),
        pages: [{ id: uid(), template: tpl, strokes: [] }] };
      await DB.put('notebooks', nb); closeSheet(); openNotebook(nb.id);
    };
    $('#nb-name', sh).focus();
  });
});

/* ---------- Éditeur ---------- */
const canvas = $('#canvas');
const ctx = canvas.getContext('2d');
let live = null, raf = 0, saveT = 0, erased = null;

const page = () => state.nb.pages[state.pi];
const hist = () => (state.hist[page().id] ||= { undo: [], redo: [] });

async function openNotebook(id) {
  state.nb = await DB.get('notebooks', id); state.pi = 0;
  $('#ed-title').textContent = state.nb.name;
  show('editor');
  requestAnimationFrame(() => { layout(); updateUI(); });
}

function layout() {
  const w = $('#page-wrap').clientWidth, dpr = Math.min(devicePixelRatio || 1, 3);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * dpr * PH / PW);
  draw();
}
function draw() { renderPage(ctx, page(), canvas.width, canvas.height, live); }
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
}
function gotoPage(i) {
  state.pi = i; live = null; layout(); updateUI(); $('#page-scroll').scrollTop = 0;
}
function addPage() {
  state.nb.pages.push({ id: uid(), template: state.nb.template, strokes: [] }); save(); gotoPage(state.nb.pages.length - 1);
}
$('#pg-prev').onclick = () => gotoPage(state.pi - 1);
$('#pg-next').onclick = () => (state.pi === state.nb.pages.length - 1 ? addPage() : gotoPage(state.pi + 1));
$('#ed-back').onclick = async () => { clearTimeout(saveT); state.nb.updated = Date.now(); await DB.put('notebooks', state.nb); show('library'); };
addEventListener('resize', () => state.nb && $('#view-editor').classList.contains('active') && layout());
dark.addEventListener('change', () => { $('#view-editor').classList.contains('active') && draw(); });

// Outils
$('#tools').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.tool = b.dataset.tool; $$('#tools button').forEach((x) => x.classList.toggle('on', x === b));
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
  if (state.tool === 'eraser') { state.tool = 'pen'; $$('#tools button').forEach((x) => x.classList.toggle('on', x.dataset.tool === 'pen')); }
});
$('#size').addEventListener('input', (e) => (state.size = +e.target.value));

// Historique
$('#undo').onclick = () => {
  const h = hist(), a = h.undo.pop(); if (!a) return;
  if (a.type === 'add') page().strokes.splice(page().strokes.indexOf(a.stroke), 1);
  else [...a.list].sort((x, y) => x.i - y.i).forEach((e) => page().strokes.splice(e.i, 0, e.s));
  h.redo.push(a); draw(); updateUI(); save();
};
$('#redo').onclick = () => {
  const h = hist(), a = h.redo.pop(); if (!a) return;
  if (a.type === 'add') page().strokes.push(a.stroke);
  else a.list.forEach((e) => { const i = page().strokes.indexOf(e.s); if (i > -1) page().strokes.splice(i, 1); });
  h.undo.push(a); draw(); updateUI(); save();
};

// Saisie
const pos = (e) => {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width * PW, (e.clientY - r.top) / r.height * PH];
};
function eraseAt(x, y) {
  const r = state.size * 1.5 + 8, ss = page().strokes;
  for (let i = ss.length - 1; i >= 0; i--) {
    const reach = r + (ss[i].tool === 'highlighter' ? ss[i].size * 2 : ss[i].size / 2);
    if (ss[i].pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < reach)) {
      erased.push({ i, s: ss[i] }); ss.splice(i, 1);
    }
  }
}
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && !state.finger) return;
  if (e.button > 0) return;
  e.preventDefault(); canvas.setPointerCapture(e.pointerId);
  const [x, y] = pos(e);
  if (state.tool === 'eraser') { erased = []; eraseAt(x, y); draw(); }
  else live = { tool: state.tool, color: state.color, size: state.size, pts: [[x, y, e.pointerType === 'pen' ? e.pressure : 0.5]] };
  schedule();
});
canvas.addEventListener('pointermove', (e) => {
  if (!live && !erased) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of evs) {
    const [x, y] = pos(ev);
    if (erased) eraseAt(x, y);
    else live.pts.push([x, y, ev.pointerType === 'pen' ? ev.pressure : 0.5]);
  }
  schedule();
});
const end = () => {
  if (live) {
    const h = hist(); page().strokes.push(live); h.undo.push({ type: 'add', stroke: live }); h.redo = []; live = null;
  } else if (erased) {
    if (erased.length) { const h = hist(); h.undo.push({ type: 'erase', list: erased }); h.redo = []; }
    erased = null;
  } else return;
  draw(); updateUI(); save();
};
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', () => { live = null; erased = null; draw(); });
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
    $('#m-export', sh).onclick = () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = Math.round(1600 * PH / PW);
      renderPage(c.getContext('2d'), page(), c.width, c.height);
      const a = document.createElement('a'); a.download = `${state.nb.name}-${state.pi + 1}.png`; a.href = c.toDataURL('image/png'); a.click(); closeSheet();
    };
    $('#m-clear', sh).onclick = () => {
      if (!confirm('Effacer tout le contenu de cette page ?')) return;
      const list = page().strokes.map((s, i) => ({ i, s })); page().strokes = [];
      const h = hist(); if (list.length) { h.undo.push({ type: 'erase', list }); h.redo = []; }
      draw(); updateUI(); save(); closeSheet();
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
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
