// Empty-panel previews and the contrast of neutral conductors on the actual light-colored board.
const assert = require('node:assert/strict');
const {navigate} = require('./verify-review-unassigned');
const {openMore, closeMore} = require('./verify-review-neutral-ui');

async function blankPanel({open,act,shot,mobile}) {
  const page = await open();
  await act(page.locator('[data-start-project="blank"]'));
  const panel = await navigate(page,'panel',act);
  const board = panel.locator('#panel-board');
  await shot(page,'blank');
  if (mobile) {
    await act(panel.locator('#panel-mobile-zoom'));
    await board.waitFor({state:'visible'});
    await shot(page,'blank-board');
    await act(panel.locator('#panel-mobile-done'));
  }
  const model = () => page.evaluate(() => LightingProjectHost.get().panel ?? null);
  assert.equal(await model(),null,'瀏覽空白房的配電盤不應寫入一個盤');
  const body = await panel.locator('body').innerText();
  assert.match(body,/尚未建立配電盤/);
  assert.doesNotMatch(body,/已供電|手柄 ON・已供電|[1-9]\s*\/\s*[1-9]\d*\s*分路送電/,'沒有配電盤卻畫成分路有電');
  assert.equal(await board.locator('[data-wire]').count(),0,'預覽畫出了尚未存在的現場接線');
  const create = panel.getByRole('button',{name:'建立配電盤',exact:true});
  const box=await create.boundingBox(),viewport=page.viewportSize();
  assert.ok(box && box.y>=0 && box.y+box.height<=viewport.height,'未建盤時應在第一個畫面看得到建立按鈕');
  await act(create);
  await page.waitForFunction(() => !!LightingProjectHost.get().panel);
  assert.ok((await model()).devices.length,'應建立可操作的起始盤');
  assert.equal(await create.isVisible(),false);
  if (mobile) await act(panel.locator('#panel-mobile-zoom'));
  await board.locator('[data-wire]').first().waitFor({state:'visible'});
  await shot(page,'created');
  const undo = panel.locator('[data-workbench-header] [data-history-undo]').first();
  const action = await undo.count() ? undo : panel.locator('[data-workbench-header]').getByRole('button',{name:/^復原/}).first();
  await act(action);
  await page.waitForFunction(() => !LightingProjectHost.get().panel);
  assert.ok(await create.isVisible(),'復原建立應回到未建立狀態');
}

function luminance(color) {
  const rgb = color.match(/\w\w/g).map(c => parseInt(c,16)/255)
    .map(v => v <= 0.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
}
function ratio(a,b) {
  const l=[luminance(a),luminance(b)].sort((x,y)=>x-y);
  return (l[1]+.05)/(l[0]+.05);
}

async function lightBoard({open,act,shot,mobile}) {
  const page=await open();
  await act(page.locator('[data-start-project="demo"]'));
  const samples={};
  for (const color of ['white','black']) {
    if (color==='black') {
      const more=await openMore(page,act);
      await act(more.locator('[data-ncolor="black"]'));
      await closeMore(page,more,act);
    }
    const panel=await navigate(page,'panel',act);
    if(mobile) {
      const zoom=panel.locator('#panel-mobile-zoom');
      if (!await zoom.isVisible()) await act(panel.locator('#panel-mobile-done'));
      await shot(page,color+'-thumbnail');
      await act(zoom);
    }
    const svg=panel.locator('#panel-board');
    await svg.locator('[data-neutral-wire="'+color+'"]').first().waitFor({state:'visible'});
    await shot(page,color);
    samples[color]=await svg.evaluate((root,c) => [...root.querySelectorAll('[data-neutral-wire="'+c+'"]')].map(group=>{
      const outline=group.querySelector('[data-neutral-outline]'), core=group.querySelector('[data-neutral-core]');
      const good=[...group.querySelectorAll('path')].filter(p=>
        (p.compareDocumentPosition(outline)&Node.DOCUMENT_POSITION_FOLLOWING) &&
        p.getAttribute('d')===outline.getAttribute('d') &&
        Number(p.getAttribute('stroke-width'))>Number(outline.getAttribute('stroke-width')));
      return {terminal:group.hasAttribute('data-terminal-conductor'),outline:outline.getAttribute('stroke'), core:core.getAttribute('stroke'), badge:group.querySelector('[data-n-badge] text')?.textContent,
        edges:good.map(p=>p.getAttribute('stroke')).filter(s=>/^#[\da-f]{6}$/i.test(s))};
    }),color);
    if(mobile)await act(panel.locator('#panel-mobile-done'));
  }
  assert.ok(samples.white.length>=2 && samples.white.length===samples.black.length,'同一盤的實際 N 線數必須一致');
  for(const row of samples.white) {
    if (!row.terminal) assert.equal(row.badge,'N','每條現場導線都應有 N 圓標');
    assert.equal(row.outline,'#F8FAFC');
    assert.ok(row.edges.some(edge=>ratio(edge.slice(1),row.outline.slice(1))>=3),'淺色盤底的白色線外緣需要可見深色邊界');
  }
  for(const row of samples.black) {
    if (!row.terminal) assert.equal(row.badge,'N','每條現場導線都應有 N 圓標');assert.equal(row.outline,'#A8B5C4');assert.equal(row.core,'#05080D');
  }
}
module.exports={cases:[
  {id:'R6',title:'空白專案顯示未建立，建立與復原正確切換供電配置',run:blankPanel},
  {id:'R7',title:'淺色盤面可區分白色與黑色 N 進線、回線與出線',run:lightBoard}
]};
