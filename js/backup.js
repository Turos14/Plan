'use strict';
/* Sauvegarde JSON : fichier lié (mis à jour automatiquement à la fermeture), export et import manuels. */
const Backup = (() => {
  const canLink = 'showSaveFilePicker' in window;
  let handle = null, last = 0, status = '', writing = null;

  async function load() {
    const m = await DB.get('meta', 'backup');
    if (m) { handle = m.handle || null; last = m.last || 0; }
    if (handle && (await perm(false)) !== 'granted') status = 'reconnect';
    updateBadge();
  }
  const persist = () => DB.put('meta', { id: 'backup', handle, last });
  async function perm(ask) {
    if (!handle) return 'none';
    const o = { mode: 'readwrite' };
    let p = await handle.queryPermission(o);
    if (p !== 'granted' && ask) p = await handle.requestPermission(o);
    return p;
  }

  // Enregistre l'élément en cours d'édition avant toute sauvegarde
  async function flush() {
    if (typeof state !== 'undefined' && state.nb && $('#view-editor').classList.contains('active')) { clearTimeout(saveT); state.nb.updated = Date.now(); await DB.put('notebooks', state.nb); }
    if (typeof fl !== 'undefined' && fl.plan && $('#view-floored').classList.contains('active')) { clearTimeout(fl.saveT); fl.plan.updated = Date.now(); await DB.put('floors', fl.plan); }
  }
  async function data() {
    await flush();
    return { app: 'carnet', version: 1, date: new Date().toISOString(), notebooks: await DB.all('notebooks'), floors: await DB.all('floors') };
  }
  const json = async () => JSON.stringify(await data());

  async function writeLinked() {
    if (!handle || (await perm(false)) !== 'granted') { if (handle) { status = 'reconnect'; updateBadge(); } return false; }
    if (writing) return writing;
    writing = (async () => {
      try {
        const w = await handle.createWritable(); await w.write(await json()); await w.close();
        last = Date.now(); status = ''; await persist(); return true;
      } catch (e) { status = 'error'; return false; } finally { writing = null; updateBadge(); }
    })();
    return writing;
  }

  async function link() {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: 'carnet-sauvegarde.json', types: [{ description: 'Sauvegarde Carnet', accept: { 'application/json': ['.json'] } }] });
    } catch { return; } // annulé
    await persist(); await writeLinked(); toast('Fichier de sauvegarde lié');
  }
  async function unlink() { handle = null; status = ''; await persist(); updateBadge(); }

  async function exportNow() {
    const name = `carnet-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([await json()], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { // iOS : « Enregistrer dans Fichiers »
      try { await navigator.share({ files: [file], title: 'Sauvegarde Carnet' }); last = Date.now(); await persist(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000); last = Date.now(); await persist();
  }

  // Fusion : pour chaque carnet/plan, la version la plus récente l'emporte
  async function importFile(file) {
    let d; try { d = JSON.parse(await file.text()); } catch { alert('Fichier illisible.'); return; }
    if (!d || d.app !== 'carnet' || !Array.isArray(d.notebooks) || !Array.isArray(d.floors)) { alert('Ce fichier n’est pas une sauvegarde Carnet.'); return; }
    let added = 0, updated = 0;
    for (const [store, list] of [['notebooks', d.notebooks], ['floors', d.floors]]) for (const it of list) {
      if (!it || !it.id) continue;
      const cur = await DB.get(store, it.id);
      if (!cur) { await DB.put(store, it); added++; } else if ((it.updated || 0) > (cur.updated || 0)) { await DB.put(store, it); updated++; }
    }
    toast(`${added} ajouté(s), ${updated} mis à jour`);
    show($('#view-floors').classList.contains('active') ? 'floors' : 'library');
  }

  function updateBadge() { $$('.btn-backup').forEach((b) => b.classList.toggle('warn', status === 'reconnect' || status === 'error')); }

  function sheet() {
    const when = last ? new Date(last).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : 'jamais';
    const linked = !!handle;
    openSheet(`<h3>Sauvegarde</h3>
      <p class="note">Dernière sauvegarde : <b>${when}</b></p>
      ${canLink ? `
        ${linked ? `<p class="note">Fichier lié : <b>${esc(handle.name)}</b><br>Il est mis à jour automatiquement quand tu quittes l’app ou reviens à la liste.</p>
          ${status === 'reconnect' ? '<button class="btn-primary" id="b-reco">Autoriser l’accès au fichier</button>' : ''}
          ${status === 'error' ? '<p class="note danger">La dernière écriture a échoué.</p>' : ''}
          <button class="btn-row" id="b-now">Mettre à jour le fichier maintenant</button>
          <button class="btn-row danger" id="b-unlink">Délier le fichier</button>`
        : `<button class="btn-primary" id="b-link">Choisir un fichier de sauvegarde…</button>
          <p class="note">Le fichier JSON sera placé dans le dossier de ton choix et mis à jour automatiquement à chaque fermeture de l’app.</p>`}`
      : `<p class="note">Ce navigateur (Safari / iPad / iPhone) ne permet pas à une app web d’écrire seule dans un fichier. Exporte régulièrement ta sauvegarde : « Enregistrer dans Fichiers » permet de la placer dans le dossier de ton choix (iCloud Drive…).</p>`}
      <button class="btn-row" id="b-export">Exporter une sauvegarde (.json)</button>
      <button class="btn-row" id="b-import">Importer une sauvegarde…</button>
      <input type="file" id="b-file" accept=".json,application/json" hidden>`, (sh) => {
      const on = (id, fn) => { const el = $(id, sh); if (el) el.onclick = fn; };
      on('#b-link', async () => { await link(); sheet(); });
      on('#b-reco', async () => { if ((await perm(true)) === 'granted') { status = ''; await writeLinked(); } sheet(); });
      on('#b-now', async () => { const ok = await writeLinked(); toast(ok ? 'Sauvegarde mise à jour' : 'Échec de la sauvegarde'); sheet(); });
      on('#b-unlink', async () => { await unlink(); sheet(); });
      on('#b-export', async () => { await exportNow(); closeSheet(); });
      on('#b-import', () => $('#b-file', sh).click());
      $('#b-file', sh).onchange = async (e) => { const f = e.target.files[0]; if (f) { closeSheet(); await importFile(f); } };
    });
  }

  // Écriture automatique à la fermeture / mise en arrière-plan de l'app
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') writeLinked(); });
  addEventListener('pagehide', () => writeLinked());

  return { load, sheet, auto: writeLinked };
})();
