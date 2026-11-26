// 接線圖定稿的行為驗收。每個場景使用獨立瀏覽器儲存空間。
const assert = require('node:assert/strict');

const supply = [['box:control', 'ic:red'], ['box:neutral', 'ic:neutral']];
const colors = ['blue', 'yellow', 'white', 'blue', 'yellow', 'white'];
const missingB = [...supply];
for (const [index, color] of colors.entries()) {
  const lamp = 'lamp:g' + (index + 1);
  missingB.push(['ic:' + color, lamp + ':a']);
  if (index !== 3) missingB.push(['box:neutral', lamp + ':b']);
}

// 與 verify-wiring.js 的亂接資料相同，包含跨燈跳線及往返的 N 線。
const messy = [...supply, ['ic:blue', 'lamp:g1:a'], ['lamp:g1:a', 'lamp:g4:a'],
  ['ic:yellow', 'lamp:g5:a'], ['lamp:g5:a', 'lamp:g2:a'], ['ic:white', 'lamp:g6:a'],
  ['lamp:g6:a', 'lamp:g3:a'], ['box:neutral', 'lamp:g3:b'], ['lamp:g3:b', 'lamp:g1:b'],
  ['lamp:g1:b', 'lamp:g5:b'], ['lamp:g5:b', 'lamp:g2:b'], ['lamp:g2:b', 'lamp:g6:b'],
  ['lamp:g6:b', 'lamp:g4:b']];

async function loadCircuit(frame, pairs) {
  await frame.evaluate(pairs => {
    parent.LightingProjectHost.update(project => {
      const layout = window.LayoutModel.defaultState();
      layout.wires = pairs.map(([from, to], i) => ({
        id: 'w' + (i + 1), from, to, bends: [], color: null, routeOrigin: 'manual',
      }));
      layout.nextWireId = pairs.length + 1;
      project.layout = layout;
      // Room-based projects need a powered branch feeding the IC in this fixture.
      if (project.activeRoomId) return window.LightingProject.assignRoomBranch(project, project.activeRoomId, 'd2');
    });
  }, pairs);
  await frame.locator('#board [data-edit-lamp="g6"]').waitFor({ state: 'attached' });
}

const lamp4 = '#board [data-edit-lamp="g4"]';
const drawer = '[data-side-panel]';
const issues = frame => frame.getByRole('button', { name: /組需檢查/ });

async function visibleInViewport(locator) {
  if (!await locator.isVisible()) return false;
  return locator.evaluate(e => {
    const r = e.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.left < innerWidth && r.right > 0 &&
      getComputedStyle(e).visibility === 'visible' && Number(getComputedStyle(e).opacity) > 0;
  });
}

function sixLampDrawerVisible({drawer}) {
  const svg = document.getElementById('board'), side = document.querySelector(drawer).getBoundingClientRect();
  const bounds = svg.getBoundingClientRect();
  let left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
  let top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
  for (let parent = svg.parentElement; parent; parent = parent.parentElement) {
    const r = parent.getBoundingClientRect(), style = getComputedStyle(parent);
    if (style.overflowX !== 'visible') { left = Math.max(left,r.left); right = Math.min(right,r.right); }
    if (style.overflowY !== 'visible') { top = Math.max(top,r.top); bottom = Math.min(bottom,r.bottom); }
  }
  if (right > side.left + 1) return false;
  const fits = (r, stroke = 0) => r.left-stroke >= left-1 && r.right+stroke <= right+1 &&
    r.top-stroke >= top-1 && r.bottom+stroke <= bottom+1;
  const lamps = [...svg.querySelectorAll('[data-edit-lamp]')];
  if (lamps.length !== 6 || !lamps.every(lamp => {
    const card = lamp.querySelector('.lamp-card').getBoundingClientRect();
    return card.width > 0 && card.height > 0 && fits(lamp.getBoundingClientRect()) &&
      lamp.contains(document.elementFromPoint(card.left+card.width/2,card.top+card.height/2));
  })) return false;
  const neutral = [...svg.querySelectorAll('[data-neutral-wire] [data-neutral-outline]')];
  const firstRow = Math.min(...lamps.map(lamp => lamp.getBoundingClientRect().top));
  const lastRow = Math.max(...lamps.map(lamp => lamp.getBoundingClientRect().bottom));
  return neutral.some(path => {
    const r = path.getBoundingClientRect();
    return r.top < firstRow && r.bottom > lastRow;
  }) && neutral.every(path => path.getTotalLength() > 0 &&
    path.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
    fits(path.getBoundingClientRect(),parseFloat(getComputedStyle(path).strokeWidth)*svg.getScreenCTM().a/2));
}

