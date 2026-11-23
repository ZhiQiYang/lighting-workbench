// 實際載入每種器材圖，檢查其像素、定位及原有操作入口。
const assert = require('node:assert/strict');

async function artwork(locator) {
  assert.equal(await locator.count(), 1, '元件缺少外觀圖');
  assert.ok(await locator.isVisible(), '外觀圖未顯示');
  const sample = await locator.evaluate(async element => {
    const url = element.getAttribute('href') || element.src;
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 64, 64);
    const {data} = ctx.getImageData(0, 0, 64, 64);
    const colors = new Set();
    let hash = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const color = (data[i] << 16) + (data[i + 1] << 8) + data[i + 2];
      colors.add(color);
      hash = (Math.imul(hash, 31) + color) | 0;
    }
    return {hash, colors: colors.size};
  });
  assert.ok(sample.colors > 8, '器材圖缺少可辨識的輪廓與材質');
  return sample.hash;
}

module.exports = async function({openView, check}) {
  await check('W1', '面板翹板隨牆壁開關切換，按鍵可復原且外框固定', async () => {
    const {page, frame, context} = await openView('simulator');
    try {
      const toggle = frame.locator('#board [data-wall-switch]');
      await toggle.waitFor();
      const face = toggle.locator('[data-equipment-art="wall-switch"]');
      const before = await artwork(face);
      const position = await face.evaluate(e => ['x','y','width','height'].map(k => e.getAttribute(k)));
      const power = () => frame.evaluate(() => parent.LightingProjectHost.get().layout.powerOn);
      const initial = await power();
      await toggle.focus();
      await page.keyboard.press('Space');
      assert.notEqual(await power(), initial);
      assert.notEqual(await artwork(face), before, '開與關使用同一幅圖');
      assert.deepEqual(await face.evaluate(e => ['x','y','width','height'].map(k => e.getAttribute(k))), position);
      await page.keyboard.press('Space');
      assert.equal(await power(), initial);
      assert.equal(await artwork(face), before);
    } finally { await context.close(); }
  });
  await check('W2', '接線圖控制器外殼仍對齊輸入、輸出端，型號可辨識', async () => {
    const {frame, context} = await openView('simulator');
    try {
      const body = frame.locator('#board .controller-body');
      await body.waitFor();
      const face = body.locator('[data-equipment-art="controller"]');
      await artwork(face);
      assert.match(await body.textContent(), /WS-5003/);
      const bounds = await face.evaluate(e => {
        const r = e.getBBox();
        const board = e.ownerSVGElement;
        const outputs = Array.from(board.querySelectorAll('[data-part="output"] .wire-core')).map(p => p.getPointAtLength(0));
        return {height:r.height,width:r.width, pins:outputs.map(p => p.x >= r.x && p.x <= r.x+r.width && Math.abs(p.y-r.y-r.height) < 1)};
      });
      assert.ok(bounds.height > 0 && bounds.width > bounds.height);
      assert.deepEqual(bounds.pins, [true,true,true]);
    } finally { await context.close(); }
  });
  await check('W3', '備料顯示絕緣電線、壓接端子及快速接頭三種獨立辨識圖', async () => {
    const {frame, context} = await openView('layout');
    try {
      await frame.locator('#open-materials').click();
      const dialog = frame.locator('#materials-dialog[open]');
      const hashes = [];
      for (const [id, name] of [['cable','電線'],['crimp','壓接端子'],['lever','快速接頭']]) {
        const figure = dialog.locator('figure').filter({has:frame.locator('figcaption',{hasText:name})});
        const img = figure.locator('[data-equipment-art="'+id+'"]');
        hashes.push(await artwork(img));
        const box = await img.boundingBox();
        assert.ok(box.width > 30 && box.height > 20 && box.width <= (await dialog.boundingBox()).width);
      }
      assert.equal(new Set(hashes).size, 3);
    } finally { await context.close(); }
  });
};
