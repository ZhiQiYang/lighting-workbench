const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {loadProjectModels} = require('./review-model');
const {contextOptions} = require('./verify-header');
const {scrollToLastLamp} = require('./verify-review-wiring-drawer');

const released = path.resolve(__dirname, '../app/lighting-layout-v4.29-construction.html');
const outputs = ['yellow','blue','yellow','white','blue','yellow'];
const names = {yellow:'黃',blue:'藍',white:'白'};
const hash = value => createHash('sha256').update(value).digest('hex');

function wiredFixture() {
  // Both releases load the same v6 save. Generate it using the original model.
  const {LayoutModel:L, LightingProject:P} = loadProjectModels(released);
  let room = L.setLampCount(L.defaultState(),6);
  function connect(a,b) { room=L.connect(room,a,b); }
  connect('box:control','ic:red');
  connect('box:neutral','ic:neutral');
  connect('box:neutral','ic:common');
  outputs.forEach((source,i)=>{
    connect(i===2?'lamp:g1:a':'ic:'+source,'lamp:g'+(i+1)+':a');
    connect('box:neutral','lamp:g'+(i+1)+':b');
  });
  const p=P.assignRoomBranch(P.fromLayout(room),'r1','d2');
  p.id='wired-declutter-review-c';p.updatedAt=1770000000000;
  assert.equal(p.schemaVersion,6);
  assert.equal(p.layout.wires.length,15);
  return structuredClone(p);
}

function topology(project) {
  return {
    profile:project.layout.profileId,
    lamps:project.layout.lamps.map(l=>[l.id,l.name,l.quantity]),
    wires:project.layout.wires.map(w=>[w.id,w.from,w.to,w.bends]),
  };
}

