const assert = require('node:assert/strict');
const {mkdir, writeFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {constructionPage} = require('./construction-page');

function projectFor(models, id) {
  const {LayoutModel: M, LightingProject: P, RoomGeometry: G} = models;
  const demo = P.createDemoProject();
  if (id === 'X10') {
    const stored = P.toStoredProject(demo);
    stored.layout.wires.push({id:'w99', from:'box:control', to:'box:neutral', bends:[]});
    stored.layout.nextWireId = 100;
    return stored;
  }
  let layout = demo.layout;
  if (id === 'X5') {
    const room = G.makeLRoom(6, 4, 2, 4 / 3, 'bottom-right');
    const axis = count => ({count, spacing:1.5, mode:'margins', start:1, end:1, anchor:'center'});
    const placement = {x:axis(3), y:axis(2), reference:'bounds', wallIndex:0, wallClearance:.6, obstacleClearance:.05};
    layout = M.updateGeometry(layout, {room, placement, points:G.generate(room, placement).points,
      automaticPlacement:true, allowRemove:true}).state;
  }
  return P.toStoredProject(P.replaceLayout(demo, M.setLampCount(layout, 24)));
}

function inspectPlan(svg, layout) {
  function rect(el) {
    const {left, right, top, bottom} = el.getBoundingClientRect();
    return {left, right, top, bottom};
  }
  const outline=svg.querySelector('[data-plan-outline]');
  const frame=outline.getBBox(), transform=outline.getScreenCTM();
  const toScreen=p=>new DOMPoint(frame.x+p.x*frame.width/layout.room.width,
    frame.y+p.y*frame.height/layout.room.depth).matrixTransform(transform);
  const error=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const equipment = [...svg.querySelectorAll('[data-plan-equipment]')].flatMap(body =>
    [...body.parentElement.querySelectorAll('text,[data-sheet-equipment-pin]')].map(part => ({
      id:part.dataset.sheetEquipmentPin || part.textContent, bounds:rect(part)
    })));
  const numbers = [...svg.querySelectorAll('[data-c-lamp]')].map(group => {
    const badge = group.querySelector('[data-plan-number-marker],[data-plan-pill]');
    const label = group.querySelector('[data-lamp-number]');
    const id=group.dataset.cLamp, mount=toScreen(layout.lamps.find(l=>l.id===id));
    const b=rect(badge), center={x:(b.left+b.right)/2,y:(b.top+b.bottom)/2};
    const leader=svg.querySelector('[data-plan-number-leader="'+id+'"]');
    const at=d=>leader.getPointAtLength(d).matrixTransform(leader.getScreenCTM());
    const actual=new DOMPoint(0,0).matrixTransform(group.getScreenCTM());
    return {id, number:label.textContent, badge:b, text:rect(label), mountError:error(actual,mount),
      distance:error(center,mount), leader:leader && {from:error(at(0),mount),to:error(at(leader.getTotalLength()),center)},
      size:parseFloat(getComputedStyle(label).fontSize) * label.getScreenCTM().a};
  });
  const overlap = (a,b) => Math.min(a.right,b.right) > Math.max(a.left,b.left) + .3 &&
    Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top) + .3;
  const collisions = [];
  for (const [i,n] of numbers.entries()) {
    for (const device of equipment) if (overlap(n.badge, device.bounds)) collisions.push([n.id,device.id]);
    for (const other of numbers.slice(i+1)) if (overlap(n.badge,other.badge)) collisions.push([n.id,other.id]);
  }
  return {equipment, numbers, collisions};
}

async function crowdedPlan({viewer, raw, shot, evidence}) {
  await viewer.choose('room', raw.activeRoomId);
  const svg = viewer.plan(raw.activeRoomId).locator('svg').first();
  await svg.locator('[data-plan-number-marker]').first().waitFor();
  evidence.plan = await svg.evaluate(inspectPlan,raw.layout);
  await shot('plan');
  assert.equal(raw.layout.room.outline.length, 6);
  assert.equal(evidence.plan.numbers.length, 24);
  assert.ok(evidence.plan.numbers.every(n=>n.size >= 11.95));
  assert.ok(evidence.plan.equipment.some(e=>e.id==='ic:red'));
  assert.equal(new Set(evidence.plan.numbers.map(n=>n.number)).size, 24);
  for (const n of evidence.plan.numbers) {
    assert.ok(n.mountError<1,'實際燈位應留在專案的安裝座標 '+n.id);
    if (n.distance>1) assert.ok(n.leader && n.leader.from<1 && n.leader.to<1,
      '避讓設備的燈號應有引線指回實際安裝點 '+n.id);
  }
  assert.deepEqual(evidence.plan.collisions, [], '施工燈號不得疊到設備字、端子或其他燈號');
}

