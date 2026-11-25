const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {mkdtemp, readFile, unlink, rmdir} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {reportChecks} = require('./suite-result');

// The active room contains conflicting v6 assignments. The other room uses
// the same local lamp IDs, all connected to a single breaker.
function installLegacyHouse() {
  const P = LightingProject, L = LayoutModel;
  const layout = L.setLampCount(L.defaultState(), 3);
  let project = P.fromLayout(layout);
  const assigned = project.activeRoomId;
  project = P.renameRoom(project, assigned, '已接分路');
  project = P.assignRoomBranch(project, assigned, 'd2');
  project = P.addRoom(project, '待確認<房>');
  project = structuredClone(P.replaceLayout(project, layout, project.layout));
  project.schemaVersion = 6;
  project.panel.assignments = {g1:'d2', g2:'d3', g3:null};
  const frame = document.getElementById('layout-frame');
  const reloaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
  LightingProjectHost.replace(project);
  return reloaded.then(() => ({assigned, pending:project.activeRoomId}));
}

function assertFile(project, ids) {
  const assigned = project.rooms.find(room => room.id === ids.assigned);
  const pending = project.rooms.find(room => room.id === ids.pending);
  assert.equal(Object.hasOwn(project.panel, 'assignments'), false, '正式資料仍寫入活動房逐燈指派');
  for (const room of project.rooms) if (room.saved) {
    assert.equal(Object.hasOwn(room.saved, 'assignments'), false, '正式資料仍寫入非活動房逐燈指派');
  }
  assert.equal(project.schemaVersion, 7);
  assert.equal(assigned.branchId, 'd2');
  assert.equal(pending.branchId, null);
  assert.deepEqual(pending.branchMigration.assignments, {g1:'d2', g2:'d3', g3:null});
  assert.equal(pending.name, '待確認<房>');
}

function inspectRuntime({project, ids}) {
  const P = LightingProject;
  const pending = project.rooms.find(room => room.id === ids.pending);
  return {
    old:pending.branchMigration?.assignments,
    assigned:P.roomSnapshot(project, ids.assigned).assignments,
    pending:P.roomSnapshot(project, ids.pending).assignments,
    activeRoomId:project.activeRoomId,
    name:pending.name
  };
}

function assertRuntime(state, ids) {
  assert.deepEqual(state.old, {g1:'d2', g2:'d3', g3:null});
  assert.deepEqual(state.assigned, {g1:'d2', g2:'d2', g3:'d2'});
  assert.deepEqual(state.pending, {g1:null, g2:null, g3:null});
  assert.equal(state.activeRoomId, ids.pending);
  assert.equal(state.name, '待確認<房>');
}

async function run(target) {
  const temporary = await mkdtemp(join(tmpdir(), 'lighting-room-export-'));
  const portableFile = join(temporary, 'lighting-layout.html');
  const browser = await chromium.launch();
  const checks = [];
  async function check(label, action) {
    try { await action(); checks.push(true); console.log('PASS 8.4e', label); }
    catch (error) { checks.push(false); console.log('FAIL 8.4e', label, error.message); }
  }
  try {
    const page = await browser.newPage({acceptDownloads:true});
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(resolve(target)).href);
    await page.frameLocator('#layout-frame').locator('#plan').waitFor();
    const ids = await page.evaluate(installLegacyHouse);
    const layout = page.frame({name:'layout-frame'});
    const rawStrings = await layout.evaluate(() => {
      const store = LightingProject.open();
      return [ProjectIO.exportJSON(store), ProjectIO.exportJSON(store.get())];
    });
    await check('純物件與 store 的 JSON 匯出都只記房間分路，待確認資料仍完整', () => {
      for (const raw of rawStrings) assertFile(JSON.parse(raw), ids);
    });
    const jsonDownload = page.waitForEvent('download');
    await layout.evaluate(() => { ProjectIO.downloadJSON(LightingProject.open()); });
    const json = await readFile(await (await jsonDownload).path(), 'utf8');
    await check('四頁共用的 JSON 下載使用單一分路來源', () => assertFile(JSON.parse(json), ids));
    const decoded = await layout.evaluate(async raw => {
      const store = LightingProject.open();
      return (await ProjectIO.prepareImport(new File([raw], 'lighting-project.json'), store)).project;
    }, json);
    await check('JSON 匯入保留兩間房及舊分路證據，未決房間不獲供電', async () => {
      assertRuntime(await page.evaluate(inspectRuntime, {project:decoded,ids}), ids);
    });
    const htmlDownload = page.waitForEvent('download');
    await layout.evaluate(async () => {
      const store = LightingProject.open();
      await LightingProjectDownload(store.get(), 'layout', store);
    });
    await (await htmlDownload).saveAs(portableFile);
    const html = await readFile(portableFile, 'utf8');
    await check('可攜 HTML 的內嵌資料保存待確認來源，仍附靜態預覽', () => {
      const match = html.match(/<script\b[^>]*id="project-initial-state"[^>]*>([\s\S]*?)<\/script>/);
      assertFile(JSON.parse(match[1]), ids);
      assert.ok(html.includes('data-initial-source="embedded"'));
      assert.match(html, /<svg\b[^>]*class="preview-(mobile|desktop)"/);
    });
    const fresh = await browser.newContext();
    try {
      const reopened = await fresh.newPage();
      await reopened.goto(pathToFileURL(portableFile).href);
      await reopened.frameLocator('#layout-frame').locator('#plan').waitFor();
      await check('在空白儲存環境重開可攜 HTML，分路與原始待確認選擇仍可還原', async () => {
        const project = await reopened.evaluate(() => LightingProjectHost.get());
        assertRuntime(await reopened.evaluate(inspectRuntime,{project,ids}), ids);
      });
    } finally { await fresh.close(); }
  } finally {
    await browser.close();
    await unlink(portableFile).catch(e => { if (e.code !== 'ENOENT') throw e; });
    await rmdir(temporary);
  }
  return reportChecks(checks);
}

run(process.argv[2]).then(code => {process.exitCode=code;}).catch(error => {console.error(error);process.exitCode=1;});
