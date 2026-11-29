// B4. Moving a room changes the load at both ends. Keep its actual lights and both breakers visible.
const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {savedThree, seedExisting} = require('./verify-review-room-journey');
const {manager, navigate} = require('./verify-review-unassigned');
const {reportChecks} = require('./suite-result');

const board = {panel:'#panel-board', simulator:'#board'};
async function measureDrawing(root, {view, expected}) {
  const viewport = view === 'panel' ? document.getElementById('panel-board-wrap')
    : root.closest('.phone-circuit-scroll') || document.getElementById('board-shell');
  const marker = view === 'panel' ? '[data-part][data-linked-located]' : '[data-edit-lamp][data-linked-located]';
  const rect = n => {
    const {left,top,right,bottom,width,height} = n.getBoundingClientRect();
    return {left,top,right,bottom,width,height};
  };
  const intersects = (a,b) => b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  function fits(box,available,notice) {
    return box.width > 0 && box.height > 0 && !intersects(box, notice) &&
      box.left >= Math.max(0,available.left) - 1 && box.right <= Math.min(innerWidth,available.right) + 1 &&
      box.top >= Math.max(0,available.top) - 1 && box.bottom <= Math.min(innerHeight,available.bottom) + 1;
  }
  function snapshot() {
    const available = rect(viewport);
    const toast = document.querySelector('[data-history-notice]:not([hidden])');
    const notice = toast && rect(toast);
    const targets = Array.from(root.querySelectorAll(marker), element => {
      const box = rect(element), id = element.dataset.part || element.dataset.editLamp;
      const inner = element.querySelector('[data-linked-ring="inner"]');
      const outer = element.querySelector('[data-linked-ring="outer"]');
      const visible = fits(box,available,notice);
      function ring(node) {
        if (!node) return null;
        const style=getComputedStyle(node), bounds=rect(node);
        return {shape:node.localName,box:bounds,visible:fits(bounds,available,notice) && style.visibility==='visible'
          && style.display!=='none' && Number(style.opacity)>0 && Number(style.strokeOpacity)>0,
          ink:style.stroke,width:style.strokeWidth};
      }
      return {id,box,visible,inner:ring(inner),outer:ring(outer)};
    });
    return {available,notice,targets,ids:targets.map(t=>t.id).sort(),focus:document.activeElement?.id};
  }
  const until = performance.now()+2500;
  let state;
  do {
    state = snapshot();
    if (state.ids.join() === expected.join() && state.targets.every(t=>t.visible) &&
        state.targets.every(t=>t.inner?.visible && t.outer?.visible) &&
        state.focus === (view === 'panel'?'panel-board-wrap':'board')) break;
    await new Promise(requestAnimationFrame);
  } while(performance.now()<until);
  return state;
}

async function checkView(page, url, mobile, view, takePhoto) {
  const activate = locator => mobile ? locator.tap() : locator.click();
  await page.goto(url);
  await page.frameLocator('#layout-frame').locator('[data-workbench-header]').waitFor();
  const dialog = await manager(page,activate);
  const {oldBranch,newBranch,lamps} = await page.evaluate(() => {
    const p = LightingProjectHost.get(), room = p.rooms.find(r=>r.id===p.activeRoomId);
    return {oldBranch:room.branchId,newBranch:p.panel.devices.find(d=>d.kind==='branch'&&d.id!==room.branchId).id,
      lamps:p.layout.lamps.map(l=>l.id).sort()};
  });
  assert.deepEqual(lamps,['g1','g3','g5']);
  assert.deepEqual([oldBranch,newBranch].sort(),['d2','d3']);
  const select = dialog.locator('#room-branch');
  if(mobile)await select.tap();
  await select.selectOption(newBranch);
  await activate(dialog.getByRole('button',{name:'關閉',exact:true}));
  const frame = await navigate(page,view,activate);
  await activate(frame.locator('[data-history-notice][data-linked-notice] [data-linked-locate]'));
  const expected = view==='panel' ? [oldBranch,newBranch].sort() : lamps;
  if(view==='panel' && mobile){
    const marked = frame.locator('[data-mobile-device][data-linked-located]');
    await marked.first().waitFor();
    const cards = await marked.evaluateAll(nodes => nodes.map(n => {
      const rect=n.getBoundingClientRect(), ink=getComputedStyle(n), outer=getComputedStyle(n,'::after');
      const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
      return {id:n.dataset.mobileDevice,visible:rect.top>=0 && rect.bottom<=innerHeight && n.contains(hit),
        ring:ink.outlineColor,outer:outer.borderTopColor, width:ink.outlineWidth};
    }));
    assert.deepEqual(cards.map(c=>c.id).sort(),expected);
    for(const card of cards) {
      assert.ok(card.visible,JSON.stringify(card));
      assert.equal(card.ring,'rgb(56, 189, 248)');
      assert.equal(card.outer,card.ring);
      assert.equal(card.width,'3px');
    }
    assert.equal(await frame.locator('#panel-mobile-done').isVisible(),false);
    await activate(frame.locator('#panel-mobile-zoom'));
  }
  const canvas = frame.locator(board[view]);
  const geometry = await canvas.evaluate(measureDrawing,{view,expected});
  const details = JSON.stringify(geometry);
  assert.deepEqual(geometry.ids,expected,details);
  assert.ok(geometry.targets.every(t=>t.visible),details);
  assert.equal(geometry.focus,view==='panel'?'panel-board-wrap':'board',details);
  for(const {inner,outer} of geometry.targets){
    for(const [line,stroke,minDiameter] of [[inner,'3px',16],[outer,'1.5px',22]]){
      assert.ok(line?.visible,details);
      assert.equal(line.shape,view==='panel'?'rect':'ellipse',details);
      if(view==='simulator')assert.ok(line.box.width>=minDiameter-1 && line.box.height>=minDiameter-1,details);
      assert.equal(line.ink,'rgb(56, 189, 248)',details);
      assert.equal(line.width,stroke,details);
    }
    assert.ok(outer.box.width>inner.box.width && outer.box.height>inner.box.height,details);
  }
  if(takePhoto)await takePhoto(page,mobile,view,geometry);
  await page.keyboard.press('Escape');
  await canvas.locator('[data-linked-located],[data-linked-ring]').first().waitFor({state:'hidden'});
  if(view==='panel' && mobile)await activate(frame.locator('#panel-mobile-done'));
  const reopened = await manager(page,activate);
  assert.equal(await reopened.locator('#room-branch').inputValue(),newBranch);
}

async function run(file,takePhoto) {
  const candidate=resolve(file),url=pathToFileURL(candidate).href,fixture=savedThree(candidate);
  const browser=await chromium.launch(),checks=[];
  try{
    for(const mobile of [true,false])for(const view of ['simulator','panel']){
      const ctx=await browser.newContext(contextOptions(mobile));
      try{
        await seedExisting(ctx,fixture);
        const page=await ctx.newPage();page.setDefaultTimeout(6000);
        await checkView(page,url,mobile,view,takePhoto);
        checks.push(true);console.log('PASS 8.10f',mobile?'手機':'桌面',view,'完整入鏡、提示不遮擋及取消定位');
      }catch(e){checks.push(false);console.error('FAIL 8.10f',mobile?'手機':'桌面',view,e.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={run};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
