// 驗手機上真正的點擊和遮擋，避免提示列與底部抽屜爭用同一塊畫面。
const assert = require('node:assert/strict');
const {checkLampTouchTargets} = require('./lamp-touch-targets');
const {scrollToLastLamp} = require('./verify-review-wiring-drawer');
const phone = {width:390, height:844};

module.exports = async ({check}) => {
  async function noticeControls(frame, drawerSelector) {
    const notice = frame.locator('#linked-selection');
    const drawer = frame.locator(drawerSelector);
    await drawer.waitFor();
    await notice.waitFor();
    const [banner, sheet] = await Promise.all([notice.boundingBox(), drawer.boundingBox()]);
    assert.ok(banner.y >= 0 && banner.y + banner.height <= sheet.y + 1, '跨頁提示與抽屜重疊');
    await frame.locator('[data-linked-locate]').tap();
  }

  await check('P4.M1', '手機從布局和接線圖點燈，燈卡完整可見，定位與收起均可點擊', async ({page,frame,go}) => {
    for (const [view,card,drawer,close] of [
      ['layout','#plan [data-item="lamp:g1"]','#layout-drawer','#layout-drawer-close'],
      ['simulator','#board [data-edit-lamp="g6"]','#lamp-inline-tools','#lamp-inline-dismiss'],
    ]) {
      if (view === 'simulator') {
        await go(view);
        // The fixture's final lamp is below the fold; reach it with a real phone swipe.
        await frame().locator('#board [data-edit-lamp="g1"][data-linked-highlight]').waitFor();
        const last = await scrollToLastLamp(page, frame());
        assert.equal(await last.getAttribute('data-edit-lamp'), 'g6');
      }
      const visibleLamp = card + (view === 'layout' ? ' [data-fixture="trim"]' : ' .lamp-card');
      await frame().locator(visibleLamp).first().tap();
      async function visibleCard() {
        await frame().waitForFunction(({card,drawer}) => {
          const node = document.querySelector(card), sheet = document.querySelector(drawer);
          if (!node || sheet.hidden) return false;
          const r = node.getBoundingClientRect(), banner = document.querySelector('#linked-selection').getBoundingClientRect();
          const clip = node.closest('.phone-circuit-scroll')?.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= innerWidth + 1 &&
            r.top >= Math.max(0,banner.bottom,clip?.top || 0) - 1 &&
            r.bottom <= Math.min(sheet.getBoundingClientRect().top,clip?.bottom || innerHeight) + 1;
        }, {card,drawer});
      }
      await visibleCard();
      if (view==='simulator') {
        // A local lamp selection already has its own drawer. The same
        // selection becomes a cross-view destination after leaving the page.
        await frame().locator('#linked-selection').waitFor({state:'hidden'});
        await go('layout');
        await frame().locator('#plan [data-item="lamp:g6"][data-linked-highlight]').waitFor({state:'visible'});
        await go('simulator');
        await frame().locator('#linked-selection').waitFor();
        await frame().locator('[data-linked-locate]').tap();
      }
      await noticeControls(frame(),drawer);
      await visibleCard();
      await frame().locator(close).tap();
      await frame().locator(drawer).waitFor({state:'hidden'});
    }
    await frame().locator('[data-linked-close]').tap();
    await frame().locator('#linked-selection').waitFor({state:'hidden'});
  }, phone, true);

  await check('P4.M2', '手機房間與配電盤可同時操作定位及抽屜按鈕，房間縮放可用', async ({frame,go}) => {
    await frame().locator('#plan [data-item="lamp:g1"] [data-fixture="trim"]').tap();
    await frame().locator('#layout-drawer-close').tap();
    await go('space');
    const previousZoom = await frame().locator('#space-zoom-value').innerText();
    await frame().locator('#space-zoom-in').tap();
    assert.notEqual(await frame().locator('#space-zoom-value').innerText(), previousZoom);
    await frame().locator('#space-room-inspect').tap();
    await noticeControls(frame(),'#space-inspector');
    await frame().locator('#space-inspector-close').tap();
    await frame().locator('#space-inspector').waitFor({state:'hidden'});
    await go('panel');
    const branch = frame().locator('[data-mobile-device="d2"]');
    if (await branch.getAttribute('aria-expanded') === 'true') await branch.tap();
    await branch.tap();
    // The card-based panel already presents the local selection inline.
    // Return from another view to exercise the cross-view locate and clear controls.
    const inlineCard = await frame().locator('#panel-board-expand').count() > 0;
    if (inlineCard) {
      await frame().locator('#linked-selection').waitFor({state:'hidden'});
      await go('layout');
      await frame().locator('#plan [data-linked-highlight]').first().waitFor();
      await go('panel');
    }
    await noticeControls(frame(),'#panel-drawer');
    if (inlineCard) {
      await frame().locator('[data-linked-close]').tap();
      await frame().locator('#linked-selection').waitFor({state:'hidden'});
      if (await branch.getAttribute('aria-expanded') !== 'true') await branch.tap();
    }
    await branch.tap();
    assert.equal(await branch.getAttribute('aria-expanded'), 'false');
    await frame().locator('#panel-drawer').waitFor({state:'hidden'});
    if (!inlineCard) await frame().locator('[data-linked-close]').tap();
    await frame().locator('#linked-selection').waitFor({state:'hidden'});
  }, phone, true);

  await check('P4.M3', '手機從雙房分支接線案點燈名與接法可選到同一盞燈，A、B 仍可拉線', async ({page, frame}) => {
    await checkLampTouchTargets(page, frame(), 'g1');
  }, phone, true);
};
