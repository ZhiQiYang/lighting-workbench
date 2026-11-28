const assert = require('node:assert/strict');
const {mkdirSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const vm = require('node:vm');
const {chromium} = require('playwright');
const {embeddedModule} = require('./review-model');
const {loadSheets} = require('./verify-review-construction-plan');
const {constructionPage} = require('./construction-page');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {navigate, overview} = require('./verify-review-unassigned');

const badWire='w99';
const commonKey=pin=>pin==='ic:neutral' || pin==='ic:common';
const shortCause=/IC\s*輸出與\s*N\s*短路/;
const commonMissing=/(?:IC\s*黑線\s*[（(]COM[）)]|COM)\s*(?:[·・：:、，]\s*)?(?:尚未|還沒|未)接|(?:尚未|還沒|未)接(?:通)?\s*(?:IC\s*黑線\s*[（(]COM[）)]|COM)/;
const copy=x=>JSON.parse(JSON.stringify(x));

function load(file) {
  const ctx=loadSheets(file), source=embeddedModule(readFileSync(file,'utf8'),'shared/construction-data.js');
  vm.runInContext(source,ctx,{filename:'shared/construction-data.js'});
  return ctx;
}

function fixture(P,kind) {
  const raw=copy(P.toStoredProject(P.createDemoProject()));
  if(['fault','cold','healthy'].includes(kind)){
    raw.nColor='black';
    // Distinguish the yellow channel from its field-specified black jacket.
    raw.layout.wires.find(w=>w.to==='lamp:g2:a').color='black';
    if(kind!=='healthy') {
      if(kind==='cold') raw.layout.stageIndex=2;
      raw.layout.wires.push({id:badWire,from:'lamp:g1:b',to:'lamp:g2:a',bends:[],color:null,routeOrigin:'manual'});
      raw.layout.nextWireId=100;
    }
  } else {
    const lead=raw.layout.wires.find(w=>commonKey(w.from)||commonKey(w.to));
    if(kind==='missing') raw.layout.wires=raw.layout.wires.filter(w=>w!==lead);
    else lead[commonKey(lead.from)?'from':'to']=kind;
  }
  return raw;
}

function data(ctx,kind) {
  const raw=fixture(ctx.LightingProject,kind), p=ctx.LightingProject.sanitize(raw);
  const room=ctx.constructionData(p,ctx.LightingConstructionSheets).rooms.find(r=>r.id===p.activeRoomId);
  return {raw,p,room};
}

function verifyRouteData(ctx) {
  const {room,raw}=data(ctx,'fault'), healthy=data(ctx,'healthy').room;
  const blamed=Array.from(room.routes).filter(w=>/短路/.test([w.note,w.fault].join(' ')));
  assert.deepEqual(blamed.map(w=>w.id),[badWire],'同一節點上各正常分支的線身都不可冒列為錯線');
  assert.match(blamed[0].note,/跳脫/);assert.doesNotMatch(blamed[0].note,/風險/);
  for(const original of healthy.routes){
    const w=room.routes.find(w=>w.id===original.id);
    assert.ok(w,'缺少實線 '+original.id);
    for(const key of ['from','to','role','insulationColor','label','group'])
      assert.equal(w[key],original[key],w.id+' '+key+' 應與加入錯線前一致');
  }
  assert.deepEqual(Array.from(room.routes,r=>r.id).sort(),raw.layout.wires.map(w=>w.id).sort());
}

function verifyPlanCommon(ctx,kind) {
  const {room,raw}=data(ctx,kind), missing=kind==='missing';
  const svg=ctx.LightingConstructionPlan(room);
  // Only rendered text is legible on both devices. SVG titles are hover metadata.
  const words=Array.from(svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g),m=>m[1].replace(/<[^>]+>/g,''));
  const count=commonWarnings(words.join(' '));
  assert.equal(count,missing?1:0,'實際安裝圖上的共用黑線缺接說明應恰有 '+(missing?1:0)+' 處。'+words.join(' '));
  assert.deepEqual(Array.from(room.routes,r=>r.id).sort(),raw.layout.wires.map(w=>w.id).sort(),'缺腳提示不可創造假實線');
}

function commonWarnings(text) {
  return Array.from(text.matchAll(new RegExp(commonMissing.source,'g'))).length;
}

function verifyFaultDetail(ctx) {
  const {p}=data(ctx,'fault'),result=ctx.LightingProject.evaluateLayout(p);
  assert.match(result.panelMessage,shortCause);
  const messages=Array.from(result.faults,f=>ctx.LayoutView.faultDetails(result,f)?.message);
  assert.ok(messages.some(s=>shortCause.test(s)),'布局故障提示未反映已鎖存的短路。'+messages.join('；'));
}

function modelResults(file) {
  const ctx=load(resolve(file));
  return [
    ['W4','唯一錯線、其餘導線的用途、外皮和端點',()=>verifyRouteData(ctx)],
    ...['missing','ic:neutral','ic:common'].map(kind=>['W6','施工平面圖 COM '+kind,()=>verifyPlanCommon(ctx,kind)]),
    ['W13','已跳脫時布局的故障說明與配電盤同義',()=>verifyFaultDetail(ctx)]
  ];
}

