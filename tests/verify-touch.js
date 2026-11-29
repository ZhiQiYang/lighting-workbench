const assert = require('node:assert/strict');
const {readFile, mkdir, writeFile} = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {seedLegacyWorkbench} = require('./existing-workbench');
const {reportChecks} = require('./suite-result');
const {wiringSwipe, intentionalWiring} = require('./touch-journey-wiring');
const {breakerInspection, drawingBack, downloadBack} = require('./touch-journey-panel-drawing');

// Both reviewed releases start with the same physical wires and two live
// branches. Initialise data only; all edits below travel through the real UI.
function installHouse() {
  const L=LayoutModel, P=LightingProject;
  let layout=L.setLampCount(L.defaultState(),6);
  layout.wires=[];
  for(const [a,b] of [['box:control','ic:red'],['box:neutral','ic:neutral']])layout=L.connect(layout,a,b);
  for(const [i,lamp] of layout.lamps.entries()){
    layout=L.connect(layout,'ic:'+['white','blue','yellow'][i%3],'lamp:'+lamp.id+':a');
    layout=L.connect(layout,'box:neutral','lamp:'+lamp.id+':b');
  }
  let p=P.fromLayout(layout);
  p.panel=PanelModel.createDefault(layout.lamps);
  if(P.assignRoomBranch)p=P.assignRoomBranch(p,p.activeRoomId,'d3');
  LightingProjectHost.replace(p);
}

const previous='data:text/html,<title>previous page</title>';
async function run(file, output) {
  const url=pathToFileURL(resolve(file)).href, results=[];
  const viewport={width:390,height:844};
  const manifest={file:resolve(file),sha256:createHash('sha256').update(await readFile(file)).digest('hex'),viewport,isMobile:true,hasTouch:true,checks:[]};
  if(output)await mkdir(output,{recursive:true});
  const browser=await chromium.launch();
  try{
    for(const [id,title,exercise] of [
      ['A1','異色燈腳滑到另一腳只捲動，重開後仍無跳線',wiringSwipe],
      ['A1-edit','示範改線隔離，主案明確接線後重開並復原',intentionalWiring],
      ['A6','連續觸碰兩顆實物手柄只看資料；明確切換、重開、復原只動指定分路',breakerInspection],
      ['A9','從接線圖打開施工圖，捏合、切分頁、點燈後逐層返回',drawingBack],
      ['A9-file','離線師傅檔連按兩次返回，第一次保護、第二次回上一頁',downloadBack]
    ]){
      const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
      const evidence={id,title,steps:[]};
      manifest.checks.push(evidence);
      try{
        const page=await context.newPage();
        page.setDefaultTimeout(5500);
        await seedLegacyWorkbench(page);
        await page.goto(previous);await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.frameLocator('#layout-frame').locator('#plan').waitFor();
        await page.evaluate(installHouse);
        assert.ok(await page.evaluate(()=>navigator.maxTouchPoints>0 && innerWidth===390 && innerHeight===844));
        const client=await context.newCDPSession(page);
        const record=(step,data)=>evidence.steps.push({step,...data});
        const shot=async(name,source=page)=>{
          if(!output)return;
          const filename='touch-'+id+'-'+name+'.png';
          await source.screenshot({path:join(output,filename),animations:'disabled'});
          record('截圖',{filename});
        };
        await exercise({page,client,context,url,previous,record,shot});
        evidence.pass=true;results.push(true);console.log('PASS 8.16-D7-'+id,title);
      }catch(error){
        evidence.pass=false;evidence.error=error.message;
        results.push(false);console.error('FAIL 8.16-D7-'+id,title,error.message);
      }finally{await context.close();}
    }
  }finally{
    await browser.close();
    if(output)await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  }
  return reportChecks(results);
}
if(require.main===module)run(process.argv[2],process.argv[3]).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
