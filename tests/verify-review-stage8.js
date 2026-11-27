// Run the stage 8 follow-up checks against the same single-file workbench.
const assert = require('node:assert/strict');
const path = require('node:path');

const groups = ['v2', 'v3', 'v1v4', 'panel', 'v8', 'v9', 'flow-details', 'panel-details',
  'wiring-details', 'history-details', 'layout-labels', 'sheet-details'];

async function run(file, output, only) {
  assert.ok(file, '請指定要驗收的工作台 HTML 路徑');
  assert.ok(!only || groups.includes(only), '未知的驗收組別');
  let passed = 0;
  let failed = 0;
  for (const name of only ? [only] : groups) {
    const suite = require('./stage8-' + name);
    const result = await suite.run(path.resolve(file), output && path.resolve(output, name));
    assert.ok(result && Number.isInteger(result.passed) && Number.isInteger(result.failed)
      && result.passed >= 0 && result.failed >= 0 && result.passed + result.failed > 0,
    name + ' 缺少驗收計數');
    passed += result.passed;
    failed += result.failed;
  }
  console.log(passed + ' 項通過，' + failed + ' 項未通過');
  return failed ? 1 : 0;
}

if (require.main === module) run(...process.argv.slice(2)).then(code => {
  process.exitCode = code;
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
module.exports = {run};