// This runs inside the real simulator frame. Count painted conductor cores once,
// excluding their separate outlines, glow, current animation, masks and hit paths.
function drawingMetrics() {
  const board=document.getElementById('board'), all=selector=>[...board.querySelectorAll(selector)];
  const painted=el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
    el.getBoundingClientRect().width+el.getBoundingClientRect().height>0;
  const cards=all('.lamp-assembly').filter(painted).map(card=>{
    const text=selector=>[...card.querySelectorAll(selector)].filter(painted).map(el=>el.textContent.trim()).join(' ');
    const labels={},rect=card.querySelector('.lamp-card').getBoundingClientRect();
    for(const side of ['a','b']) labels[side]=text('[data-terminal="'+side+'"] .pin-name');
    return {id:card.dataset.lamp,name:text('.lamp-name'),labels,cx:Math.round((rect.x+rect.width/2)/board.getScreenCTM().a)};
  });
  // Keep all readable labels in the scrollable diagram, and report what fits
  // in its initial viewport separately. Scrolling must never reduce the total.
  const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
  for(let el=board.parentElement;el;el=el.parentElement) {
    const css=getComputedStyle(el),rect=el.getBoundingClientRect();
    if(css.overflowX!=='visible'){viewport.left=Math.max(viewport.left,rect.left);viewport.right=Math.min(viewport.right,rect.right);}
    if(css.overflowY!=='visible'){viewport.top=Math.max(viewport.top,rect.top);viewport.bottom=Math.min(viewport.bottom,rect.bottom);}
  }
  const allText=all('text').filter(painted);
  const firstScreenLabels=allText.filter(el=>{
    const r=el.getBoundingClientRect();
    return r.left>=viewport.left-.5 && r.right<=viewport.right+.5 && r.top>=viewport.top-.5 && r.bottom<=viewport.bottom+.5;
  }).map(el=>el.textContent.trim()).filter(Boolean);
  const svgLabels=allText.map(el=>el.textContent.trim()).filter(Boolean);
  const groups=svgLabels.filter(t=>/線組/.test(t));
  const wires=all('.network-core-layer path.wire-core,.network-rail-core-layer path.power-rail').filter(p=>painted(p)&&p.getTotalLength()>0);
  const arcs=[],horizontal=[],strokes=new Set();
  for(const wire of wires) {
    const group=wire.closest('[data-net]'), net=group.dataset.net;
    const d=wire.getAttribute('d');
    for(const arc of d.matchAll(/[aA]\s*(\d+(?:\.\d+)?)[, ]+(\d+(?:\.\d+)?)[ ,]+[\d.]+[, ]+[01][, ]+[01][, ]+(-?[\d.]+)[, ]+(-?[\d.]+)/g)){
      arcs.push({net,r:Number(arc[1]),end:[Number(arc[3]),Number(arc[4])]});
    }
    strokes.add(getComputedStyle(wire).stroke);
    const direct=group.dataset.directConductor;
    if(!['white','blue','yellow'].includes(net) && !direct) continue;
    // Merge the H commands on either side of a crossover into the same span.
    // Both renderers write M, H, V, L and A commands. Only a genuine
    // vertical change, new subpath, or change in horizontal direction ends a run.
    let x=0,y=0,start=0,direction=0;
    function endRun() {
      if(direction) horizontal.push({net,direct:direct||null,length:Math.round(Math.abs(x-start)*10)/10});
      direction=0;
    }
    function onward(nextX,nextY) {
      if(nextY!==y)endRun();
      else if(nextX!==x) {
        const sign=Math.sign(nextX-x);
        if(direction!==sign){endRun();direction=sign;start=x;}
      }
      x=nextX;y=nextY;
    }
    for(const command of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
      const op=command[1].toUpperCase(), relative=op!==command[1];
      const values=command[2].match(/-?(?:\d*\.\d+|\d+)/g)?.map(Number)||[];
      const size={M:2,L:2,H:1,V:1,A:7}[op];
      if(!size || !values.length || values.length%size) throw Error('無法量測 SVG 路徑 '+command[0]);
      for(let i=0;i<values.length;i+=size) {
        const ox=relative?x:0,oy=relative?y:0;
        if(op==='M'&&!i){endRun();x=ox+values[i];y=oy+values[i+1];}
        else if(op==='H')onward(ox+values[i],y);
        else if(op==='V')onward(x,oy+values[i]);
        else if(op==='A')onward(ox+values[i+5],oy+values[i+6]);
        else onward(ox+values[i],oy+values[i+1]);
      }
    }
    endRun();
  }
  horizontal.sort((a,b)=>b.length-a.length);
  const groupsById=all('.network-core-layer [data-direct-conductor]').filter(painted).map(n=>n.dataset.directConductor);
  const directWires=all('.network-core-layer [data-direct-conductor] .wire-core').filter(painted).map(el=>({
    id:el.closest('[data-direct-conductor]').dataset.directConductor, stroke:getComputedStyle(el).stroke,
    title:board.querySelector('.direct-wire-hit[data-wire-id="'+el.closest('[data-direct-conductor]').dataset.directConductor+'"]')?.getAttribute('aria-label')
  }));
  const xs=[...new Set(cards.map(c=>c.cx))].sort((a,b)=>a-b), pitch=xs.length===3?(xs.at(-1)-xs[0])/2:null;
  const feeds=horizontal.filter(w=>!w.direct);
  const longFeeds=pitch ? feeds.filter(w=>w.length>=pitch-1):[];
  const fullFeeds=pitch ? feeds.filter(w=>w.length>=2*pitch-1):[];
  const refs=all('[data-jumper-note]').filter(painted).map(n=>n.textContent.trim());
  return {organized:document.querySelector('#tidy-circuit').getAttribute('aria-pressed')==='true',
    cards,labels:svgLabels,firstScreenLabels,groups,arcs,horizontal,columnPitch:pitch,longFeeds,fullFeeds,maxFeed:Math.max(...feeds.map(w=>w.length)),directWires,strokes:[...strokes].sort(),direct:groupsById,jumperNotes:refs,
    boardWidth:board.viewBox.baseVal.width,scale:board.getScreenCTM().a,neutral:all('[data-neutral-outline]').filter(painted).length,
    minPinFont:Math.min(...all('.pin-name').filter(painted).map(el=>parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().a))};
}

