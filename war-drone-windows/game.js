/* =====================================================================
   WAR DRONE · LITE
   A tiny, offline, top-down "AC-130 / military drone" shooter inspired by
   "War Drone: 3D Shooting Games" (com.miniclip.drone1), rebuilt for the
   Lenovo 82YU / Athlon Silver 7120U / Radeon 610M / 8GB LPDDR5 machine:

   • Canvas 2D ONLY — no WebGL, no 3D engine, no shader compilation, so the
     2GB carved out of RAM for the iGPU and the shared-memory bandwidth are
     never touched by a second GPU context.
   • One thread, one rAF loop, fixed 60Hz timestep, max 2 catch-up steps.
   • Pooled objects with hard caps, no per-frame allocation in the hot path.
   • Internal render target 960x540 (eco) upscaled by CSS to 1920x1080/60Hz;
     DPR is deliberately ignored (never render at devicePixelRatio > 1).
   • Zero downloads, zero assets, zero fonts, zero network calls, zero writes
     except a few bytes of localStorage for the high score.
   • Adaptive quality: sustained <46 FPS steps the preset down automatically.

   Everything runs from file:// — no install, no admin, no virtualization.
   Windows edition: built alongside the materials extracted from
   War_Drone_500261_arm64_split.apk (com.miniclip.drone1, versionCode
   500261, config.arm64_v8a). See materials.html for the full report.
   ===================================================================== */
