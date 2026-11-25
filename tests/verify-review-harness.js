// Small child processes exercise the same result handling as the browser suites.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const {reportChecks, suiteFailure} = require('./suite-result');

const checks = [];
function check(id, name, verify) {
  try {
    verify();
    checks.push(true);
    console.log('PASS', id, name);
  } catch (error) {
    checks.push(false);
    console.log('FAIL', id, name, error.message);
  }
}
function child(source, ...args) {
  return spawnSync(process.execPath, ['-e', source, ...args], {encoding:'utf8'});
}

check('8.1a', '正常且有實際執行項目的腳本通過', () => {
  const result = child("console.log('PASS A 實際檢查');process.exitCode=require(process.argv[1]).reportChecks([true])", require.resolve('./suite-result'));
  assert.equal(suiteFailure(result), '');
});
check('8.1b', '零項統計會讓個別腳本和總管都失敗', () => {
  const result = child('process.exitCode=require(process.argv[1]).reportChecks([])', require.resolve('./suite-result'));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /0 項通過，0 項未通過/);
  const silentSuccess = child("console.log('0 項通過，0 項未通過')");
  assert.equal(silentSuccess.status, 0);
  assert.match(suiteFailure(silentSuccess), /沒有執行/);
});
check('8.1c', '缺少統計或回報失敗時不能用結束碼零掩蓋', () => {
  assert.match(suiteFailure(child('')), /沒有輸出/);
  assert.match(suiteFailure(child("console.log('FAIL A 壞掉'); console.log('1 項通過，0 項未通過')")), /回報失敗/);
  assert.ok(suiteFailure(child("console.log('PASS A 成功'); console.log('1 項通過，1 項未通過')")));
});
check('8.1d', 'signal、無結束碼、啟動失敗都標為失敗', () => {
  const completed = {status:0, stdout:'PASS A 有執行\n1 項通過，0 項未通過\n'};
  for (const result of [
    {...completed, status:null, signal:'SIGTERM'}, {...completed, status:null}, {...completed, status:1},
    spawnSync(path.join(__dirname, 'missing-verifier-executable'), [], {encoding:'utf8'})
  ]) assert.ok(suiteFailure(result));
});
process.exitCode = reportChecks(checks);
