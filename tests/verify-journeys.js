// Phase 8.17. Each role completes a continuous workflow in its own fresh project.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdirSync, readFileSync, writeFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {reportChecks} = require('./suite-result');

const roles = {
  owner: {name:'屋主', required:['A2','A3','A4','A5','A10','A11']},
  installer: {name:'師傅', required:['A6','A7','A9','B3']},
  learner: {name:'學習者', required:['A1','A3','A8','A10']}
};

async function run(filename, output, onlyRole, onlyDevice) {
  assert.ok(filename,'請指定工作台 HTML');
  if(onlyRole)assert.ok(Object.hasOwn(roles,onlyRole),'未知的角色 '+onlyRole);
  if(onlyDevice)assert.ok(['mobile','desktop'].includes(onlyDevice),'未知的尺寸 '+onlyDevice);
  const file=resolve(filename), url=pathToFileURL(file).href;
  const sha256=createHash('sha256').update(readFileSync(file)).digest('hex');
  const browser=await chromium.launch(), results=[];
  if(output)mkdirSync(output,{recursive:true});
  try{
    for(const mobile of [true,false]){
      const device=mobile?'mobile':'desktop';
      if(onlyDevice && onlyDevice!==device)continue;
      for(const role of onlyRole?[onlyRole]:Object.keys(roles)){
        const options=contextOptions(mobile);
        const context=await browser.newContext({...options,acceptDownloads:true});
        const label=device+'-'+role;
        const evidence={role,device,sha256,viewport:options.viewport,hasTouch:options.hasTouch,
          isMobile:options.isMobile,steps:[],screens:[],passed:false};
        const errors=[];
        context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
        try{
          const page=await context.newPage();
          page.setDefaultTimeout(9000);
          const act=el=>mobile?el.tap():el.click();
          function mark(id,detail){
            assert.ok(typeof id==='string' && id && detail,'操作紀錄缺少名稱或結果');
            evidence.steps.push({id,detail});
          }
          async function shot(id,target=page){
            if(!output)return;
            assert.match(id,/^[\p{L}\p{N}_-]+$/u,'截圖名稱只能用字、數字、連字號或底線');
            const image=label+'-'+id+'.png';
            assert.ok(!evidence.screens.includes(image),'截圖重名 '+image);
            await target.screenshot({path:join(output,image),animations:'disabled'});
            evidence.screens.push(image);
          }
          const journey=require('./journey-'+role);
          await journey({page,browser,context,mobile,file,url,act,shot,mark});
          const verified=new Set(evidence.steps.map(step=>step.id));
          for(const id of roles[role].required)assert.ok(verified.has(id),roles[role].name+'旅程缺少 '+id);
          assert.deepEqual(errors,[],'使用者正常操作發生未處理錯誤');
          evidence.passed=true;results.push(true);
          console.log('PASS 8.17',roles[role].name,device,[...verified].join('、'));
        }catch(e){
          evidence.error=e.message;results.push(false);
          console.error('FAIL 8.17',roles[role].name,device,e.stack);
        }finally{
          if(output)writeFileSync(join(output,label+'.json'),JSON.stringify(evidence,null,2)+'\n');
          await context.close();
        }
      }
    }
  }finally{await browser.close();}
  return reportChecks(results);
}

if(require.main===module)run(...process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run};
