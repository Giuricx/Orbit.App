/* ORBIT — Settings: app, sync, backup, reset and about. Grouped iOS-style lists. */

import { getState, updateSettings, resetAll, exportPayload, importPayload, isStorageAvailable } from '../store.js';
import { APP_VERSION } from '../data.js';
import { icon } from '../icons.js';
import { esc, escAttr, num, toast, openConfirm, openModal, downloadJSON } from '../ui.js';
import { encryptedBackupJSON, destroyVault } from '../vault.js';
import { lockNow } from '../autolock.js';
import {
  getSyncCode, isSyncOn, status as syncStatus, generateCode, enableSync,
  disableSync, syncNow, describeSync, onSyncChange,
} from '../sync.js';

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  area.remove();
  return Promise.resolve();
}

function syncRow(state) {
  if (!state.on) {
    return `<div class="list-row">
        <div class="list-info">
          <div class="list-name">Turn on sync</div>
          <div class="list-desc">Get a private sync code. Enter it on your iPhone, iPad or another browser and your progress follows you — even if the web address changes.</div>
        </div>
        <button class="btn btn-primary btn-sm" type="button" data-sync-create>Set up</button>
      </div>
      <div class="list-row">
        <div class="list-info">
          <div class="list-name">I already have a code</div>
          <div class="list-desc">Connect this device to progress that is already synced.</div>
        </div>
        <button class="btn btn-sm" type="button" data-sync-join>Enter code</button>
      </div>`;
  }

  return `<div class="list-row">
      <div class="list-info">
        <div class="list-name"><span class="sync-dot" data-sync-dot></span><span data-sync-status>${esc(describeSync(state))}</span></div>
        <div class="list-desc">Your progress is saved here and in your private sync space.</div>
      </div>
      <button class="btn btn-sm" type="button" data-sync-now>Sync now</button>
    </div>
    <div class="list-row">
      <div class="list-info">
        <div class="list-name">Sync code</div>
        <div class="list-desc">Keep this safe. Only devices with this code can read the synced copy, and it stays bound to this account.</div>
        <div class="code-box" id="sync-code">${esc(state.code)}</div>
      </div>
      <button class="btn btn-sm" type="button" data-sync-copy>${icon('download')} Copy</button>
    </div>
    <div class="list-row">
      <div class="list-info">
        <div class="list-name">Turn off sync</div>
        <div class="list-desc">Stops syncing on this device. Progress and the saved copy stay where they are.</div>
      </div>
      <button class="btn btn-sm btn-danger" type="button" data-sync-off>Turn off</button>
    </div>`;
}

