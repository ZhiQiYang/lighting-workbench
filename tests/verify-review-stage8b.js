const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');

const groups = [
  'scroll', 'room-load', 'startup', 'redraw', 'short', 'polarity', 'fault-display',
  'dense-plan', 'layout', 'installation', 'migration'
];

async function run(file, output, requestedGroup) {
  assert.ok(file, '請指定工作台 HTML');
  assert.ok(!requestedGroup || groups.includes(requestedGroup), '未知的 Q5 驗收組別');
  let passed = 0;
  let failed = 0;
  for (const group of requestedGroup ? [requestedGroup] : groups) {
    const destination = output && path.resolve(output, group);
    if (destination) await fs.mkdir(destination, {recursive: true});
    const result = await require('./stage8b-' + group).run(path.resolve(file), destination);
    assert.ok(result && Number.isInteger(result.passed) && Number.isInteger(result.failed) &&
      result.passed >= 0 && result.failed >= 0 && result.passed + result.failed > 0, group + ' 缺少驗收結果');
    passed += result.passed;
    failed += result.failed;
  }
  console.log(passed + ' 項通過，' + failed + ' 項未通過');
  return failed === 0 ? 0 : 1;
}

if (require.main === module) run(...process.argv.slice(2)).then(code => { process.exitCode = code; })
  .catch(error => { console.error(error); process.exitCode = 1; });
module.exports = {run};
