/* ORBIT — the vault gate.

   Nothing of the app is rendered until the vault is unlocked: the state cannot
   even be read before the key exists in memory. This file only builds the two
   screens, setup and unlock. */

import {
  bootstrap, createVault, unlockWithPassword, encryptedBackupJSON, MIN_PASSWORD,
} from './vault.js';

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function mount(inner) {
  const existing = document.getElementById('vault-gate');
  if (existing) existing.remove();
  const gate = document.createElement('div');
  gate.className = 'vault-gate';
  gate.id = 'vault-gate';
  gate.innerHTML = `<div class="vault-card">${inner}</div>`;
  document.body.appendChild(gate);
  document.body.classList.add('vault-open');
  return gate;
}

function brand() {
  return `<div class="vault-brand">
    <span class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none">
        <circle cx="20" cy="20" r="4.2" fill="currentColor" />
        <ellipse cx="20" cy="20" rx="15" ry="7.4" stroke="currentColor" stroke-width="1.5" transform="rotate(-26 20 20)" opacity=".9" />
        <circle cx="31.4" cy="12.6" r="2.1" fill="currentColor" opacity=".85" />
      </svg>
    </span>
    <strong>ORBIT</strong>
  </div>`;
}

function setError(card, message) {
  const box = card.querySelector('[data-error]');
  if (!box) return;
  box.textContent = message || '';
  box.classList.toggle('is-visible', !!message);
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function showUnlock({ locked = false, message = '' } = {}) {
  return new Promise((resolve) => {
    const title = locked ? 'ORBIT is locked' : 'Welcome back';
    const sub = locked
      ? `${escapeHtml(message)} Enter your master password to continue.`
      : 'Your challenges are sealed in an encrypted vault. Enter your master password to unlock them on this device.';
    const gate = mount(`
      ${brand()}
      <h1 class="vault-title">${title}</h1>
      <p class="vault-sub">${sub}</p>
      <form class="vault-form" id="vault-unlock-form" novalidate>
        <div class="field">
          <label for="vault-password">Master password</label>
          <input class="input" id="vault-password" name="password" type="password"
            autocomplete="current-password" autocapitalize="off" spellcheck="false" required />
        </div>
        <p class="vault-error" data-error role="alert"></p>
        <button class="btn btn-primary vault-submit" type="submit" data-submit>Unlock</button>
      </form>
      <details class="vault-help">
        <summary>I forgot my password</summary>
        <p>There is no reset and no recovery code. The key is derived from your password and never stored, so nobody — including this app — can open the vault without it. If you kept an encrypted backup and remember its password, that is the only way back.</p>
      </details>`);

    const card = gate.querySelector('.vault-card');
    const form = gate.querySelector('#vault-unlock-form');
    const input = gate.querySelector('#vault-password');
    const submit = gate.querySelector('[data-submit]');
    setTimeout(() => { try { input.focus(); } catch { /* ignore */ } }, 30);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      setError(card, '');
      submit.disabled = true;
      submit.textContent = 'Unlocking…';
      try {
        await unlockWithPassword(input.value);
        gate.remove();
        document.body.classList.remove('vault-open');
        resolve(true);
      } catch (err) {
        const reason = err && err.reason;
        setError(card, reason === 'vault_missing'
          ? 'No vault was found in this browser. It may have been cleared.'
          : reason === 'storage_unavailable'
            ? 'This browser is blocking encrypted storage. Turn off private browsing and reload.'
            : 'That password did not open the vault. Try again.');
        submit.disabled = false;
        submit.textContent = 'Unlock';
        input.select();
      }
    });
  });
}

function showSuccess(gate, migrated) {
  const card = gate.querySelector('.vault-card');
  card.innerHTML = `
    ${brand()}
    <h1 class="vault-title">Vault ready</h1>
    <p class="vault-sub">${migrated > 0
      ? `${migrated} ${migrated === 1 ? 'challenge has' : 'challenges have'} been moved into the encrypted vault. The old unencrypted copy is gone.`
      : 'Your vault is created. Everything you add from now on is encrypted on this device.'}</p>
    <div class="vault-success">
      <p class="vault-sub" style="margin:0 0 12px">Before you continue, download a sealed backup. It can only be opened with the same master password.</p>
      <button class="btn vault-submit" type="button" data-backup>Download encrypted backup</button>
      <p class="vault-note" data-backup-note></p>
    </div>
    <button class="btn btn-primary vault-submit" type="button" data-continue>Open ORBIT</button>`;

  card.querySelector('[data-backup]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const text = await encryptedBackupJSON();
    if (!text) {
      button.disabled = false;
      card.querySelector('[data-backup-note]').textContent = 'The backup could not be created. Your vault is still safe in this browser.';
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`orbit-vault-backup-${stamp}.json`, text);
    card.querySelector('[data-backup-note]').textContent = 'Saved. Keep it somewhere you trust.';
    button.textContent = 'Download again';
    button.disabled = false;
  });

  card.querySelector('[data-continue]').addEventListener('click', () => {
    gate.remove();
    document.body.classList.remove('vault-open');
    resolveReady();
  });
}

