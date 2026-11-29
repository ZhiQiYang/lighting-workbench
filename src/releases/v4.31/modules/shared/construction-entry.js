
(() => {
  'use strict';
  let currentRoot = null;

  function snapshot() {
    return constructionData(window.LightingProjectHost.get(), window.LightingConstructionSheets);
  }

  function open({onExit} = {}) {
    if (currentRoot) return;
    const model = snapshot(), root = document.createElement('main');
    const workbench = Array.from(document.querySelectorAll('body > iframe')).filter(frame => !frame.inert);
    const leave = () => {
      if (root !== currentRoot) return;
      currentRoot = null;
      root.remove();
      for (const frame of workbench) frame.inert = false;
      onExit?.();
    };
    currentRoot = root;
    root.id = 'construction-viewer';
    document.body.append(root);
    for (const frame of workbench) frame.inert = true;
    try { mountConstruction(root, model, {onExit:leave}); }
    catch (error) { leave(); throw error; }
  }

  window.LightingConstructionApp = Object.freeze({
    open,
    download() { return downloadConstructionDocument({...snapshot(), exportedAt:new Date().toISOString()}); }
  });
})();
