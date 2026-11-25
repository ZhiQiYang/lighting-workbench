const assert = require('node:assert/strict');

async function checkLampTouchTargets(page, frame, id) {
  const lamp = frame.locator('#plan [data-item="lamp:' + id + '"]');
  const clearSelection = frame.locator('#linked-selection [data-linked-close]');
  if (await clearSelection.isVisible()) await clearSelection.tap();
  for (const caption of ['[data-lamp-name]', '[data-lamp-pins]']) {
    // Glyphs can delegate input to their painted backing in the same lamp group.
    const label = lamp.locator(caption);
    await label.waitFor();
    const rect = await label.boundingBox();
    await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await frame.locator('#layout-drawer').waitFor();
    assert.equal(await page.evaluate(() => LightingSelection.snapshot().selection?.id), id);
    await frame.locator('#layout-drawer-close').tap();
    if (await clearSelection.isVisible()) await clearSelection.tap();
  }
  await frame.locator('#start-wire').tap();
  for (const terminal of ['a', 'b']) {
    const port = '#plan [data-port="lamp:' + id + ':' + terminal + '"]';
    const hit = frame.locator(port + ' :is([data-port-hit],[data-picker-port-hit])');
    await hit.tap();
    await frame.locator(port + '[aria-pressed="true"]').waitFor();
    await hit.tap();
    await frame.locator(port + '[aria-pressed="false"]').waitFor();
  }
}

module.exports = {checkLampTouchTargets};
