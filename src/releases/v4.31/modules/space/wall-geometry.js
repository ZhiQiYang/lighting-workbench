(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpaceWallGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-8, MITER_LIMIT = 4;
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const offset = (wall, u, thickness) => ({ x: wall.start.x + wall.ux * u + wall.nx * thickness, y: wall.start.y + wall.uy * u + wall.ny * thickness });
  function strip(wall, u0, u1, thickness) {
    return [offset(wall, u0, 0), offset(wall, u1, 0), offset(wall, u1, thickness), offset(wall, u0, thickness)];
  }
  // The room outline is the inside face. At a convex corner the two outward
  // strips leave a gap; their offset-line intersection supplies its miter.
  // At a concave corner the strips already overlap, so their union is joined.
  // Splitting the extra corner into two wall-owned pieces preserves cutaway
  // and opening-at-end semantics without moving any inside wall coordinate.
  function joints(walls, thickness) {
    const result = [];
    for (let i = 0; i < walls.length; i++) {
      const next = walls[i], previous = walls[(i + walls.length - 1) % walls.length];
      const a = { x: previous.ux, y: previous.uy }, b = { x: next.ux, y: next.uy };
      const turn = cross(a, b), winding = -cross(a, { x: previous.nx, y: previous.ny });
      if (turn * winding <= EPS) continue;
      const vertex = { ...next.start }, outerA = offset(previous, previous.length, thickness), outerB = offset(next, 0, thickness);
      const along = cross({ x: outerB.x - outerA.x, y: outerB.y - outerA.y }, b) / turn;
      const intersection = { x: outerA.x + a.x * along, y: outerA.y + a.y * along };
      const beveled = Math.hypot(intersection.x - vertex.x, intersection.y - vertex.y) > MITER_LIMIT * thickness;
      const middle = beveled ? { x: (outerA.x + outerB.x) / 2, y: (outerA.y + outerB.y) / 2 } : intersection;
      result.push({ wallIndex: previous.index, u: previous.length, neighbor: next.index, neighborU: 0,
        points: [vertex, outerA, middle], outerEdge: 1, seamEdge: 2, beveled });
      result.push({ wallIndex: next.index, u: 0, neighbor: previous.index, neighborU: previous.length,
        points: [vertex, middle, outerB], outerEdge: 1, seamEdge: 0, beveled });
    }
    return result;
  }
  return { strip, joints };
});
