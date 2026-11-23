const assert = require('node:assert/strict');

module.exports = async function checkRoomLinks({ check }) {
  await check('P4.5', '從房間點一盞崁燈，其他三頁標記同一盞燈及其分路', async ({frame,go,highlighted}) => {
    await go('space');
    await frame().locator('#space-view-modes [data-space-mode="plan"]').click();
    const lamp = frame().locator('#space-scene [data-space-lamp="g1"][role="button"]');
    assert.equal(await lamp.count(), 1, '一盞燈只應有一個可聚焦的控制');
    await lamp.click();
    await frame().locator('#space-downlight-close').click();
    for (const [view, selector] of [
      ['layout', '#plan [data-item="lamp:g1"]'],
      ['simulator', '#board [data-edit-lamp="g1"]'],
      ['panel', '#panel-board [data-part="d2"]'],
    ]) {
      await go(view);
      await highlighted(selector);
    }
  });
  await check('P4.6', '在布局改燈名，房間實際崁燈更新名稱並能以鍵盤開啟', async ({frame,go,highlighted,page}) => {
    await frame().locator('#plan [data-item="lamp:g1"]').click();
    await frame().locator('[data-direct-action="item-details"]').click();
    const form = frame().locator('#component-item-form');
    await form.locator('[name="name"]').fill('書桌閱讀燈');
    await form.getByRole('button', {name:'儲存設定'}).click();
    await page.waitForFunction(() => LightingProjectHost.get().layout.lamps.find(l => l.id === 'g1').name === '書桌閱讀燈');
    if (await frame().locator('#component-dialog').isVisible()) await frame().locator('#close-component').click();
    await go('space');
    const lamp = frame().locator('#space-scene [data-space-lamp="g1"][role="button"]');
    await highlighted('#space-scene [data-space-lamp="g1"]');
    await lamp.waitFor({state:'visible'});
    assert.equal(await lamp.count(),1);
    assert.match(await lamp.getAttribute('aria-label'),/書桌閱讀燈/);
    assert.match(await frame().locator('[data-linked-change]').innerText(), /布局.*書桌閱讀燈/);
    await lamp.focus();
    await page.keyboard.press('Enter');
    const detail = frame().locator('#space-downlight-dialog[open]');
    await detail.waitFor({state:'visible'});
    assert.match(await detail.locator('#space-downlight-select option:checked').innerText(), /書桌閱讀燈/);
  });
};
