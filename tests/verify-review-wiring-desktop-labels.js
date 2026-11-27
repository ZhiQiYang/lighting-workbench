const assert = require('node:assert/strict');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {loadProjectModels} = require('./review-model');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

function projectFor({LightingProject:P,LayoutModel:L},count,wrong) {
  let layout=L.setLampCount(L.defaultState(),count);
  layout.wires=[]; layout.box.hasLive=true;
  const join=(from,to)=>{layout=L.connect(layout,from,to);};
  join('box:control','ic:red');
  join('box:neutral','ic:neutral');
  join('box:neutral','ic:common');
  layout.lamps.forEach(({id},i)=>{
    const b=wrong && i===4 ? (wrong==='multiple'?'ic:yellow':'box:live') : 'box:neutral';
    const a=wrong==='multiple' && i===3 ? 'box:neutral' : 'ic:'+['white','blue','yellow'][i%3];
    join(a,'lamp:'+id+':a');
    join(b,'lamp:'+id+':b');
  });
  const project=P.fromLayout(layout);
  return structuredClone(P.toStoredProject(P.assignRoomBranch(project,project.activeRoomId,'d2')));
}
function inspect(svg) {
  const all=selector=>[...svg.querySelectorAll(selector)];
  const words=all('text').filter(node=>node.getBoundingClientRect().height && getComputedStyle(node).visibility!=='hidden');
  const conflicts=[];
  words.forEach((a,i)=>{
    const r=a.getBoundingClientRect();
    for(const b of words.slice(i+1)){
      const s=b.getBoundingClientRect();
      if(Math.min(r.right,s.right)-Math.max(r.left,s.left)>1 && Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top)>1)
        conflicts.push(a.textContent+' / '+b.textContent);
    }
  });
  const chip=svg.querySelector('[data-equipment-art=controller]').getBBox();
  return {
    chip:[chip.width,chip.height],words:words.map(n=>n.textContent), conflicts,
    font:Math.min(...words.map(n=>parseFloat(getComputedStyle(n).fontSize)*n.getScreenCTM().a)),
    cards:all('[data-lamp]').filter(g=>g.querySelector('.lamp-card')).map(g=>{
      const body=g.querySelector('.lamp-card').getBBox();
      return {id:g.dataset.lamp, width:body.width,height:body.height, name:g.querySelector('.lamp-name').textContent,
        pins:[...g.querySelectorAll('.pin-name')].map(n=>n.textContent),status:g.querySelector('[data-card-outcome]')?.textContent};
    }),
    rings:all('.terminal [data-fault-terminal]').map(n=>[n.parentNode.dataset.group,n.parentNode.dataset.terminal,Number(n.getAttribute('r')),getComputedStyle(n).stroke])
  };
}
async function checkPhysicalLeads(browser,file,models) {
  const {LayoutModel:L,LightingProject:P}=models;
  for(const [black,com] of [['neutral',null],[null,'neutral'],['live','neutral'],[null,null]]){
    let layout=L.setLampCount(L.defaultState(),0);
    layout.wires=[];layout.box.hasLive=true;
    layout=L.connect(layout,'box:control','ic:red');
    if(black)layout=L.connect(layout,'box:'+black,'ic:neutral');
    if(com)layout=L.connect(layout,'box:'+com,'ic:common');
    const ctx=await browser.newContext({viewport:{width:1440,height:900}});
    try {
      await seedExisting(ctx,structuredClone(P.toStoredProject(P.fromLayout(layout))));
      const page=await ctx.newPage();
      await page.goto(pathToFileURL(file).href+'?view=simulator');
      const frame=page.frameLocator('#simulator-frame'),board=frame.locator('#board');
      await board.locator('[data-wire-role="ic-black"],[data-wire-role="ic-common"]').first().waitFor({state:'attached',timeout:5000});
      for(const organized of [false,true]){
        const toggle=frame.locator('#tidy-circuit');
        if((await toggle.getAttribute('aria-pressed')==='true')!==organized) await toggle.click();
        const actual=await board.evaluate(svg=>{
          const pin=role=>svg.querySelector('[data-wire-role="'+role+'"]')?.dataset.destination ?? null;
          const caption=svg.querySelector('[data-return-caption]')?.textContent||'';
          return [pin('ic-black'),pin('ic-common'),caption,!!svg.querySelector('g[data-neutral-wire] [data-part="neutral-input"],g[data-neutral-wire][data-part="neutral-input"]')];
        });
        const returnsToN=black==='neutral'||com==='neutral';
        // D32: two legacy landing points share one factory lead. An empty room shows one open pin.
        assert.deepEqual(actual,[black??(com?null:'open'),com,returnsToN?'IC 黑線（COM）在這裡接 N':'',returnsToN]);
      }
    }finally{await ctx.close();}
  }
}
async function run() {
  const file=resolve(process.argv[2]),models=loadProjectModels(file),browser=await chromium.launch(),results=[];
  try {
    for(const [mobile,count,wrong] of [[false,6,false],[false,12,false],[false,24,false],[false,6,true],[true,6,true],[false,6,'multiple'],[true,6,'multiple']]) {
      const ctx=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1440,height:900}});
      try {
        await seedExisting(ctx,projectFor(models,count,wrong));
        const page=await ctx.newPage();page.setDefaultTimeout(5000);
        await page.goto(pathToFileURL(file).href+'?view=simulator');
        const frame=page.frameLocator('#simulator-frame'),board=frame.locator('#board');
        await board.locator('[data-edit-lamp="g'+count+'"]').waitFor();
        const tidy=frame.locator('#tidy-circuit');
        const failures=[];
        for(const organized of mobile?[true]:[false,true]){
          if(!mobile && (await tidy.getAttribute('aria-pressed')==='true')!==organized) await tidy.click();
          await board.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
          const m=await board.evaluate(inspect);
          const expectedStates=await page.evaluate(()=>Object.fromEntries(LightingProject.graphResults(LightingProjectHost.get()).current.groups.map(g=>[g.id,g.isOn])));
          try {
            assert.equal(m.cards.length,count);
            assert.deepEqual(m.conflicts,[],'圖中每個字框都要能逐一辨識');
            assert.ok(m.font>=11.98,'最小螢幕字級 '+m.font);
            if(!mobile){
              assert.deepEqual(m.chip,[240,150]);
              for(const tag of ['COM','同一 COM','現場白線','中性線 N','IC 黑線（COM）在這裡接 N','第 1 段啟用'])assert.ok(m.words.includes(tag),'缺 '+tag);
              if(organized) {
                if(wrong!=='multiple')assert.deepEqual(m.words.filter(t=>t.includes('線組')).map(t=>t.replace(/\s/g,'')),['白','藍','黃'].map(k=>k+'線組・'+count/3+'盞'));
                for(const c of m.cards) {
                  assert.equal(c.width,150);assert.ok(c.height>=44);
                  const fault=wrong && (c.id==='g5' || (wrong==='multiple' && c.id==='g4'));
                  const lit=expectedStates[c.id];
                  assert.equal(c.status,fault?'⚠':lit===null?'待判':lit?'亮':'滅',c.name+' 的狀態應與單燈電路一致');
                }
              } else m.cards.forEach(c=>assert.equal(c.width,128));
            }
            if(wrong) {
              if(wrong===true)assert.equal(expectedStates.g2,true,'g2 的 A 接第 1 段有電的藍線、B 接 N，g5 B→L 不改變它的實際端電壓');
              const expected=wrong==='multiple'?[['g4','a'],['g5','b']]:[['g5','b']];
              assert.deepEqual(m.rings,expected.map(([id,pin])=>[id,pin,mobile?14:11,'rgb(239, 68, 68)']),'只有實際接錯的一端有紅圈；同藍線的 g2 可獨立運作');
              assert.ok(m.cards[4].pins.some(t=>t.includes('B') && (wrong==='multiple'?/黃/:/L|火線/).test(t)));
            } else assert.deepEqual(m.rings,[]);
          } catch(e){failures.push((organized?'整線':'一般')+' '+e.message);}
        }
        assert.deepEqual(failures,[]);
        results.push(true);console.log('PASS 8.13r',mobile?'手機':'桌面',count,wrong?'錯 B':'實接');
      } catch(e){results.push(false);console.error('FAIL 8.13r',mobile?'手機':'桌面',count,e.message);}
      finally{await ctx.close();}
    }
    try{await checkPhysicalLeads(browser,file,models);results.push(true);console.log('PASS 8.13r 桌面空房兩種檢視，黑入及COM的四種實際去向');}
    catch(e){results.push(false);console.error('FAIL 8.13r 桌面IC回線',e.message);}
  } finally {await browser.close();}
  return reportChecks(results);
}
if(require.main===module)run().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
