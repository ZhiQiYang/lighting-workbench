const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {loadProjectModels} = require('./review-model');
const {reportChecks} = require('./suite-result');

const file = process.argv[2];
const app = loadProjectModels(file);
const geometry = app.RoomGeometry;
let polygonChecks = 0;
app.RoomGeometry = Object.freeze({...geometry, polygonContainsSegment(...args) {
  polygonChecks++;
  return geometry.polygonContainsSegment(...args);
}});
const html = readFileSync(file,'utf8');
const viewCode = html.match(/<script\b[^>]*data-project-module="layout\/layout-view.js"[^>]*>([\s\S]*?)<\/script>/);
assert.ok(viewCode,'找不到布局實作');
vm.runInContext(viewCode[1],app);

const xy = (x,y) => ({x,y});
const cases = [
  {name:'24 盞矩形', room:{width:5,depth:4}, count:24, ic:xy(4.85,.3), box:xy(2.5,.3), budget:1000},
  {name:'L 型內角', room:geometry.makeLRoom(6,4,2.4,2), count:6, ic:xy(3.5,2.1), box:xy(.1,.1), budget:8000},
  {name:'斜牆', room:{width:6,depth:4,outline:[xy(0,4),xy(6,0),xy(0,0)]}, count:6, ic:xy(2.9,1.9), box:xy(.2,.1), budget:10000},
];
const results = [];
for(const {name,room,count,ic,box,budget} of cases) {
  try {
    const model = app.LayoutModel;
    let state = model.setLampCount(model.defaultState(),count);
    Object.assign(state,{room,ic,box:{...box,hasLive:true}});
    const columns=Math.ceil(Math.sqrt(count)), rows=Math.ceil(count/columns);
    state.lamps.forEach((lamp,i)=>{
      lamp.x=(i%columns+.5)*room.width/columns;
      lamp.y=(Math.floor(i/columns)+.5)*room.depth/rows;
    });
    state=model.connect(state,'ic:red','box:live');
    const original=JSON.stringify(state);
    polygonChecks=0;
    const layout=app.LayoutView.measure(390,state,{height:480,encloseEquipment:true});
    // Count calls at the actual module boundary; CPU speed and browser scheduling
    // must not decide whether searching for the two housing positions is acceptable.
    assert.ok(polygonChecks<=budget, name+' 檢查多邊形 '+polygonChecks+' 次（上限 '+budget+'）');
    const route=app.LayoutView.routeWires(state,model.evaluate(state),layout)[0];
    for(const [p,pin] of [[route.points[0],layout.ports[route.from]],[route.points.at(-1),layout.ports[route.to]]]){
      assert.ok(Math.hypot(p.x-pin.x,p.y-pin.y)<.001,'導線應接到實際端子');
    }
    assert.equal(JSON.stringify(state),original,'找顯示位置不能寫動安裝位置');
    assert.equal(Object.keys(layout.items).length,count+2,'每盞燈、接線盒、IC 都要參與');
    console.log('PASS 8.11p',name,'單次排版的幾何檢查',polygonChecks);
    results.push(true);
  } catch(error) {
    console.error('FAIL 8.11p',name,error.message);
    results.push(false);
  }
}
process.exitCode=reportChecks(results);
