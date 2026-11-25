const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');

async function run(file) {
  const models = loadProjectModels(file);
  const html = fs.readFileSync(file, 'utf8');
  const modules = JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1]);
  vm.runInContext(modules['shared/project-io.js'], models);
  const P = models.LightingProject;
  const saved = P.toStoredProject(P.fromLayout(models.LayoutModel.demoState()));
  saved.rooms[0].name = '保存選擇前的臥室';
  const backup = {kind:'before-legacy', raw:JSON.stringify(saved), key:'archive'};
  const invalid = {kind:'invalid', raw:'{broken', key:'damaged'};
  const results = [];
  for (const [description, entries, expected] of [
    ['選擇舊版前的備份下載後能以標準專案格式還原', [backup], 'project'],
    ['同時有受損資料時，完整診斷保留兩份來源', [backup, invalid], 'report'],
    ['原有的讀取失敗報告仍能逐字保留資料', [invalid], 'report'],
  ]) {
    try {
      let blob, clicked = false;
      const link = {click() { clicked = true; }, remove() {}};
      const env = {Blob, document:{createElement:()=>link, body:{appendChild(){}}},
        URL:{createObjectURL(value){ blob = value; return 'blob:preview'; }, revokeObjectURL(){}}, setTimeout(){}};
      const report = {format:'lighting-storage-recovery', entries};
      models.ProjectIO.downloadStorageRecovery({storageRecovery:()=>report}, env);
      assert.equal(clicked, true);
      const data = JSON.parse(await blob.text());
      if (expected === 'project') {
        assert.equal(models.LightingProject.sanitize(data).rooms[0].name, saved.rooms[0].name);
        assert.deepEqual(data, JSON.parse(backup.raw));
        assert.match(link.download, /\.json$/);
      } else {
        assert.deepEqual(data, report);
        assert.equal(link.download, 'lighting-storage-recovery.json');
      }
      console.log('PASS 8.7 備份', description);
      results.push(true);
    } catch (error) {
      console.error('FAIL 8.7 備份', description, error.message);
      results.push(false);
    }
  }
  return reportChecks(results);
}
run(process.argv[2]).then(code => { process.exitCode = code; }).catch(error => { console.error(error); process.exitCode = 1; });
