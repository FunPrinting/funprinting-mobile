/**
 * Android: download an APK and open the system installer (moved from the Partner app's updates.ts).
 * Needs REQUEST_INSTALL_PACKAGES (both apps, app.config.ts); Android asks the user once to allow installs from the app.
 */
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';

export async function downloadAndInstallApk(url: string, fileName: string): Promise<void> {
  const target = new File(Paths.cache, fileName.replace(/\.apk$/i, '') + '-update.apk');
  if (target.exists) target.delete(); // never install a stale or half-downloaded file
  const file = await File.downloadFileAsync(url, target, { idempotent: true });
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: file.contentUri,
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
    type: 'application/vnd.android.package-archive',
  });
}
