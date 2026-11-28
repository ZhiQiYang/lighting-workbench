// 一次跑完全部驗收腳本。用法：
//   npm test                      # 測 app/ 裡版本號最新的 HTML
//   node tests/run-all.js app/x.html
// 新增的驗收腳本放在 tests/ 並命名為 verify-*.js，第一個參數是 HTML 路徑，全部通過時結束碼為 0。
// verify-ui.js 會由 verify-layout.js 一併執行，這裡不重複跑。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { suiteFailure } = require('./suite-result');

const root = path.resolve(__dirname, '..');
const env = { ...process.env };
const localBrowsers = path.join(root, '.browsers');
const core = path.dirname(require.resolve('playwright-core/package.json'));
const shell = require(path.join(core, 'browsers.json')).browsers.find(browser => browser.name === 'chromium-headless-shell');
const localShell = path.join(localBrowsers, 'chromium_headless_shell-' + shell.revision, 'INSTALLATION_COMPLETE');
if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(localShell)) env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;

// Use the host's profile preparation hook, when installed, before Playwright spawns Chromium.
const profileHook = path.join(os.homedir(), '.claude', 'hooks', 'browser-guard', 'prep-profile.mjs');
if (process.platform === 'win32' && fs.existsSync(profileHook)) {
  env.WORKBENCH_PROFILE_HOOK = pathToFileURL(profileHook).href;
  const preload = pathToFileURL(path.join(__dirname, 'prepare-browser-profile.mjs')).href;
  env.NODE_OPTIONS = [env.NODE_OPTIONS, '--import=' + preload].filter(Boolean).join(' ');
}
function latestApp() {
  const files = fs.readdirSync(path.join(root, 'app')).filter(name => /^lighting-layout-v\d+\.\d+.*\.html$/.test(name));
  const version = name => name.match(/v(\d+)\.(\d+)/).slice(1).map(Number);
  files.sort((a, b) => { const [a1, a2] = version(a), [b1, b2] = version(b); return a1 - b1 || a2 - b2; });
  if (!files.length) throw new Error('app/ 裡找不到 lighting-layout-v*.html');
  return path.join(root, 'app', files[files.length - 1]);
}

const html = path.resolve(process.argv[2] || latestApp());
const scripts = fs.readdirSync(__dirname).filter(name => /^verify-.*\.js$/.test(name) && name !== 'verify-ui.js').sort();
if (!scripts.length) throw new Error('找不到任何驗收腳本');
console.log('測試對象：' + path.relative(root, html) + '\n');
console.log('預設瀏覽器：' + shell.title + ' ' + shell.browserVersion + ' (Playwright build ' + shell.revision + ')');
if (env.PLAYWRIGHT_BROWSERS_PATH) console.log('瀏覽器目錄：' + env.PLAYWRIGHT_BROWSERS_PATH);
let failed = 0;
const observedBrowsers = new Set();
for (const script of scripts) {
  const shots = path.join(root, 'reports', 'latest-shots', script.replace(/\.js$/, ''));
  fs.mkdirSync(shots, { recursive: true });
  const captureDir = {
    'verify-review-fixback.js': process.env.FIXBACK_SCREENSHOT_DIR,
    'verify-review-stage8.js': process.env.STAGE8_SCREENSHOT_DIR,
    'verify-review-stage8b.js': process.env.STAGE8B_SCREENSHOT_DIR,
    'verify-review-stage8c.js': process.env.STAGE8C_SCREENSHOT_DIR,
    'verify-product-art.js': process.env.PRODUCT_ART_SCREENSHOT_DIR,
  }[script];
  const args = [html];
  if (script === 'verify-wiring.js') args.push(shots);
  if (captureDir) args.push(captureDir);
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { cwd: root, env, encoding: 'utf8' });
  const output = (result.stdout || '') + (result.stderr || '');
  for (const [, executable] of output.matchAll(/^\[瀏覽器執行檔\] (.+)$/gm)) {
    if (!observedBrowsers.has(executable)) console.log('本次啟動：' + executable);
    observedBrowsers.add(executable);
  }
  if (output.includes('停止開啟瀏覽器，Windows BadPasswordAttempts=')) {
    console.error(output);
    process.exit(1);
  }
  if (captureDir && fs.existsSync(captureDir)) {
    fs.writeFileSync(path.join(captureDir, 'run.log'), output);
  }
  const summary = output.split('\n').filter(line => /項通過|^FAIL/.test(line));
  const failure = suiteFailure(result);
  console.log('── ' + script + (failure ? '：未通過' : '：通過'));
  for (const line of summary) console.log('   ' + line.trim());
  if (failure) {
    failed++;
    fs.writeFileSync(path.join(shots, 'failure.log'), output);
    console.error('   ' + failure);
    if (result.stderr) console.error(result.stderr.trim().slice(-1600));
  }
}
console.log('\n' + (failed ? failed + ' 支腳本未通過' : '全部通過'));
process.exit(failed ? 1 : 0);