function measureTargets(nodes) {
  const rect = el => {
    const b = el.getBoundingClientRect();
    return {x:b.x, y:b.y, w:b.width, h:b.height};
  };
  return nodes.map(n => ({id:n.dataset.pickLamp || n.closest('[data-c-lamp]')?.dataset.cLamp, ...rect(n)}));
}

async function touchSelection({page, viewer, raw, act, mobile, shot, evidence}) {
  await viewer.choose('room', raw.activeRoomId);
  const plan = viewer.plan(raw.activeRoomId);
  if(mobile){
    // At full-room scale the printed numbers are less than a finger apart.
    // Tap an actual glyph (not its former transparent rectangle).
    const number=plan.locator('[data-c-lamp="g2"] [data-lamp-number]');
    const neighbour=plan.locator('[data-c-lamp="g3"] [data-lamp-number]');
    await number.scrollIntoViewIfNeeded();
    const a=await number.boundingBox(),b=await neighbour.boundingBox();
    const x=a.x+a.width/2,y=a.y+a.height/2;
    assert.ok(Math.hypot(x-b.x-b.width/2,y-b.y-b.height/2)<44);
    await page.evaluate(()=>{
      window.planNumberClick=null;
      document.addEventListener('click',e=>{
        const id=e.target.closest('[data-c-lamp]')?.dataset.cLamp;
        requestAnimationFrame(()=>{window.planNumberClick={id,trusted:e.isTrusted};});
      },{once:true,capture:true});
    });
    await page.touchscreen.tap(x,y);
    await page.waitForFunction(()=>window.planNumberClick!==null);
    evidence.smallNumber=await page.evaluate(()=>window.planNumberClick);
    assert.deepEqual(evidence.smallNumber,{id:'g2',trusted:true});
    evidence.smallNumber.openCard=await viewer.root.locator('[data-lamp-card]').isVisible();
    await shot('printed-number');
    assert.equal(evidence.smallNumber.openCard,false,'圖上不足 44px 的密集燈號不能直接啟動燈卡');
  }
  const picker = plan.locator('[data-plan-picker]');
  const openPicker = async () => {
    if (await picker.count() && !(await picker.evaluate(el=>el.open))) await act(picker.locator('summary'));
  };
  await openPicker();
  const list = picker.locator('[data-pick-lamp]:visible');
  const listed = await list.count() > 0;
  const controls = listed ? list : plan.locator('[data-plan-lamp-hit]:visible');
  const targets = await controls.evaluateAll(measureTargets);
  evidence.targets = targets;
  await shot('targets');
  assert.equal(targets.length,24);
  assertTargets(targets);
  async function mapTargets(){
    const hits=await plan.locator('[data-plan-lamp-hit]:visible').evaluateAll(measureTargets);
    assertTargets(hits);
    return hits;
  }
  evidence.fullMap=await mapTargets();
  for (const [i,corner] of [[0,4],[11,40],[23,4]]) {
    await openPicker();
    const target = controls.nth(i);
    await target.scrollIntoViewIfNeeded();
    const b = await target.boundingBox();
    const x=b.x+corner, y=b.y+4;
    if (mobile) await page.touchscreen.tap(x,y); else await page.mouse.click(x,y);
    const card = viewer.root.locator('[data-lamp-card]');
    await card.waitFor();
    assert.equal(Number(await card.getAttribute('data-lamp-number')),raw.layout.lamps.find(l=>l.id===targets[i].id).number);
    if(i===23) await shot('selected');
    await act(card.locator('.close'));
    await card.waitFor({state:'hidden'});
  }
  if (listed) await act(picker.locator('summary'));
  const zoom=viewer.root.locator('[data-c-zoom=in]');
  await act(zoom);await act(zoom);
  evidence.zoomMap=await mapTargets();
  assert.ok(evidence.zoomMap.length>0,'200% 時應可直接點選已分開的圖上燈號');
  await shot('zoom');
  const id=evidence.zoomMap[0].id;
  const number=plan.locator('[data-c-lamp="'+id+'"] [data-lamp-number]');
  await act(number);
  const opened=viewer.root.locator('[data-lamp-card]');
  await opened.waitFor();
  evidence.zoomOpened=Number(await opened.getAttribute('data-lamp-number'));
  assert.equal(evidence.zoomOpened,raw.layout.lamps.find(l=>l.id===id).number);
  await shot('zoom-selected');
}

