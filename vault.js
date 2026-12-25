'use strict';
// Songs straight from Vault: reads the private vault-songs repo with a key that stays on this phone.
const VAULT = 'https://api.github.com/repos/bekfa34-cmd/vault-songs';
const vaultGet = (path, key) => fetch(VAULT + path, { cache: 'no-store',
  headers: { Authorization: 'Bearer ' + key, Accept: path ? 'application/vnd.github.raw' : 'application/vnd.github+json' } });
let library = null;

// In a Safari tab, Vault's own key is visible here (same site). A Home Screen app has its own storage.
async function vaultsOwnKey() {
  try {
    if (!(await indexedDB.databases()).some(d => d.name === 'vault')) return null;
    return await new Promise(ok => {
      const open = indexedDB.open('vault');
      open.onerror = () => ok(null);
      open.onsuccess = () => {
        const d = open.result;
        try { const r = d.transaction('kv').objectStore('kv').get('key'); r.onsuccess = () => { d.close(); ok(r.result || null); }; r.onerror = () => { d.close(); ok(null); }; }
        catch { d.close(); ok(null); }
      };
    });
  } catch { return null; }
}
const vaultKey = async () => await tx('kv', 'readonly', s => s.get('key')) || vaultsOwnKey();

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const vaultNote = t => $('vaultBody').replaceChildren(el('p', 'dim', t));

function keyForm(why) {
  const form = el('form'), input = el('input', 'field'), note = el('p', 'dim', why), go = el('button', 'pill', 'Connect'), link = el('a', '', 'Make a key on GitHub');
  input.type = 'password'; input.placeholder = 'Paste your key'; input.autocomplete = 'off'; input.setAttribute('aria-label', 'Key');
  link.href = 'https://github.com/settings/personal-access-tokens/new?name=Takes&description=Reads+my+songs&contents=read';
  link.target = '_blank'; link.rel = 'noopener noreferrer';
  const steps = el('ol', 'dim');
  const first = el('li'); first.append(link);
  steps.append(first, el('li', '', 'Choose “Only select repositories”, then vault-songs'), el('li', '', 'Under Permissions, set Contents to read-only'), el('li', '', 'Generate it, copy it, paste it here'));
  form.append(el('p', '', 'Connect this app to your songs once.'), steps, input, note, go);
  form.onsubmit = async e => {
    e.preventDefault();
    const key = input.value.trim();
    if (!key) return;
    go.disabled = true; note.textContent = 'Checking…';
    try {
      const r = await vaultGet('', key);
      if (r.ok && (await r.json()).private) { await tx('kv', 'readwrite', s => s.put(key, 'key')); return openVault(); }
      note.textContent = r.status === 401 ? 'GitHub doesn’t know that key. Copy it again.' : r.status === 404 ? 'That key isn’t allowed to use vault-songs.' : 'GitHub didn’t answer. Try again.';
    } catch { note.textContent = 'No connection. Try again.'; }
    go.disabled = false;
  };
  $('vaultBody').replaceChildren(form);
}

async function openVault() {
  if (!$('vault').open) $('vault').showModal();
  vaultNote('Opening your songs…');
  const key = await vaultKey();
  if (!key) return keyForm('');
  try {
    const r = await vaultGet('/contents/library.json', key);
    if (r.status === 401 || r.status === 404) return keyForm('The saved key can’t open your songs. Paste a new one.');
    if (!r.ok) throw r.status;
    library = await r.json();
  } catch { return vaultNote('Can’t reach Vault. Check your connection.'); }
  const search = el('input', 'field'), list = el('div');
  search.type = 'search'; search.placeholder = 'Search songs';
  const show = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...library.projects.flatMap(p => {
      const hits = p.tracks.filter(t => `${t.title} ${p.title}`.toLowerCase().includes(q));
      return hits.length ? [el('h3', '', p.title), ...hits.map(t => {
        const b = el('button', 'track'); b.append(el('span', '', t.title), el('span', 'dim', t.duration ? clock(t.duration) : ''));
        b.onclick = () => take_(t, key);
        return b;
      })] : [];
    }));
    if (!list.children.length) list.textContent = 'No songs found.';
  };
  search.oninput = show; show();
  $('vaultBody').replaceChildren(search, list);
}

async function take_(track, key) {
  sound(); stopPreview(); $('vault').close(); say('Getting your song from Vault'); $('rec').disabled = true;
  try {
    const r = await vaultGet(`/contents/songs/${encodeURIComponent(track.id)}.m4a`, key);
    if (!r.ok) throw r.status;
    await useSong(track.title, new Blob([await r.arrayBuffer()], { type: 'audio/mp4' }));
  } catch { say('That song couldn’t be fetched from Vault. Try again.'); }
  $('rec').disabled = !stream;
}
