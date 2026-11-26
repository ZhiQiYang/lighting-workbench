const {constructionPage} = require('./construction-page');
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
  await use(frame.locator('[data-workbench-header] [data-open-construction]'));
  const viewer=constructionPage(page,use), dialog=viewer.root;
  async function confirmNumbers(roomId,number) {
    const drawing=viewer.plan(roomId);
    await viewer.tab('plan');
    const numbers=await drawing.locator('[data-plan-lamp] [data-lamp-number]').allTextContents();
    assert.deepEqual(numbers.map(Number),[1,number],'畫布上的可見燈號與永久號碼不符');
    for (const [id,n] of [['g1',1],['g3',number]]) {
      const lamp=drawing.locator('[data-plan-lamp="'+id+'"]');
      assert.ok(await lamp.locator('[data-lamp-number]').isVisible());
      assert.match(await lamp.locator('title').textContent(),new RegExp(n+'.*主燈'));
      await use(lamp);
      const card=dialog.locator('[data-lamp-card]');
      await card.waitFor();
      assert.equal(Number(await card.getAttribute('data-lamp-number')),n);
      assert.match(await card.locator('h2').innerText(),/主燈/);
      await use(card.getByRole('button',{name:'關閉',exact:true}).last());
      await card.waitFor({state:'hidden'});
    }
    assert.equal(await drawing.locator('[data-plan-lamp="g2"]').count(),0);
    await viewer.tab('lamps');
    const rows=viewer.rows(roomId,'load');
    assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.loadRow)),['g1','g3']);
    for (const [i,n] of [1,number].entries()) {
      assert.ok(await rows.nth(i).isVisible());
      assert.match(await rows.nth(i).innerText(),new RegExp(n+'\\s*(?:號\\s*)?主燈'));
    }
  }
  async function confirmWire(roomId,number) {
    await viewer.tab('wires');
    const jump=dialog.locator('[data-room-id="'+roomId+'"][data-wire-row="w4"]');
    const expected=[/1\s*(?:號\s*)?主燈\s*[・·]?\s*A\s*端/,new RegExp(number+'\\s*(?:號\\s*)?主燈\\s*[・·]?\\s*A\\s*端')];
    const a=await jump.locator('[data-c-from]').innerText(),b=await jump.locator('[data-c-to]').innerText();
    assert.match(a,expected[0]);assert.match(b,expected[1]);assert.notEqual(a,b);
    await use(jump);
    const path=viewer.plan(roomId).locator('[data-plan-wire="w4"] title');
    for (const match of expected) assert.match(await path.textContent(),match);
  }
  await viewer.choose('room',west);
  await check('房間圖刪除二號後，平面圖、燈卡與清單仍是同名的一號、三號',()=>confirmNumbers(west,3));
  await viewer.tab('plan');
  await save('plan',viewer.plan(west).locator('.sheet-plan'),()=>confirmNumbers(west,3));
  await check('同名跨燈 A 端跳線可分辨來源一號與目的三號，圖上導線也一致',()=>confirmWire(west,3));
  await viewer.tab('wires');
  await save('wire',dialog.locator('[data-wire-row="w4"]'),()=>confirmWire(west,3));
  await viewer.choose('branch','d2');
  async function branch() {
    assert.equal(await dialog.locator('[data-sheet-room]').count(),2);
    await confirmNumbers(west,3);await confirmWire(west,3);
    await confirmNumbers(study,73);await confirmWire(study,73);
  }
  await check('分路內兩房重用燈具 ID，書房七十三號的圖、表和清單維持一致',branch);
  await save('high',viewer.plan(study).locator('.sheet-plan'),branch);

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
