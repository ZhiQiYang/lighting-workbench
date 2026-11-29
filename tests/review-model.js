const fs = require('node:fs');
const vm = require('node:vm');

// Load the same embedded model modules, in their HTML script order, without mounting the UI.
function loadProjectModels(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const context = vm.createContext({structuredClone});
  const models = new Set([
    'shared/controller-profiles.js', 'simulator/graph-model.js', 'shared/wire-splice.js',
    'shared/room-geometry.js', 'panel/branch-current.js', 'panel/protection.js',
    'panel/model.js', 'layout/layout-model.js', 'space/model.js', 'shared/project.js',
  ]);
  if (html.includes('data-project-module="shared/lamp-numbers.js"')) models.add('shared/lamp-numbers.js');
  for (const match of html.matchAll(/<script\b[^>]*data-project-module="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!models.delete(match[1])) continue;
    vm.runInContext(match[2], context, {filename:match[1]});
  }
  if (models.size) throw new Error('缺少專案模型模組：' + [...models].join('、'));
  return context;
}

function embeddedModule(html, name) {
  const inline = [...html.matchAll(/<script\b[^>]*data-project-module="([^"]+)"[^>]*>([\s\S]*?)<\/script>/g)].find(m => m[1] === name);
  if (inline) return inline[2];
  return JSON.parse(html.match(/<script id="project-modules"[^>]*>([\s\S]*?)<\/script>/)[1])[name];
}

module.exports = {loadProjectModels,embeddedModule};