function assertTargets(targets) {
  const wrong=[];
  for (const [i,t] of targets.entries()) {
    if (t.w < 43.99 || t.h < 43.99) wrong.push([t.id,'size',t.w,t.h]);
    for (const n of targets.slice(i+1)) {
      const dx = Math.min(t.x+t.w, n.x+n.w)-Math.max(t.x,n.x);
      const dy = Math.min(t.y+t.h, n.y+n.h)-Math.max(t.y,n.y);
      if (dx>.1 && dy>.1) wrong.push([t.id,n.id,dx,dy]);
    }
  }
  assert.deepEqual(wrong,[],'觸控區至少 44×44 且不得互相重疊');

}

async function shortWarning({viewer,raw,shot,evidence,act}) {
  const home = viewer.home.locator('[data-c-room="'+raw.activeRoomId+'"]');
  evidence.home = await home.innerText();
  const otherId=raw.rooms.find(room=>room.id!==raw.activeRoomId).id;
  evidence.other=await viewer.home.locator('[data-c-room="'+otherId+'"]').innerText();
  await shot('home');
  await viewer.choose('room',raw.activeRoomId);
  await viewer.tab('wires');
  const row = viewer.root.locator('[data-wire-row="w99"]:visible');
  await row.scrollIntoViewIfNeeded();
  await shot('wire');
  evidence.wire = await row.evaluate(el => {
    const note = el.querySelector('.wnote');
    const style = note && getComputedStyle(note);
    return {text:el.innerText, color:style?.color, size:parseFloat(style?.fontSize), weight:parseInt(style?.fontWeight,10)};
  });
  const warned = await viewer.root.locator('[data-wire-row]:visible').evaluateAll(rows =>
    rows.filter(r=>/短路/.test(r.textContent)).map(r=>r.dataset.wireRow));
  await act(row);
  assert.equal(await viewer.root.locator('[data-vp]:visible [data-c-wire][opacity="1"]').getAttribute('data-c-wire'),'w99');
  assert.match(evidence.home, /短路/);
  assert.doesNotMatch(evidence.other, /短路/);
  assert.match(evidence.wire.text,/短路/);
  assert.doesNotMatch(evidence.wire.text,/線色待查/);
  assert.deepEqual(warned,['w99']);
  const rgb=evidence.wire.color.match(/\d+/g).map(Number);
  assert.ok(rgb[0] > rgb[1]+45 && rgb[0] > rgb[2]+30 && evidence.wire.size>=14 && evidence.wire.weight>=600,
    '短路提示應使用至少 14px 的粗體紅字 '+JSON.stringify(evidence.wire));
}

async function run(file,out,only) {
  const models = loadProjectModels(file);
  if (out) await mkdir(out,{recursive:true});
  const browser = await chromium.launch(), results = {passed:0,failed:0};
  try {
    for (const [id,test] of [['X5',crowdedPlan],['X9',touchSelection],['X10',shortWarning]]) {
      if (only && id !== only) continue;
      const raw = projectFor(models,id);
      for (const mobile of [true,false]) {
        const mode=mobile?'mobile':'desktop', name=mode+'-'+id, evidence={};
        const context=await browser.newContext(contextOptions(mobile));
        try {
          await seedExisting(context,raw);
          const page=await context.newPage(), act=el=>mobile?el.tap():el.click();
          const errors=[];
          page.on('pageerror',e=>errors.push(e.message));
          const url=pathToFileURL(resolve(file));
          url.searchParams.set('view','layout');
          await page.goto(url.href,{waitUntil:'domcontentloaded'});
          const frame=page.frameLocator('#layout-frame');
          await act(frame.locator('[data-open-construction]:visible'));
          const viewer=constructionPage(page,act);
          const shot=part=>out && page.screenshot({path:join(out,name+'-'+part+'.png'), scale:'css', animations:'disabled'});
          await test({page,act,raw,viewer,mobile,shot,evidence});
          assert.deepEqual(errors,[]);
          console.log('PASS 8.20-'+id,mode,'施工圖'); results.passed++;
        } catch (error) {
          console.log('FAIL 8.20-'+id,mode,error.message); results.failed++;
        } finally {
          if (out) await writeFile(join(out,name+'.json'),JSON.stringify(evidence,null,2));
          await context.close();
        }
      }
    }
  } finally { await browser.close(); }
  return results;
}
module.exports={run};
if (require.main === module) run(...process.argv.slice(2)).then(({passed,failed})=>{
  console.log(passed+' 項通過，'+failed+' 項未通過');
  process.exitCode=failed?1:0;
}).catch(error=>{console.error(error);process.exitCode=1;});
