// Real phone and desktop journeys for both follow-up reviews.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const {contextOptions} = require('./verify-header');
const {seedExisting} = require('./verify-review-room-journey');
const {reportChecks} = require('./suite-result');

function casesFor(requested) {
  const cases = fs.readdirSync(__dirname).filter(name => /^fixback-.*\.js$/.test(name))
    .flatMap(name => require('./' + name).cases);
  const indexed = new Map(cases.map(c => [c.id, c]));
  assert.equal(indexed.size, cases.length, '每個審查編號只能註冊一次');
  const ids = requested || [...Array.from({length:15}, (_,i) => 'R' + (i+1)),
    ...Array.from({length:9}, (_,i) => 'S' + (i+1))];
  return ids.map(id => {
    assert.ok(indexed.has(id), '缺少審查驗收 ' + id);
    return indexed.get(id);
  });
}

function prepareShots(file, directory) {
  if (!directory) return;
  fs.mkdirSync(directory,{recursive:true});
  const sha256 = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const meta = path.join(directory,'source.json');
  try { fs.writeFileSync(meta,JSON.stringify({file:path.basename(file),sha256},null,2) + '\n',{flag:'wx'}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert.equal(JSON.parse(fs.readFileSync(meta,'utf8')).sha256,sha256,'不同成品應存到不同截圖資料夾');
  }
}

async function run(file, directory, requested) {
  file = path.resolve(file);
  const cases = casesFor(requested);
  prepareShots(file,directory);
  const checks = [],browser = await chromium.launch();
  try {
    for (const mobile of [true,false]) {
      const device = mobile ? 'mobile' : 'desktop';
      const act = node => mobile ? node.tap() : node.click();
      for (const entry of cases) {
        const contexts = [],errors = [];
        async function open(project,view) {
          const context = await browser.newContext(contextOptions(mobile));
          contexts.push(context);
          if (project) await seedExisting(context,structuredClone(project));
          const page = await context.newPage();
          page.setDefaultTimeout(10000);
          page.setDefaultNavigationTimeout(35000);
          page.on('pageerror',e => errors.push(e.message));
          const url = pathToFileURL(file);
          if (view) url.searchParams.set('view',view);
          await page.goto(url.href,{waitUntil:'domcontentloaded'});
          await page.waitForFunction(() => typeof window.LightingProjectHost?.get === 'function');
          return page;
        }
        async function shot(page,variant='') {
          if (!directory) return;
          assert.ok(!variant || /^[\p{Letter}\p{Number}_-]+$/u.test(variant),'無效的截圖狀態');
          const name = device + '-' + entry.id + (variant ? '-' + variant : '') + '.png';
          await page.screenshot({path:path.join(directory,name),animations:'disabled'});
        }
        const task = entry.id.startsWith('S') ? '8.11c' : '8.11b';
        const label = task + '-' + entry.id + ' ' + device + ' ' + entry.title;
        try {
          await entry.run({browser,file,mobile,act,open,shot});
          assert.deepEqual(errors,[],'瀏覽器執行錯誤');
          checks.push(true); console.log('PASS',label);
        } catch (error) {
          checks.push(false); console.error('FAIL',label,'→',error.stack || error.message);
        } finally {
          for (const context of contexts) await context.close();
        }
      }
    }
  } finally { await browser.close(); }
  return reportChecks(checks);
}

if (require.main === module) {
  const [file,directory,ids] = process.argv.slice(2);
  run(file,directory,ids?.split(',')).then(code => { process.exitCode=code; })
    .catch(error => { console.error('FAIL RUN',error.stack); process.exitCode=1; });
}
