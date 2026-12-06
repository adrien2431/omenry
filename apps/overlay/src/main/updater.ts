// Auto-update from the GitHub Releases of the public repo (electron-updater, "github" provider).
// The installer writes latest.yml; the app checks it, downloads the new installer in the background, verifies its
// sha512 and installs it when the app quits, or right away from "Restart to update". Nothing to configure.
import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/types.ts';

const FIRST_CHECK_MS = 15_000;
const EVERY_MS = 4 * 60 * 60_000;

export interface Updater {
  status(): UpdateStatus;
  /** Checks now; resolves with the new status. */
  check(): Promise<UpdateStatus>;
  /** Quits, installs the downloaded update silently and starts the app again. */
  install(): void;
}

export function startUpdater(opts: { log: (...p: unknown[]) => void; onChange: (s: UpdateStatus) => void }): Updater {
  // Only the installed app has the update feed (resources/app-update.yml); dev runs and unpacked builds do not.
  const installed = app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'));
  let state: UpdateStatus = { current: app.getVersion(), status: installed ? 'idle' : 'disabled' };
  const set = (patch: Partial<UpdateStatus>) => { state = { ...state, ...patch }; opts.onChange(state); };

  if (!installed) {
    return { status: () => state, check: async () => state, install: () => undefined };
  }

  autoUpdater.logger = {
    info: (m: unknown) => opts.log('update', m),
    warn: (m: unknown) => opts.log('update warn', m),
    error: (m: unknown) => opts.log('update error', m),
    debug: () => undefined,
  };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableWebInstaller = true; // the NSIS installer is a full one, not a web stub

  autoUpdater.on('checking-for-update', () => { if (state.status !== 'ready') set({ status: 'checking', error: undefined }); });
  autoUpdater.on('update-not-available', () => set({ status: 'latest', next: undefined, checkedAt: Date.now() }));
  autoUpdater.on('update-available', (i) => set({ status: 'downloading', next: i.version, percent: 0, checkedAt: Date.now() }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => set({ status: 'ready', next: i.version, percent: 100 }));
  autoUpdater.on('error', (e) => {
    // A failed check (offline, GitHub down) is not worth alarming anyone: keep a ready update, retry on schedule.
    if (state.status !== 'ready') set({ status: 'error', error: shortError(e), checkedAt: Date.now() });
  });

  let busy: Promise<UpdateStatus> | undefined;
  const check = () => {
    if (state.status === 'ready') return Promise.resolve(state);
    busy ??= autoUpdater.checkForUpdates()
      .catch((e) => { opts.log('update check failed', e); })
      .then(() => state)
      .finally(() => { busy = undefined; });
    return busy;
  };

  setTimeout(() => void check(), FIRST_CHECK_MS);
  setInterval(() => void check(), EVERY_MS);

  return {
    status: () => state,
    check,
    install: () => { if (state.status === 'ready') autoUpdater.quitAndInstall(true, true); },
  };
}

function shortError(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::/i.test(m)) return 'Offline: will retry later.';
  return m.split('\n')[0].slice(0, 160);
}
