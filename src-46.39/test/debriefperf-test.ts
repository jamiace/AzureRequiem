declare const require: any; declare const process: any;
const mk = (): any => { const o: any = { style: {}, children: [], dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, isConnected: true, clientWidth: 1400, clientHeight: 800, width: 1400, height: 800,
  append(...a: any[]) { o.children.push(...a); }, appendChild(a: any) { o.children.push(a); return a; }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, remove() {}, querySelector: () => mk(), querySelectorAll: () => [], closest: () => null, focus() {}, prepend() {}, insertBefore() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1400, height: 800 }),
  getContext: () => new Proxy({}, { get: (_t, k) => k === 'measureText' ? () => ({ width: 10 }) : k === 'canvas' ? o : (typeof k === 'string' && /Style|Width|font|globalAlpha|lineCap|lineJoin|textAlign|textBaseline|shadow|filter|globalComposite/.test(k)) ? undefined : () => ({ addColorStop() {} }), set: () => true }) }; return o; };
(globalThis as any).Image = class { set src(_v: string) {} };
(globalThis as any).document = { createElement: () => mk(), body: mk(), addEventListener() {}, removeEventListener() {} };
(globalThis as any).window = globalThis; (globalThis as any).addEventListener = () => {}; (globalThis as any).removeEventListener = () => {};
(globalThis as any).devicePixelRatio = 1; (globalThis as any).innerWidth = 1800; (globalThis as any).innerHeight = 1000;
import { Sim } from '../src/game/Sim';
import { STINGRAY } from '../src/data/stingray';
(STINGRAY as any).speed = 277.78;
import { defaultRoster, mission2Waves } from '../src/data/roster';
import { AIController } from '../src/ai/AIController';
import { Radio } from '../src/game/Radio';
import { loadSettings } from '../src/core/settings';
import { Debrief } from '../src/ui/Debrief';
import { STALL } from '../src/core/StallWatch';
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves(); r.settings.altitude = Math.round(12500 * 0.3048);
const sim = new Sim(r); sim.godMode = true; sim.player.ai = new AIController(sim.player, sim, 0, true);
const radio = new Radio(loadSettings()); const s2: any = sim.s2;
while (!sim.result && sim.time < 2600) { sim.step(1 / 30); if (sim.resupply) s2.resupplyDone(null, null); for (const e of sim.events) radio.onEvent(e, sim); sim.events.length = 0; radio.update(1 / 30, sim); }
console.log('sim done', sim.result, sim.time.toFixed(0), 'units', sim.rec.units.size, 'missiles', sim.rec.missiles.size, 'kills', sim.rec.kills.length);
const d: any = new Debrief(sim, 'TEST', mk());
d.renderer = { render() {}, setSize() {}, setPixelRatio() {}, setClearColor() {}, dispose() {} };
const segs: any = {}; const orig = STALL.seg.bind(STALL); (STALL as any).seg = (k: string, ms: number) => { segs[k] = (segs[k] || 0) + ms; orig(k, ms); };
const rows: string[] = [];
d.age = 5; const D = sim.rec.duration;
for (let T = 0; T < D; T += 0.6) {
  d.T = T; d.playing = false; for (const k in segs) delete segs[k];
  const a = performance.now(); d.tick(1 / 60); const ms = performance.now() - a;
  if (ms > 15) rows.push(`T=${T.toFixed(0)} ${ms.toFixed(0)}ms ${JSON.stringify(Object.fromEntries(Object.entries(segs).map(([k, v]: any) => [k, Math.round(v)])))}`);
}
console.log(rows.slice(0, 60).join('\n')); console.log('slow frames', rows.length);