export function renderSettings(root) {
  const state = getState();
  const { settings } = state;
  const sync = syncStatus();

  const counts = {
    total: state.challenges.length,
    completed: state.challenges.filter((c) => c.status === 'completed').length,
  };

  root.innerHTML = `<div class="settings-grid">
    <section class="group">
      <h2 class="group-title">Application</h2>
      <div class="list">
        <div class="list-row stack">
          <div class="list-info">
            <label class="list-name" for="set-name">Name</label>
            <div class="list-desc">Shown at the top of the app and in the browser tab.</div>
          </div>
          <div class="list-control">
            <input class="input input-inline" id="set-name" maxlength="40" value="${escAttr(settings.appName)}" />
            <button class="btn btn-sm" type="button" data-save-name>Save</button>
          </div>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Reduce motion</div>
            <div class="list-desc">Turns off the XP celebration and animated transitions.</div>
          </div>
          <button class="switch ${settings.reduceMotion ? 'is-on' : ''}" type="button" role="switch" aria-checked="${settings.reduceMotion}" data-toggle="reduceMotion" aria-label="Reduce motion"><span class="sr-only">Reduce motion</span></button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Compact layout</div>
            <div class="list-desc">Tighter cards and spacing — more on one screen.</div>
          </div>
          <button class="switch ${settings.compact ? 'is-on' : ''}" type="button" role="switch" aria-checked="${settings.compact}" data-toggle="compact" aria-label="Compact layout"><span class="sr-only">Compact layout</span></button>
        </div>
      </div>
    </section>

    <section class="group">
      <h2 class="group-title">Security</h2>
      <div class="list">
        <div class="list-row stack">
          <div class="list-info">
            <label class="list-name" for="set-autolock">Auto-lock</label>
            <div class="list-desc">Seals the vault after this long without a tap or a key press, and asks for your master password again.</div>
          </div>
          <div class="list-control">
            <select class="select" id="set-autolock">
              ${[[1, 'After 1 minute'], [5, 'After 5 minutes'], [15, 'After 15 minutes'], [30, 'After 30 minutes'], [0, 'Never']]
                .map(([value, label]) => `<option value="${value}" ${Number(settings.autoLockMinutes) === value ? 'selected' : ''}>${label}</option>`)
                .join('')}
            </select>
          </div>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Lock when I leave the app</div>
            <div class="list-desc">Switching to another app or locking the phone seals the vault right away.</div>
          </div>
          <button class="switch ${settings.lockOnBackground ? 'is-on' : ''}" type="button" role="switch" aria-checked="${settings.lockOnBackground}" data-toggle="lockOnBackground" aria-label="Lock when I leave the app"><span class="sr-only">Lock when I leave the app</span></button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Lock now</div>
            <div class="list-desc">Seals the vault immediately. Your challenges are already encrypted on this device, so nothing is lost.</div>
          </div>
          <button class="btn btn-sm" type="button" data-lock-now>Lock</button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name" data-account-name>Account</div>
            <div class="list-desc" data-account-desc>Signed in. Only this account can reach your synced copy.</div>
          </div>
          <button class="btn btn-sm" type="button" data-signout>Sign out</button>
        </div>
      </div>
      <p class="group-note">The key lives in memory only. A locked ORBIT shows the unlock screen and rebuilds everything from the encrypted copy.</p>
    </section>

    <section class="group">
      <h2 class="group-title">Sync</h2>
      <div class="list" data-sync-list>${syncRow(sync)}</div>
      <p class="group-note">Optional. Without sync, everything stays on this device only. With it, your progress is also stored, sealed, in your account's sync space — the server only ever holds ciphertext.</p>
    </section>

    <section class="group">
      <h2 class="group-title">Backup</h2>
      <div class="list">
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Encrypted backup</div>
            <div class="list-desc">A sealed copy of the vault. It can only be opened with your master password.</div>
          </div>
          <button class="btn btn-sm" type="button" data-export-encrypted>${icon('download')} Export</button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Export backup</div>
            <div class="list-desc">${num(counts.total)} challenges · ${num(counts.completed)} completed. Downloads a JSON file.</div>
          </div>
          <button class="btn btn-sm" type="button" data-export>${icon('download')} Export</button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Import backup</div>
            <div class="list-desc">Restore from a file exported by ORBIT. Replaces the data on this device.</div>
          </div>
          <button class="btn btn-sm" type="button" data-import>${icon('upload')} Choose file</button>
          <input type="file" accept="application/json,.json" id="import-file" class="sr-only" />
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Copy backup code</div>
            <div class="list-desc">Your whole progress as text — paste it into ORBIT anywhere, or keep it in Notes.</div>
          </div>
          <button class="btn btn-sm" type="button" data-copy-code>${icon('download')} Copy</button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Restore from code</div>
            <div class="list-desc">Paste a backup code to bring challenges and XP across. Replaces this device's data.</div>
          </div>
          <button class="btn btn-sm" type="button" data-restore-code>${icon('upload')} Paste</button>
        </div>
      </div>
      <p class="group-note">${isStorageAvailable() ? 'Saving on this device.' : 'This browser is blocking local storage — progress may not survive a reload.'}</p>
    </section>

    <section class="group">
      <h2 class="group-title">Danger zone</h2>
      <div class="list">
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Reset everything</div>
            <div class="list-desc">Erases every challenge, XP total and badge on this device and in sync. Cannot be undone.</div>
          </div>
          <button class="btn btn-sm btn-danger" type="button" data-reset>${icon('refresh')} Reset</button>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Delete my data</div>
            <div class="list-desc">Removes your challenges from this device and your account's synced copy from the server, then signs out. Your account stays, but ORBIT is empty. Cannot be undone.</div>
          </div>
          <button class="btn btn-sm btn-danger" type="button" data-delete-data>Delete</button>
        </div>
      </div>
    </section>

    <section class="group">
      <h2 class="group-title">About</h2>
      <div class="list">
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">${esc(settings.appName)} · version ${APP_VERSION}.0</div>
            <div class="list-desc">A personal achievement system. No ads, no accounts, no tracking.</div>
          </div>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Add to Home Screen</div>
            <div class="list-desc">In Safari, tap Share, then “Add to Home Screen”. ORBIT then opens full screen like an app.</div>
          </div>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Encrypted vault</div>
            <div class="list-desc">On — AES-256-GCM, with the key derived from your master password. The key stays in memory only: it is dropped when ORBIT auto-locks, when you leave the app and after every reload, then asked for again.</div>
          </div>
        </div>
        <div class="list-row">
          <div class="list-info">
            <div class="list-name">Where progress lives</div>
            <div class="list-desc">Encrypted in this browser, and — when sync is on — under your sync code. If the address ever changes, enter the same code on the new address.</div>
          </div>
        </div>
      </div>
    </section>
  </div>`;

  /* ------------------------------ handlers ------------------------------ */

  const nameInput = root.querySelector('#set-name');
  const saveName = () => {
    const value = nameInput.value.trim();
    if (!value) {
      nameInput.focus();
      toast({ title: 'Name cannot be empty', body: 'Enter a name for your application.', iconName: 'info' });
      return;
    }
    updateSettings({ appName: value });
    toast({ title: 'Application renamed', body: value, iconName: 'check' });
  };
  root.querySelector('[data-save-name]').addEventListener('click', saveName);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } });

  root.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-toggle');
      updateSettings({ [key]: !getState().settings[key] });
    });
  });

  const autoLockSelect = root.querySelector('#set-autolock');
  if (autoLockSelect) {
    autoLockSelect.addEventListener('change', () => {
      updateSettings({ autoLockMinutes: Number(autoLockSelect.value) });
    });
  }

  root.querySelector('[data-lock-now]')?.addEventListener('click', () => { lockNow('manual'); });

  /* Leaving for good. The server copy goes first: if that fails, nothing local is
     touched, so the data is never half-deleted while a copy stays behind. */
  root.querySelector('[data-delete-data]')?.addEventListener('click', () => {
    openConfirm({
      title: 'Delete all your data?',
      body: 'Every challenge on this device and the encrypted copy under your account are erased, and you are signed out. Export a backup first if you might want any of it. This cannot be undone.',
      confirmLabel: 'Delete everything',
      danger: true,
      onConfirm: async () => {
        let response;
        try {
          response = await fetch('/api/account', { method: 'DELETE', credentials: 'same-origin' });
        } catch {
          response = null;
        }
        if (!response || !response.ok) {
          toast({ title: 'Nothing was deleted', body: 'The server could not be reached. Try again when you are online.', iconName: 'info' });
          return;
        }
        try { disableSync(); } catch { /* config already gone */ }
        await destroyVault();
        window.location.href = '/';
      },
    });
  });

  /* Signing out ends the session on this device: the vault is sealed first, so
     nothing readable is left behind, then the cookie goes. Freebuff owns its
     own sign-out route (a form navigation); an AuthKit session is cleared here
     and the page returns to the public one. */
  let accountProvider = 'freebuff';
  root.querySelector('[data-signout]')?.addEventListener('click', async () => {
    try { await lockNow('sign-out'); } catch { /* the session still ends */ }
    if (accountProvider === 'workos') {
      await fetch('/auth/signout', { method: 'POST', credentials: 'same-origin' })
        .catch(() => { /* the page still leaves the app */ });
      window.location.href = '/';
      return;
    }
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '/auth/freebuff/signout';
    form.hidden = true;
    document.body.appendChild(form);
    form.submit();
  });

  /* Display only: the Worker decides what this device may open. */
  fetch('/auth/session', { cache: 'no-store', credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const user = data && data.user;
      if (!user || !root.isConnected) return;
      if (user.provider) accountProvider = user.provider;
      const name = String(user.name || user.email || 'Signed in');
      const nameNode = root.querySelector('[data-account-name]');
      if (nameNode) nameNode.textContent = name;
    })
    .catch(() => { /* the row keeps its neutral label */ });

  /* sync status refreshes in place, so the page does not jump while typing */
  const paintSync = () => {
    const next = syncStatus();
    const dot = root.querySelector('[data-sync-dot]');
    const label = root.querySelector('[data-sync-status]');
    if (dot) dot.className = `sync-dot is-${next.state}`;
    if (label) label.textContent = describeSync(next);
    const list = root.querySelector('[data-sync-list]');
    const wasOn = !!(list && list.querySelector('#sync-code'));
    if (list && wasOn !== next.on) renderSettings(root);
  };
  const off = onSyncChange(paintSync);
  const guard = setInterval(() => {
    if (!root.isConnected) { clearInterval(guard); off(); }
  }, 4000);
  paintSync();

  root.querySelector('[data-sync-create]')?.addEventListener('click', () => {
    const code = generateCode();
    openModal({
      title: 'Set up sync',
      subtitle: 'One code, any device',
      body: `<div class="callout">${icon('info')}<div>This code is the only key to your synced progress. Keep it in a password manager or a note.</div></div>
        <div class="field" style="margin-top:14px">
          <label>Your sync code</label>
          <div class="code-box code-box-lg" id="new-sync-code">${esc(code)}</div>
          <span class="hint">Letters and numbers only. Spaces and dashes do not matter when you type it on another device.</span>
        </div>`,
      footer: `<button class="btn" type="button" data-modal-close>Cancel</button>
        <button class="btn btn-primary" type="button" data-sync-enable>Turn on sync</button>`,
      onMount: (modal, close) => {
        modal.querySelector('[data-sync-enable]').addEventListener('click', async () => {
          const button = modal.querySelector('[data-sync-enable]');
          button.disabled = true;
          button.textContent = 'Turning on…';
          try {
            await enableSync(code);
            close();
            toast({ title: 'Sync is on', body: 'Your progress is now saved under your code.', iconName: 'check' });
          } catch (err) {
            button.disabled = false;
            button.textContent = 'Try again';
            const reason = err && err.reason;
            toast({
              title: 'Could not turn on sync',
              body: reason === 'invalid_code_format' ? 'That code is not valid.'
                : reason === 'wrong_code' ? 'That code cannot open this sync space.'
                  : reason === 'unencrypted_payload' ? 'Reload the page, then try again.'
                    : 'Check your connection and try again.',
              iconName: 'info',
            });
          }
        });
      },
    });
  });

  root.querySelector('[data-sync-join]')?.addEventListener('click', () => {
    openModal({
      title: 'Enter your sync code',
      subtitle: 'Bring this device up to date',
      body: `<div class="field">
          <label for="join-code">Sync code</label>
          <input class="input mono" id="join-code" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" />
          <span class="hint">Find it in ORBIT settings on a device that is already syncing. Nothing is overwritten — the two copies are merged.</span>
        </div>`,
      footer: `<button class="btn" type="button" data-modal-close>Cancel</button>
        <button class="btn btn-primary" type="button" data-sync-join-apply>Connect</button>`,
      onMount: (modal, close) => {
        const input = modal.querySelector('#join-code');
        modal.querySelector('[data-sync-join-apply]').addEventListener('click', async () => {
          const button = modal.querySelector('[data-sync-join-apply]');
          button.disabled = true;
          button.textContent = 'Connecting…';
          try {
            await enableSync(input.value, { requireRemote: true });
            close();
            toast({ title: 'Connected', body: 'Your progress is now synced on this device.', iconName: 'check' });
          } catch (err) {
            button.disabled = false;
            button.textContent = 'Connect';
            const reason = err && err.reason;
            toast({
              title: 'Could not connect',
              body: reason === 'empty' ? 'No progress found for that code. Check it and try again.'
                : reason === 'invalid_code_format' ? 'That code looks incomplete.'
                  : reason === 'wrong_code' ? 'That code cannot open this sync space. Check it and try again.'
                    : 'Check your connection and try again.',
              iconName: 'info',
            });
          }
        });
      },
    });
  });

  root.querySelector('[data-sync-now]')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const result = await syncNow();
    paintSync();
    toast({
      title: result.lastError ? 'Sync problem' : 'Synced',
      body: describeSync(result),
      iconName: result.lastError ? 'info' : 'check',
    });
  });

  root.querySelector('[data-sync-copy]')?.addEventListener('click', async () => {
    const code = getSyncCode();
    await copyText(code);
    toast({ title: 'Sync code copied', body: 'Paste it into ORBIT on your other device.', iconName: 'check' });
  });

  root.querySelector('[data-sync-off]')?.addEventListener('click', () => {
    openConfirm({
      title: 'Turn off sync?',
      body: 'This device stops syncing. Your progress and the saved copy under your sync code stay untouched, so you can reconnect with the same code later.',
      confirmLabel: 'Turn off sync',
      onConfirm: () => {
        disableSync();
        toast({ title: 'Sync turned off', body: 'Progress stays on this device.', iconName: 'info' });
      },
    });
  });

  root.querySelector('[data-export-encrypted]').addEventListener('click', async () => {
    const text = await encryptedBackupJSON();
    if (!text) {
      toast({ title: 'Backup not available', body: 'The encrypted copy could not be read from this browser.', iconName: 'info' });
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJSON(`orbit-vault-backup-${stamp}.json`, text);
    toast({ title: 'Encrypted backup exported', body: `orbit-vault-backup-${stamp}.json · opened only with your master password.`, iconName: 'download' });
  });

  root.querySelector('[data-export]').addEventListener('click', () => {
    const payload = exportPayload();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJSON(`orbit-backup-${stamp}.json`, JSON.stringify(payload, null, 2));
    toast({ title: 'Backup exported', body: `${num(payload.challenges.length)} challenges written to orbit-backup-${stamp}.json`, iconName: 'download' });
  });

  const fileInput = root.querySelector('#import-file');
  root.querySelector('[data-import]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    let text = '';
    try { text = await file.text(); }
    catch {
      toast({ title: 'Could not read that file', iconName: 'info' });
      return;
    }
    openConfirm({
      title: 'Import this backup?',
      body: `This replaces all current ${esc(getState().settings.appName)} data with the contents of “${esc(file.name)}”. Challenge history and XP will be overwritten.`,
      confirmLabel: 'Import and replace',
      danger: true,
      onConfirm: () => {
        const res = importPayload(text);
        if (!res.ok) {
          toast({ title: 'Import failed', body: res.error, iconName: 'info' });
          return;
        }
        toast({ title: 'Data imported', body: `${num(res.count)} challenges restored.`, iconName: 'upload' });
      },
    });
    fileInput.value = '';
  });

  root.querySelector('[data-copy-code]').addEventListener('click', async () => {
    const code = JSON.stringify(exportPayload());
    try {
      await copyText(code);
      toast({ title: 'Backup code copied', body: 'Paste it into ORBIT on another link or device.', iconName: 'check' });
    } catch {
      openModal({
        title: 'Your backup code',
        subtitle: 'Copy this text and keep it somewhere safe',
        body: `<div class="field"><label for="bc-text">Backup code</label><textarea class="textarea mono" id="bc-text" rows="8" readonly>${esc(code)}</textarea></div>`,
        footer: '<button class="btn" type="button" data-modal-close>Close</button>',
      });
    }
  });

  root.querySelector('[data-restore-code]').addEventListener('click', () => {
    openModal({
      title: 'Restore from a backup code',
      subtitle: 'This replaces the data currently on this device',
      body: `<div class="field"><label for="rc-text">Paste your backup code</label><textarea class="textarea mono" id="rc-text" rows="8" placeholder='{"app":"ORBIT", ...}'></textarea><span class="hint">Codes begin with {"app":"ORBIT"}.</span></div>`,
      footer: '<button class="btn" type="button" data-modal-close>Cancel</button><button class="btn btn-primary" type="button" data-restore-apply>Restore progress</button>',
      onMount: (modal, close) => {
        modal.querySelector('[data-restore-apply]').addEventListener('click', () => {
          const text = modal.querySelector('#rc-text').value.trim();
          if (!text) {
            toast({ title: 'Paste a backup code first', iconName: 'info' });
            return;
          }
          const res = importPayload(text);
          if (!res.ok) {
            toast({ title: 'Restore failed', body: res.error, iconName: 'info' });
            return;
          }
          close();
          toast({ title: 'Progress restored', body: `${num(res.count)} challenges restored.`, iconName: 'upload' });
        });
      },
    });
  });

  root.querySelector('[data-reset]').addEventListener('click', () => {
    openConfirm({
      title: 'Reset all data?',
      body: isSyncOn()
        ? 'Every challenge, completion, XP total and badge will be erased on this device and in your synced copy. Export a backup first if you are unsure.'
        : 'Every challenge, completion, XP total and badge will be erased and the app will return to its first-launch state. This cannot be undone — export a backup first if you are unsure.',
      confirmLabel: 'Reset everything',
      danger: true,
      onConfirm: () => {
        resetAll();
        toast({ title: 'Application reset', body: 'Your trajectory starts again from zero.', iconName: 'refresh' });
      },
    });
  });
}
