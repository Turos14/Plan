'use strict';
/* Sauvegarde : un fichier JSON par carnet / par plan, nommé d'après lui.
   - Chrome/Edge ordinateur : dossier lié, fichiers mis à jour automatiquement à la fermeture.
   - Safari (iPhone/iPad/Mac) : export manuel (Enregistrer dans Fichiers / téléchargement). */
const Backup = (() => {
  const canLink = 'showDirectoryPicker' in window;
  const appleTouch = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const touch = appleTouch || /Android/.test(navigator.userAgent);
  // dir : dossier lié ; files : id -> { name, updated } (ce qui a déjà été écrit)
  let dir = null, files = {}, last = 0, status = '', writing = null;
  const TYPES = { notebooks: 'carnet', floors: 'plan', boxes: '3d' };

  async function load() {
    const m = await DB.get('meta', 'backup');
    if (m) { dir = m.dir || null; files = m.files || {}; last = m.last || 0; }
    if (dir && (await perm(false)) !== 'granted') status = 'reconnect';
    updateBadge();
  }
  const persist = () => DB.put('meta', { id: 'backup', dir, files, last });
  async function perm(ask) {
    if (!dir) return 'none';
    const o = { mode: 'readwrite' };
    let p = await dir.queryPermission(o);
    if (p !== 'granted' && ask) p = await dir.requestPermission(o);
    return p;
  }

  // Enregistre l'élément en cours d'édition avant toute sauvegarde
  async function flush() {
    if (typeof state !== 'undefined' && state.nb && $('#view-editor').classList.contains('active')) { clearTimeout(saveT); state.nb.updated = Date.now(); await DB.put('notebooks', state.nb); }
    if (typeof BX !== 'undefined' && BX.p && $('#view-box').classList.contains('active')) { clearTimeout(BX.saveT); BX.p.updated = Date.now(); await DB.put('boxes', BX.p); }
    if (typeof fl !== 'undefined' && fl.plan && $('#view-floored').classList.contains('active')) { clearTimeout(fl.saveT); fl.plan.updated = Date.now(); await DB.put('floors', fl.plan); }
  }
  const clean = (s) => (String(s || 'Sans titre').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80) || 'Sans titre');
  const fileJson = (store, it) => JSON.stringify({ app: 'carnet', version: 2, type: TYPES[store], data: it });

  // Liste de tous les éléments avec un nom de fichier unique (« Nom.json », « Nom (plan).json », « Nom 2.json »…)
  async function entries() {
    await flush();
    const all = [];
    for (const store of ['notebooks', 'floors', 'boxes']) for (const it of await DB.all(store)) all.push({ store, it });
    all.sort((a, b) => (a.it.created || 0) - (b.it.created || 0) || a.it.id.localeCompare(b.it.id));
    const used = new Map(); // nom en minuscules -> type déjà présent
    for (const e of all) {
      const base = clean(e.it.name), key = (s) => s.toLowerCase();
      let n = base;
      if (used.has(key(n)) && used.get(key(n)) !== e.store) n = `${base} (${TYPES[e.store]})`; // même nom qu'un élément de l'autre type
      const b2 = n;
      for (let i = 2; used.has(key(n)); i++) n = `${b2} ${i}`;
      used.set(key(n), e.store); e.name = n + '.json';
    }
    return all;
  }

  // Écrit dans le dossier lié uniquement ce qui a changé (et renomme si le titre a changé)
  async function sync() {
    if (!dir) return false;
    if ((await perm(false)) !== 'granted') { status = 'reconnect'; updateBadge(); return false; }
    if (writing) return writing;
    writing = (async () => {
      try {
        let n = 0;
        for (const e of await entries()) {
          const prev = files[e.it.id];
          if (prev && prev.name === e.name && prev.updated === e.it.updated) continue;
          const fh = await dir.getFileHandle(e.name, { create: true });
          const w = await fh.createWritable(); await w.write(fileJson(e.store, e.it)); await w.close();
          if (prev && prev.name !== e.name) { try { await dir.removeEntry(prev.name); } catch {} } // ancien nom après un renommage
          files[e.it.id] = { name: e.name, updated: e.it.updated }; n++;
        }
        last = Date.now(); status = ''; await persist(); return n;
      } catch (err) { status = 'error'; return false; } finally { writing = null; updateBadge(); }
    })();
    return writing;
  }

  async function link() {
    try { dir = await window.showDirectoryPicker({ id: 'carnet-backup', mode: 'readwrite' }); } catch { return; }
    files = {}; await persist(); await sync(); toast('Dossier de sauvegarde lié');
  }
  async function unlink() { dir = null; files = {}; status = ''; await persist(); updateBadge(); }

  // Export manuel : partage (iPhone/iPad → « Enregistrer dans Fichiers ») ou téléchargement
  async function deliver(list) { await deliverFiles(list.map((e) => new File([fileJson(e.store, e.it)], e.name, { type: 'application/json' }))); }
  async function deliverFiles(fs) {
    if (!fs.length) { toast('Rien à exporter'); return; }
    if (touch && navigator.canShare && navigator.canShare({ files: fs })) {
      try { await navigator.share({ files: fs }); last = Date.now(); await persist(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    for (const f of fs) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      await new Promise((r) => setTimeout(r, 300));
    }
    last = Date.now(); await persist();
  }
  const exportAll = async () => deliver(await entries());
  async function exportItem(store, id) { await deliver((await entries()).filter((e) => e.store === store && e.it.id === id)); }

  // Import de un ou plusieurs fichiers ; la version la plus récente de chaque élément l'emporte
  async function importFiles(list) {
    let added = 0, updated = 0, bad = 0;
    const put = async (store, it) => {
      if (!it || !it.id) return;
      const cur = await DB.get(store, it.id);
      if (!cur) { await DB.put(store, it); added++; } else if ((it.updated || 0) > (cur.updated || 0)) { await DB.put(store, it); updated++; }
    };
    for (const f of list) {
      let d; try { d = JSON.parse(await f.text()); } catch { bad++; continue; }
      if (d && d.app === 'carnet' && d.type && d.data) await put(d.type === 'plan' ? 'floors' : d.type === '3d' ? 'boxes' : 'notebooks', d.data);
      else if (d && d.app === 'carnet' && Array.isArray(d.notebooks)) { // ancien format (un seul fichier)
        for (const it of d.notebooks) await put('notebooks', it);
        for (const it of d.floors || []) await put('floors', it);
      } else bad++;
    }
    toast(`${added} ajouté(s), ${updated} mis à jour${bad ? `, ${bad} fichier(s) ignoré(s)` : ''}`);
    show($('#view-floors').classList.contains('active') ? 'floors' : $('#view-boxes').classList.contains('active') ? 'boxes' : 'library');
  }

  function updateBadge() { $$('.btn-backup').forEach((b) => b.classList.toggle('warn', status === 'reconnect' || status === 'error')); }

  function sheet() {
    const when = last ? new Date(last).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : 'jamais';
    openSheet(`<h3>Sauvegarde</h3>
      <p class="note">Un fichier <b>.json</b> par carnet, plan et projet 3D, nommé d’après son titre.<br>Dernière sauvegarde : <b>${when}</b></p>
      ${canLink ? (dir ? `
          <p class="note">Dossier lié : <b>${esc(dir.name)}</b><br>Les fichiers sont mis à jour automatiquement quand tu quittes l’app ou reviens à la liste.</p>
          ${status === 'reconnect' ? '<button class="btn-primary" id="b-reco">Autoriser l’accès au dossier</button>' : ''}
          ${status === 'error' ? '<p class="note danger">La dernière écriture a échoué.</p>' : ''}
          <button class="btn-row" id="b-now">Mettre à jour maintenant</button>
          <button class="btn-row" id="b-change">Changer de dossier…</button>
          <button class="btn-row danger" id="b-unlink">Délier le dossier</button>`
        : `<button class="btn-primary" id="b-link">Choisir un dossier de sauvegarde…</button>
          <p class="note">Les fichiers y seront créés puis mis à jour automatiquement à chaque fermeture de l’app.</p>`)
      : `<p class="note">${appleTouch ? 'Sur iPhone/iPad, Safari' : 'Ce navigateur'} ne permet pas à une app web d’écrire seule dans un dossier. Exporte régulièrement${appleTouch ? ' : « Enregistrer dans Fichiers » place les fichiers dans le dossier de ton choix (iCloud Drive…)' : ' : les fichiers arrivent dans tes Téléchargements'}.</p>`}
      <button class="btn-row" id="b-export">Exporter tous les carnets, plans et projets 3D</button>
      <button class="btn-row" id="b-import">Importer des fichiers…</button>
      <input type="file" id="b-file" accept=".json,application/json" multiple hidden>`, (sh) => {
      const on = (id, fn) => { const el = $(id, sh); if (el) el.onclick = fn; };
      on('#b-link', async () => { await link(); sheet(); });
      on('#b-change', async () => { await link(); sheet(); });
      on('#b-reco', async () => { if ((await perm(true)) === 'granted') { status = ''; await sync(); } sheet(); });
      on('#b-now', async () => { const n = await sync(); toast(n === false ? 'Échec de la sauvegarde' : `${n} fichier(s) mis à jour`); sheet(); });
      on('#b-unlink', async () => { await unlink(); sheet(); });
      on('#b-export', async () => { closeSheet(); await exportAll(); });
      on('#b-import', () => $('#b-file', sh).click());
      $('#b-file', sh).onchange = async (e) => { const fs = [...e.target.files]; if (fs.length) { closeSheet(); await importFiles(fs); } };
    });
  }

  // Mise à jour automatique à la fermeture / mise en arrière-plan de l'app
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });
  addEventListener('pagehide', () => sync());

  return { load, sheet, auto: sync, exportItem, deliverFiles, clean };
})();
