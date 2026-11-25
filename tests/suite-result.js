// All verification scripts report one or more "N 項通過，M 項未通過" summaries.
function suiteFailure(result) {
  if (result.error) return '無法執行驗收腳本：' + result.error.message;
  if (result.signal) return '驗收腳本被訊號中止：' + result.signal;
  if (result.status !== 0) return '驗收腳本未正常完成，結束碼 ' + result.status;

  const output = (result.stdout || '') + '\n' + (result.stderr || '');
  const counts = [...output.matchAll(/(?:^|[：:])\s*(\d+) 項通過，(\d+) 項未通過\s*$/gm)];
  if (!counts.length) return '驗收腳本沒有輸出項目統計';
  for (const [, passed, failed] of counts) {
    if (Number(failed) > 0) return '驗收統計包含未通過項目';
    if (Number(passed) === 0) return '沒有執行任何驗收項目';
  }
  if (/^FAIL\s/m.test(output)) return '驗收腳本回報失敗項目';
  if (!/^PASS\s/m.test(output)) return '驗收腳本沒有列出已執行的通過項目';
  return '';
}

function reportChecks(checks) {
  const passed = checks.filter(Boolean).length;
  console.log(passed + ' 項通過，' + (checks.length - passed) + ' 項未通過');
  if (!checks.length) console.error('FAIL RUN 沒有執行任何驗收項目');
  return checks.length > 0 && passed === checks.length ? 0 : 1;
}

module.exports = { suiteFailure, reportChecks };
