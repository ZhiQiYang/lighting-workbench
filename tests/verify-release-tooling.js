const {spawnSync} = require('node:child_process');
const {join} = require('node:path');
const {reportChecks} = require('./suite-result');

const result = spawnSync(process.env.PYTHON || 'python', [join(__dirname, 'release-tooling.py')], {
  encoding: 'utf8', env: {...process.env, PYTHONUTF8: '1'},
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) console.error(result.error);
const passed = result.status === 0;
const cases = Number(result.stderr?.match(/^Ran (\d+) tests?\b/m)?.[1] ?? 0);
if (passed && cases > 0) console.log("PASS RELEASE 已執行 " + cases + " 個發布工具回歸測試");
else console.error("FAIL RELEASE 發布工具回歸測試未通過或未執行");
process.exitCode = reportChecks(passed ? Array(cases).fill(true) : [false]);
