// Interact with the same drawing controls that the owner or installer uses.
function constructionPage(page, activate) {
  const root = page.locator('[data-construction-viewer]');
  const home = page.locator('[data-construction-viewer][data-view="home"]');

  async function choose(kind, id) {
    await root.waitFor();
    if (!(await home.isVisible())) {
      await page.keyboard.press('Escape');
      await home.waitFor();
    }
    const card = home.locator('[data-c-'+kind+'='+JSON.stringify(id)+']');
    await activate(card);
    await page.locator('[data-construction-viewer][data-view="'+kind+'"]').waitFor();
  }

  async function tab(key) {
    const button = root.locator('[data-c-tab="'+key+'"]:visible');
    // On a wide screen the plan is always visible beside the selected list.
    if (key==='plan' && !(await button.count())) return;
    await activate(button.first());
  }

  async function close() {
    if (!(await root.count())) return;
    if (!(await home.isVisible())) {
      await page.keyboard.press('Escape');
      await home.waitFor();
    }
    await page.keyboard.press('Escape');
    await root.waitFor({state:'hidden'});
  }

  return {root,home,choose,tab,close,
    plan:id=>root.locator('[data-sheet-room='+JSON.stringify(id)+']'),
    rows:(id,kind)=>root.locator('[data-room-id='+JSON.stringify(id)+'][data-'+kind+'-row]')};
}
module.exports = {constructionPage};
