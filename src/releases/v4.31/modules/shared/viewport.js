(function (root, factory) {
  'use strict';
  const viewport = factory();
  if (typeof module === 'object' && module.exports) module.exports = viewport;
  if (root) root.VisibleViewport = viewport;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function attach(window, document) {
    const viewport = window.visualViewport;
    function update() {
      // The software keyboard changes available height. Pinch zoom must not
      // shrink the child frames again after the browser has already zoomed.
      const unscaled = !viewport || Math.abs((viewport.scale || 1) - 1) < .01;
      const height = unscaled && viewport ? viewport.height : window.innerHeight;
      const top = unscaled && viewport ? viewport.offsetTop || 0 : 0;
      if (!Number.isFinite(height) || height <= 0) return;
      const style = document.documentElement.style;
      for (const [name, value] of [['--host-visible-height', height + 'px'], ['--host-visible-top', top + 'px']]) {
        if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
      }
    }
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    update();
    return {
      update,
      destroy() {
        window.removeEventListener('resize', update);
        viewport?.removeEventListener('resize', update);
        viewport?.removeEventListener('scroll', update);
      }
    };
  }
  return Object.freeze({ attach });
});