(function () {
  'use strict';

  // ---------------------------------------------------------------- constants
  const WORLD_W = 960;
  const WORLD_H = 540;
  const BASE = { x: 480, y: 488 };
  const STEP = 1 / 60;

  const PRESETS = {
    eco:      { label: 'חסכונית', scale: 1,    particles: 48,  scan: false, shadows: false, shake: false, hudHz: 8,  sound: false },
    balanced: { label: 'מאוזנת', scale: 1.25, particles: 100, scan: true,  shadows: true,  shake: false, hudHz: 10, sound: true },
    sharp:    { label: 'חדה',    scale: 1.5,  particles: 160, scan: true,  shadows: true,  shake: true,  hudHz: 12, sound: true },
  };
  const QUALITY_ORDER = ['eco', 'balanced', 'sharp'];

  const CAP = { enemies: 32, tracers: 16, rockets: 12, missiles: 6, particles: 160,
                texts: 20, shots: 40, explosions: 10 };

  // HP, speed (px/s), radius, impact damage, reward, armour, behaviour flags.
  const TYPES = {
    infantry: { hp: 20,  speed: 27, r: 7,  dmg: 3,  reward: 6,  color: '#d88963' },
    rocket:   { hp: 30,  speed: 22, r: 8,  dmg: 6,  reward: 11, color: '#e0a35a', shoot: true, rate: 4.2 },
    nest:     { hp: 65,  speed: 0,  r: 12, dmg: 0,  reward: 16, color: '#b6604e', shoot: true, rate: 3.4, stationary: true },
    apc:      { hp: 95,  speed: 33, r: 14, dmg: 8,  reward: 20, color: '#8f9c6b', armor: 0.35 },
    truck:    { hp: 55,  speed: 45, r: 13, dmg: 5,  reward: 14, color: '#9a8a63' },
    heli:     { hp: 105, speed: 78, r: 16, dmg: 0,  reward: 30, color: '#c58f78', flying: true, shoot: true, rate: 3.6 },
    drone:    { hp: 42,  speed: 95, r: 9,  dmg: 5,  reward: 22, color: '#b47fa8', flying: true },
    bunker:   { hp: 190, speed: 0,  r: 21, dmg: 0,  reward: 45, color: '#7f8573', armor: 0.3, stationary: true },
  };

  const MISSIONS = ['defend', 'escort', 'strike'];
  const OBJECTIVES = {
    defend: 'הגן על הבסיס · השמד את כל הגלים',
    escort: 'ליווי שיירה · החזק עד סוף המסלול',
    strike: 'תקיפה מתוזמנת · השמד את הבונקרים',
  };

  const UPGRADES = [
    { k: 'damage',   name: 'כיול תותח 25 מ"מ', desc: '18%+ נזק לירי הגאטלינג',           base: 70 },
    { k: 'cooling',  name: 'קירור מהיר',       desc: 'קירור מהיר יותר ופחות סחיפת כוונת', base: 65 },
    { k: 'rockets',  name: 'מחסנית Hydra',     desc: '2+ רקטות וטעינה מהירה יותר',       base: 60 },
    { k: 'missiles', name: 'טילי Hellfire',    desc: '1+ טיל מונחה בכל משימה',           base: 95 },
    { k: 'support',  name: 'יחידות סיוע',      desc: 'הכוחות על הקרקע יורים מהר יותר',   base: 75 },
    { k: 'repair',   name: 'תיקון ומיגון',     desc: '35+ בריאות לכוחות, 10+ מקסימום',  base: 55 },
  ];

  // ---------------------------------------------------------------- hardware
  const profile = (function () {
    const cores = navigator.hardwareConcurrency || 2;
    const memory = navigator.deviceMemory || 0;      // Chromium only; 0 on Edge if hidden
    const dpr = window.devicePixelRatio || 1;
    const sw = (window.screen && screen.width) || 1920;
    const sh = (window.screen && screen.height) || 1080;
    const ua = navigator.userAgent || '';
    const windows = /Windows NT 10\.0/.test(ua) || /Windows/i.test(navigator.platform || '');
    const weak = cores <= 2 || (memory > 0 && memory <= 8);
    // Windows 11 reports NT 10.0; the branded installer we adapted is a
    // Windows x64 .NET/WPF app, so the Windows path gets the eco preset too.
    return { cores, memory, dpr, windows, screen: sw + '×' + sh, weak,
             os: windows ? 'Windows 11/10 (NT 10.0, x64)' : (navigator.platform || 'other'),
             suggested: weak || windows ? 'eco' : 'balanced' };
  })();

  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const overlay = $('overlay');
  const toastEl = $('toast');

  let qualityOverride = null;
  try { qualityOverride = new URLSearchParams(location.search).get('quality'); } catch (_) {}
  const initialQuality = PRESETS[qualityOverride] ? qualityOverride : profile.suggested;

  // ---------------------------------------------------------------- state
  const S = {
    mode: 'menu',                     // menu | playing | upgrade | paused | over | victory
    quality: initialQuality,
    forced: !!qualityOverride,
    muted: true,
    mission: 1, wave: 1, wavesPerMission: 3, missionType: 'defend',
    score: 0, gold: 0, kills: 0, best: loadBest(),
    hp: 100, hpMax: 100,
    heat: 0, overheat: false, fireTimer: 0,
    rockets: 8, rocketMax: 8, rocketTimer: 0,
    missiles: 3, missileMax: 3,
    empCd: 0, flash: 0, shake: 0,
    upg: { damage: 0, cooling: 0, rockets: 0, missiles: 0, support: 0, repair: 0 },
    spawnQueue: [], spawnTimer: 0, waveTime: 0,
    convoyX: 80, strikeLeft: 0, timeLeft: 80,
    time: 0, toastTimer: 0, hudTimer: 0, menuTimer: 0, needsRender: true,
    pointer: { x: 480, y: 270 }, firing: false, keys: Object.create(null),
    fps: 60, frameEma: 16.7, slowFor: 0,
    debug: false, drawCalls: 0, activeCount: 0,
  };

  const TP = { x: BASE.x, y: BASE.y };          // current friendly target (no alloc)
  const allies = [
    { dx: -46, dy: -14, cd: 0.4 }, { dx: 46, dy: -14, cd: 0.9 }, { dx: 0, dy: 18, cd: 1.4 },
  ];

  // ---------------------------------------------------------------- pools
  function pool(cap, make) {
    const items = [];
    for (let i = 0; i < cap; i++) items.push(Object.assign({ active: false }, make()));
    return {
      items, cap,
      alloc() {
        for (let i = 0; i < cap; i++) if (!items[i].active) { items[i].active = true; return items[i]; }
        return null;
      },
      count() { let n = 0; for (let i = 0; i < cap; i++) if (items[i].active) n++; return n; },
      clear() { for (let i = 0; i < cap; i++) items[i].active = false; },
    };
  }
  const enemies    = pool(CAP.enemies,    () => ({ type: 'infantry', x: 0, y: 0, hp: 1, maxhp: 1, speed: 0, r: 8, dir: 1, shootT: 0, frozen: 0, hitFx: 0, phase: 0 }));
  const tracers    = pool(CAP.tracers,    () => ({ x1: 0, y1: 0, x2: 0, y2: 0, life: 0, color: '#fff' }));
  const rockets    = pool(CAP.rockets,    () => ({ x: 0, y: 0, tx: 0, ty: 0, t: 0, dur: 0.36 }));
  const missiles   = pool(CAP.missiles,   () => ({ x: 0, y: 0, tx: 0, ty: 0, vx: 0, vy: 0, life: 0, target: null }));
  const particles  = pool(CAP.particles,  () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 2, color: '#fff' }));
  const texts      = pool(CAP.texts,      () => ({ x: 0, y: 0, text: '', life: 0, color: '#fff' }));
  const shots      = pool(CAP.shots,      () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, dmg: 5 }));
  const explosions = pool(CAP.explosions, () => ({ x: 0, y: 0, r: 0, life: 0, max: 0.4 }));
  const pools = { enemies, tracers, rockets, missiles, particles, texts, shots, explosions };

  function clearAllPools() { for (const k in pools) pools[k].clear(); }

  // ---------------------------------------------------------------- helpers
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function preset() { return PRESETS[S.quality]; }
  function loadBest() { try { return Number(localStorage.getItem('wd-lite-best')) || 0; } catch (_) { return 0; } }
  function saveBest() { try { localStorage.setItem('wd-lite-best', String(S.best)); } catch (_) {} }
  function setText(id, v) { const el = $(id); if (el && el.textContent !== v) el.textContent = v; }
  function toast(msg, secs) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    S.toastTimer = secs || 1.8;
  }
  function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function setQuality(q, auto) {
    if (!PRESETS[q]) return;
    S.quality = q;
    if (!auto) S.forced = true;
    const p = PRESETS[q];
    canvas.width = Math.round(WORLD_W * p.scale);
    canvas.height = Math.round(WORLD_H * p.scale);
    ctx.setTransform(p.scale, 0, 0, p.scale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    if (p.sound === false) S.muted = true;
    S.needsRender = true;
    updateHud();
    if (S.mode === 'menu' || S.mode === 'paused') showOverlay();
  }

  // ---------------------------------------------------------------- terrain (drawn ONCE)
  let terrain = null;
  function buildTerrain() {
    const t = document.createElement('canvas');
    t.width = WORLD_W + 40; t.height = WORLD_H + 40;
    const c = t.getContext('2d');
    const r = seeded(0x5A5A);
    c.fillStyle = '#1a2722'; c.fillRect(0, 0, t.width, t.height);
    for (let i = 0; i < 90; i++) {
      const x = r() * t.width, y = r() * t.height, rad = 12 + r() * 90;
      c.fillStyle = r() > 0.5 ? 'rgba(52,68,52,0.16)' : 'rgba(12,22,20,0.20)';
      c.beginPath(); c.ellipse(x, y, rad, rad * (0.4 + r() * 0.5), r() * 3, 0, 6.283); c.fill();
    }
    // roads
    c.strokeStyle = 'rgba(126,124,96,0.22)'; c.lineWidth = 26;
    c.beginPath(); c.moveTo(-10, 330); c.bezierCurveTo(280, 300, 620, 370, 1010, 320); c.stroke();
    c.beginPath(); c.moveTo(180, -10); c.lineTo(300, 610); c.stroke();
    c.strokeStyle = 'rgba(20,30,26,0.5)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(-10, 330); c.bezierCurveTo(280, 300, 620, 370, 1010, 320); c.stroke();
    // recon grid
    c.strokeStyle = 'rgba(126,224,192,0.055)'; c.lineWidth = 1;
    for (let x = 0; x < t.width; x += 48) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, t.height); c.stroke(); }
    for (let y = 0; y < t.height; y += 48) { c.beginPath(); c.moveTo(0, y); c.lineTo(t.width, y); c.stroke(); }
    // structures & rocks
    for (let i = 0; i < 44; i++) {
      const x = r() * t.width, y = r() * t.height;
      if (r() > 0.45) {
        const w = 10 + r() * 26, h = 8 + r() * 18;
        c.fillStyle = 'rgba(96,104,88,0.30)'; c.fillRect(x, y, w, h);
        c.strokeStyle = 'rgba(180,190,160,0.10)'; c.strokeRect(x, y, w, h);
      } else {
        c.fillStyle = 'rgba(120,136,110,0.20)';
        c.beginPath(); c.arc(x, y, 2 + r() * 4, 0, 6.283); c.fill();
      }
    }
    return t;
  }

  // ---------------------------------------------------------------- audio (optional, generated)
  let audio = null;
  function blip(freq, dur, gain, type) {
    if (S.muted || !audio) return;
    try {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type || 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(gain, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
      o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + dur);
    } catch (_) {}
  }
  let lastShotSound = 0;
  function sound(kind) {
    if (S.muted) return;
    if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { return; } }
    if (kind === 'shot' && S.time - lastShotSound < 0.075) return;
    if (kind === 'shot') { lastShotSound = S.time; blip(140, 0.05, 0.018, 'sawtooth'); }
    else if (kind === 'boom') blip(60, 0.22, 0.045, 'square');
    else if (kind === 'emp') blip(420, 0.35, 0.03, 'sine');
    else if (kind === 'hit') blip(220, 0.08, 0.02, 'triangle');
  }

  // ---------------------------------------------------------------- HUD
  function updateHud() {
    const p = preset();
    setText('missionLabel', String(S.mission).padStart(2, '0'));
    setText('waveLabel', String(S.wave));
    setText('objective', OBJECTIVES[S.missionType]);
    setText('score', S.score.toLocaleString('he-IL'));
    setText('gold', String(S.gold));
    setText('best', S.best.toLocaleString('he-IL'));
    setText('baseText', Math.max(0, Math.ceil(S.hp)) + ' / ' + S.hpMax + (S.missionType === 'escort' ? ' · שיירה' : ''));
    setText('qualityTag', p.label + (S.forced ? '' : ' · אוטו'));
    setText('fps', String(S.fps));
    setText('renderSize', canvas.width + '×' + canvas.height);
    $('baseBar').style.width = clamp(S.hp / S.hpMax * 100, 0, 100) + '%';
    $('baseBar').style.background = S.hp / S.hpMax < 0.35 ? 'var(--red)' : 'var(--teal)';
    $('heatBar').style.width = S.heat + '%';
    setText('aGatling', S.overheat ? 'התחממות! ממתין לקירור' : 'חום ' + Math.round(S.heat) + '%');
    setText('aRocket', S.rockets + ' / ' + S.rocketMax);
    setText('aMissile', S.missiles + ' / ' + S.missileMax);
    setText('aEmp', S.empCd > 0 ? 'טעינה ' + Math.ceil(S.empCd) + 'ש״' : 'מוכן');
    $('wGatling').classList.toggle('hot', S.overheat);
    $('wEmp').classList.toggle('active', S.empCd <= 0);
    $('muteBtn').textContent = S.muted ? '🔇' : '🔊';
    if (S.debug) {
      $('debug').textContent =
        'מערכת: ' + profile.os + ' · ' + profile.screen + ' @ 60Hz\n' +
        'פרופיל: ' + profile.cores + ' ליבות · ' + (profile.memory || '?') + 'GB · DPR ' + profile.dpr + '\n' +
        'איכות: ' + p.label + ' · רינדור ' + canvas.width + '×' + canvas.height + ' · ' + S.fps + ' FPS\n' +
        'זיכרון ציור: ' + Math.round(canvas.width * canvas.height * 4 / 1024) + 'KB (קנבס יחיד)\n' +
        'ישויות פעילות: ' + S.activeCount + ' / ' + p.particles + ' חלקיקים\n' +
        'בריכות: ' + Object.keys(pools).map(k => k + ' ' + pools[k].count()).join(' · ');
    }
  }

  // ---------------------------------------------------------------- overlays
  function qualityRow() {
    return '<div class="quality-row">' + QUALITY_ORDER.map(q =>
      '<button data-action="setQuality" data-value="' + q + '" class="' + (S.quality === q ? 'on' : '') + '">' +
      PRESETS[q].label + ' · ' + Math.round(WORLD_W * PRESETS[q].scale) + '×' + Math.round(WORLD_H * PRESETS[q].scale) + '</button>'
    ).join('') + '</div>';
  }
  function hardwareChips() {
    return '<div class="chips">' +
      '<span class="chip">' + profile.cores + ' ליבות / ' + profile.cores + ' Threads</span>' +
      '<span class="chip">' + (profile.memory || 8) + 'GB RAM (~6GB זמין)</span>' +
      '<span class="chip">Radeon 610M · משותף</span>' +
      '<span class="chip">' + profile.screen + ' @ 60Hz</span>' +
      '<span class="chip">' + profile.os + '</span>' +
      '<span class="chip warn">ללא WebGL · ללא VM · ללא אינטרנט</span>' +
      '</div>';
  }
  function showOverlay() {
    let html = '';
    if (S.mode === 'menu') {
      html = '<div class="card"><h1>WAR DRONE · LITE</h1>' +
        '<div class="sub">גרסת שדה קרב דו־ממדית, offline, מותאמת ל־Lenovo 82YU</div>' +
        hardwareChips() +
        '<div class="cols"><div><h3>מה יש כאן</h3><ul>' +
        '<li>תותח 25 מ"מ עם חום, קירור וסחיפת כוונת</li>' +
        '<li>רקטות Hydra 70, טילי Hellfire מונחים ו־EMP</li>' +
        '<li>גלים, משימות הגנה / ליווי שיירה / תקיפה</li>' +
        '<li>יחידות סיוע AI, זהב, שדרוגים ושיא אישי</li></ul></div>' +
        '<div><h3>מה הורדנו בשביל החומרה</h3><ul>' +
        '<li>מנוע תלת־ממד, טקסטורות ו־shaders</li>' +
        '<li>Google Play Games + וירטואליזציה (crosvm)</li>' +
        '<li>דרישת 4 ליבות, 10GB פנויים וחיבור קבוע</li>' +
        '<li>פרסומות, רכישות וסנכרון ענן</li></ul></div></div>' +
        '<p>בחר פרופיל איכות (ברירת המחדל נבחרה לפי המעבד והזיכרון):</p>' + qualityRow() +
        '<button class="btn wide" data-action="start">התחל משימה ▶</button>' +
        '<div class="keys">עכבר / מגע = כוונת וירי · לחצן ימני = רקטה · 1/2/3/E = נשקים<br>' +
        'WASD / חצים = הזזת כוונת · J = ירי · K = רקטה · רווח = טיל · P = השהיה · M = שמע · F3 = אבחון</div></div>';
    } else if (S.mode === 'paused') {
      html = '<div class="card"><h2>⏸ המשימה מושהית</h2><p>הלולאה עוצרת לגמרי — 0% מעבד כשהחלון מטושטש.</p>' +
        qualityRow() +
        '<button class="btn" data-action="resume">המשך ▶</button>' +
        '<button class="btn ghost" data-action="restart">משימה חדשה</button></div>';
    } else if (S.mode === 'upgrade') {
      const picks = upgradeChoices();
      html = '<div class="card"><h2>✔ גל ' + S.wave + ' הושלם</h2>' +
        '<div class="sub">זהב זמין: ' + S.gold + ' · בחר שדרוג אחד</div>' +
        '<div class="upgrades">' + picks.map((u, i) =>
          '<button class="upgrade" data-action="upgrade" data-value="' + u.k + '"' + (S.gold < u.cost ? ' disabled' : '') + '>' +
          '<b>' + (i + 1) + '. ' + u.name + '</b><span>' + u.desc + '</span><em>' + u.cost + ' זהב</em></button>'
        ).join('') + '</div>' +
        '<button class="btn ghost" data-action="skip">דלג והמשך לגל הבא</button>' +
        '<div class="keys">מקשי 1–3 בוחרים שדרוג · Enter מדלג</div></div>';
    } else if (S.mode === 'victory') {
      html = '<div class="card"><h2>✦ משימה ' + S.mission + ' הושלמה</h2>' +
        '<div class="sub">' + OBJECTIVES[S.missionType] + '</div>' +
        '<div class="big-score">' + S.score.toLocaleString('he-IL') + '</div>' +
        '<p>הפלות: ' + S.kills + ' · זהב: ' + S.gold + ' · בונוס משימה: +120 זהב</p>' +
        '<button class="btn wide" data-action="nextMission">המשימה הבאה ▶</button></div>';
    } else if (S.mode === 'over') {
      html = '<div class="card"><h2 style="color:var(--red)">✖ המשימה נכשלה</h2>' +
        '<p>' + (S.failReason || 'הכוחות נפגעו') + '</p>' +
        '<div class="big-score">' + S.score.toLocaleString('he-IL') + '</div>' +
        '<p>משימה ' + S.mission + ' · גל ' + S.wave + ' · ' + S.kills + ' הפלות · שיא ' + S.best.toLocaleString('he-IL') + '</p>' +
        '<button class="btn wide" data-action="restart">נסה שוב ▶</button></div>';
    }
    overlay.innerHTML = html;
    overlay.classList.toggle('open', S.mode !== 'playing');
    S.needsRender = true;
  }
  function upgradeChoices() {
    const offset = ((S.wave - 1) * 2 + S.mission) % UPGRADES.length;
    const out = [];
    for (let i = 0; i < 3; i++) {
      const u = UPGRADES[(offset + i) % UPGRADES.length];
      const lvl = S.upg[u.k] || 0;
      out.push({ k: u.k, name: u.name, desc: u.desc, cost: u.base + lvl * 45 });
    }
    return out;
  }

  // ---------------------------------------------------------------- mission setup
  function startGame() {
    S.mode = 'playing';
    S.mission = 1; S.wave = 1; S.score = 0; S.gold = 0; S.kills = 0;
    S.upg = { damage: 0, cooling: 0, rockets: 0, missiles: 0, support: 0, repair: 0 };
    S.rocketMax = 8; S.missileMax = 3; S.hpMax = 100; S.hp = 100;
    S.empCd = 0; S.flash = 0; S.shake = 0;
    clearAllPools();
    beginMission();
    showOverlay();
    updateHud();
  }
  function beginMission() {
    S.missionType = MISSIONS[(S.mission - 1) % MISSIONS.length];
    S.wavesPerMission = Math.min(3 + Math.floor((S.mission - 1) / 3), 5);
    S.wave = 1;
    // The convoy is a bigger, softer target than a fortified base.
    S.hpMax = 100 + S.upg.repair * 10 + (S.missionType === 'escort' ? 40 : 0);
    S.hp = Math.min(S.hpMax, S.hp + 25);
    S.convoyX = 80; S.timeLeft = 80; S.strikeLeft = 0;
    S.rockets = S.rocketMax; S.missiles = S.missileMax;
    S.heat = 0; S.overheat = false;
    clearAllPools();
    if (S.missionType === 'strike') {
      const spots = [[170, 150], [430, 110], [720, 165], [860, 300], [330, 290]];
      for (let i = 0; i < 4; i++) spawnEnemy('bunker', spots[i][0], spots[i][1], true);
      S.strikeLeft = 4;
    }
    startWave();
    toast('משימה ' + S.mission + ' · ' + OBJECTIVES[S.missionType], 2.4);
  }
  function spawnPool(wave, mission) {
    const names = ['infantry', 'truck'];
    if (wave >= 2 || mission >= 2) names.push('rocket', 'apc');
    if (wave >= 3 || mission >= 3) names.push('nest', 'heli');
    if (wave >= 4 || mission >= 4) names.push('drone');
    return names;
  }
  function buildSpawnList() {
    const n = Math.min(7 + S.wave * 3 + S.mission * 2, 26);
    const names = spawnPool(S.wave, S.mission);
    const list = [];
    for (let i = 0; i < n; i++) list.push({ type: names[Math.floor(Math.random() * names.length)], side: Math.floor(Math.random() * 4) });
    return list;
  }
  function startWave() {
    S.waveTime = 0;
    S.spawnTimer = 0.9;
    S.spawnQueue = S.missionType === 'escort' ? [] : buildSpawnList();
    if (S.missionType !== 'escort') toast('גל ' + S.wave + ' / ' + S.wavesPerMission, 1.5);
  }
  function spawnFromQueue(dt) {
    if (!S.spawnQueue.length) return;
    S.spawnTimer -= dt;
    if (S.spawnTimer > 0) return;
    if (enemies.count() >= 26) { S.spawnTimer = 0.25; return; }
    const s = S.spawnQueue.shift();
    spawnEnemy(s.type, ...edgePoint(s.side));
    S.spawnTimer = clamp(0.85 - S.wave * 0.04 - S.mission * 0.02, 0.35, 0.9);
  }
  function continuousSpawn(dt) {
    S.spawnTimer -= dt;
    if (S.spawnTimer > 0 || enemies.count() >= 24) return;
    const names = spawnPool(S.wave, S.mission);
    spawnEnemy(names[Math.floor(Math.random() * names.length)], ...edgePoint(Math.floor(Math.random() * 4)));
    S.spawnTimer = clamp(1.5 - S.mission * 0.08, 0.6, 1.5);
    S.wave = 1 + Math.floor(S.waveTime / 22);
  }
  function edgePoint(side) {
    if (side === 0) return [rand(40, 920), rand(-20, -8)];
    if (side === 1) return [rand(-20, -8), rand(50, 400)];
    if (side === 2) return [rand(968, 980), rand(50, 400)];
    return [rand(40, 920), rand(548, 560)];
  }
  function spawnEnemy(type, x, y, stationary) {
    const e = enemies.alloc();
    if (!e) return null;
    const d = TYPES[type];
    const scale = 1 + (S.mission - 1) * 0.16 + (S.wave - 1) * 0.05;
    e.type = type; e.x = x; e.y = y;
    e.hp = e.maxhp = Math.round(d.hp * scale);
    e.speed = d.speed * (1 + (S.mission - 1) * 0.035);
    e.r = d.r; e.dir = Math.random() > 0.5 ? 1 : -1;
    e.shootT = rand(1, 3); e.frozen = 0; e.hitFx = 0; e.phase = rand(0, 6.28);
    if (d.stationary && !stationary) { e.x = clamp(x, 40, 920); e.y = clamp(y, 60, 360); }
    return e;
  }

  // ---------------------------------------------------------------- damage & effects
  function activeEnemies() { return enemies.count(); }
  function targetPos() {
    if (S.missionType === 'escort') { TP.x = S.convoyX; TP.y = 300; }
    else { TP.x = BASE.x; TP.y = BASE.y; }
    return TP;
  }
  function damageHp(d) {
    S.hp -= d;
    S.flash = Math.max(S.flash, 0.12);
    if (S.hp <= 0) { S.hp = 0; gameOver(S.missionType === 'escort' ? 'השיירה הושמדה' : 'הבסיס נפגע'); }
  }
  function hurtEnemy(e, dmg) {
    const d = TYPES[e.type];
    e.hp -= dmg * (1 - (d.armor || 0));
    e.hitFx = 0.1;
    if (e.hp <= 0) killEnemy(e);
  }
  function killEnemy(e) {
    e.active = false;
    const d = TYPES[e.type];
    S.kills++; S.score += d.reward * 10; S.gold += Math.ceil(d.reward / 2);
    if (S.score > S.best) { S.best = S.score; saveBest(); }
    if (e.type === 'bunker' && S.missionType === 'strike') S.strikeLeft = Math.max(0, S.strikeLeft - 1);
    addParticles(e.x, e.y, 7, d.color, 65);
    const t = texts.alloc();
    if (t) { t.x = e.x; t.y = e.y - 10; t.text = '+' + d.reward * 10; t.life = 0.9; t.color = '#ffd27a'; }
    sound('hit');
  }
  function damageAt(x, y, radius, dmg) {
    for (let i = 0; i < CAP.enemies; i++) {
      const e = enemies.items[i];
      if (!e.active) continue;
      const dx = e.x - x, dy = e.y - y;
      const dist2 = dx * dx + dy * dy;
      const reach = radius + e.r;
      if (dist2 < reach * reach) {
        const falloff = 1 - Math.sqrt(dist2) / (reach * 1.6);
        hurtEnemy(e, dmg * clamp(falloff, 0.45, 1));
      }
    }
  }
  function addParticles(x, y, n, color, speed) {
    const limit = preset().particles;
    let used = particles.count();
    if (used >= limit) return;
    for (let i = 0; i < n; i++) {
      if (used >= limit) break;
      const p = particles.alloc();
      if (!p) break;
      used++;
      const a = Math.random() * 6.283, v = speed * (0.35 + Math.random() * 0.8);
      p.x = x; p.y = y; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v;
      p.life = p.max = 0.3 + Math.random() * 0.45;
      p.size = 1.5 + Math.random() * 2.5; p.color = color;
    }
  }
  function explode(x, y, r, dmg) {
    damageAt(x, y, r, dmg);
    const ex = explosions.alloc();
    if (ex) { ex.x = x; ex.y = y; ex.r = r; ex.life = ex.max = 0.38; }
    addParticles(x, y, 12, '#ffb454', 120);
    if (preset().shake) S.shake = 5;
    sound('boom');
  }
  function addTracer(x1, y1, x2, y2, color) {
    const t = tracers.alloc();
    if (t) { t.x1 = x1; t.y1 = y1; t.x2 = x2; t.y2 = y2; t.life = 0.09; t.color = color; }
  }

  // ---------------------------------------------------------------- weapons
  function fireGatling() {
    if (S.overheat) return;
    const drift = Math.max(1.5, 3.5 + S.heat * 0.14 - S.upg.cooling * 1.2);
    const ix = clamp(S.pointer.x + rand(-drift, drift) * 2, 4, WORLD_W - 4);
    const iy = clamp(S.pointer.y + rand(-drift, drift) * 2, 4, WORLD_H - 4);
    addTracer(clamp(S.pointer.x - 130, 0, WORLD_W), -24, ix, iy, '#ffe6a6');
    damageAt(ix, iy, 11, 13 * (1 + S.upg.damage * 0.18));
    S.heat = Math.min(100, S.heat + 6.5);
    if (S.heat >= 100) { S.overheat = true; toast('התחממות יתר — קירור', 1.2); }
    addParticles(ix, iy, 2, '#ffd27a', 35);
    sound('shot');
  }
  function fireRocket(x, y) {
    if (S.rockets <= 0) return;
    const p = rockets.alloc(); if (!p) return;
    S.rockets--;
    p.x = clamp(x - 150, 0, WORLD_W); p.y = -30;
    p.tx = clamp(x, 0, WORLD_W); p.ty = clamp(y, 0, WORLD_H);
    p.t = 0; p.dur = 0.36;
    addTracer(p.x, p.y, p.tx, p.ty, 'rgba(255,180,84,0.35)');
  }
  function fireMissile(x, y) {
    if (S.missiles <= 0) return;
    const p = missiles.alloc(); if (!p) return;
    S.missiles--;
    p.x = clamp(x - 190, 0, WORLD_W); p.y = -30;
    p.tx = clamp(x, 0, WORLD_W); p.ty = clamp(y, 0, WORLD_H);
    p.vx = 0; p.vy = 300; p.life = 3.2; p.target = null;
    let best = null, bestD = 190 * 190;
    for (let i = 0; i < CAP.enemies; i++) {
      const e = enemies.items[i];
      if (!e.active) continue;
      const dx = e.x - x, dy = e.y - y, d2 = dx * dx + dy * dy;
      if (d2 < bestD) { bestD = d2; best = e; }
    }
    p.target = best;
    toast('HELLFIRE · נעילה', 0.9);
  }
  function fireEmp() {
    if (S.empCd > 0) return;
    S.empCd = 24; S.flash = 0.35;
    for (let i = 0; i < CAP.enemies; i++) {
      const e = enemies.items[i];
      if (!e.active) continue;
      e.frozen = 2.6;
      if (TYPES[e.type].flying) hurtEnemy(e, 35);
    }
    addParticles(480, 270, 20, '#7ee0c0', 220);
    sound('emp');
    toast('EMP · אויבים מושבתים', 1.4);
  }

  // ---------------------------------------------------------------- simulation step
  function updateAim(dt) {
    const k = S.keys, v = 430 * dt;
    if (k.KeyA || k.ArrowLeft) S.pointer.x -= v;
    if (k.KeyD || k.ArrowRight) S.pointer.x += v;
    if (k.KeyW || k.ArrowUp) S.pointer.y -= v;
    if (k.KeyS || k.ArrowDown) S.pointer.y += v;
    S.pointer.x = clamp(S.pointer.x, 6, WORLD_W - 6);
    S.pointer.y = clamp(S.pointer.y, 6, WORLD_H - 6);
  }
  function updateWeapons(dt) {
    const cooling = 24 + S.upg.cooling * 8;
    S.heat = Math.max(0, S.heat - cooling * dt);
    if (S.overheat && S.heat <= 35) S.overheat = false;
    if (S.empCd > 0) S.empCd = Math.max(0, S.empCd - dt);
    S.fireTimer -= dt;
    if ((S.firing || S.keys.KeyJ) && S.fireTimer <= 0 && !S.overheat) { fireGatling(); S.fireTimer = 0.08; }
    if (S.keys.KeyK && S.fireTimer <= 0) { fireRocket(S.pointer.x, S.pointer.y); S.fireTimer = 0.4; }
    if (S.rockets < S.rocketMax) {
      S.rocketTimer -= dt;
      if (S.rocketTimer <= 0) { S.rockets++; S.rocketTimer = Math.max(1.4, 3.4 - S.upg.rockets * 0.35); }
    }
  }
  function updateEnemies(dt) {
    const t = targetPos();
    for (let i = 0; i < CAP.enemies; i++) {
      const e = enemies.items[i];
      if (!e.active) continue;
      const d = TYPES[e.type];
      if (e.hitFx > 0) e.hitFx -= dt;
      if (e.frozen > 0) { e.frozen -= dt; continue; }
      if (d.flying) {
        e.x += e.dir * e.speed * dt;
        e.y += Math.sin(S.time * 2 + e.phase) * 16 * dt;
        if (e.x < -40 || e.x > WORLD_W + 40) { e.active = false; continue; }
      } else if (!d.stationary) {
        const dx = t.x - e.x, dy = t.y - e.y;
        const len = Math.sqrt(dx * dx + dy * dy) || 1;
        e.x += dx / len * e.speed * dt;
        e.y += dy / len * e.speed * dt;
        if (len < e.r + 22) {
          e.active = false;
          damageHp(d.dmg);
          addParticles(e.x, e.y, 6, '#ff6b62', 60);
          continue;
        }
      }
      if (d.shoot) {
        e.shootT -= dt;
        if (e.shootT <= 0) {
          const dx = t.x - e.x, dy = t.y - e.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 430) {
            const s = shots.alloc();
            if (s) {
              s.x = e.x; s.y = e.y;
              s.vx = dx / dist * 115; s.vy = dy / dist * 115;
              s.life = 4; s.dmg = Math.round(3 + S.mission * 0.4);
            }
          }
          e.shootT = d.rate + rand(-0.4, 0.6);
        }
      }
    }
  }
  function updateAllies(dt) {
    const t = targetPos();
    for (let a = 0; a < allies.length; a++) {
      const ally = allies[a];
      ally.cd -= dt;
      if (ally.cd > 0) continue;
      ally.cd = Math.max(0.55, 1.4 - S.upg.support * 0.13);
      let best = null, bestD = 320 * 320;
      for (let i = 0; i < CAP.enemies; i++) {
        const e = enemies.items[i];
        if (!e.active) continue;
        const dx = e.x - (t.x + ally.dx), dy = e.y - (t.y + ally.dy);
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) { bestD = d2; best = e; }
      }
      if (best) {
        addTracer(t.x + ally.dx, t.y + ally.dy, best.x, best.y, 'rgba(126,224,192,0.65)');
        hurtEnemy(best, 12 + S.upg.support * 4);
      }
    }
  }
  function updateProjectiles(dt) {
    const t = targetPos();
    for (let i = 0; i < CAP.shots; i++) {
      const s = shots.items[i];
      if (!s.active) continue;
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      const dx = s.x - t.x, dy = s.y - t.y;
      if (dx * dx + dy * dy < 24 * 24) { s.active = false; damageHp(s.dmg); addParticles(s.x, s.y, 3, '#ff6b62', 50); }
      else if (s.life <= 0 || s.x < -30 || s.x > WORLD_W + 30 || s.y < -30 || s.y > WORLD_H + 30) s.active = false;
    }
    for (let i = 0; i < CAP.rockets; i++) {
      const p = rockets.items[i];
      if (!p.active) continue;
      p.t += dt;
      const f = clamp(p.t / p.dur, 0, 1);
      p.x = p.x + (p.tx - p.x) * Math.min(1, dt / Math.max(0.001, p.dur - p.t + dt));
      p.y = p.y + (p.ty - p.y) * Math.min(1, dt / Math.max(0.001, p.dur - p.t + dt));
      if (f >= 1 || (Math.abs(p.x - p.tx) < 3 && Math.abs(p.y - p.ty) < 3)) {
        p.active = false;
        explode(p.tx, p.ty, 58, 78);
      }
    }
    for (let i = 0; i < CAP.missiles; i++) {
      const m = missiles.items[i];
      if (!m.active) continue;
      if (m.target && m.target.active) { m.tx = m.target.x; m.ty = m.target.y; }
      const dx = m.tx - m.x, dy = m.ty - m.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const speed = 330;
      m.vx += (dx / len * speed - m.vx) * Math.min(1, dt * 4);
      m.vy += (dy / len * speed - m.vy) * Math.min(1, dt * 4);
      m.x += m.vx * dt; m.y += m.vy * dt; m.life -= dt;
      if (preset().scan && particles.count() < preset().particles) addParticles(m.x, m.y, 1, '#ffd27a', 20);
      if (len < 16 || m.life <= 0) { m.active = false; explode(m.tx, m.ty, 46, 230); }
    }
  }
  function updateEffects(dt) {
    for (let i = 0; i < CAP.tracers; i++) { const t = tracers.items[i]; if (t.active) { t.life -= dt; if (t.life <= 0) t.active = false; } }
    for (let i = 0; i < CAP.particles; i++) {
      const p = particles.items[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
    }
    for (let i = 0; i < CAP.texts; i++) { const t = texts.items[i]; if (t.active) { t.life -= dt; t.y -= 18 * dt; if (t.life <= 0) t.active = false; } }
    for (let i = 0; i < CAP.explosions; i++) { const e = explosions.items[i]; if (e.active) { e.life -= dt; if (e.life <= 0) e.active = false; } }
    if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 2.2);
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 20);
    if (S.toastTimer > 0) {
      S.toastTimer -= dt;
      if (S.toastTimer <= 0) toastEl.classList.remove('show');
    }
  }
  function step(dt) {
    if (S.mode !== 'playing') return;
    S.time += dt;
    S.waveTime += dt;
    updateAim(dt);
    updateWeapons(dt);
    if (S.missionType === 'escort') {
      S.convoyX = Math.min(880, S.convoyX + 10 * dt);
      continuousSpawn(dt);
    } else spawnFromQueue(dt);
    updateEnemies(dt);
    if (S.mode !== 'playing') return;    // an impact may have just ended the mission
    updateAllies(dt);
    updateProjectiles(dt);
    updateEffects(dt);
    S.fps = Math.round(1000 / S.frameEma);
    S.activeCount = enemies.count() + particles.count() + tracers.count() + shots.count();

    if (S.mode !== 'playing') return;      // damageHp may have ended the game
    if (S.missionType === 'strike') {
      S.timeLeft -= dt;
      setText('objective', OBJECTIVES.strike + ' · ' + S.strikeLeft + ' בונקרים · ' + Math.max(0, Math.ceil(S.timeLeft)) + 'ש״');
      if (S.timeLeft <= 0) { gameOver('נגמר הזמן לפני השמדת הבונקרים'); return; }
      if (S.strikeLeft === 0) { finishMission(); return; }
    } else if (S.missionType === 'escort') {
      if (S.convoyX >= 880) { finishMission(); return; }
      setText('objective', OBJECTIVES.escort + ' · ' + Math.round((S.convoyX - 80) / 8) + '%');
    }
    if (S.missionType !== 'escort' && !S.spawnQueue.length && activeEnemies() === 0) {
      if (S.wave >= S.wavesPerMission && S.missionType !== 'strike') { finishMission(); return; }
      S.mode = 'upgrade';
      showOverlay();
    }
  }

  // ---------------------------------------------------------------- transitions
  function finishMission() {
    S.gold += 120; S.score += 500;
    if (S.score > S.best) { S.best = S.score; saveBest(); }
    S.mode = 'victory';
    S.firing = false;
    showOverlay(); updateHud();
  }
  function nextMission() {
    S.mission++;
    S.mode = 'playing';
    beginMission();
    showOverlay(); updateHud();
  }
  function gameOver(reason) {
    S.failReason = reason;
    S.mode = 'over'; S.firing = false;
    showOverlay(); updateHud();
  }
  function chooseUpgrade(k) {
    const picks = upgradeChoices();
    const pick = picks.find(u => u.k === k);
    if (!pick || S.gold < pick.cost) return;
    S.gold -= pick.cost;
    S.upg[k] = (S.upg[k] || 0) + 1;
    if (k === 'rockets') { S.rocketMax += 2; S.rockets = S.rocketMax; }
    if (k === 'missiles') { S.missileMax += 1; S.missiles = S.missileMax; }
    if (k === 'repair') { S.hpMax += 10; S.hp = Math.min(S.hpMax, S.hp + 35); }
    toast('שדרוג: ' + pick.name, 1.4);
    advanceWave();
  }
  function advanceWave() {
    S.wave++;
    S.mode = 'playing';
    S.rockets = Math.min(S.rocketMax, S.rockets + 2);
    startWave();
    showOverlay(); updateHud();
  }
  function togglePause() {
    if (S.mode === 'playing') { S.mode = 'paused'; S.firing = false; }
    else if (S.mode === 'paused') S.mode = 'playing';
    else return;
    showOverlay();
  }

  // ---------------------------------------------------------------- rendering
  function drawEnemy(e) {
    const d = TYPES[e.type];
    const c = e.hitFx > 0 ? '#ffffff' : (e.frozen > 0 ? '#8fd8ff' : d.color);
    ctx.save();
    ctx.translate(e.x, e.y);
    if (preset().shadows) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.ellipse(3, 5, e.r * 1.1, e.r * 0.6, 0, 0, 6.283); ctx.fill();
    }
    ctx.fillStyle = c;
    ctx.strokeStyle = 'rgba(10,20,16,0.7)'; ctx.lineWidth = 1.5;
    if (e.type === 'infantry' || e.type === 'rocket') {
      ctx.beginPath(); ctx.arc(0, 0, e.r, 0, 6.283); ctx.fill(); ctx.stroke();
      if (e.type === 'rocket') { ctx.fillStyle = '#3a2418'; ctx.fillRect(-2, -e.r - 4, 4, 5); }
    } else if (e.type === 'nest' || e.type === 'bunker') {
      ctx.fillRect(-e.r, -e.r * 0.7, e.r * 2, e.r * 1.4); ctx.strokeRect(-e.r, -e.r * 0.7, e.r * 2, e.r * 1.4);
      ctx.fillStyle = 'rgba(10,20,16,0.55)'; ctx.fillRect(-e.r * 0.35, -e.r * 0.7, e.r * 0.7, e.r * 0.35);
    } else if (e.type === 'heli') {
      ctx.fillRect(-e.r, -5, e.r * 2, 10);
      ctx.fillStyle = 'rgba(220,220,200,0.55)';
      ctx.fillRect(-e.r * 1.4, -1.5, e.r * 2.8, 3);
      ctx.fillRect(-1.5, -e.r * 1.3, 3, e.r * 2.6);
    } else if (e.type === 'drone') {
      ctx.beginPath(); ctx.moveTo(0, -e.r); ctx.lineTo(e.r, e.r * 0.6); ctx.lineTo(0, e.r * 0.2); ctx.lineTo(-e.r, e.r * 0.6); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      ctx.fillRect(-e.r, -e.r * 0.65, e.r * 2, e.r * 1.3); ctx.strokeRect(-e.r, -e.r * 0.65, e.r * 2, e.r * 1.3);
      ctx.fillStyle = 'rgba(10,20,16,0.45)'; ctx.fillRect(-e.r * 0.6, -e.r * 0.3, e.r * 1.2, e.r * 0.6);
    }
    if (e.hp < e.maxhp && d.hp > 40) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(-e.r, -e.r - 8, e.r * 2, 3);
      ctx.fillStyle = '#ff6b62'; ctx.fillRect(-e.r, -e.r - 8, e.r * 2 * clamp(e.hp / e.maxhp, 0, 1), 3);
    }
    if (e.frozen > 0) { ctx.strokeStyle = 'rgba(143,216,255,0.8)'; ctx.beginPath(); ctx.arc(0, 0, e.r + 4, 0, 6.283); ctx.stroke(); }
    ctx.restore();
  }
  function drawFriendly() {
    const t = targetPos();
    if (S.missionType === 'escort') {
      for (let i = 0; i < 3; i++) {
        const x = t.x - i * 34, y = t.y;
        ctx.fillStyle = '#4fbfa6'; ctx.fillRect(x - 12, y - 8, 24, 16);
        ctx.fillStyle = '#0b201c'; ctx.fillRect(x - 5, y - 4, 10, 8);
      }
      // route
      ctx.strokeStyle = 'rgba(126,224,192,0.25)'; ctx.setLineDash([7, 9]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(60, t.y + 24); ctx.lineTo(900, t.y + 24); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(126,224,192,0.75)'; ctx.font = '12px monospace';
      ctx.fillText('► יעד', 866, t.y + 44);
    } else {
      ctx.strokeStyle = 'rgba(126,224,192,0.35)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(t.x, t.y, 26, 0, 6.283); ctx.stroke();
      ctx.fillStyle = '#2f8f7d'; ctx.beginPath(); ctx.arc(t.x, t.y, 16, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#d9fff1'; ctx.fillRect(t.x - 2, t.y - 9, 4, 18); ctx.fillRect(t.x - 9, t.y - 2, 18, 4);
      ctx.strokeStyle = 'rgba(126,224,192,0.18)';
      ctx.beginPath(); ctx.arc(t.x, t.y, 44, 0, 6.283); ctx.stroke();
    }
    for (let a = 0; a < allies.length; a++) {
      const ally = allies[a];
      ctx.fillStyle = '#7ee0c0';
      ctx.beginPath();
      ctx.moveTo(t.x + ally.dx, t.y + ally.dy - 6);
      ctx.lineTo(t.x + ally.dx + 5, t.y + ally.dy);
      ctx.lineTo(t.x + ally.dx, t.y + ally.dy + 6);
      ctx.lineTo(t.x + ally.dx - 5, t.y + ally.dy);
      ctx.closePath(); ctx.fill();
    }
  }
  function drawReticle() {
    const x = S.pointer.x, y = S.pointer.y;
    const drift = Math.max(1.5, 3.5 + S.heat * 0.14 - S.upg.cooling * 1.2);
    ctx.strokeStyle = S.overheat ? 'rgba(255,107,98,0.95)' : 'rgba(126,224,192,0.9)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(x, y, 15 + drift, 0, 6.283); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 26, y); ctx.lineTo(x - 8, y); ctx.moveTo(x + 8, y); ctx.lineTo(x + 26, y);
    ctx.moveTo(x, y - 26); ctx.lineTo(x, y - 8); ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 26);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(x - 1, y - 1, 2, 2);
    // light-weight targeting drift ring: shows why long bursts get less accurate
    ctx.strokeStyle = 'rgba(255,180,84,0.10)';
    ctx.beginPath(); ctx.arc(x, y, 15 + drift * 2.4, 0, 6.283); ctx.stroke();
  }
  function render() {
    const p = preset();
    S.drawCalls = 0;
    ctx.setTransform(p.scale, 0, 0, p.scale, 0, 0);
    const driftX = Math.sin(S.time * 0.12) * 8, driftY = Math.cos(S.time * 0.09) * 6;
    const sx = p.shake ? rand(-S.shake, S.shake) : 0, sy = p.shake ? rand(-S.shake, S.shake) : 0;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.drawImage(terrain, -20 - driftX, -20 - driftY); S.drawCalls++;
    if (p.scan) {
      const sweepY = (S.time * 42) % (WORLD_H + 120) - 60;
      ctx.fillStyle = 'rgba(126,224,192,0.045)'; ctx.fillRect(0, sweepY - 9, WORLD_W, 18);
      ctx.strokeStyle = 'rgba(126,224,192,0.12)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, sweepY); ctx.lineTo(WORLD_W, sweepY); ctx.stroke();
    }
    drawFriendly();
    for (let i = 0; i < CAP.enemies; i++) { const e = enemies.items[i]; if (e.active) drawEnemy(e); }
    ctx.fillStyle = '#ff6b62';
    for (let i = 0; i < CAP.shots; i++) { const s = shots.items[i]; if (s.active) ctx.fillRect(s.x - 2, s.y - 2, 4, 4); }
    for (let i = 0; i < CAP.tracers; i++) {
      const t = tracers.items[i];
      if (!t.active) continue;
      ctx.strokeStyle = t.color; ctx.lineWidth = t.color.indexOf('rgba') === 0 ? 2 : 1.2;
      ctx.globalAlpha = clamp(t.life / 0.09, 0, 1);
      ctx.beginPath(); ctx.moveTo(t.x1, t.y1); ctx.lineTo(t.x2, t.y2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < CAP.rockets; i++) { const r = rockets.items[i]; if (r.active) { ctx.fillStyle = '#ffd27a'; ctx.fillRect(r.x - 3, r.y - 4, 6, 8); } }
    for (let i = 0; i < CAP.missiles; i++) { const m = missiles.items[i]; if (m.active) { ctx.fillStyle = '#ff9d5c'; ctx.fillRect(m.x - 3, m.y - 5, 6, 10); } }
    for (let i = 0; i < CAP.particles; i++) {
      const q = particles.items[i];
      if (!q.active) continue;
      ctx.globalAlpha = clamp(q.life / q.max, 0, 1);
      ctx.fillStyle = q.color; ctx.fillRect(q.x, q.y, q.size, q.size);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < CAP.explosions; i++) {
      const e = explosions.items[i];
      if (!e.active) continue;
      const f = 1 - e.life / e.max;
      ctx.strokeStyle = 'rgba(255,180,84,' + (1 - f) + ')'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (0.3 + f * 0.8), 0, 6.283); ctx.stroke();
    }
    ctx.font = 'bold 13px monospace'; ctx.textAlign = 'center';
    for (let i = 0; i < CAP.texts; i++) {
      const t = texts.items[i];
      if (!t.active) continue;
      ctx.globalAlpha = clamp(t.life, 0, 1); ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1; ctx.textAlign = 'start';
    if (S.flash > 0) { ctx.fillStyle = 'rgba(255,180,84,' + (S.flash * 0.35) + ')'; ctx.fillRect(0, 0, WORLD_W, WORLD_H); }
    drawReticle();
    // cheap frame instead of a radial-gradient vignette (no gradient allocation)
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 26;
    ctx.strokeRect(-13, -13, WORLD_W + 26, WORLD_H + 26);
    ctx.restore();
  }

  // ---------------------------------------------------------------- input
  function setPointer(e) {
    const r = canvas.getBoundingClientRect();
    S.pointer.x = clamp((e.clientX - r.left) / r.width * WORLD_W, 6, WORLD_W - 6);
    S.pointer.y = clamp((e.clientY - r.top) / r.height * WORLD_H, 6, WORLD_H - 6);
  }
  canvas.addEventListener('pointermove', setPointer);
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); setPointer(e);
    if (S.mode !== 'playing') return;
    // Fire exactly once per right click: the contextmenu handler below only
    // suppresses the browser menu (firing there too would cost 2 rockets).
    if (e.button === 2 || (e.pointerType === 'touch' && S.keys.KeyK)) fireRocket(S.pointer.x, S.pointer.y);
    else S.firing = true;
  });
  window.addEventListener('pointerup', () => { S.firing = false; });
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); });
  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].indexOf(e.code) >= 0) e.preventDefault();
    S.keys[e.code] = true;
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') { togglePause(); return; }
    if (e.code === 'KeyM') { S.muted = !S.muted; updateHud(); return; }
    if (e.code === 'F3') { S.debug = !S.debug; $('debug').hidden = !S.debug; updateHud(); return; }
    if (S.mode === 'menu' || S.mode === 'over' || S.mode === 'victory') {
      if (e.code === 'Enter' || e.code === 'Space') doAction(S.mode === 'menu' ? 'start' : (S.mode === 'over' ? 'restart' : 'nextMission'));
      return;
    }
    if (S.mode === 'upgrade') {
      const idx = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (idx >= 0) { const picks = upgradeChoices(); chooseUpgrade(picks[idx].k); }
      else if (e.code === 'Enter' || e.code === 'Space') advanceWave();
      return;
    }
    if (S.mode !== 'playing') return;
    if (e.code === 'Digit1' || e.code === 'KeyJ') S.firing = true;
    else if (e.code === 'Digit2' || e.code === 'KeyK') fireRocket(S.pointer.x, S.pointer.y);
    else if (e.code === 'Digit3' || e.code === 'Space') fireMissile(S.pointer.x, S.pointer.y);
    else if (e.code === 'KeyE') fireEmp();
  });
  window.addEventListener('keyup', (e) => { S.keys[e.code] = false; if (e.code === 'KeyJ' || e.code === 'Digit1') S.firing = false; });
  window.addEventListener('blur', () => { S.firing = false; if (S.mode === 'playing') togglePause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.mode === 'playing') togglePause(); });

  function doAction(action, value) {
    if (action === 'start' || action === 'restart') startGame();
    else if (action === 'resume' || action === 'pause') togglePause();
    else if (action === 'setQuality') setQuality(value);
    else if (action === 'quality') setQuality(QUALITY_ORDER[(QUALITY_ORDER.indexOf(S.quality) + 1) % 3]);
    else if (action === 'mute') { S.muted = !S.muted; updateHud(); }
    else if (action === 'debug') { S.debug = !S.debug; $('debug').hidden = !S.debug; updateHud(); }
    else if (action === 'upgrade') chooseUpgrade(value);
    else if (action === 'skip') advanceWave();
    else if (action === 'nextMission') nextMission();
  }
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-action]');
    if (btn) doAction(btn.dataset.action, btn.dataset.value);
  });

  // ---------------------------------------------------------------- main loop
  let last = performance.now(), acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25;
    S.frameEma = S.frameEma * 0.9 + Math.min(dt * 1000, 100) * 0.1;
    // Adaptive downgrade only: never oscillate back up on a 2-core CPU.
    if (S.mode === 'playing' && !S.forced) {
      if (1000 / S.frameEma < 46) S.slowFor += dt; else S.slowFor = Math.max(0, S.slowFor - dt);
      if (S.slowFor > 2.5 && S.quality !== 'eco') {
        setQuality(S.quality === 'sharp' ? 'balanced' : 'eco', true);
        S.slowFor = 0;
        toast('הורדת איכות אוטומטית לשמירה על 60 FPS', 1.6);
      }
    }
    if (S.mode === 'playing') {
      acc += dt;
      let steps = 0;
      while (acc >= STEP && steps < 2) { step(STEP); acc -= STEP; steps++; }
      if (acc > STEP * 2) acc = 0;   // no spiral of death on slow frames
    } else acc = 0;
    // Only the live game needs 60 redraws/sec. Menus animate at 20fps and
    // paused/upgrade/over screens don't redraw at all (real CPU saving).
    if (S.mode === 'playing') render();
    else if (S.mode === 'menu') {
      S.menuTimer += dt;
      if (S.menuTimer > 1 / 20) { S.menuTimer = 0; render(); }
    } else if (S.needsRender) { render(); S.needsRender = false; }
    S.hudTimer += dt;
    if (S.hudTimer > 1 / preset().hudHz) { S.hudTimer = 0; updateHud(); }
  }

  // ---------------------------------------------------------------- boot
  terrain = buildTerrain();
  setQuality(S.quality, true);
  showOverlay();
  updateHud();
  requestAnimationFrame(frame);

  // Small test/debug surface — also used by tests/war-drone-lite.test.jsx
  window.WarDrone = {
    state: S, profile, presets: PRESETS, pools,
    step, render, start: startGame, setQuality, damageAt, hurtEnemy,
    fireGatling, fireRocket, fireMissile, fireEmp, updateHud, showOverlay,
    advanceWave, nextMission, chooseUpgrade, startWave, spawnEnemy, targetPos,
  };
})();
