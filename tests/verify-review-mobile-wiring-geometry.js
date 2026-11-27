const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {mkdirSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {reportChecks}=require('./suite-result');
const {seedExisting}=require('./verify-review-room-journey');
const {loadProjectModels}=require('./review-model');
const {scrollToLastLamp}=require('./verify-review-wiring-drawer');

function fixture({LayoutModel:L,LightingProject:P},count) {
  let l=L.setLampCount(L.defaultState(),count);
  l.wires=[];l.box.hasLive=true;
  const join=(a,b)=>{l=L.connect(l,a,b);};
  join('box:control','ic:red');join('box:neutral','ic:neutral');
  if(count===24){
    for(const [i,number] of [[1,8123456789012300],[4,8123456789012301]]) {
      l.lamps[i].number=number;l.lamps[i].name='主燈';
    }
    l=L.addJunction(l,{x:1,y:1},'接線點甲');
    l=L.addJunction(l,{x:2,y:1},'接線點乙');
    join('ic:blue','junction:j1');join('junction:j1','junction:j2');
  }
  l.lamps.forEach(({id},i)=>{
    const source=['white','blue','yellow'][i%3];
    const a=count===24 && i===4?'lamp:g2:a':count===24 && source==='blue'?'junction:j2':'ic:'+source;
    join(a,'lamp:'+id+':a');join('box:neutral','lamp:'+id+':b');
  });
  let p=P.fromLayout(l);p=P.assignRoomBranch(p,p.activeRoomId,'d2');return P.toStoredProject(p);
}
function measure(svg){
  const rect=e=>e.getBoundingClientRect(),all=s=>[...svg.querySelectorAll(s)];
  const c=r=>({x:r.x+r.width/2,y:r.y+r.height/2});
  const text=all('text').filter(n=>rect(n).height && getComputedStyle(n).visibility!=='hidden');
  const conflicts=[];
  for(let i=0;i<text.length;i++)for(let j=i+1;j<text.length;j++){
    const a=rect(text[i]),b=rect(text[j]);
    if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)conflicts.push(text[i].textContent+' / '+text[j].textContent);
  }
  const cards=all('.lamp-assembly').map(g=>{
    const body=rect(g.querySelector('.lamp-card'));
    const pins=[...g.querySelectorAll('[data-terminal]')];
    return {id:g.dataset.lamp,name:[...g.querySelectorAll('.lamp-name')].map(n=>n.textContent).join(''),w:body.width,h:body.height,top:body.top,labels:pins.map(p=>p.querySelector('.pin-name')?.textContent),inside:pins.every(p=>{
      const r=rect(p.querySelector('.pin-name'));return r.left>=body.left-.5 && r.right<=body.right+.5 && r.top>=body.top && r.bottom<=body.bottom+.5;
    })};
  });
  const ports=all('.terminal, .port').map(port=>{const hit=port.querySelector('[data-port-hit],.hit-area,rect[fill=transparent]'),r=hit && rect(hit);return r?{...c(r),w:r.width,h:r.height}:null;});
  let minDistance=Infinity;
  for(let i=0;i<ports.length;i++)for(let j=i+1;j<ports.length;j++)if(ports[i]&&ports[j])minDistance=Math.min(minDistance,Math.hypot(ports[i].x-ports[j].x,ports[i].y-ports[j].y));
  const chip=rect(svg.querySelector('[data-equipment-art=controller]'));
  const scroller=svg.closest('.phone-circuit-scroll');
  return {scale:svg.getScreenCTM().a,overflow:scroller.scrollWidth-scroller.clientWidth,
    frame:{left:rect(svg).left,right:innerWidth-rect(svg).right,top:rect(svg).top-rect(scroller).top,bottom:parseFloat(getComputedStyle(svg).marginBottom),cssWidth:rect(svg).width,viewBox:svg.viewBox.baseVal.width,realWidth:svg.width.baseVal.value,chipLeft:chip.left},
    minFont:Math.min(...text.map(n=>parseFloat(getComputedStyle(n).fontSize)*n.getScreenCTM().a)),conflicts,cards,
    groupLabels:text.map(n=>n.textContent).filter(s=>s.includes('線組')),chip:{w:chip.width,h:chip.height},stage:text.some(n=>n.textContent==='第 1 段啟用'),
    portSizes:ports.every(p=>p&&p.w>=43.9&&p.h>=43.9),minDistance,
    unpaintedHits:all('circle[data-port-hit]').every(hit=>getComputedStyle(hit).stroke==='none'&&Number(getComputedStyle(hit).fillOpacity)===0),
    jumper:all('[data-jumper-note]').map(n=>n.textContent),ns:all('[data-n-badge]').length};
}
async function checkPhoneResize(page,frame,board,lastLamp){
  // A mobile browser bar can resize the scrollport without changing the wiring coordinates.
  const scroller=frame.locator('.phone-circuit-scroll');
  const original=await lastLamp.elementHandle();
  const lampId=await lastLamp.getAttribute('data-edit-lamp');
  const viewport=page.viewportSize();
  const heightBefore=await scroller.evaluate(el=>el.clientHeight);
  try {
    await page.setViewportSize({...viewport,height:viewport.height-45});
    await scroller.evaluate(()=>new Promise(done=>{
      // Let ResizeObserver deliver the resize and run the application's scheduled paint.
      requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    }));
    assert.equal(await scroller.evaluate(el=>el.clientHeight),heightBefore-45,'手機捲區應隨視窗縮高');
    assert.ok(await original.evaluate(el=>el.isConnected),'同寬縮高不應替換正在操作的燈卡');
    await lastLamp.tap({timeout:4000});
    const drawer=frame.locator('#lamp-inline-tools');
    await drawer.waitFor();
    assert.equal(await drawer.getAttribute('data-lamp-id'),lampId,'縮高後觸控應選到原本的燈');
    await frame.locator('#lamp-inline-dismiss').tap();
    await drawer.waitFor({state:'hidden'});
    const newWidth=414;
    await page.setViewportSize({...viewport,width:newWidth});
    await board.locator('[data-edit-lamp]').first().waitFor();
    await page.frame({name:'simulator-frame'}).waitForFunction(expected=>{
      const svg=document.getElementById('board');
      return svg.viewBox.baseVal.width===expected && Math.abs(svg.getBoundingClientRect().width-expected)<.6;
    },newWidth-16);
    assert.ok(Math.abs(await board.evaluate(el=>el.getScreenCTM().a)-1)<.01,'改寬後仍以一比一顯示');
  } finally {await original.dispose();}
}
async function checkInputWires(browser,file,{LayoutModel:L,LightingProject:P}){
  const scenarios=[
    {name:'空白房',key:'open',ports:[],red:'open',black:'open',common:'open'},
    {name:'單接 COM 舊落點',key:'common-only',ports:[['box:control','ic:red'],['box:neutral','ic:common']],red:'switchedLive',black:'open',common:'neutral'},
    {name:'紅接 N，黑接火線',key:'reversed',ports:[['box:neutral','ic:red'],['box:live','ic:neutral']],red:'neutral',black:'live',common:'open'},
    {name:'黑入回 N，COM 誤接火線',key:'com-live',ports:[['box:control','ic:red'],['box:neutral','ic:neutral'],['box:live','ic:common']],red:'switchedLive',black:'neutral',common:'live'},
    {name:'燈接到開關後的 L′',key:'switched',lampCount:1,ports:[['box:control','ic:red'],['box:neutral','ic:neutral'],['box:control','lamp:g1:a'],['box:neutral','lamp:g1:b']],red:'switchedLive',black:'neutral',common:'open'}
  ];
  for(const s of scenarios){
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    try {
      let l=L.setLampCount(L.defaultState(),s.lampCount||0);l.box.hasLive=true;l.wires=[];
      for(const [a,b] of s.ports)l=L.connect(l,a,b);
      await seedExisting(ctx,structuredClone(P.toStoredProject(P.fromLayout(l))));
      const p=await ctx.newPage();p.setDefaultTimeout(15000);
      await p.goto(pathToFileURL(file).href+'?view=simulator',{waitUntil:'domcontentloaded',timeout:45000});
      const chip=p.frameLocator('#simulator-frame').locator('#board #controller');await chip.waitFor();
      await chip.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));});
      if(process.argv[3]&&!process.argv[3].startsWith('--')){
        const dir=resolve(process.argv[3]);mkdirSync(dir,{recursive:true});
        await p.screenshot({path:resolve(dir,'mobile-input-'+s.key+'.png')});
      }
      const got=await chip.evaluate(el=>{
        const red=el.querySelector('[data-input="switchedLive"] .wire-core'),end=red.getPointAtLength(red.getTotalLength());
        const top=Number(el.querySelector('[data-equipment-art=controller]').getAttribute('y'));
        const raw=el.querySelector('[data-input=upstreamLive] .wire-core');
        const rawStart=raw.getPointAtLength(0),rawEnd=raw.getPointAtLength(raw.getTotalLength());
        const branch=el.ownerSVGElement.querySelector('.network-core-layer [data-net=switchedLive] .wire-core');
        let touchesUnswitched=0;
        if(branch) for(let i=0;i<=branch.getTotalLength();i++){
          const p=branch.getPointAtLength(i);
          if(p.x>rawStart.x+1&&p.x<rawEnd.x-1&&Math.abs(p.y-rawStart.y)<1)touchesUnswitched++;
        }
        return {gap:top-end.y,externalSwitched:!!branch,touchesUnswitched,red:el.querySelector('[data-controller-red-terminal]')?.dataset.destination,
          black:el.querySelector('[data-wire-role="ic-black"]')?.dataset.destination,
          common:el.querySelector('[data-wire-role="ic-common"]')?.dataset.destination,
          n:[...el.querySelectorAll('[data-part="neutral-input"]')].map(line=>line.getAttribute('data-input-port')).sort()};
      });
      assert.equal(got.red,s.red,s.name+' 的紅色輸入');
      // Both legacy IDs refer to the one COM lead. Preserve every external landing and show one open pin in an empty room.
      assert.equal(got.black,s.black==='open'&&s.common!=='open'?undefined:s.black,s.name+' 的 ic:neutral 實際外接線');
      assert.equal(got.common,s.common==='open'?undefined:s.common,s.name+' 的 ic:common 實際外接線');
      assert.deepEqual(got.n,['black','common'].filter(k=>s[k]==='neutral').map(k=>k==='black'?'ic:neutral':'ic:common').sort(),s.name+' 的 N 雙線只能接到真的回 N 的端子');
      assert.ok(s.red==='switchedLive'?Math.abs(got.gap)<.5:got.gap>=12,s.name+' 的 L′ 導線終點距 IC '+got.gap);
      if(s.lampCount){
        assert.ok(got.externalSwitched,'燈的實際 L′ 分接線應存在');
        assert.equal(got.touchesUnswitched,0,'L′ 分接線不可與開關前的 L 導線重合');
      }
    } finally {await ctx.close();}
  }
}
(async()=>{
  const browser=await chromium.launch(),results=[];
  try {
    const file=resolve(process.argv[2]),models=loadProjectModels(file);
    for(const count of (process.argv.includes('--inputs-only')?[]:[6,12,24])){
      const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
      try{
        await seedExisting(ctx,structuredClone(fixture(models,count)));
        const page=await ctx.newPage();page.setDefaultTimeout(15000);
        page.on('pageerror',error=>console.error('接線圖啟動錯誤',error.stack));
        await page.goto(pathToFileURL(file).href+'?view=simulator',{waitUntil:'domcontentloaded',timeout:45000});
        const frame=page.frameLocator('#simulator-frame'),board=frame.locator('#board');
        try {
          await board.locator('.lamp-assembly[data-lamp="g'+count+'"]').waitFor();
        } catch(error) {
          const message=await page.frameLocator('#simulator-frame').locator('body').innerText();
          throw Error(error.message+'\n'+message.slice(0,700));
        }
        await board.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
        const m=await board.evaluate(measure);
        const directory=process.argv[3]&&!process.argv[3].startsWith('--')?resolve(process.argv[3]):null;
        if(directory){
          mkdirSync(directory,{recursive:true});
          await page.screenshot({path:resolve(directory,'mobile-'+count+'-first.png')});
        }
        const lastLamp=await scrollToLastLamp(page,frame);
        if(directory)await page.screenshot({path:resolve(directory,'mobile-'+count+'-last.png')});
        const targetFrame={left:8,right:8,top:8,bottom:8,cssWidth:374,viewBox:374,realWidth:374,chipLeft:48};
        assert.ok(Object.entries(targetFrame).every(([key,n])=>Math.abs(m.frame[key]-n)<.6),'390px 圖面應寬374，四邊留8：'+JSON.stringify(m.frame));
        assert.equal(m.cards.length,count);
        assert.ok(Math.abs(m.chip.w-260)<1 && Math.abs(m.chip.h-132)<1,'IC 260×132，實際 '+JSON.stringify(m.chip));
        assert.ok(Math.abs(m.scale-1)<.01 && m.overflow<=1,'手機 1:1 且只上下捲 '+JSON.stringify([m.scale,m.overflow]));
        assert.ok(m.stage,'IC 段位膠囊');
        assert.deepEqual(m.groupLabels.map(s=>s.replace(/\s/g,'')),['白','藍','黃'].map(c=>c+'線組・'+count/3+'盞'));
        assert.ok(m.portSizes && m.minDistance>=43.9,'真端子需 44×44，中心不可擠在一起 '+m.minDistance);
        assert.ok(m.unpaintedHits,'瀏覽圖面時，透明觸控圈不可畫出跨過燈泡與文字的外框');
        for(const card of m.cards){
          assert.ok(Math.abs(card.w-120)<1 && card.h>=51.9,'燈卡120×52 '+JSON.stringify(card));
          assert.ok(card.inside && /^A (白|藍|黃)$/.test(card.labels[0]) && card.labels[1]==='B N','卡內應列真實 A/B 接法 '+JSON.stringify(card));
        }
        assert.ok(m.minFont>=11.98 && m.ns>=3,'字級/N 圓標');
        assert.deepEqual(m.conflicts,[],'任何兩段 SVG 文字均應可分辨');
        if(count===24){
          for(const [id,number] of [['g2',8123456789012300],['g5',8123456789012301]]){
            const card=m.cards.find(c=>c.id===id);
            assert.ok(card.name.replace(/\s/g,'').includes(number+'號主燈'),'同名燈的永久號應完整讀取 '+card.name);
          }
          assert.match(m.jumper.join(''),/8123456789012300 號 主燈 跳接/,'實體跳線的來源燈名和號碼皆完整');
        }
        if(count===6)await checkPhoneResize(page,frame,board,lastLamp);
        results.push(true);console.log('PASS 8.12g',count+'盞手機整線真端子、接線、群組與 1:1 字框'+(count===6?'，同寬縮高可觸控、改寬重排':''));
      }catch(e){results.push(false);console.error('FAIL 8.12g',count+'盞',e.message);}
      finally{await ctx.close();}
    }
    try{await checkInputWires(browser,file,models);results.push(true);console.log('PASS 8.12g IC 紅、黑入和 COM 的實際去向，含空房、斷線、反接');}
    catch(e){results.push(false);console.error('FAIL 8.12g IC 輸入',e.message);}
  }finally{await browser.close();}
  process.exitCode=reportChecks(results);
})().catch(e=>{console.error(e);process.exitCode=1;});
