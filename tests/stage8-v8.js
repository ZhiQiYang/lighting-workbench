const assert = require('node:assert/strict');
const {mkdir} = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');

async function exercise(page, file, mobile, out) {
  const device = mobile ? 'mobile' : 'desktop';
  const act = element => mobile ? element.tap() : element.click();
  const shot = async name => {
    if (out) await page.screenshot({path:path.join(out, device + '-V8-' + name + '.png')});
  };
  await page.goto(pathToFileURL(file).href, {waitUntil:'commit'});
  await act(page.locator('dialog[open] [data-start-project=demo]'));
  const layout = page.frameLocator('#layout-frame');
  const inspector = layout.locator('#direct-context:visible');
  const edit = inspector.getByRole('button', {name:'改接線', exact:true});
  const apply = inspector.getByRole('button', {name:'完成', exact:true});
  const cancel = inspector.getByRole('button', {name:'取消', exact:true});
  const blue = inspector.locator('[data-direct-source=blue]');
  const lamp = layout.locator('#plan [data-item="lamp:g2"] [data-fixture=lens]');
  const saved = () => page.evaluate(() => ({
    wires:LightingProjectHost.get().layout.wires, cursor:LightingProjectHost.getHistory().cursor
  }));
  const original = await saved();
  await act(lamp);
  await inspector.waitFor();
  await shot('view');
  // On a regressed build, exercise the offending visible action and identify its actual write.
  if (await blue.isVisible()) {
    await act(blue);
    await shot('unconfirmed');
    const changed = await saved();
    assert.fail('查看就出現改線按鈕。選藍後，歷程 ' + original.cursor + ' → ' + changed.cursor
      + '，線路' + (JSON.stringify(original.wires) === JSON.stringify(changed.wires) ? '相同' : '已改動'));
  }
  assert.deepEqual(await saved(), original);
  await act(edit);
  await act(blue);
  assert.equal(await blue.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await saved(), original, '試選輸出寫入了專案或歷程');
  await shot('draft');
  await act(cancel);
  await edit.waitFor();
  assert.deepEqual(await saved(), original);
  await act(edit);
  await act(blue);
  await page.keyboard.press('Escape');
  assert.deepEqual(await saved(), original, 'Esc 應放棄草稿');
  if (!await edit.isVisible()) await act(lamp);
  await act(edit);
  await act(blue);
  await act(apply);
  await edit.waitFor();
  const committed = await saved();
  assert.equal(committed.cursor, original.cursor + 1, '完成應只記一筆');
  const feed = ref => ref.from === 'lamp:g2:a' || ref.to === 'lamp:g2:a';
  assert.deepEqual(committed.wires.filter(w=>!feed(w)), original.wires.filter(w=>!feed(w)));
  assert.deepEqual(committed.wires.filter(feed).map(w => [w.from,w.to].sort()),
    [['ic:blue','lamp:g2:a']], '第 2 盞 A 端應確實接到藍輸出');
  await shot('applied');
  if (mobile) {
    const bounds = await inspector.evaluate(el => {
      const d = el.ownerDocument, drawer = d.querySelector('#layout-drawer').getBoundingClientRect();
      const dock = d.querySelector('#switch-dock').getBoundingClientRect();
      const canvas = d.querySelector('#plan-viewport').getBoundingClientRect();
      const visible = Math.min(canvas.bottom,drawer.top) - Math.max(canvas.top,0);
      const overlaps = [...d.querySelectorAll('[data-history-notice],#linked-selection,#toast.visible')].some(n => {
        const r = n.getBoundingClientRect();
        return r.width && r.height && r.left < drawer.right && r.right > drawer.left
          && r.bottom > drawer.top + 1 && r.top < drawer.bottom - 1;
      });
      return {drawerBottom:drawer.bottom,dockTop:dock.top,aboveDock:drawer.bottom <= dock.top + 1,visible,total:canvas.height,overlaps};
    });
    assert.ok(bounds.aboveDock && !bounds.overlaps, '手機提示、抽屜與段位列有交疊 '+JSON.stringify(bounds));
    assert.ok(bounds.visible >= bounds.total / 2, '手機燈卡應留出至少半張圖 '+JSON.stringify(bounds));
  }
  await act(layout.locator('[data-history-undo]'));
  assert.deepEqual(await saved(), original, '復原應完整恢復原接線');
  if (!await edit.isVisible()) await act(lamp);
  await act(edit);
  await act(inspector.locator('[data-direct-return=open]'));
  assert.deepEqual(await saved(),original,'B 端試選拔除時仍應保留接線');
  await act(apply);
  const detached = await saved();
  assert.equal(detached.cursor,original.cursor+1);
  assert.equal(detached.wires.length,original.wires.length-1);
  assert.ok(!detached.wires.some(w => [w.from,w.to].includes('lamp:g2:b')));
  await page.reload({waitUntil:'commit'});
  await layout.locator('#plan [data-item="lamp:g2"]').waitFor();
  assert.deepEqual(await saved(),detached,'重開工作台應讀回已按完成的接法');
  await act(layout.locator('[data-history-undo]'));
  assert.deepEqual(await saved(),original);
}

async function run(file, outputDir) {
  if (outputDir) await mkdir(outputDir, {recursive:true});
  const browser = await chromium.launch();
  let passed = 0, failed = 0;
  try {
    for (const mobile of [true,false]) {
      const context = await browser.newContext(contextOptions(mobile));
      const device = mobile ? '手機' : '桌面';
      try {
        const page = await context.newPage();
        await exercise(page,path.resolve(file),mobile,outputDir);
        console.log('PASS 8.18-V8 ' + device + '查看、試選、取消與單筆提交'); passed++;
      } catch(error) {
        console.error('FAIL 8.18-V8 ' + device, error.stack); failed++;
      } finally {await context.close();}
    }
  } finally {await browser.close();}
  return {passed,failed};
}
module.exports = {run};
