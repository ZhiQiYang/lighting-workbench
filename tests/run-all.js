// 一次跑完全部驗收腳本。用法：
//   npm test                      # 測 app/ 裡版本號最新的 HTML
//   node tests/run-all.js app/x.html
//
// 新增的驗收腳本放在 tests/ 並命名為 verify-*.js，第一個參數是 HTML 路徑，
// 每一項輸出一行「PASS 編號 說明」或「FAIL 編號 說明」。
// 編號以路線圖的任務號開頭（例如 1.4a 屬於任務 1.4），沒有任務號的是既有功能的回歸測試。
//
// 結束碼：
//   0  全部該過的都過了（已打勾的任務、目前任務、既有功能）
//   2  進行中：只有「目前任務」（路線圖第一個沒打勾的任務）的項目還沒過
//   1  弄壞了：既有功能或已打勾任務的項目沒過，或腳本本身出錯
// 後面還沒輪到的任務，項目沒過只列為「待做」，不算失敗。
// verify-ui.js 會由 verify-layout.js 一併執行，這裡不重複跑。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
function latestApp() {
  const files = fs.readdirSync(path.join(root, 'app')).filter(name => /^lighting-layout-v\d+\.\d+.*\.html$/.test(name));
  const version = name => name.match(/v(\d+)\.(\d+)/).slice(1).map(Number);
  files.sort((a, b) => { const [a1, a2] = version(a), [b1, b2] = version(b); return a1 - b1 || a2 - b2; });
  if (!files.length) throw new Error('app/ 裡找不到 lighting-layout-v*.html');
  return path.join(root, 'app', files[files.length - 1]);
}

// 路線圖的任務狀態：已打勾的任務，和第一個沒打勾的任務（目前任務）。
const roadmap = fs.readFileSync(path.join(root, 'docs', '路線圖.md'), 'utf8');
const done = new Set(), open = [];
for (const match of roadmap.matchAll(/^- \[( |x)\] (\d+\.\d+)/gm)) {
  if (match[1] === 'x') done.add(match[2]); else open.push(match[2]);
}
const current = open[0] || null;
const taskOf = id => (id.match(/^(\d+\.\d+)/) || [])[1] || null;

const html = path.resolve(process.argv[2] || latestApp());
const scripts = fs.readdirSync(__dirname).filter(name => /^verify-.*\.js$/.test(name) && name !== 'verify-ui.js').sort();
console.log('測試對象：' + path.relative(root, html));
console.log('目前任務：' + (current || '（路線圖已全部打勾）') + '\n');

const broken = [], inProgress = [], pending = [];
for (const script of scripts) {
  const shots = path.join(root, 'reports', 'latest-shots', script.replace(/\.js$/, ''));
  fs.mkdirSync(shots, { recursive: true });
  // 只有 verify-wiring.js 的第二個參數是截圖資料夾；verify-layout.js 的第二個參數是頁別，不能傳。
  const args = script === 'verify-wiring.js' ? [html, shots] : [html];
  // 每支腳本最多 10 分鐘，逾時就結束，不留下卡住的瀏覽器程序。
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { cwd: root, encoding: 'utf8', timeout: 600000, killSignal: 'SIGKILL' });
  const output = (result.stdout || '') + (result.stderr || '');
  const lines = output.split('\n').map(line => line.trim());
  const checks = lines.map(line => line.match(/^(PASS|FAIL)\s+(\S+)\s*(.*)$/)).filter(Boolean);
  console.log('── ' + script);
  for (const line of lines.filter(line => /項通過/.test(line))) console.log('   ' + line);
  if (result.error) {
    broken.push(script + '：逾時或無法執行（' + result.error.code + '）');
    console.log('   逾時或無法執行：' + result.error.code);
    continue;
  }
  if (!checks.length && result.status !== 0) {
    broken.push(script + '：腳本執行失敗');
    console.log('   腳本執行失敗：' + lines.filter(Boolean).slice(-3).join(' / '));
    continue;
  }
  for (const [, status, id, text] of checks) {
    if (status === 'PASS') continue;
    const task = taskOf(id), label = script + ' ' + id + ' ' + text.slice(0, 80);
    if (!task || done.has(task)) broken.push(label);
    else if (task === current) inProgress.push(label);
    else pending.push(label);
  }
}

const list = (title, items) => { if (items.length) { console.log('\n' + title + '（' + items.length + '）'); for (const item of items) console.log('   ' + item); } };
list('弄壞了：既有功能或已完成任務沒過，必須先修', broken);
list('進行中：目前任務 ' + current + ' 還沒過的項目', inProgress);
list('待做：後面任務的項目，還沒輪到', pending);
const code = broken.length ? 1 : inProgress.length ? 2 : 0;
console.log('\n' + ['全部通過', '弄壞了，必須先修', '進行中：目前任務還沒完成'][code]);
process.exit(code);