async function capture(browser,file,project,inspect,out,version) {
  const states={};
  for(const mobile of [true,false]) {
    const context=await browser.newContext(contextOptions(mobile));
    try {
      await context.addInitScript(raw=>{
        if(window===parent && location.protocol==='file:')
          localStorage.setItem('ws5003-lighting-project-v6',JSON.stringify(raw));
      },project);
      const page=await context.newPage(),url=pathToFileURL(path.resolve(file));
      url.searchParams.set('view','simulator');
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      const frame=page.frameLocator('#simulator-frame');
      await frame.locator('#board [data-lamp="g6"] [data-terminal="b"]').first().waitFor({state:'attached'});
      const actual=page.frame({name:'simulator-frame'});
      const toggle=frame.locator('#tidy-circuit');
      const device=mobile?'mobile':'desktop';
      for(const organized of mobile?[true]:[false,true]) {
        if((await toggle.getAttribute('aria-pressed')==='true')!==organized) await toggle.click();
        await actual.waitForFunction(value=>(document.querySelector('#tidy-circuit').getAttribute('aria-pressed')==='true')===value,organized);
        await actual.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));});
        const id=device+'-'+(organized?'organized':'normal');
        const stored=topology(await page.evaluate(()=>LightingProjectHost.get()));
        assert.deepEqual(stored,topology(project),version+' '+id+' 應保留同一份六燈與真接線');
        const [ui,image]=await Promise.all([actual.evaluate(inspect),actual.evaluate(drawingMetrics)]);
        states[id]={ui,image};
        if(out)await page.screenshot({path:path.join(out,version+'-'+id+'.png'),animations:'disabled'});
        if(mobile) {
          const tail=await scrollToLastLamp(page,frame);
          states[id].lastLamp=await tail.getAttribute('data-edit-lamp');
          states[id].scrollTop=await frame.locator('.phone-circuit-scroll').evaluate(el=>el.scrollTop);
          assert.deepEqual(topology(await page.evaluate(()=>LightingProjectHost.get())),stored,'真實觸控滑到末燈不能改變拓撲');
          if(out)await page.screenshot({path:path.join(out,version+'-'+id+'-tail.png'),animations:'disabled'});
        }
      }
    } finally {await context.close();}
  }
  return states;
}

