/**
 * What kind of update this phone needs, from FunPrinting-Web GET /api/app/latest (docs/OTA.md there).
 * Pure: no React Native imports, so it runs under node --test.
 *
 *   action "apk"  -> native code changed (or the APK is newer): download and install the new APK
 *   action "ota"  -> a JavaScript update exists for this APK's runtime: expo-updates fetches it
 *   action "none" -> up to date
 */
export type AppName = 'customer' | 'partner';

/** The APK file each app's GitHub Release carries (also the name of the downloaded file). */
export const APK_NAME: Record<AppName, string> = { customer: 'FunPrinting.apk', partner: 'FunPrintingPartner.apk' };

export type LatestApk = { version: string; url: string; runtimeVersion: string | null; notes: string; publishedAt: string; size: number };

export type Decision =
  | { kind: 'apk'; apk: LatestApk }
  | { kind: 'ota'; updateId: string }
  | { kind: 'none' }
  | { kind: 'error'; message: string };

/** Path and query for /api/app/latest; empty runtime or version are left out (the server then compares less). */
export function latestPath(app: AppName, runtime: string | null | undefined, version: string | null | undefined): string {
  const q = new URLSearchParams({ app, platform: 'android' });
  if (runtime) q.set('runtime', runtime);
  if (version) q.set('version', version);
  return `/api/app/latest?${q.toString()}`;
}

/** APKs are only installed from this organisation's GitHub release downloads. */
export function isTrustedApkUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https:\/\/github\.com\/FunPrinting\/[\w.-]+\/releases\/download\/[^/?#]+\/[^/?#]+\.apk$/.test(url);
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Turns the server answer into one decision. `runningUpdateId` is Updates.updateId: the server says "ota" whenever an
 * update exists for the runtime, so a phone that already runs that update is up to date.
 */
export function decide(answer: unknown, runningUpdateId: string | null | undefined): Decision {
  const a = answer as { success?: unknown; action?: unknown; latestApk?: Partial<LatestApk> | null; ota?: { updateId?: unknown }; reason?: unknown };
  if (!a || typeof a !== 'object') return { kind: 'error', message: 'The update server sent an unexpected answer.' };
  if (a.success === false) return { kind: 'error', message: str(a.reason) || 'Update information is unavailable right now.' };
  if (a.action === 'apk') {
    const l = a.latestApk;
    if (!l || !isTrustedApkUrl(l.url)) return { kind: 'error', message: 'The new version has no download address we trust.' };
    return {
      kind: 'apk',
      apk: {
        version: str(l.version),
        url: l.url,
        runtimeVersion: typeof l.runtimeVersion === 'string' ? l.runtimeVersion : null,
        notes: str(l.notes),
        publishedAt: str(l.publishedAt),
        size: typeof l.size === 'number' && Number.isFinite(l.size) ? l.size : 0,
      },
    };
  }
  if (a.action === 'ota') {
    const id = str(a.ota?.updateId);
    if (!id) return { kind: 'none' };
    if (runningUpdateId && id.toLowerCase() === runningUpdateId.toLowerCase()) return { kind: 'none' };
    return { kind: 'ota', updateId: id };
  }
  if (a.action === 'none') return { kind: 'none' };
  return { kind: 'error', message: 'The update server sent an unexpected answer.' };
}

/** "Version 2.0.57 · update 3f2a91c4" / "· built in" for Settings and support. */
export function versionLabel(version: string | null | undefined, updateId: string | null | undefined, embedded: boolean): string {
  const v = version || 'unknown';
  if (embedded || !updateId) return `${v} · built in`;
  return `${v} · update ${updateId.slice(0, 8)}`;
}

/** "52 MB" for the install prompt; empty when unknown. */
export function sizeLabel(bytes: number): string {
  if (!bytes || bytes < 0) return '';
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}
