// ETEK EKL6-100B 原廠型錄第 59 頁，2P 正視圖與可操作端子。
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert = require('node:assert/strict');
const {resolve, join} = require('node:path');
const {mkdir} = require('node:fs/promises');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const modelChecks = require('./rccb-model-checks');

async function main() {
  const [file, shots] = process.argv.slice(2);
  if (!file) throw Error('請指定 HTML 檔');
  if (shots) await mkdir(shots,{recursive:true});
  const browser = await chromium.launch();
  const context = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  let passed = 0, failed = 0;
  async function check(id, label, run) {
    try {await run(); passed++; console.log('PASS',id,label);}
    catch (error) {failed++; console.log('FAIL',id,label,'→',error.message.replace(/\s+/g,' ').slice(0,240));}
  }
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(1800);
    await seedLegacyWorkbench(page);
    await page.goto(pathToFileURL(resolve(file)).href);
    await page.frameLocator('#layout-frame').locator('.studio-nav').getByText('配電盤',{exact:true}).click();
    const frame = page.frame({name:'panel-frame'});
    const board = frame.locator('#panel-board');
    await board.locator('[data-part="d1"]').waitFor();
    const choice = frame.locator('[data-add-kind="rcd"]');
    const panelState = () => page.evaluate(() => window.LightingProjectHost.get().panel);
    async function installed() {
      assert.equal(await choice.count(), 1, '元件庫缺少漏電斷路器');
      let device = (await panelState())?.devices.find(d => d.kind === 'rcd');
      if (!device) {
        if (!await choice.isVisible()) await frame.locator('#panel-library-menu > summary').click();
        await choice.click();
        await frame.locator('#panel-place-auto').click();
        await board.locator('[data-component-face="rcd"]').waitFor();
        device = (await panelState()).devices.find(d => d.kind === 'rcd');
      }
      return device;
    }
    await frame.locator('#panel-library-menu > summary').click();
    if (shots) await page.screenshot({path:join(shots,'library.png')});
    await check('RC1','在元件庫裝入兩極 RCCB，正面殼體、四顆螺絲與導軌按原廠圖定位',async () => {
      const preview = choice.locator('[data-component-face="rcd"]');
      // The opened details element paints thumbnails in its own toggle event.
      await preview.waitFor({state:'visible'});
      assert.equal(await preview.count(),1,'元件庫須顯示一個 RCCB 正面');
      const device = await installed();
      const actual = await frame.evaluate(d => {
        const board = document.getElementById('panel-board');
        const outline = board.querySelector('[data-part="'+d.id+'"] [data-rcd-case]').getBBox();
        const ports = [...board.querySelectorAll('[data-port^="'+d.id+':"]')].map(port => {
          const transform = port.transform.baseVal.consolidate().matrix;
          return [port.dataset.port.split(':')[1],transform.e - d.x,transform.f - d.y,port.getAttribute('role'),port.getAttribute('tabindex')];
        });
        const rail = parent.LightingProjectHost.get().panel.rails.some(r => r.x <= d.x && r.x+r.length >= d.x+36 && r.y === d.y+41.5);
        return {case:[outline.x,outline.y,outline.width,outline.height],ports:ports.sort(),rail};
      },device);
      const expectedCase = [0,0,36,83];
      actual.case.forEach((value,i) => assert.ok(Math.abs(value-expectedCase[i]) < .001, 'SVG 機殼幾何與型錄相差逾 .001 mm'));
      assert.deepEqual(actual.ports,[
        ['l-in',27,8,'button','0'],['l-out',27,75,'button','0'],
        ['n-in',9,8,'button','0'],['n-out',9,75,'button','0']
      ]);
      assert.ok(actual.rail,'兩極未扣在同一條完整導軌上');
      if (shots) await page.screenshot({path:join(shots,'installed.png')});
    });
    await check('RC2','盤面與大圖操作同一支雙極手柄，保留手動狀態並標明展示範圍',async () => {
      const device = await installed();
      const part = board.locator('[data-part="'+device.id+'"]');
      const initial = await panelState();
      await part.focus();
      await part.press('Enter');
      assert.deepEqual(await panelState(), initial, '選取漏電斷路器不應更改盤內設定');
      assert.equal(await part.locator('[data-mechanical-state]').getAttribute('data-mechanical-state'),'on');
      const toggle = frame.locator('#panel-toggle-selected');
      await toggle.focus();
      await toggle.press('Enter');
      assert.equal((await panelState()).devices.find(d => d.id === device.id).on,false);
      assert.equal(await part.locator('[data-mechanical-state]').getAttribute('data-mechanical-state'),'off');
      const side = frame.locator('[data-side-panel]');
      assert.match(await side.innerText(), /EKL6-100B/);
      assert.match(await side.innerText(), /手動/);
      assert.equal(await side.locator('[data-assign-lamp],#panel-load-form,#panel-upgrade-bh').count(),0);
      await frame.locator('#panel-detail-open').click();
      const dialog = frame.locator('#panel-detail-dialog[open]');
      assert.match(await dialog.locator('#panel-detail-spec').innerText(),/36 × 83 mm/);
      await dialog.locator('#panel-detail-switch').click();
      assert.equal((await panelState()).devices.find(d => d.id === device.id).on,true);
      assert.equal(await part.locator('[data-mechanical-state]').getAttribute('data-mechanical-state'),'on');
      assert.equal(await dialog.locator('[data-mechanical-state]').getAttribute('data-mechanical-state'),'on');
      if (shots) await page.screenshot({path:join(shots,'detail.png')});
      await dialog.locator('#panel-detail-close').click();
    });
    await check('RC3','逐一操作四個真實接點新增導線，核對火線與中性線各自的端點並復原',async () => {
      const device = await installed();
      const pairs = [['supply:N','n-in'],['d4:2','n-out'],['supply:L','l-in'],['d3:in','l-out']];
      const before = (await panelState()).wires.length;
      for (const [target, terminal] of pairs) {
        const id = device.id + ':' + terminal;
        const port = board.locator('[data-port="'+id+'"]');
        assert.match(await port.getAttribute('aria-label'), terminal.startsWith('n') ? /N/ : /L/);
        await port.focus(); await port.press('Enter');
        const other = board.locator('[data-port="'+target+'"]');
        await other.focus(); await other.press('Enter');
        const wire = (await panelState()).wires.at(-1);
        assert.deepEqual([wire.from,wire.to].sort(),[id,target].sort());
      }
      assert.equal((await panelState()).wires.length,before+4);
      await frame.locator('#panel-undo').click();
      assert.equal((await panelState()).wires.length,before+3);
    });
    await modelChecks({
      check,
      async openView() {
        const isolated = await browser.newContext();
        const modelPage = await isolated.newPage();
        await modelPage.goto(pathToFileURL(resolve(file)).href);
        return {context:isolated,page:modelPage};
      }
    });
  } finally {await browser.close();}
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode = failed ? 1 : 0;
}
main().catch(error => {console.error('FAIL RUN',error.message);process.exitCode=1;});
