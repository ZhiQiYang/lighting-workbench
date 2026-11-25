const assert = require('node:assert/strict');

module.exports = async function panelChecks({openView, check}) {
  const {context, frame} = await openView('panel');
  try {
    const board = frame.locator('#panel-board');
    await board.locator('[data-part]').first().waitFor();
    await check('P1', '各元件的本體與安裝位置符合盤內模型，畫面上的所有接點與實際座標相同', async () => {
      const issues = await frame.evaluate(() => {
        const project = parent.LightingProjectHost.get();
        const panel = project.panel || PanelModel.createDefault(project.layout.lamps);
        const root = document.getElementById('panel-board');
        const issues = [];
        for (const device of panel.devices) {
          const node = root.querySelector('[data-part="' + device.id + '"]');
          const visual = node?.querySelector('[data-component-face="' + (device.model || device.kind) + '"]');
          if (!visual) { issues.push('缺少' + device.name + '的正面'); continue; }
          const {width, height} = PanelModel.size(device);
          const {e, f} = node.transform.baseVal.consolidate().matrix;
          const rect = visual.getBBox();
          if (e !== device.x || f !== device.y || rect.width < width * .8 || rect.width > width + 6 ||
              rect.height < height * .6 || rect.height > height + 20) issues.push(device.name + ' 位置或外形尺寸異常');
        }
        for (const p of PanelModel.ports(panel)) {
          const hit = root.querySelector('[data-port="' + p.id + '"]');
          const matrix = hit?.transform.baseVal.consolidate().matrix;
          if (!matrix || matrix.e !== p.x || matrix.f !== p.y) issues.push('端子位置 ' + p.id);
        }
        return issues;
      });
      assert.deepEqual(issues, []);
    });
    await check('P2', '安裝軌的孔距與長孔尺寸符合參考圖，進線端子台有三道獨立接線位', async () => {
      const features = await board.evaluate(root => {
        const slots = [...root.querySelector('[data-rail]').querySelectorAll('[data-mounting-slot]')];
        const barriers = root.querySelector('[data-component-face="terminal-block"]');
        return {slots: slots.map(slot => [slot.x.baseVal.value, slot.width.baseVal.value, slot.height.baseVal.value]),
          terminalBody: !!barriers && barriers.getBBox().width > 90,
          supply: [...root.querySelectorAll('[data-port^="supply:"]')].map(p => p.dataset.port).sort()};
      });
      assert.ok(features.slots.length >= 2);
      for (const [i, [x,w,h]] of features.slots.entries()) {
        assert.equal(w, 15);
        assert.ok(Math.abs(h - 6.2) < .01);
        if (i) assert.equal(x - features.slots[i-1][0], 25);
      }
      assert.ok(features.terminalBody);
      assert.deepEqual(features.supply, ['supply:L','supply:N','supply:PE']);
    });
    await check('P4', '中性排兩端有絕緣底座，接地排兩端是金屬腳，兩排各保有六個可操作端子', async () => {
      for (const [kind, mount] of [['neutral', 'insulator'], ['earth', 'metal-foot']]) {
        const face = board.locator('[data-component-face="' + kind + '"]');
        assert.equal(await face.locator('[data-bus-mount="' + mount + '"]').count(), 2);
        const id = await face.evaluate(el => el.closest('[data-part]').dataset.part);
        const ports = board.locator('[data-port^="' + id + ':"][role="button"]');
        assert.equal(await ports.count(), 6);
        assert.equal(await ports.first().getAttribute('tabindex'), '0');
      }
    });
      await check('P3', '選取總開關不切電，明確切換後手柄與機械指示改變，復原後開關與接線回復', async () => {
        const main = board.locator('[data-part="d1"]');
        const mechanism = main.locator('[data-mechanical-state]');
        const before = await mechanism.getAttribute('data-mechanical-state');
      const beforePorts = await board.locator('[data-port]').count();
        const savedPanel = () => frame.evaluate(() => parent.LightingProjectHost.get().panel);
        const initialPanel = await savedPanel();
        await main.focus();
        await main.press('Enter');
        assert.deepEqual(await savedPanel(), initialPanel, '只選取總開關就改動配電盤設定');
        assert.equal(await mechanism.getAttribute('data-mechanical-state'), before);
        const toggle = frame.locator('#panel-toggle-selected');
      await toggle.focus();
      await toggle.press('Enter');
        const expected = before === 'on' ? 'off' : 'on';
        assert.equal((await savedPanel()).devices.find(d => d.id === 'd1').on, expected === 'on');
        assert.equal(await mechanism.getAttribute('data-mechanical-state'), expected);
      await frame.locator('#panel-undo').click();
        assert.equal(await mechanism.getAttribute('data-mechanical-state'), before);
      assert.equal(await board.locator('[data-port]').count(), beforePorts);
    });
  } finally {
    await context.close();
  }
};