let readyResolver = null;
function resolveReady() { if (readyResolver) readyResolver(true); }

function showSetup(info) {
  return new Promise((resolve) => {
    readyResolver = resolve;
    const legacy = info.legacy || {};
    const migratedNote = legacy.unreadable
      ? `<div class="vault-warn">Existing data on this device could not be read, so nothing was changed. Keep this page open and do not clear site data.</div>`
      : legacy.count > 0
        ? `<div class="vault-note vault-note-box">${legacy.count} ${legacy.count === 1 ? 'challenge is' : 'challenges are'} stored on this device. ${legacy.count === 1 ? 'It will be' : 'They will be'} moved into the vault without loss and the unencrypted copy removed.</div>`
        : `<p class="vault-note">This device has no saved challenges yet. The vault will be ready for the first one.</p>`;

    const gate = mount(`
      ${brand()}
      <h1 class="vault-title">Create your vault</h1>
      <p class="vault-sub">ORBIT now keeps your data encrypted on this device. Choose a master password — it is the only key, and it is never stored.</p>
      ${migratedNote}
      <form class="vault-form" id="vault-setup-form" novalidate>
        <div class="field">
          <label for="vault-new-password">Master password</label>
          <input class="input" id="vault-new-password" name="password" type="password"
            autocomplete="new-password" autocapitalize="off" spellcheck="false" required />
          <span class="hint">At least ${MIN_PASSWORD} characters. A short sentence you will remember is stronger than a single word.</span>
        </div>
        <div class="field">
          <label for="vault-confirm-password">Repeat it</label>
          <input class="input" id="vault-confirm-password" name="confirm" type="password"
            autocomplete="new-password" autocapitalize="off" spellcheck="false" required />
        </div>
        <p class="vault-error" data-error role="alert"></p>
        <button class="btn btn-primary vault-submit" type="submit" data-submit>Create encrypted vault</button>
      </form>
      <details class="vault-help">
        <summary>What happens to my data?</summary>
        <p>Your challenges are encrypted with AES-256-GCM and the key comes from this password. After a reload the app asks for it again. If you lose the password, the data cannot be recovered — no account, no email, no reset.</p>
      </details>`);

    const card = gate.querySelector('.vault-card');
    const form = gate.querySelector('#vault-setup-form');
    const password = gate.querySelector('#vault-new-password');
    const confirm = gate.querySelector('#vault-confirm-password');
    const submit = gate.querySelector('[data-submit]');
    setTimeout(() => { try { password.focus(); } catch { /* ignore */ } }, 30);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      setError(card, '');

      if (password.value.length < MIN_PASSWORD) {
        setError(card, `Use at least ${MIN_PASSWORD} characters.`);
        password.focus();
        return;
      }
      if (password.value !== confirm.value) {
        setError(card, 'The two passwords do not match.');
        confirm.focus();
        return;
      }

      submit.disabled = true;
      submit.textContent = 'Encrypting…';
      try {
        const result = await createVault(password.value);
        showSuccess(gate, result.migrated);
      } catch (err) {
        const reason = err && err.reason;
        setError(card, reason === 'vault_write_failed'
          ? 'The encrypted copy could not be written, so your existing data was left untouched. Try again.'
          : reason === 'legacy_unreadable'
            ? 'Existing data on this device could not be read, so nothing was changed.'
            : reason === 'storage_unavailable'
              ? 'This browser is blocking encrypted storage. Turn off private browsing and reload.'
              : 'The vault could not be created. Nothing was changed.');
        submit.disabled = false;
        submit.textContent = 'Create encrypted vault';
      }
    });
  });
}

function showFatal(message) {
  const gate = mount(`
    ${brand()}
    <h1 class="vault-title">Storage unavailable</h1>
    <p class="vault-sub">${escapeHtml(message)}</p>
    <p class="vault-note">Reload the page, or open ORBIT in a browser without private browsing. Your data has not been touched.</p>`);
  return new Promise(() => { void gate; });
}

const LOCK_REASONS = {
  idle: 'Locked automatically after a while without activity.',
  background: 'Locked when you left the app.',
  manual: 'Locked just now.',
};

/* The same password screen, shown over the running app after an auto-lock.
   Resolves once the vault is open again; the caller re-renders from the
   decrypted payload. */
export function showLockScreen(reason) {
  return showUnlock({
    locked: true,
    message: LOCK_REASONS[reason] || LOCK_REASONS.idle,
  });
}

export async function requireUnlock() {
  let info;
  try {
    info = await bootstrap();
  } catch {
    return showFatal('This browser is not allowing encrypted storage.');
  }
  if (info.exists) return showUnlock();
  return showSetup(info);
}