async function openViewer({page,act,raw}) {
  const frame=await navigate(page,'layout',act);
  await act(frame.locator('[data-open-construction]'));
  const sh=constructionPage(page,act);
  await sh.choose('room',raw.activeRoomId);
  return sh;
}

async function leaveRoomSheet(sh,act) {
  const back=sh.root.locator('button.back');
  await act(back);await sh.home.waitFor();
  await act(back);await sh.root.waitFor({state:'hidden'});
}

async function tableAndRepair({page,act,shot,raw}) {
  const sh=await openViewer({page,act,raw});
  await sh.tab('wires');
  const rows=sh.root.locator('[data-wire-row]:visible');
  const read=()=>rows.evaluateAll(nodes=>nodes.map(row=>({
    id:row.dataset.wireRow,n:Number(row.querySelector('.widx').textContent.match(/\d+/)[0]),
    text:row.innerText,role:row.querySelector('.stripe').dataset.role,
    color:getComputedStyle(row.querySelector('.stripe')).backgroundColor,
    label:row.querySelector('[data-c-color]').textContent
  })));
  const all=await read(), item=all.find(r=>r.id===badWire);
  const badRow=sh.root.locator('[data-wire-row="'+badWire+'"]:visible');
  await badRow.scrollIntoViewIfNeeded();await shot('W4-full-table');
  await act(badRow);
  const chip=sh.root.locator('.hl-chip:visible'),planLabel=await chip.innerText();
  await act(sh.root.locator('[data-vp]:visible [data-c-lamp="g2"]'));
  await act(sh.root.locator('[data-lamp-card] [data-only]'));
  const filtered=await read();
  await shot('W4-only-lamp-2');
  // Navigate through the two visible Back buttons until the workbench returns.
  await leaveRoomSheet(sh,act);
  const wire=await navigate(page,'simulator',act);
  await act(wire.locator('#wiring-issues'));
  const fix=wire.locator('#wiring-issue-list').getByRole('button',{name:/移除.*短路|短路.*移除/}).first();
  const repairLabel=await fix.innerText();
  await shot('W4-repair-number');
  await act(fix);
  const actual=await page.evaluate(()=>LightingProjectHost.get().layout.wires.map(w=>[w.id,w.from,w.to]));
  const expected=raw.layout.wires.filter(w=>w.id!==badWire).map(w=>[w.id,w.from,w.to]);
  assert.deepEqual(actual,expected,'修正應只拔除已在圖上核對的那條實體線');
  assert.ok(item?.n>0 && item.n!==99);
  assert.deepEqual(all.filter(r=>/短路/.test(r.text)).map(r=>r.id),[badWire]);
  assert.match(item.text,/跳脫/);
  for(const healthy of all.filter(r=>r.id!==badWire))assert.doesNotMatch(healthy.text,/線色待查|短路風險/);
  assert.ok(filtered.length>0 && filtered.length<all.length,'只看燈具 2 必須縮短表列');
  assert.equal(filtered.find(r=>r.id===badWire)?.n,item.n);
  assert.match(planLabel,new RegExp('第\\s*'+item.n+'\\s*條'));
  assert.match(repairLabel,new RegExp('第\\s*'+item.n+'\\s*條'));
  assert.doesNotMatch(repairLabel,/\bw99\b/);
  const jacket=all.find(r=>r.id===raw.layout.wires.find(w=>w.to==='lamp:g2:a').id);
  const yellow=all.find(r=>r.id===raw.layout.wires.find(w=>w.to==='lamp:g5:a').id);
  assert.equal(jacket.role,'yellow');assert.match(jacket.label,/黑線.*黃輸出/);
  assert.equal(yellow.role,'yellow');assert.notEqual(jacket.color,yellow.color,'相同通道的指定黑外皮與黃色原線應顯示各自色條');
}

async function commonView({page,act,raw,shot},kind) {
  const missing=kind==='missing', sh=await openViewer({page,act,raw});
  await sh.tab('plan');
  const svg=sh.root.locator('[data-vp]:visible svg').first();
  const labels=await svg.locator('text:visible').allTextContents();
  await shot('W6-'+kind.replace(':','-')+'-plan');
  await sh.tab('wires');
  // The table is the selected panel even when a wide screen also shows the plan.
  const group=sh.root.locator('[data-wire-row]:visible').first();
  const tableText=await group.evaluate(n=>n.parentElement.innerText);
  if(missing){
    const line=sh.root.getByText(commonMissing).filter({visible:true}).last();
    if(await line.count()) await line.scrollIntoViewIfNeeded();
  }
  await shot('W6-'+kind.replace(':','-')+'-table');
  const rows=await sh.root.locator('[data-wire-row]:visible').evaluateAll(nodes=>nodes.map(n=>n.dataset.wireRow));
  const views={};
  if(missing){
    await leaveRoomSheet(sh,act);
    for(const [view,selector] of [['layout','#wall-switch-hint'],['space','#space-switch-feedback']]){
      const other=await navigate(page,view,act);
      views[view]=await other.locator(selector).innerText();
      await shot('W6-'+view);
    }
  }
  assert.deepEqual(rows.sort(),raw.layout.wires.map(w=>w.id).sort(),'缺線提示應獨立於實線');
  const planCount=commonWarnings(labels.join(' '));
  assert.equal(planCount,missing?1:0,'平面圖所有可見標示只算一個 COM');
  if(missing){
    assert.match(tableText,/IC\s*黑線\s*[（(]COM[）)]/);
    assert.equal(commonWarnings(tableText),1,'接線表應只提示一次 '+tableText);
  } else assert.doesNotMatch(tableText,commonMissing);
  for(const [view,text] of Object.entries(views)){
    assert.match(text,/IC\s*黑線\s*[（(]COM[）)]/,view+' '+text);
    assert.match(text,/尚未|還沒|未接/,view+' '+text);
  }
}

