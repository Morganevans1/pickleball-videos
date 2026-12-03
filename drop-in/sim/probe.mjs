// Quick look at how long a lone ball takes to fall, for a few gravities.
import * as P from './physics.mjs';
import * as L from '../src/layout.mjs';
await P.init();
for (const g of (process.argv[2] || '50,70,90').split(',').map(Number)) {
  P.PHYS.g = g;
  const base = P.makeWorld(); const snap = base.world.takeSnapshot();
  const res = [];
  for (let i = 0; i < 40; i++) {
    const world = P.RAPIER.World.restoreSnapshot(snap);
    const st = { world, info: base.info }; let land = null, pegHits = 0;
    const x = -4 + 8 * ((i * 0.618034) % 1);
    P.run(st, 12 * P.HZ, { spawns: [{ step: 60, x, y: L.SPAWN_Y, id: 0 }],
      onEvent: e => { if (e.kind === 'peg') pegHits++; if (e.kind === 'floor' && land === null) land = e; },
      stopIf: () => land !== null });
    res.push(land ? [land.t, L.binOf(land.x), pegHits] : [null]);
  }
  const ts = res.filter(r => r[0]).map(r => r[0]).sort((a, b) => a - b);
  console.log(`g=${g}: landed ${ts.length}/40  t10=${ts[4]?.toFixed(2)} median=${ts[ts.length >> 1]?.toFixed(2)} t90=${ts[Math.floor(ts.length * 0.9)]?.toFixed(2)}  hits~${(res.reduce((a, r) => a + (r[2] || 0), 0) / ts.length).toFixed(1)}  bins ${res.map(r => r[1]).join('')}`);
}
