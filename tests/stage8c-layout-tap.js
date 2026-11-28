const assert = require('node:assert/strict');
const {writeFile} = require('node:fs/promises');
const {join} = require('node:path');

async function cancelMove(page, handle) {
  const box = await handle.boundingBox();
  assert.ok(box, '被選取的燈具有移動把手');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  try {
    const send = (type, offset) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints:offset == null ? [] : [{x:x+offset, y, id:1, radiusX:2, radiusY:2}]
    });
    await send('touchStart', 0);
    await send('touchMove', 9);
    await send('touchMove', 18);
    await send('touchCancel', null);
  } finally { await client.detach(); }
}

async function touchSelection(f) {
  const {plan, page, layout} = f;
  await layout.locator('#geometry-open').tap();
  const editor = layout.locator('#geometry-editor[open]');
  await editor.locator('[data-ge-tab=room]').tap();
  await editor.locator('[data-ge-tab=layout]').tap();
  await editor.locator('[data-ge-field="x.count"]').fill('4');
  await editor.locator('[data-ge-chip=placement] button').tap();
  await editor.locator('[data-ge-action=apply]').tap();
  await editor.waitFor({state:'hidden'});
  await layout.locator('[data-history-action=undo]').waitFor();
  await plan.locator('[data-lamp-name=g7]').waitFor();
  const item = id => plan.locator('[data-item="lamp:' + id + '"]');
  const selected = () => plan.locator('[data-item^="lamp:"][aria-pressed=true]').evaluateAll(
    items => items.map(node => node.dataset.item));
  await plan.evaluate(svg => {
    const log = svg.q6TouchLog = [];
    const selection = () => svg.querySelector('[data-item^="lamp:"][aria-pressed=true]')?.dataset.item || null;
    for (const type of ['pointerdown','pointermove','pointercancel','click','keydown']) {
      svg.addEventListener(type, event => log.push({
        type, time:performance.now(), trusted:event.isTrusted, detail:event.detail,
        lamp:event.target.closest('[data-lamp-name]')?.dataset.lampName,
        handle:event.target.closest('[data-lamp-handle]')?.dataset.lampHandle,
        room:!!event.target.closest('[data-room]'), selected:selection()
      }), true);
    }
    // The app's pointerup listener has already updated and repainted the SVG.
    // Keep this one event on the main thread beyond the old 350 ms cutoff.
    // Chromium still does its own hit-test and dispatches its real follow-up click.
    svg.addEventListener('pointerup', event => {
      log.push({type:'pointerup', time:performance.now(), trusted:event.isTrusted, selected:selection()});
      const deadline = performance.now() + 420;
      do { svg.getBBox(); } while (performance.now() < deadline);
    }, {once:true});
  });
  const trace = () => plan.evaluate(svg => svg.q6TouchLog);
  const tapName = id => plan.locator('[data-lamp-name="' + id + '"]').tap();
  let afterSlowClick;
  try {
    await tapName('g7');
    afterSlowClick = await selected();
    if (f.out) await page.screenshot({path:join(f.out, f.prefix + '.png'), scale:'css'});
    const events = await trace(), down = events.find(e => e.type === 'pointerdown');
    const up = events.find(e => e.type === 'pointerup'), click = events.find(e => e.type === 'click');
    assert.equal(down?.lamp, 'g7', '觸點落在第七盞燈名');
    assert.ok(down.trusted && up?.trusted && click?.trusted && click.detail > 0, '觸控必須產生瀏覽器原生按下、放開、click');
    assert.equal(up.selected, 'lamp:g7', 'pointerup 已完成第七盞燈的選取與重繪');
    assert.ok(click.time - up.time >= 400, '瀏覽器在慢速重繪之後才送出相容 click');
    assert.deepEqual(afterSlowClick, ['lamp:g7'], '慢速重繪後同一個觸控仍應只選取第七盞燈');
    const anchors = () => page.evaluate(() => LightingProjectHost.get().layout.lamps.map(({id,x,y}) => [id,x,y]));
    const installed = await anchors();
    await cancelMove(page, plan.locator('[data-lamp-handle="lamp:g7"]'));
    const canceled = (await trace()).slice(events.length);
    assert.ok(canceled.some(e => e.type === 'pointerdown' && e.trusted && e.handle === 'lamp:g7')
      && canceled.some(e => e.type === 'pointermove' && e.trusted)
      && canceled.some(e => e.type === 'pointercancel' && e.trusted), '真實滑動並取消移動把手');
    assert.deepEqual(await anchors(), installed, '取消滑動應保留每盞燈的安裝位置');
    await tapName('g1');
    assert.deepEqual(await selected(), ['lamp:g1'], '下一次實際點按可直接改選另一燈');

    // A real Enter exercises the SVG keyboard handler. Assistive technology
    // can also activate this same SVG button with a zero-detail click alone.
    await item('g2').focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await selected(), ['lamp:g2'], 'Enter 可改選燈具 2');
    await item('g3').evaluate(el => el.dispatchEvent(new MouseEvent('click', {bubbles:true, detail:0})));
    assert.deepEqual(await selected(), ['lamp:g3'], '沒有新 pointerdown 的無障礙 click 仍可啟用燈具');

    const blank = await plan.evaluate(svg => {
      const rect = svg.getBoundingClientRect(), doc = svg.ownerDocument;
      const top = Math.max(0, rect.top), bottom = Math.min(doc.documentElement.clientHeight, rect.bottom);
      const left = Math.max(0, rect.left), right = Math.min(doc.documentElement.clientWidth, rect.right);
      for (let y = top + 10; y < bottom - 5; y += 8) for (let x = left + 10; x < right - 5; x += 8) {
        const node = doc.elementFromPoint(x, y);
        if (node?.matches('[data-room]')) return {x:x-rect.left, y:y-rect.top};
      }
      return null;
    });
    assert.ok(blank, '房間應有可點選的空白位置');
    await plan.tap({position:blank});
    assert.deepEqual(await selected(), [], '另一個真正的空白點按會解除燈具選取');
  } finally {
    if (f.out) {
      await writeFile(join(f.out, f.prefix + '.json'), JSON.stringify({events:await trace(), afterSlowClick, finalSelection:await selected()}, null, 2));
    }
  }
}
module.exports = {touchSelection};
