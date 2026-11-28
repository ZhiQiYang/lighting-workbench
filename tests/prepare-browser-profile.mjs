import childProcess from 'node:child_process';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

// Preserve Playwright's executable, command line, temporary profile and ordinary
// Browser contexts. The Windows hook only prepares that exact profile before launch.
const { prepareBrowserProfile } = await import(process.env.WORKBENCH_PROFILE_HOOK);
const spawn = childProcess.spawn;
function checkAccount() {
  const count = childProcess.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '([ADSI]"WinNT://./$env:USERNAME,user").BadPasswordAttempts'], { encoding: 'utf8', windowsHide: true }).trim();
  if (count !== '0') throw new Error('停止開啟瀏覽器，Windows BadPasswordAttempts=' + count);
}
childProcess.spawn = function (executable, args, options) {
  if (!/^(?:chrome(?:-headless-shell)?|headless_shell|msedge)\.exe$/i.test(path.basename(executable))) {
    return spawn.call(this, executable, args, options);
  }
  checkAccount();
  const profileArg = args.find(value => value.startsWith('--user-data-dir='));
  if (!profileArg) throw new Error('Chromium 缺少可預先準備的設定檔路徑');
  prepareBrowserProfile(profileArg.slice('--user-data-dir='.length));
  console.log('[瀏覽器執行檔] ' + executable);
  const processHandle = spawn.call(this, executable, args, options);
  processHandle.once('spawn', checkAccount);
  processHandle.once('close', checkAccount);
  return processHandle;
};
syncBuiltinESMExports();
