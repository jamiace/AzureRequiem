// 第 44.65 版：HUD 繪製順序（選中的目標在最上層、NEXT 第二層、SHOCK WARNING 與字幕在更上面）；假畫布記錄每次繪製
(globalThis as any).Image = class { complete = false; naturalWidth = 0; set src(_v: string) {} };
const calls: string[] = []; let tag = '';
const stack: any[] = [];
const ctx: any = new Proxy({}, { get: (t: any, k: string) => { if (k === 'save') return () => stack.push({ ...t }); if (k === 'restore') return () => { const o = stack.pop(); if (o) { for (const key of Object.keys(t)) delete t[key]; Object.assign(t, o); } }; if (k in t) return t[k]; if (k === 'measureText') return (s: string) => ({ width: s.length * 8 }); if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} }); if (k === 'getImageData' || k === 'createImageData') return () => ({ data: new Uint8ClampedArray(4 * 96 * 96) }); return (...a: any[]) => { if (k === 'fillText') calls.push(`text:${a[0]}|sh=${t.shadowOffsetX || 0}`); if (k === 'stroke') calls.push(`stroke|sh=${t.shadowOffsetX || 0}`); }; }, set: (t: any, k: string, v: any) => { t[k] = v; return true; } });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
import * as THREE from 'three';
import { Sim } from '../src/game/Sim';
import { CombatHUD } from '../src/ui/CombatHUD';
import { CameraController } from '../src/render/CameraController';
import { loadSettings } from '../src/core/settings';
import { defaultRoster, mission2Waves } from '../src/data/roster';
void tag;
const r = defaultRoster(); (r.settings as any).mission = 'D02'; r.waves = mission2Waves();
const sim = new Sim(r); sim.godMode = true; const s2: any = sim.s2; s2.debugStage(2);
for (let i = 0; i < 30 * 20 && sim.cine; i++) { sim.step(1 / 30); sim.events.length = 0; }
sim.cine = null;
const cam = new CameraController(); const hud: any = new CombatHUD({ getContext: () => ctx, width: 1920, height: 1080 } as any, loadSettings());
try { hud.resize?.(1920, 1080); } catch {}
hud.w = 1920; hud.h = 1080; hud.k = 1;
const pl = sim.player; const part = s2.parts.find((p: any) => p.part === 'aagun');
pl.state.pos.copy(part.pos).add(new THREE.Vector3(0, 200, 1500)); pl.state.fwd.copy(part.pos).sub(pl.state.pos).normalize();
cam.camera.position.copy(pl.state.pos).addScaledVector(pl.state.fwd, -30); cam.camera.lookAt(part.pos); cam.camera.updateMatrixWorld(); cam.camera.aspect = 16 / 9; cam.camera.updateProjectionMatrix();
pl.target = part;
s2.countdown = 5;
let err = '';
for (let i = 0; i < 5; i++) { calls.length = 0; try { hud.draw(sim, cam, 1 / 60, true, 0); } catch (e: any) { err = String(e?.stack || e); break; } }
console.log('error:', err || 'none', '| draw calls', calls.length);
const idx = (f: (s: string) => boolean) => calls.findIndex(f);
const lastIdx = (f: (s: string) => boolean) => { for (let i = calls.length - 1; i >= 0; i--) if (f(calls[i])) return i; return -1; };
const firstShadow = idx((s) => /sh=[1-9]/.test(s)), lastShadow = lastIdx((s) => /sh=[1-9]/.test(s));
console.log('shadowed (selected target) draws from', firstShadow, 'to', lastShadow);
console.log('last non-shadow HUD draw before selected:', calls[firstShadow - 1]);
console.log('SHOCK WARNING at', idx((s) => s.includes('SHOCK WARNING')), '| radar/status texts after selected?', calls.slice(lastShadow + 1).filter((s) => s.startsWith('text:')).slice(0, 8).join(' , '));
console.log('selected texts', calls.slice(firstShadow, lastShadow + 1).filter((s) => s.startsWith('text:')).join(' , '));
