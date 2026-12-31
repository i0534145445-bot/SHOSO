import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';

/* CI evidence for the low-end WAR DRONE · LITE build: the game is plain
   Canvas 2D, boots from static files, and stays inside its CPU/RAM budget
   even when thousands of simulation steps are pushed through it. */
const file = (name) => readFileSync(resolve(process.cwd(), 'war-drone-lite', name), 'utf8');
const code = file('game.js');
const html = file('index.html');
const css = file('style.css');

const contextRequests = [];
const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'canvas') return { width: 960, height: 540 };
    return () => {};
  },
  set(t, k, v) { t[k] = v; return true; },
});

let G;
beforeAll(() => {
  const body = html.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = body;
  window.HTMLCanvasElement.prototype.getContext = function getContext(kind) {
    contextRequests.push(kind);
    return ctxStub;
  };
  Object.defineProperty(window.navigator, 'hardwareConcurrency', { value: 2, configurable: true });
  Object.defineProperty(window.navigator, 'deviceMemory', { value: 8, configurable: true });
  globalThis.requestAnimationFrame = () => 1; // don't start a real render loop in jsdom
  new Function(code)();
  G = window.WarDrone;
});

describe('WAR DRONE · LITE (Lenovo 82YU profile)', () => {
  it('is a static, offline, dependency-free build', () => {
    expect(/fetch\s*\(|XMLHttpRequest|WebSocket|import\s*\(/.test(code)).toBe(false);
    expect(/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, ''))).toBe(false);
    expect(/@import|url\(\s*https?:/.test(css)).toBe(false);
    expect(html).toContain('<canvas id="game"');
  });

  it('detects 2 cores / 8GB and picks the eco preset with a 960x540 target', () => {
    expect(G.profile.cores).toBe(2);
    expect(G.profile.suggested).toBe('eco');
    expect(G.state.quality).toBe('eco');
    expect(document.getElementById('game').width).toBe(960);
    expect(document.getElementById('game').height).toBe(540);
    expect(new Set(contextRequests)).toEqual(new Set(['2d'])); // never WebGL / webgl2
    expect(G.presets.eco.particles).toBe(48);
  });

  it('scales the render target when the user asks for more quality', () => {
    G.setQuality('balanced');
    expect(document.getElementById('game').width).toBe(1200);
    G.setQuality('sharp');
    expect(document.getElementById('game').width).toBe(1440);
    G.setQuality('eco');
    expect(document.getElementById('game').width).toBe(960);
  });

  it('runs 1,500 steps of real combat inside every pool cap', () => {
    G.start();
    expect(G.state.mode).toBe('playing');
    expect(G.state.missionType).toBe('defend');
    for (let i = 0; i < 1500; i++) {
      let best = null, bestD = Infinity;
      for (const e of G.pools.enemies.items) {
        if (!e.active) continue;
        const dx = e.x - G.state.pointer.x, dy = e.y - G.state.pointer.y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = e; }
      }
      if (best) { G.state.pointer.x = best.x; G.state.pointer.y = best.y; }
      G.state.firing = true;
      if (i % 91 === 0) G.fireRocket(G.state.pointer.x, G.state.pointer.y);
      if (i % 337 === 0) G.fireMissile(G.state.pointer.x, G.state.pointer.y);
      if (i % 701 === 0) G.fireEmp();
      if (G.state.mode === 'upgrade') G.advanceWave();
      if (G.state.mode === 'victory') G.nextMission();
      if (G.state.mode === 'over') G.start();
      G.step(1 / 60);
      if (i % 150 === 0) G.render();
      expect(G.state.heat).toBeGreaterThanOrEqual(0);
      expect(G.state.heat).toBeLessThanOrEqual(100);
      expect(G.state.hp).toBeLessThanOrEqual(G.state.hpMax);
      for (const name of Object.keys(G.pools)) {
        expect(G.pools[name].count()).toBeLessThanOrEqual(G.pools[name].cap);
      }
      expect(G.pools.particles.count()).toBeLessThanOrEqual(G.presets[G.state.quality].particles);
    }
    expect(G.state.kills).toBeGreaterThan(0);
    expect(G.state.score).toBeGreaterThan(0);
  });

  it('rotates between defend, escort and strike missions', () => {
    G.start();
    expect(G.state.missionType).toBe('defend');
    G.nextMission();
    expect(G.state.missionType).toBe('escort');
    expect(G.state.convoyX).toBe(80);
    G.nextMission();
    expect(G.state.missionType).toBe('strike');
    expect(G.state.strikeLeft).toBe(4);
    expect(G.pools.enemies.count()).toBe(4); // four destructible bunkers
  });

  it('models heat, ammunition, EMP and pooled damage', () => {
    G.start();
    const e = G.spawnEnemy('infantry', 400, 200, true);
    expect(e).toBeTruthy();
    G.damageAt(400, 200, 12, 999);
    expect(e.active).toBe(false);
    expect(G.state.kills).toBe(1);

    const r0 = G.state.rockets, m0 = G.state.missiles;
    G.fireRocket(300, 200);
    G.fireMissile(500, 200);
    expect(G.state.rockets).toBe(r0 - 1);
    expect(G.state.missiles).toBe(m0 - 1);

    const target = G.spawnEnemy('apc', 600, 300, true);
    G.fireEmp();
    expect(G.state.empCd).toBeGreaterThan(0);
    expect(target.frozen).toBeGreaterThan(0);
    G.fireEmp(); // cooldown blocks a second blast
    expect(G.state.empCd).toBeGreaterThan(20);
  });
});
