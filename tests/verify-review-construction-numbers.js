// D28 / B3: follow one lamp number from the plan through both ends of a wire to the load list.
const {seedLegacyWorkbench} = require('./existing-workbench');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {reportChecks}=require('./suite-result');

function installFixture() {
  const P=LightingProject, L=LayoutModel;
  function room(high) {
    let state=L.setLampCount(L.defaultState(),3);
    state=L.sanitize({...state,room:{width:4,depth:3},box:{x:2,y:.25},ic:{x:3.3,y:.3},
      lamps:state.lamps.map((lamp,i)=>({...lamp,x:[1.2,2,2.8][i],y:1.7}))});
    if (high) {
      // An imported, valid save may have only two remaining lamps after many deletions.
      state.lamps[2].number=73;
      state.nextLampNumber=74;
    }
    for(const lamp of state.lamps) state=L.setLamp(state,lamp.id,{name:'主燈'});
    state=L.removeLamp(state,'g2');
    for(const [from,to] of [['box:control','ic:red'],['box:neutral','ic:neutral'],
      ['ic:blue','lamp:g1:a'],['lamp:g1:a','lamp:g3:a'],['box:neutral','lamp:g1:b']]){
      state=L.connect(state,from,to);
    }
    return state;
  }
  let p=P.fromLayout(room(false));
  const west=p.activeRoomId;
  p=P.renameRoom(p,west,'臥室');
  p=P.assignRoomBranch(p,west,'d2');
  p=P.addRoom(p,'書房');
  const study=p.activeRoomId;
  // Seed a saved room. An edit to an existing room would deliberately keep
  // the previous identities of g1 and g3 instead of importing these numbers.
  p.layout=room(true);
  p=P.assignRoomBranch(p,study,'d2');
  LightingProjectHost.replace(P.switchRoom(p,west));
  return {west,study};
}

async function exercise({page,mobile,check,save=async()=>{}}) {
  const use=node=>mobile?node.tap():node.click();
  const frame=page.frameLocator('#layout-frame');
  await frame.locator('#plan').waitFor();
  const {west,study}=await page.evaluate(installFixture);
  const opener=frame.locator('#open-construction-sheet');
  if(!await opener.isVisible()) await use(frame.locator('#file-menu > summary'));
  await use(opener);
  const dialog=frame.locator('#construction-sheet[open]');
  await dialog.waitFor();
  const choice=dialog.locator('#sheet-choice');
  const section=id=>dialog.locator('[data-sheet-room="'+id+'"]');
  async function confirmNumbers(room,number) {
    const mapNumbers=await room.locator('[data-plan-lamp]').evaluateAll(nodes=>nodes.map(node=>{
      const text=node.querySelector('[data-lamp-number],.sheet-symbol').textContent;
      return Number(text.match(/\d+/)?.[0]);
    }));
    assert.deepEqual(mapNumbers,[1,number],'畫布上的可見燈號與永久號碼不符');
    for(const [id,n] of [['g1',1],['g3',number]]) {
      const plan=room.locator('[data-plan-lamp="'+id+'"]');
      const badge=plan.locator('[data-lamp-number]');
      assert.ok(await badge.isVisible(),'圖面缺少 '+id+' 的可見號碼');
      assert.equal((await badge.textContent()).trim(),String(n));
      assert.match(await plan.locator('title').textContent(),new RegExp(n+'.*主燈'));
      for(const locator of [room.locator('[data-legend-lamp="'+id+'"]'),room.locator('[data-load-row="'+id+'"] td').first()]) {
        assert.ok(await locator.isVisible(),id+' 的圖例或清單沒有顯示');
        assert.match(await locator.innerText(),new RegExp(n+'\\s*(?:號\\s*)?主燈'));
      }
    }
    assert.equal(await room.locator('[data-plan-lamp="g2"],[data-load-row="g2"],[data-legend-lamp="g2"]').count(),0);
  }
  async function confirmWire(room,number) {
    const jump=room.locator('[data-wire-row="w4"] td');
    const expected=[/1\s*(?:號\s*)?主燈\s*[・·]?\s*A\s*端/, new RegExp(number+'\\s*(?:號\\s*)?主燈\\s*[・·]?\\s*A\\s*端')];
    const a=await jump.nth(1).innerText(), b=await jump.nth(2).innerText();
    assert.match(a,expected[0]); assert.match(b,expected[1]); assert.notEqual(a,b);
    const accessible=await room.locator('[data-plan-wire="w4"] title').textContent();
    for(const match of expected) assert.match(accessible,match);
  }
  await choice.selectOption('room:'+west);
  await check('房間圖刪除二號後，圖面、圖例與燈具清單仍是同名的一號、三號',()=>confirmNumbers(section(west),3));
  await save('plan',section(west).locator('.sheet-plan'),()=>confirmNumbers(section(west),3));
  await check('同名跨燈 A 端跳線可分辨來源一號與目的三號，圖上導線也一致',()=>confirmWire(section(west),3));
  await save('wire',section(west).locator('[data-wire-row="w4"]'),()=>confirmWire(section(west),3));
  await choice.selectOption('branch:d2');
  async function branch() {
    assert.equal(await dialog.locator('[data-sheet-room]').count(),2);
    await confirmNumbers(section(west),3); await confirmWire(section(west),3);
    await confirmNumbers(section(study),73); await confirmWire(section(study),73);
  }
  await check('分路內兩房重用燈具 ID，書房七十三號的圖、表和清單維持一致',branch);
  await save('high',section(study).locator('.sheet-plan'),branch);
}

async function run(file){
  const browser=await chromium.launch(), checks=[];
  try {
    for(const mobile of [true,false]){
      const prefix='8.6C '+(mobile?'手機':'桌面');
      const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
      try{
        const page=await ctx.newPage();page.setDefaultTimeout(8000);
        await seedLegacyWorkbench(page);
        await page.goto(pathToFileURL(resolve(file)).href);
        await exercise({page,mobile,check:async(title,fn)=>{
          try{await fn();checks.push(true);console.log('PASS',prefix,title);}
          catch(e){checks.push(false);console.log('FAIL',prefix,title,'→',e.message);}
        }});
      }catch(e){checks.push(false);console.log('FAIL',prefix,'操作流程 →',e.message);}
      finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return reportChecks(checks);
}
module.exports={exercise};
if(require.main===module)run(process.argv[2]).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
