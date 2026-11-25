const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');

const release = resolve(__dirname,'../app/lighting-layout-v4.29-construction.html');
let legacySource;

// The single-room, six-lamp unwired save used by the original editor regressions.
function legacyWorkbenchProject() {
  if (!legacySource) {
    const html = readFileSync(release,'utf8');
    legacySource = html.match(/<script id="project-initial-state"[^>]*>([\s\S]*?)<\/script>/)[1];
  }
  return JSON.parse(legacySource);
}

async function seedLegacyWorkbench(page) {
  await page.addInitScript(project => {
    if (window !== window.top || !['file:','http:','https:'].includes(location.protocol)) return;
    const seeded = 'regression-legacy-workbench-seeded';
    const hasSave = Object.keys(localStorage).some(key => /^ws5003-lighting-project-v\d+$/.test(key));
    if (!sessionStorage.getItem(seeded)) {
      if (!hasSave) localStorage.setItem('ws5003-lighting-project-v5',JSON.stringify(project));
      sessionStorage.setItem(seeded,'1');
    }
  },legacyWorkbenchProject());
}

const currentRow = manager => manager.locator('[data-room-row]').filter({has:manager.page().locator('[data-room-current]')});
async function editRoomName(manager,activate) {
  await activate(currentRow(manager).locator('[data-rename-room]'));
  return manager.locator('#room-name');
}
async function selectRoom(manager,id,activate) {
  await activate(manager.locator('[data-select-room="'+id+'"]'));
  await manager.waitFor({state:'hidden'});
}

module.exports = {legacyWorkbenchProject,seedLegacyWorkbench,currentRow,editRoomName,selectRoom};