async function wiringStatus(frame,act,shot,cold) {
  await act(frame.locator('#wiring-issues'));
  const item=frame.locator('#wiring-issue-list [data-short-issue]').first();
  const summary=await item.locator('p').innerText();
  const repair=await item.locator('[data-repair-issue]').innerText();
  assert.match(repair,/施工圖第\s*\d+\s*條/);
  await shot('W13-'+(cold?'cold':'tripped')+'-diagnosis');
  await act(item.getByRole('button',{name:'定位'}));
  const card=frame.locator('#lamp-inline-tools:visible');
  const reason=await card.locator('#lamp-drawer-reason').innerText();
  assert.match(reason,shortCause);
  assert.ok(reason.includes(summary),'燈具卡與同一錯線摘要應顯示相同電源狀態及端點');
  assert.match(summary,/→/);
  assert.equal(await card.locator('#lamp-repair-b').innerText(),repair);
  if(cold){assert.match(summary,/未形成短路電流/);assert.doesNotMatch(summary,/已跳脫|手動復歸/);}
  else assert.match(summary,/分路[^。]*已跳脫.*手動復歸/);
  await shot('W13-'+(cold?'cold':'tripped')+'-lamp');
  await act(card.locator('#lamp-inline-dismiss'));
}

async function fourViews({page,act,mobile,raw,shot}) {
  const messages={};
  for(const [view,selector] of [['layout','#fault-message'],['simulator','#circuit-rcd-readout'],['space','#space-switch-feedback'],['panel','[data-rcd-cause]:visible']]) {
    const frame=await navigate(page,view,act);
    if(view==='panel') {
      const branch=raw.rooms.find(r=>r.id===raw.activeRoomId).branchId;
      const overviewList=await overview(page,act);
      const button=overviewList.locator((mobile?'[data-mobile-device="':'[data-select-part="')+branch+'"]').first();
      if(!mobile || await button.getAttribute('aria-expanded')!=='true')await act(button);
    }
    const text=frame.locator(selector).first();await text.waitFor();
    messages[view]=await text.innerText();await shot('W13-'+view);
    if(view==='simulator') await wiringStatus(frame,act,shot,false);
  }
  for(const [view,text] of Object.entries(messages)) {
    assert.match(text,shortCause,view+' '+text);
    assert.match(text,/分路[^。]*跳脫|跳脫[^。]*分路/);
    assert.doesNotMatch(text,/經導線併接|短路風險/);
  }
}

async function run(file,output,only) {
  if(output)mkdirSync(output,{recursive:true});
  const totals={passed:0,failed:0};
  async function check(id,label,body){
    try{await body();totals.passed++;console.log('PASS 8.19-'+id+' '+label);}
    catch(e){totals.failed++;console.error('FAIL 8.19-'+id+' '+label,e.stack);}
  }
  for(const [id,label,body] of modelResults(file))if(!only || only===id)await check(id,label,body);
  const ctx=load(resolve(file)),browser=await chromium.launch();
  try{
    for(const mobile of [true,false]){
      const mode=mobile?'mobile':'desktop';
      for(const [id,kind,body] of [
        ['W4','fault',tableAndRepair],
        ...['missing','ic:common','ic:neutral'].map(alias=>['W6',alias,f=>commonView(f,alias)]),
        ['W13','fault',fourViews],
        ['W13','cold',async({page,act,shot})=>{
          const frame=await navigate(page,'simulator',act);
          assert.ok(!await frame.locator('#circuit-rcd-readout').isVisible());
          await wiringStatus(frame,act,shot,true);
        }]
      ]){
        if(only && only!==id)continue;
        await check(id,mode+' '+kind,async()=>{
          const raw=fixture(ctx.LightingProject,kind),context=await browser.newContext(contextOptions(mobile));
          try{
            await seedExisting(context,raw);
            const page=await context.newPage(),errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            const url=pathToFileURL(resolve(file));url.searchParams.set('view','layout');
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
            const act=n=>mobile?n.tap():n.click();
            const shot=name=>output && page.screenshot({path:join(output,mode+'-'+name+'.png'),animations:'disabled'});
            await body({page,act,mobile,raw,shot});
            assert.deepEqual(errors,[]);
          }finally{await context.close();}
        });
      }
    }
  }finally{await browser.close();}
  return totals;
}
module.exports={run,modelResults};