async function verifyWired(browser,file,inspect,palette,check,out) {
  const project=wiredFixture(), baseline=await capture(browser,released,project,inspect,out,'v4.29');
  const current=await capture(browser,file,project,inspect,out,'current');
  if(out)fs.writeFileSync(path.join(out,'metrics.json'),JSON.stringify({
    baselineSHA256:hash(fs.readFileSync(released)),currentSHA256:hash(fs.readFileSync(file)),
    fixtureSHA256:hash(JSON.stringify(project)),topology:topology(project),
    reference:{'mobile-organized':'手機08 審查C系列接法','desktop-normal':'桌面08 審查C系列接法','desktop-organized':'桌面01 整線（同審查C資料）'},
    baseline,current},null,2));
  for(const key of Object.keys(current)) await check('D5-'+key,'同案六燈與跨燈實接線的文字、色票與實際走線',()=>{
    const {ui,image}=current[key],old=baseline[key],tidy=key.endsWith('organized');
    assert.equal(image.cards.length,6);
    for(const [i,source] of outputs.entries()){
      const card=image.cards.find(c=>c.id==='g'+(i+1));
      assert.ok(card && card.name.trim());
      // On the ordinary diagram lamp 3 is connected to lamp 1, not directly
      // to the controller. Its yellow physical conductor is checked below.
      const a=!tidy&&i===2 ? 'A跳' : 'A'+names[source];
      assert.equal(card.labels.a.replace(/\s/g,''),a,card.id);
      assert.equal(card.labels.b.replace(/\s/g,''),'BN',card.id);
    }
    assert.ok(image.minPinFont>=12-.1,'端名實際字級 '+image.minPinFont);
    const comLabel=key.startsWith('mobile')?'IC 黑線（COM）':'COM';
    assert.ok(image.neutral>0 && image.labels.includes(comLabel) && image.labels.includes('同一 COM'));
    assert.ok(image.firstScreenLabels.includes(comLabel) && image.firstScreenLabels.includes('同一 COM'),
      '初始可視圖面應標明兩個舊接線落點共用同一條 IC 黑線');
    assert.ok(ui.labels.length>0 && ui.colors.length>0 && image.horizontal.length>0);
    // The current desktop count control adds the mandatory group-count suffix
    // beside its number. Count the actual text first, then compare equal roles.
    const permanent=ui.labels.filter(t=>t!=='組');
    assert.ok(permanent.length<=old.ui.labels.length,
      '有線專案的常駐說明 '+old.ui.labels.join('／')+' → '+ui.labels.join('／'));
    assert.ok(ui.standardColors.every(c=>palette.has(c)),'介面色票 '+ui.standardColors.filter(c=>!palette.has(c)).join('、'));
    const obsolete=labels=>labels.filter(t=>/^(?:W|B|Y)(?:$|\s+[白藍黃]$)/.test(t));
    assert.ok(obsolete(old.image.labels).length>0,'舊案應重現重複的英文線色標記');
    assert.deepEqual(obsolete(image.labels),[],'移除和 B 端歧義的線色字母，中文端名仍要可讀');
    assert.ok(!image.strokes.includes('rgb(52, 211, 153)'),'D25 的中性線不可用綠色');
    assert.ok(!ui.labels.some(t=>t.includes('手機使用整線檢視')),'捲動應提示實際剩餘燈具');
    if(tidy) assert.equal(image.arcs.length,0,'並排的垂直主幹與本組分支無須越線');
    else {
      assert.ok(image.arcs.length<=2 && image.arcs.length<old.image.arcs.length,'實體導線拱橋 '+old.image.arcs.length+' → '+image.arcs.length);
      assert.equal(image.fullFeeds.length,0,'IC 的彩色分支不可橫貫全三欄；實際跨燈跳線另計');
      assert.ok(image.columnPitch>0 && image.longFeeds.length<old.image.longFeeds.length,
        '與兩欄燈中心間距一樣長的 IC 分支 '+old.image.longFeeds.length+' → '+image.longFeeds.length);
    }
    if(tidy) {
      for(const [color,quantity] of [['白',1],['藍',2],['黃',3]]) assert.ok(image.groups.some(t=>t.includes(color+'線組') && t.includes(String(quantity))),color+'線組盞數');
      assert.ok(image.jumperNotes.some(t=>/A.*燈具 1.*跳接/.test(t)),'整線必須顯示確切的跨燈接腳');
      if(key.startsWith('mobile')) assert.ok(current[key].scrollTop>0 && current[key].lastLamp,'手機可真實滑到末燈');
      else assert.ok(image.maxFeed<old.image.maxFeed,'分組後輸出支線最長 '+old.image.maxFeed+' → '+image.maxFeed);
    }else {
      const jump=image.directWires.find(w=>w.id==='w8');
      assert.ok(jump,'實繪燈1 A ↔ 燈3 A');
      assert.match(jump.title,/燈具 1 A 端.*燈具 3 A 端/);
      assert.equal(jump.stroke,'rgb(250, 204, 21)','跳線和供電的 IC 黃輸出相同');
    }
    console.log('  '+key+' HTML常駐文字 '+old.ui.labels.length+'→'+ui.labels.length+'、色票 '+old.ui.colors.length+'→'+ui.colors.length+'、SVG文字 '+old.image.labels.length+'→'+image.labels.length+'、拱橋 '+old.image.arcs.length+'→'+image.arcs.length);
  });
}
module.exports={verifyWired};
