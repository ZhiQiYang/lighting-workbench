const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions, openHistory} = require('./verify-header');
const {navigate} = require('./verify-review-unassigned');

async function arrange({page, layout, act, shot, verify}) {
  const state = () => page.evaluate(() => ({
    lamps: LightingProjectHost.get().layout.lamps.length,
    wires: LightingProjectHost.get().layout.wires.length,
    cursor: LightingProjectHost.getHistory().cursor
  }));
  const before = await state();
  await act(layout.locator('#geometry-open'));
  const dialog = layout.locator('#geometry-editor[open]');
  const tab = name => act(dialog.locator('[data-ge-tab="' + name + '"]'));
  const action = name => dialog.locator('[data-ge-action="' + name + '"]').last();
  await tab('room');
  await act(action('shape-l'));
  await tab('layout');
  const notice = await dialog.locator('[data-ge-draft-notice]').innerText();
  await shot('V26-L-draft');
  const allow = dialog.locator('[data-ge-field="allowRemove"]');
  assert.ok(await action('apply').isDisabled() && !await allow.isChecked());
  assert.match(await dialog.locator('[data-ge-chip=removed]').innerText(), /燈具 6.*2 條接線/);
  await act(action('review-removal'));
  await shot('V15-confirmed');
  verify('V15', await allow.isChecked() && await action('apply').isEnabled(),
    '按「確認移除」應勾選清單並啟用「套用」');
  assert.deepEqual(await state(), before, '確認清單時還不能改動專案');
  if (!await allow.isChecked()) await act(allow);
  await act(allow);
  assert.ok(await action('apply').isDisabled(), '撤回確認後應重新鎖住套用');
  await act(allow);
  await act(action('apply'));
  await dialog.waitFor({state:'hidden'});
  const receipt = layout.locator('[data-history-notice]:visible');
  await receipt.waitFor();
  await shot('V26-L-applied');
  const text = await receipt.innerText();
  const label = await page.evaluate(() => {
    const history = LightingProjectHost.getHistory();
    return history.entries[history.cursor - 1].label;
  });
  const after = await state();
  assert.deepEqual(after,{lamps:before.lamps - 1, wires:before.wires - 2, cursor:before.cursor + 1});
  verify('V26-outline', /L 型/.test(notice) && /右下缺角/.test(notice) && /2.*1\.33/.test(notice)
    && /已套用：L 型輪廓/.test(text) && /套用 L 型輪廓/.test(label),
    '缺角說明與收據應顯示實際形狀、位置、尺寸並分隔 L 型字樣。' + notice + ' ' + text + ' ' + label);
  await act(layout.locator('[data-history-undo]'));
  assert.deepEqual(await state(), before);
}

async function receipts({page,layout,act,shot,verify,mobile}) {
  const plan = layout.locator('#plan');
  await act(plan.locator('[data-item="lamp:g2"] [data-fixture=lens]'));
  await act(layout.locator('[data-direct-action=item-details]:visible').first());
  const details = layout.locator('#component-dialog[open]');
  await act(details.locator('[data-remove-lamp-info] > summary'));
  await act(details.locator('button[data-action=remove-lamp]'));
  const receipt = layout.locator('[data-history-notice]:visible');
  await receipt.waitFor();
  const title = await receipt.locator('strong').innerText();
  const detail = (await receipt.locator('small').allInnerTexts()).join(' ');
  await shot('V26-lamp-deleted');
  await act(receipt.locator('[data-history-action=undo]'));
  await plan.locator('[data-item="lamp:g2"]').waitFor();
  await receipt.locator('[data-history-action=redo]').waitFor();
  const undo = await receipt.innerText();
  await shot('V26-lamp-undo');
  verify('V26-delete', title.includes('燈具 2') && title !== detail && !undo.includes('可復原'),
    '刪除標題與細節不能逐字重複，復原後須呈現重做。' + title + ' / ' + detail + ' / ' + undo);

  const simulator = await navigate(page,'simulator',act);
  await act(simulator.locator('#board [data-edit-lamp=g1]').first());
  await act(simulator.locator('#lamp-inline-details'));
  const dialog = simulator.locator('#lamp-dialog[open]');
  const manual = dialog.locator('#lamp-manual-wiring');
  if (!await manual.evaluate(el => el.open)) await act(manual.locator(':scope > summary'));
  await act(manual.locator('#lamp-disconnect'));
  if (await dialog.isVisible()) await page.keyboard.press('Escape');
  const value = await page.evaluate(() => {
    const h = LightingProjectHost.getHistory();
    return h.entries[h.cursor - 1].label;
  });
  const log = await openHistory({page,act,mobile});
  assert.ok((await log.innerText()).includes(value),'操作紀錄必須顯示這次拔線的文字');
  await shot('V26-wire-disconnected');
  verify('V26-wire', value === '拔除 燈具 1 的輸出線' || value === '拔除燈具 1 的輸出線',
    '復原記錄須分隔編號與文字。' + value);
}

async function run(file, outputDir) {
  if (outputDir) await fs.mkdir(outputDir,{recursive:true});
  const browser = await chromium.launch();
  let passed=0, failed=0;
  try {
    for (const mobile of [true,false]) {
      const device = mobile ? 'mobile' : 'desktop';
      for (const flow of [arrange,receipts]) {
        const context = await browser.newContext(contextOptions(mobile));
        const page = await context.newPage();
        const act = element => mobile ? element.tap() : element.click();
        const shot = name => outputDir && page.screenshot({path:path.join(outputDir,device+'-'+name+'.png')});
        const verify = (id, condition, reason) => {
          if (condition) {console.log('PASS 8.18-'+id+' '+device); passed++;}
          else {console.error('FAIL 8.18-'+id+' '+device+' '+reason); failed++;}
        };
        try {
          await page.goto(pathToFileURL(path.resolve(file)).href,{waitUntil:'commit'});
          await act(page.locator('dialog[open] [data-start-project=demo]'));
          const layout = page.frameLocator('#layout-frame');
          await layout.locator('#plan [data-item="lamp:g6"]').waitFor();
          await flow({page,layout,act,shot,verify,mobile});
        } catch(error) {
          console.error('FAIL 8.18-'+(flow===arrange?'V15':'V26')+' '+device,error.stack);
          failed++;
        } finally {await context.close();}
      }
    }
  } finally {await browser.close();}
  return {passed,failed};
}
module.exports={run};
