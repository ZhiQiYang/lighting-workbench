const assert = require('node:assert/strict');
const {activateVisible} = require('./visible-control-input');

module.exports = async function panelLinks({ check }) {
  async function openBranchControls(frame, name) {
    for (const section of ['more', name]) {
      const details = frame.locator('details[data-b2-disclosure="' + section + '"]');
      if (!await details.evaluate(el => el.open)) await details.locator(':scope > summary').click();
    }
  }
  await check('P4.7', '從配電盤選分路進線，只標出該路的燈，不混用兩頁的線路代號', async ({page,frame,go,highlighted,excludeOtherRoom}) => {
    const wire = await page.evaluate(() => LightingProjectHost.get().panel.wires.find(w => [w.from,w.to].includes('d2:in')).id);
    await go('panel');
    const selector = '#panel-board [data-wire="' + wire + '"]';
    await frame().locator(selector).first().focus();
    await page.keyboard.press('Enter');
    await highlighted(selector);
    for (const [view,lamp] of [['layout','[data-item="lamp:g1"]'],['simulator','[data-edit-lamp="g1"]'],['space','[data-space-lamp="g1"]']]) {
      await go(view);
      await highlighted(lamp);
      await highlighted(lamp.replace('g1','g3'));
      assert.equal(await frame().locator(lamp.replace('g1','g2')+'[data-linked-highlight]').count(),0,
        '分路進線只反白實際連到這顆 IC 的燈');
      assert.equal(await frame().locator('[data-wire-id][data-linked-highlight],#plan [data-wire][data-linked-highlight]').count(),0,
        '盤內線不應成為房間的某一條導線');
    }
    await excludeOtherRoom('panel-wire',wire);
  });
  await check('P4.8', '配電盤的燈具定位不更改分路指派，其他頁可以繼續操作這盞燈', async ({page,frame,go,highlighted,rooms}) => {
    const assignments = () => page.evaluate(() => LightingProjectHost.get().rooms.map(room => [room.id, room.branchId]));
    const before = await assignments();
    assert.deepEqual(before, [[rooms.first,'d2'],[rooms.second,'d3']]);
    await go('panel');
    // Select the other circuit and locate a lamp outside of it.
    await frame().locator('#panel-board [data-part="d3"]').focus();
    await page.keyboard.press('Enter');
    await openBranchControls(frame(), 'locate');
    await frame().locator('[data-locate-lamp="g2"]').click();
    assert.equal(await frame().locator('#panel-inspector [data-b2-device]').getAttribute('data-b2-device'),'d3',
      '手動定位未接的燈應保留現有面盤選取');
    assert.deepEqual(await assignments(), before, '定位改到了分路指派');
    for (const [view,selector] of [['space','[data-space-lamp="g2"]'],['simulator','[data-edit-lamp="g2"]'],['layout','[data-item="lamp:g2"]']]) {
      await go(view);
      await highlighted(selector);
    }
    await go('panel');
    await frame().locator('#panel-board [data-part="d3"]').press('Enter');
    await openBranchControls(frame(), 'locate');
    const crossRoom=frame().locator('[data-locate-room="' + rooms.second + '"][data-room-lamp="g2"]');
    await crossRoom.scrollIntoViewIfNeeded();
    await activateVisible(crossRoom,false);
    await page.locator('#layout-frame').waitFor({state:'visible'});
    assert.equal(await page.evaluate(() => LightingProjectHost.get().activeRoomId), rooms.second);
    assert.deepEqual(await assignments(), before);
    for (const [view,selector] of [['layout','[data-item="lamp:g2"]'],['simulator','[data-edit-lamp="g2"]'],['space','[data-space-lamp="g2"]']]) {
      await go(view);
      await highlighted(selector);
    }
  });
  await check('P4.9','配電盤更名分路後，其他頁提示新分路名稱並標記供應的燈', async ({page,frame,go,highlighted}) => {
    await go('panel');
    await frame().locator('#panel-board [data-part="d2"]').focus();
    await page.keyboard.press('Enter');
    await openBranchControls(frame(), 'rename');
    await frame().locator('#panel-rename-form input').fill('餐廳照明測試');
    await frame().locator('#panel-rename-form button[type="submit"]').click();
    await page.waitForFunction(() => LightingProjectHost.get().panel.devices.find(d => d.id === 'd2').name === '餐廳照明測試');
    for (const [view,selector] of [['layout','[data-item="lamp:g1"]'],['simulator','[data-edit-lamp="g1"]'],['space','[data-space-lamp="g1"]']]) {
      await go(view);
      await highlighted(selector);
      assert.match(await frame().locator('[data-linked-change]').innerText(), /配電盤.*餐廳照明測試/);
    }
  });
};