async function wireOpacity(frame, net) {
  const values = await frame.locator('#board [data-net="' + net + '"] .wire-core').evaluateAll(paths => paths.map(path => {
    let opacity = Number(getComputedStyle(path).strokeOpacity);
    for (let e = path; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    return opacity;
  }));
  assert.ok(values.length, net + ' 沒有可量的導線');
  return values;
}

async function flowCount(frame, id, runningOnly = false) {
  return frame.locator('#board .current-flow[data-wire="' + id + '"]').evaluateAll((paths, runningOnly) =>
    paths.filter(p => p.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      (!runningOnly || p.getAnimations().some(a => a.playState === 'running'))).length, runningOnly);
}

async function tabTo(page, frame, locator) {
  const limit = await frame.locator('a[href],button,input,select,summary,[tabindex]').count() + 10;
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate(el => el === document.activeElement)) return;
  }
  assert.fail('Tab 未到達 ' + await locator.evaluate(e => e.getAttribute('aria-label') || e.id));
}

module.exports = async function interactions({ openWiring, check, reviewRedesign }) {
  // 單一斷線支線和同色正常支線並存，能抓到依整個藍線網路誤畫電流的情形。
  async function scenario(pairs, run) {
    const { page, frame, context } = await openWiring();
    try {
      frame.setDefaultTimeout?.(2000);
      page.setDefaultTimeout(2000);
      await loadCircuit(frame, pairs);
      await run(page, frame);
    } finally {
      await context.close();
    }
  }

  await check('D4a', '第一段藍線有電，正常燈有流動光點，缺 B 端的燈保持實線且光點不動', () =>
    scenario(missingB, async (page, frame) => {
      for (const id of ['g1', 'g4']) {
        assert.equal(await frame.locator('#board [data-group="' + id + '"][data-terminal="a"]').getAttribute('data-potential'), 'live');
        assert.ok(await frame.locator('#board .wire-hit[data-wire="' + id + ':a"]').count());
      }
      assert.ok((await wireOpacity(frame, 'blue')).every(o => o > .9), '第一段的藍線應清晰顯示');
      assert.ok(await flowCount(frame, 'g1:a', true), '完整迴路的藍線缺少流動光點');
      assert.equal(await flowCount(frame, 'g4:a'), 0, '缺 B 端支線畫了流動光點');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await flowCount(frame, 'g1:a', true), 0, '減少動態效果時光點仍在動');
    }));

  await check('D4b', '切到第 2 段，藍線和白線淡至 0.28，黃線仍啟用', () =>
    scenario(missingB, async (_, frame) => {
      await frame.getByRole('button', { name: /第\s*2\s*段/ }).first().click();
      for (const color of ['blue', 'white']) {
        const values = await wireOpacity(frame, color);
        assert.ok(values.every(n => Math.abs(n - .28) < .01), color + ' 的實際透明度 ' + values.join(','));
      }
      assert.ok((await wireOpacity(frame, 'yellow')).every(o => o > .9));
    }));

  await check('D5a', '正常燈卡精簡，只有缺 B 端的燈顯示紅框、警告與待補接提示', () =>
    scenario(missingB, async (_, frame) => {
      const board = frame.locator('#board');
      assert.equal(await board.locator('.voltage-badge:visible,[data-mini-stage]:visible').count(), 0, '圖面仍有電壓或分段徽章');
      assert.equal(await board.locator('text:visible').filter({ hasText: /110\s*V|0\s*V/i }).count(), 0, '仍顯示常駐電壓文字');
      const warning = /缺\s*B\s*端.*不亮/;
      const card = frame.locator(lamp4);
      assert.equal(await card.locator('text:visible').filter({ hasText: warning }).count(), 1);
      assert.equal(await board.locator('text:visible').filter({ hasText: warning }).count(), 1);
      assert.ok(await card.locator('rect').evaluateAll(nodes => nodes.some(n => getComputedStyle(n).stroke === 'rgb(239, 68, 68)')), '問題燈缺紅色外框');
      if (reviewRedesign) {
        const lamp=board.locator('[data-lamp="g4"]'), terminal=lamp.locator('[data-terminal="b"]');
        assert.equal((await terminal.locator('.pin-name').textContent()).trim(),'B 空');
        const pending=lamp.locator('[data-pending-neutral="g4"]');
        assert.equal(await board.locator('[data-pending-neutral]').count(),1,'只有這盞缺 B 端');
        const stub=await pending.evaluate(path=>{
          const r=path.closest('[data-lamp]').querySelector('.lamp-card').getBoundingClientRect();
          const line=path.getBoundingClientRect(), style=getComputedStyle(path);
          return {length:path.getTotalLength(),gap:line.left-r.right,flat:line.height===0,
            ink:style.stroke,weight:parseFloat(style.strokeWidth),dash:style.strokeDasharray.match(/[\d.]+/g)?.map(Number)};
        });
        assert.ok(stub.flat && stub.gap>=0 && stub.gap<=8.5 && stub.length>=11 && stub.length<=16.5,
          '缺 B 應在卡右側留下短尾 '+JSON.stringify(stub));
        assert.equal(stub.ink,'rgb(239, 68, 68)');assert.equal(stub.weight,2);
        assert.deepEqual(stub.dash,[4,3]);
      } else {
        assert.ok(await board.getByText(/待補接\s*N/).first().isVisible());
      }
    }));

  await check('D5b', '問題數正確，定位到燈具 4，補好單盞 B 端後問題按鈕消失', () =>
    scenario(missingB, async (_, frame) => {
      const listButton = issues(frame);
      assert.match(await listButton.innerText(), /^\s*1\s*組需檢查/);
      await listButton.click();
      const dialog = frame.getByRole('dialog').filter({ hasText: /燈具\s*4/ });
      await dialog.getByRole('button', { name: /定位/ }).click();
      const panel = frame.locator(drawer);
      assert.match(await panel.innerText(), /燈具\s*4/);
      await panel.getByRole('button', { name: /把\s*B\s*端接到\s*N/ }).click();
      await listButton.waitFor({ state: 'hidden' });
      const wires = await frame.evaluate(() => parent.LightingProjectHost.get().layout.wires);
      assert.ok(wires.some(w => [w.from, w.to].includes('lamp:g4:b')), '修復未寫入專案資料');
    }));

  await check('D6', '右欄隨選取展開，顯示該燈的控制與段位，完整燈卡位於圖面可見區', () =>
    scenario(missingB, async (page, frame) => {
      const panel = frame.locator(drawer), lamp = frame.locator(lamp4);
      assert.equal(await visibleInViewport(panel), false, '未選取物件時抽屜已展開');
      await lamp.click();
      await panel.waitFor({ state: 'visible' });
      const contents = await panel.innerText();
      for (const pattern of [/燈具\s*4/, /缺\s*B\s*端/, /接法（只看/, /A 端/, /B 端/, /三段亮滅/, /燈具設定/]) assert.match(contents, pattern);
      const colors = panel.locator('[data-inline-output]:visible');
      assert.equal(await colors.count(), 0, '查看接法時不應出現改線選項');
      await panel.locator('#lamp-start-rewire').click();
      assert.equal(await colors.count(), 3);
      for (const [output, label] of [['white','白'], ['blue','藍'], ['yellow','黃']]) {
        assert.ok((await panel.locator('[data-inline-output="' + output + '"]:visible').innerText()).includes(label));
      }
      await panel.locator('#lamp-cancel-rewire').click();
      assert.equal(await colors.count(), 0);
      if (reviewRedesign) {
        await frame.waitForFunction(sixLampDrawerVisible, {drawer}, {timeout:2000});
      } else {
        await frame.waitForFunction(({ drawer, lamp4 }) => {
          const box = document.querySelector('#board-shell').getBoundingClientRect();
          const side = document.querySelector(drawer).getBoundingClientRect();
          const r = document.querySelector(lamp4).getBoundingClientRect();
          return r.width > 0 && r.left >= Math.max(0, box.left) - 1 && r.right <= Math.min(box.right, side.left, innerWidth) + 1 &&
            r.top >= Math.max(0, box.top) - 1 && r.bottom <= Math.min(box.bottom, innerHeight) + 1 && box.right <= side.left + 1;
        }, { drawer, lamp4 }, { timeout: 2000 });
      }
      await lamp.click();
      assert.equal(await visibleInViewport(panel), false, '再點同一盞燈未關閉抽屜');
    }));

  await check('D7', '亂接資料保留跳線；整線後白、藍、黃主幹依序從右到左且無拱橋', () =>
    scenario(messy, async (_, frame) => {
      const board = frame.locator('#board');
      assert.ok(await board.locator('[data-direct-wire]').count(), '一般檢視缺少實際跨燈跳線');
      await frame.locator('#tidy-circuit').click();
      const xs = [];
      for (const color of ['white', 'blue', 'yellow']) {
        const trunk = board.locator('[data-net-trunk="' + color + '"]');
        assert.equal(await trunk.count(), 1);
        xs.push(await trunk.evaluate(e => e.getBoundingClientRect().x));
      }
      assert.ok(xs[0] > xs[1] && xs[1] > xs[2], '白、藍、黃的 X 座標為 ' + xs);
      assert.equal(await board.locator('[data-net-tap]').count(), 12);
      assert.equal(await board.locator('[data-bridge-hit]').count(), 0);
      const arcs = await board.locator('.wire-core').evaluateAll(paths => paths.filter(p => /[AaQqCc]/.test(p.getAttribute('d'))).length);
      assert.equal(arcs, 0, '整線後導線仍含彎曲的跨線符號');
    }));

  await check('D9a', '用 Tab 選到燈與牆壁開關，Enter 開抽屜、Esc 關閉、空白鍵切換供電', () =>
    scenario(missingB, async (page, frame) => {
      const lamp = frame.locator(lamp4), panel = frame.locator(drawer);
      await tabTo(page, frame, lamp);
      await page.keyboard.press('Enter');
      assert.ok(await visibleInViewport(panel));
      assert.match(await panel.innerText(), /燈具\s*4/);
      await page.keyboard.press('Escape');
      assert.equal(await visibleInViewport(panel), false);
      assert.ok(await frame.evaluate(selector => document.activeElement.matches(selector), lamp4), '關閉抽屜後焦點沒有回到原燈');
      await page.keyboard.press('Space');
      assert.ok(await visibleInViewport(panel), '空白鍵未打開燈具抽屜');
      await page.keyboard.press('Escape');
      const wall = frame.locator('#board [data-wall-switch]').first();
      await tabTo(page, frame, wall);
      const before = await frame.evaluate(() => parent.LightingProjectHost.get().layout.powerOn);
      await page.keyboard.press('Space');
      await frame.waitForFunction(old => parent.LightingProjectHost.get().layout.powerOn !== old, before, { timeout: 2000 });
      assert.ok(await frame.evaluate(() => document.activeElement.matches('#board [data-wall-switch]')), '重新繪圖後開關失去焦點');
      await page.keyboard.press('Enter');
      await frame.waitForFunction(old => parent.LightingProjectHost.get().layout.powerOn === old, before, { timeout: 2000 });
    }));

  await check('D9b', '工具列、段位列及上方設定皆能以鍵盤操作；Enter 開啟三段結果，Esc 關閉', () =>
    scenario(missingB, async (page, frame) => {
      const excluded = await frame.locator('button:visible:not(:disabled), #board [data-edit-lamp], #board [data-wall-switch]').evaluateAll(buttons =>
        buttons.filter(b => b.tabIndex < 0 || b.closest('[inert]')).map(b => b.getAttribute('aria-label') || b.textContent.trim()));
      assert.deepEqual(excluded, []);
      const results = frame.getByRole('button', { name: /三段結果/ }).first();
      await tabTo(page, frame, results);
      await page.keyboard.press('Enter');
      const dialog = frame.getByRole('dialog').filter({ hasText: /三段結果/ });
      await dialog.waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }));
};
