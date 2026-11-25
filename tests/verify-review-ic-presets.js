const {seedLegacyWorkbench,selectRoom} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {navigate, manager} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

async function run(file) {
  const browser = await chromium.launch();
  const checks = [];
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(resolve(file)).href);
    await page.frameLocator('#layout-frame').locator('[data-open-rooms]').first().waitFor();
    const ids = await page.evaluate(() => {
      const P = LightingProject;
      let p = P.fromLayout(LayoutModel.demoState());
      const current = p.activeRoomId;
      p = P.assignRoomBranch(p,current,'d3');
      p = P.addRoom(p,'書房');
      const other = p.activeRoomId;
      p = P.assignRoomBranch(p,other,'d3');
      LightingProjectHost.replace(P.switchRoom(p,current));
      return [current,other];
    });
    const activate = node => node.click();
    const frame = await navigate(page,'panel',activate);
    async function preset(id) {
      const summary = frame.locator('.panel-presets > summary');
      if (!(await summary.isVisible())) await activate(frame.locator('#panel-config'));
      if (!(await frame.locator(id).isVisible())) await activate(summary);
      await activate(frame.locator(id));
      await activate(frame.locator('#panel-confirm-apply'));
      await frame.locator('#panel-confirm').waitFor({state:'hidden'});
    }
    async function branches() {
      return page.evaluate(ids => {
        const p = LightingProjectHost.get();
        return ids.map(id => {
          const r = p.rooms.find(row => row.id === id);
          return [r.branchId, [...new Set(Object.values(LightingProject.roomSnapshot(p,id).assignments))]];
        });
      },ids);
    }
    const check = async (name,fn) => {
      try {await fn(); checks.push(true); console.log('PASS 8.4p',name);}
      catch (error) {checks.push(false); console.log('FAIL 8.4p',name,error.message);}
    };
    await check('載入住宅範例後，目前房的 IC 及每盞燈都接第一照明分路；保留書房的有效分路',async () => {
      await preset('#panel-example');
      assert.deepEqual(await branches(),[['d2',['d2']],['d3',['d3']]]);
    });
    await check('從空盤開始使兩間房的 IC 都未指派，房間管理顯示同一結果',async () => {
      await preset('#panel-empty');
      assert.deepEqual(await branches(),[[null,[null]],[null,[null]]]);
      const names = ['房間 1','書房'];
      for (const [index,id] of ids.entries()) {
        let modal = await manager(page,activate);
        if (index) {
          await selectRoom(modal,id,activate);
          modal = await manager(page,activate);
        }
        const option = modal.getByLabel('「'+names[index]+'」的燈接到哪個照明分路',{exact:true});
        assert.equal(await option.inputValue(),'');
        assert.equal(await option.locator('option:checked').innerText(),'尚未指派・不亮');
        assert.match(await modal.locator('[data-select-room="'+id+'"] small').innerText(),/尚未指派/);
        await activate(modal.locator('#room-close'));
      }
    });
  } finally {await browser.close();}
  return reportChecks(checks);
}
if (require.main === module) run(process.argv[2]).then(code => {process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
