const assert = require('node:assert/strict');

async function settings({open,act,mobile,shot}) {
  const page=await open();
  await act(page.locator('[data-start-project="demo"]'));
  const frame=page.frameLocator('#layout-frame');
  const summary=frame.locator('#configuration > summary'), menu=frame.locator('.configuration-popover');
  const title=await frame.locator('.plan-summary').evaluate(element=>[...element.children].map(span=>({
    words:span.textContent.trim(),
    border:parseFloat(getComputedStyle(span).borderInlineStartWidth),
    before:getComputedStyle(span,'::before').content
  })));
  await shot(page,'title');
  await act(summary);
  const name=await menu.locator('.layout-more-head h2').innerText();
  const shortcuts=await menu.locator('.layout-more-actions button:visible').allTextContents();
  const blocked=await frame.locator('[data-tool-rail]').evaluate(rail=>[...rail.querySelectorAll('button,summary')]
    .filter(n=>!n.closest('.configuration-popover')&&n.getClientRects().length)
    .filter(n=>{const b=n.getBoundingClientRect();return !n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));})
    .map(n=>n.innerText.trim()));
  await shot(page,'settings');
  for (const id of ['lamp-count','layout-type','controller-profile','site-settings','add-junction','layout-room-info']) {
    assert.ok(await menu.locator('#'+id).isVisible(),'設定缺少 '+id);
  }
  if (mobile) {
    assert.equal(name,'更多工具');
    for(const label of ['規劃亮燈','備料清單','預覽示範接線','展開圖面']) assert.ok(shortcuts.includes(label),label);
    assert.match(title.map(part=>part.words).join(' '),/6 × 4 m.*6 組.*雙排.*14 條線/);
    for (const part of title.slice(1)) {
      const dividers=Number(part.border>0)+Number(/[·・|｜]/.test(part.before))+Number(/^[·・|｜]/.test(part.words));
      assert.equal(dividers,1,'相鄰摘要之間只顯示一個分隔符 '+JSON.stringify(part));
    }
  } else {
    assert.deepEqual({name,shortcuts,blocked},{name:'現場設定',shortcuts:[],blocked:[]},'現場設定內容限於設定、左側工具可見可點');
  }
  await act(menu.locator('[data-layout-more-close]'));
  assert.equal(await menu.isVisible(),false);
  if (!mobile) {
    await act(frame.locator('#plan-lamps'));
    await act(frame.locator('#batch-lamps'));
    assert.ok(await frame.locator('#batch-dialog').isVisible(),'有既有接線時仍可從快接打開批次接線預覽');
    await page.keyboard.press('Escape');
  }
}
module.exports.cases=[{id:'S9',title:'手機標題分隔符與桌面現場設定工具位置',run:settings}];
