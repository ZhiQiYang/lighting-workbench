(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PanelCurrent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // All attached loads leave the panel at their assigned branch's out port.
  // Open just this contact in a copy: any live outlet that loses its source
  // draws through this breaker, even when a second breaker is wired in series.
  function downstream(panel, id, evaluate, closed = evaluate(panel)) {
    const device = panel.devices.find(part => part.id === id);
    const sourcePorts = closed.livePorts.has(id+':in') ? 'livePorts' : 'neutralPorts';
    if (!device?.on || closed.fault || !closed[sourcePorts].has(id + ':in')) {
      return { branchIds: [], ambiguous: false };
    }
    const opened = evaluate({
      ...panel,
      devices: panel.devices.map(part => part.id === id ? { ...part, on: false } : part)
    });
    // With two feed paths, current division depends on conductor impedances.
    if (opened[sourcePorts].has(id + ':in') && opened[sourcePorts].has(id + ':out')) {
      return { branchIds: [], ambiguous: true };
    }
    const branches = panel.devices.filter(part => part.kind === 'branch' &&
      closed[sourcePorts].has(part.id + ':out') && !opened[sourcePorts].has(part.id + ':out'));
    return { branchIds: branches.map(part => part.id), ambiguous: false };
  }

  return Object.freeze({ downstream });
});
