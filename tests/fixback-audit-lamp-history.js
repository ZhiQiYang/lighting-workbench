const assert = require('node:assert/strict');
const {activateVisible} = require('./visible-control-input');

async function snapshot(page) {
  return page.evaluate(() => {
    const project = LightingProjectHost.get();
    const room = layout => ({
      lamps: layout.lamps.map(({id, number, name}) => ({id, number, name})),
      next: layout.nextLampNumber
    });
    return {
      ...room(project.layout),
      other: project.rooms.filter(r => r.id !== project.activeRoomId)
        .map(r => ({id: r.id, ...room(LightingProject.roomSnapshot(project, r.id).layout)}))
    };
  });
}

async function lampHistory({open, act, mobile, shot}) {
  const page = await open();
  const layout = page.frameLocator('#layout-frame');
  const ready = () => layout.locator('html[data-ready="live"] #plan .layout-scene')
    .waitFor({state: 'attached', timeout: 30000});
  const waitCount = n => page.waitForFunction(n => LightingProjectHost.get().layout.lamps.length === n, n);
  async function reload() {
    await page.reload({waitUntil: 'domcontentloaded'});
    await ready();
  }
  async function history(action, n) {
    await act(layout.locator('[data-workbench-header] [data-history-' + action + ']'));
    await waitCount(n);
  }
  async function addSeventh() {
    const count = layout.locator('#lamp-count');
    if (!await count.isVisible()) await act(layout.locator('#configuration > summary'));
    await count.fill('7');
    await count.press('Enter');
    await waitCount(7);
    if (await layout.locator('#configuration').evaluate(el => el.open)) {
      await act(layout.locator(mobile ? '[data-layout-more-close]' : '#configuration > summary'));
      await layout.locator('.configuration-popover').waitFor({state: 'hidden'});
    }
  }
  await ready();
  const welcome = page.locator('dialog[data-workbench-welcome-dialog][open]');
  await act(welcome.locator('[data-start-project="demo"]'));
  await welcome.waitFor({state:'hidden'});
  await waitCount(6);
  const start = await snapshot(page);
  assert.deepEqual(start.lamps.map(l => l.number), [1,2,3,4,5,6]);
  assert.equal(start.next, 7);
  assert.ok(start.other.length, '示範案有另一間房可檢查燈號隔離');

  await act(layout.locator('#geometry-open'));
  const editor = layout.locator('dialog[open]:has([data-ge-tab="room"])');
  await act(editor.locator('[data-ge-tab="layout"]'));
  await editor.locator('[data-ge-field="x.count"]').fill('4');
  await editor.locator('[data-ge-field="y.count"]').fill('2');
  await act(editor.locator('[data-ge-action="apply"]'));
  await editor.waitFor({state: 'hidden'});
  await waitCount(8);
  const eight = await snapshot(page);
  assert.deepEqual(eight.lamps.map(l => l.number), [1,2,3,4,5,6,7,8]);
  assert.equal(eight.next, 9);

  await history('undo', 6);
  const undone = await snapshot(page);
  await reload();
  await waitCount(6);
  const savedUndo = await snapshot(page);
  assert.deepEqual(savedUndo, undone, '重開保留復原狀態與各房間燈號');
  await history('redo', 8);
  assert.deepEqual(await snapshot(page), eight, '重做應恢復同兩盞燈的識別碼、名稱及原號');
  await history('undo', 6);
  await addSeventh();
  const seven = await snapshot(page);
  const lamp = seven.lamps.at(-1);
  assert.ok(!eight.lamps.some(l => l.id === lamp.id), '新燈使用獨立識別碼，陳舊接線引用不能指到它');
  const name = layout.locator('#plan [data-lamp-name="' + lamp.id + '"]');
  const visibleName = await name.textContent();
  await shot(page, 'add-after-undo');

  const wiringState = () => page.evaluate(() => ({
    wires: LightingProjectHost.get().layout.wires,
    cursor: LightingProjectHost.getHistory().cursor
  }));
  const originalWiring = await wiringState();
  for (const pin of ['a', 'b']) {
    const selector = '#plan [data-port="lamp:' + lamp.id + ':' + pin + '"]';
    const terminal = layout.locator(selector);
    const contact = '[data-port-hit],[data-picker-port-hit]';
    await activateVisible(terminal, mobile, contact);
    await layout.locator(selector + '[aria-pressed="true"]').waitFor();
    await activateVisible(terminal, mobile, contact);
    await layout.locator(selector + '[aria-pressed="false"]').waitFor();
  }
  assert.deepEqual(await wiringState(), originalWiring, '單獨選取、取消 A 和 B 端不得新增導線或操作紀錄');
  // A name card can extend past a terminal. The group's bounding-box centre
  // moves with its caption, while the painted lens is the fixture's actual face.
  const fixture = layout.locator('#plan [data-item="lamp:' + lamp.id + '"]');
  await activateVisible(fixture, mobile, '[data-fixture="lens"]');
  assert.equal((await layout.locator('#direct-context .context-heading > strong').innerText()).trim(), lamp.name);
  await act(layout.locator('[data-direct-action="item-details"]:visible').first());
  const details = layout.locator('#component-dialog[open]');
  await act(details.locator('[data-remove-lamp-info] > summary'));
  await act(details.locator('button[data-action="remove-lamp"]'));
  await waitCount(6);
  const removed = await snapshot(page);
  assert.equal(removed.next, seven.next, '真正刪除最後一盞須保留曾用過的最大號');
  await reload();
  await waitCount(6);
  assert.deepEqual(await snapshot(page), removed, '重開仍保留實際刪除過的號碼');
  await addSeventh();
  const replacement = await snapshot(page);
  await shot(page, 'after-real-delete');
  assert.equal(replacement.lamps.at(-1).number, lamp.number + 1, '真正刪燈後的新燈不能補回該號');
  assert.notEqual(replacement.lamps.at(-1).id, lamp.id);
  for (const step of [eight, undone, savedUndo, seven, removed, replacement]) {
    assert.deepEqual(step.other, start.other, '操作不改另一間房的燈號與流水號');
    assert.deepEqual(step.lamps.slice(0, 6), start.lamps, '原六盞名稱、識別碼和燈號原封保留');
  }
  assert.equal(lamp.number, 7, '排成 4×2 復原後再新增一盞，使用未成立的 7 號');
  assert.equal(lamp.name, '燈具 7');
  assert.equal(visibleName, '燈具 7', '實際畫布上的燈名與燈號一致');
  assert.equal(undone.next, 7, '復原排燈一併退還新增動作預留的燈號');
}

module.exports = {cases: [{id: 'S8', title: '排燈復原退還燈號，真正刪燈不補號', run: lampHistory}]};
