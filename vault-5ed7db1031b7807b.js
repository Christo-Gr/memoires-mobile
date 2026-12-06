(() => {
  'use strict';
  const base = new URL('./', location.href);
  const appFile = document.currentScript?.dataset.app;
  const revision = document.currentScript?.dataset.revision;
  const form = document.getElementById('vault-form');
  const input = document.getElementById('vault-code');
  const button = document.getElementById('vault-submit');
  const status = document.getElementById('vault-status');
  const gate = document.getElementById('vault-gate');
  const gallery = document.getElementById('vault-gallery');
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const MAX_ASSETS = 12, MAX_CACHE_BYTES = 96 * 1024 * 1024;
  const MAX_ASSET_BYTES = 64 * 1024 * 1024, MAX_BOOT_BYTES = 4 * 1024 * 1024;
  const PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const VIDEO_MIMES = new Set(['video/mp4', 'video/webm']);
  let epoch = 0, gateController = null, appScript = null, session = null;

  const aborted = () => new DOMException('Chargement interrompu', 'AbortError');
  const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  async function hash(bytes) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))); }
  function decodeSalt(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(value)) throw new Error('Sel invalide');
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '=='), c => c.charCodeAt(0));
    if (bytes.length !== 16) throw new Error('Sel invalide');
    return bytes;
  }
  function validateDescriptor(desc, boot = false) {
    if (!desc || !/^(?:vault|asset)-[a-f0-9]{32}\.bin$/.test(desc.file) ||
        desc.aad !== 'family-gallery:v2:' + desc.file ||
        !Number.isSafeInteger(desc.bytes) || desc.bytes < 29 ||
        desc.bytes > (boot ? MAX_BOOT_BYTES : MAX_ASSET_BYTES + 28) ||
        !/^[a-f0-9]{64}$/.test(desc.sha256)) throw new Error('Média invalide');
    if (!boot && (!Number.isSafeInteger(desc.plainBytes) || desc.plainBytes < 1 ||
        desc.bytes !== desc.plainBytes + 28 || !/^[a-f0-9]{64}$/.test(desc.plainSha256))) throw new Error('Média invalide');
    return desc;
  }
  async function fetchBytes(desc, signal) {
    const response = await fetch(new URL(desc.file, base), {cache: 'no-store', credentials: 'omit', redirect: 'error', signal});
    if (!response.ok) throw new Error('Média indisponible');
    const announced = Number(response.headers.get('content-length') || 0);
    // Fetch decodes HTTP compression; Content-Length describes the encoded body.
    const encoding = response.headers.get('content-encoding');
    if (announced && (!encoding || encoding.toLowerCase() === 'identity') && announced !== desc.bytes) throw new Error('Taille invalide');
    const encrypted = new Uint8Array(await response.arrayBuffer());
    if (signal.aborted) throw aborted();
    if (encrypted.length !== desc.bytes || await hash(encrypted) !== desc.sha256) throw new Error('Média incomplet');
    if (signal.aborted) throw aborted();
    return encrypted;
  }
  async function decrypt(desc, bytes, key) {
    return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.subarray(0, 12),
      additionalData: encoder.encode(desc.aad), tagLength: 128}, key, bytes.subarray(12)));
  }
  function isLive(s, entry) {
    return session === s && s.epoch === epoch && !!s.key && s.entries.get(entry.name) === entry && !entry.controller.signal.aborted;
  }
  function drop(s, entry, reason = aborted()) {
    if (s.entries.get(entry.name) !== entry) return;
    s.entries.delete(entry.name);
    s.reserved -= entry.desc.plainBytes;
    entry.controller.abort();
    entry.reject(reason);
    if (entry.url) { URL.revokeObjectURL(entry.url); entry.url = null; }
    // Removing a queued entry makes an immediate reload of the same media independent.
    s.queue = s.queue.filter(candidate => candidate !== entry);
  }
  async function run(s, entry) {
    let plain = null;
    try {
      const encrypted = await fetchBytes(entry.desc, entry.controller.signal);
      if (!isLive(s, entry)) throw aborted();
      plain = await decrypt(entry.desc, encrypted, s.key);
      if (!isLive(s, entry)) throw aborted();
      if (plain.length !== entry.desc.plainBytes || await hash(plain) !== entry.desc.plainSha256) throw new Error('Média invalide');
      if (!isLive(s, entry)) throw aborted();
      const blob = new Blob([plain], {type: entry.desc.mime});
      plain.fill(0); plain = null;
      entry.url = URL.createObjectURL(blob);
      entry.resolve(entry.url);
    } catch (error) {
      if (s.entries.get(entry.name) === entry) drop(s, entry, error);
      else entry.reject(error);
    } finally {
      plain?.fill(0);
      s.active--;
      pump(s);
    }
  }
  function pump(s) {
    if (session !== s || !s.key || s.epoch !== epoch) return;
    while (s.active < 2 && s.queue.length) {
      const entry = s.queue.shift();
      if (!isLive(s, entry)) continue;
      s.active++;
      void run(s, entry);
    }
  }
  function mediaAPI(s) {
    return Object.freeze({
      load(index, role = 'media') {
        if (session !== s || !s.key || s.epoch !== epoch) return Promise.reject(aborted());
        if (!Number.isInteger(index) || index < 0 || index >= s.records.length || !['media', 'poster'].includes(role)) return Promise.reject(new TypeError('Souvenir invalide'));
        const desc = s.records[index][role];
        if (!desc) return Promise.reject(new TypeError('Média absent'));
        const name = index + ':' + role;
        const current = s.entries.get(name);
        if (current) return current.promise;
        // The UI releases cards as they leave its five-card window. A hard bound is
        // preferable to revoking a URL that is still displayed by that UI.
        if (s.entries.size >= MAX_ASSETS || s.reserved + desc.plainBytes > MAX_CACHE_BYTES) return Promise.reject(new RangeError('Libère un souvenir avant de continuer'));
        let resolve, reject;
        const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
        const entry = {name, desc, promise, resolve, reject, controller: new AbortController(), url: null};
        s.entries.set(name, entry); s.reserved += desc.plainBytes; s.queue.push(entry); pump(s);
        return promise;
      },
      release(index, role = 'media') {
        const entry = s.entries.get(index + ':' + role);
        if (entry) { drop(s, entry); pump(s); }
      }
    });
  }
  function conceal(focus = true) {
    epoch++;
    gateController?.abort(); gateController = null;
    window.MEMORY_APP_SCRIPT = undefined;
    try { window.MEMORY_GALLERY_DESTROY?.(); } catch { /* Always clear private state. */ }
    if (session) {
      const old = session;
      session = null;
      for (const entry of Array.from(old.entries.values())) drop(old, entry);
      old.key = null; old.records = []; old.queue = [];
    }
    window.MEMORIES = undefined;
    window.MEMORY_MEDIA = undefined;
    window.MEMORY_GALLERY_DESTROY = undefined;
    appScript?.remove(); appScript = null;
    for (const id of ['memory-carousel', 'memory-progress', 'memory-caption', 'memory-announcement']) document.getElementById(id)?.replaceChildren();
    for (const id of ['memory-year', 'memory-position', 'memory-total']) {
      const node = document.getElementById(id); if (node) node.textContent = '—';
    }
    gallery.hidden = true; gate.hidden = false; input.value = ''; button.disabled = false;
    document.title = 'Galerie privée';
    if (focus) input.focus();
  }
  function validateRecords(pack) {
    if (pack.version !== 2 || !Array.isArray(pack.memories) || pack.memories.length < 1 || pack.memories.length > 10000) throw new Error('Catalogue invalide');
    const ids = new Set(), files = new Set();
    for (const item of pack.memories) {
      if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || ids.has(item.id) ||
          !['photo', 'video'].includes(item.kind) ||
          !(item.year === null || (Number.isInteger(item.year) && item.year >= 1800 && item.year <= 2200)) ||
          typeof item.alt !== 'string' || item.alt.length > 1000 ||
          typeof item.dateLabel !== 'string' || item.dateLabel.length > 250) throw new Error('Souvenir invalide');
      ids.add(item.id);
      validateDescriptor(item.media);
      if (!(item.kind === 'photo' ? PHOTO_MIMES : VIDEO_MIMES).has(item.media.mime)) throw new Error('Format invalide');
      if (item.poster) { validateDescriptor(item.poster); if (!PHOTO_MIMES.has(item.poster.mime)) throw new Error('Affiche invalide'); }
      for (const desc of [item.media, item.poster].filter(Boolean)) {
        if (files.has(desc.file)) throw new Error('Fichier répété');
        files.add(desc.file);
      }
    }
    return pack.memories;
  }
  async function unlock(event) {
    event.preventDefault();
    let code = input.value.trim();
    conceal(false);
    const attempt = epoch;
    button.disabled = true; status.textContent = 'Ouverture des souvenirs…';
    let passwordBytes = null, plain = null, key = null, pack = null;
    try {
      if (!isSecureContext || !crypto.subtle) throw new Error('HTTPS requis');
      if (!code || code.length > 256) throw new Error('Code invalide');
      if (!/^[a-f0-9]{64}$/.test(revision) || !/^app-[a-f0-9]{16}\.js$/.test(appFile)) throw new Error('Interface invalide');
      const controller = new AbortController(); gateController = controller;
      const response = await fetch(new URL('vault.json?v=' + revision, base), {cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal});
      if (!response.ok || Number(response.headers.get('content-length') || 0) > 16384) throw new Error('Catalogue indisponible');
      const text = await response.text();
      if (text.length > 16384) throw new Error('Manifeste invalide');
      const manifest = JSON.parse(text);
      if (attempt !== epoch) return;
      if (manifest.version !== 2 || manifest.kdf?.name !== 'PBKDF2' || manifest.kdf.hash !== 'SHA-256' || manifest.kdf.iterations !== 600000) throw new Error('Version invalide');
      if (manifest.boot?.sha256 !== revision) { const error = new Error('Version périmée'); error.name = 'VersionError'; throw error; }
      const salt = decodeSalt(manifest.kdf.salt);
      validateDescriptor(manifest.boot, true);
      passwordBytes = encoder.encode(code); code = '';
      const material = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveKey']);
      passwordBytes.fill(0); passwordBytes = null;
      if (attempt !== epoch) return;
      key = await crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256'}, material,
        {name: 'AES-GCM', length: 256}, false, ['decrypt']);
      if (attempt !== epoch) return;
      const encrypted = await fetchBytes(manifest.boot, controller.signal);
      if (attempt !== epoch) return;
      plain = await decrypt(manifest.boot, encrypted, key);
      if (attempt !== epoch) return;
      pack = JSON.parse(decoder.decode(plain)); plain.fill(0); plain = null;
      const records = validateRecords(pack); pack = null;
      if (attempt !== epoch) return;
      session = {epoch: attempt, key, records, entries: new Map(), queue: [], active: 0, reserved: 0}; key = null;
      window.MEMORY_MEDIA = mediaAPI(session);
      window.MEMORIES = Object.freeze(records.map(({id, kind, year, dateLabel, alt, poster}) => Object.freeze({id, kind, year, dateLabel, alt, hasPoster: !!poster})));
      gallery.hidden = false; gate.hidden = true; status.textContent = ''; document.title = 'Nos souvenirs';
      appScript = document.createElement('script'); appScript.src = new URL(appFile, base).href;
      window.MEMORY_APP_SCRIPT = appScript;
      await new Promise((resolve, reject) => { appScript.onload = resolve; appScript.onerror = () => reject(new Error('Interface indisponible')); document.body.append(appScript); });
      if (attempt !== epoch) return;
      gateController = null;
      document.getElementById('memory-carousel')?.focus({preventScroll: true});
    } catch (error) {
      if (attempt === epoch) { conceal(); status.textContent = error.name === 'VersionError' ? 'Cette page a été mise à jour. Actualise-la pour ouvrir la galerie.' : 'Ouverture impossible. Vérifie le code et ta connexion, puis réessaie.'; }
    } finally {
      code = ''; key = null; passwordBytes?.fill(0); plain?.fill(0); pack = null;
      if (attempt === epoch) button.disabled = false;
    }
  }
  form.addEventListener('submit', unlock);
  document.querySelector('[data-lock]')?.addEventListener('click', () => { conceal(); status.textContent = 'Galerie verrouillée.'; });
  window.addEventListener('pagehide', () => conceal(false));
  window.addEventListener('pageshow', event => { if (event.persisted) conceal(false); });
})();
