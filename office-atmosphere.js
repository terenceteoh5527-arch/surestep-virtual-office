import * as THREE from './vendor/three.module.js';

// ============ 窗外景色（程序生成的城市天际线：白天 / 傍晚 / 夜晚） ============
// 不下载任何图片：用 Canvas 画天空、远山、城市楼群和行道树，三扇窗共用一张全景图。
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const SKY = {
  day:     { top: '#7fb3e6', mid: '#b9d6f0', low: '#e6eef3', hill: '#a9c2cf', far: '#b8c9d6', near: '#8ea6b9', win: ['#d5e6f3', '#9fbad0'], lit: 0, tree: '#5f8a5a', sun: null },
  evening: { top: '#5a6aa8', mid: '#e79a74', low: '#ffd49a', hill: '#9a7f8c', far: '#a3839a', near: '#6d5a72', win: ['#f2c08a', '#7a6478'], lit: 0.25, tree: '#4a4a48', sun: '#ffd39a' },
  night:   { top: '#07101f', mid: '#13254a', low: '#28406b', hill: '#1b2a45', far: '#1f2f4d', near: '#121d33', win: ['#2a3958', '#1a2640'], lit: 0.55, tree: '#0e1626', sun: null }
};

function paintSkyline(mode) {
  const W = 2048, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), p = SKY[mode], r = rand(20261201);
  const sky = g.createLinearGradient(0, 0, 0, H * 0.75);
  sky.addColorStop(0, p.top); sky.addColorStop(0.55, p.mid); sky.addColorStop(1, p.low);
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  if (mode === 'night') { // 星星和月亮
    for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.6})`; g.fillRect(r() * W, r() * H * 0.45, 1.6, 1.6); }
    g.fillStyle = '#f4f1e4'; g.beginPath(); g.arc(W * 0.72, H * 0.16, 22, 0, Math.PI * 2); g.fill();
    g.fillStyle = p.mid; g.beginPath(); g.arc(W * 0.72 + 10, H * 0.16 - 6, 20, 0, Math.PI * 2); g.fill();
  } else if (p.sun) { // 傍晚的夕阳
    const glow = g.createRadialGradient(W * 0.3, H * 0.52, 4, W * 0.3, H * 0.52, 260);
    glow.addColorStop(0, 'rgba(255,230,170,.95)'); glow.addColorStop(1, 'rgba(255,170,110,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
  } else { // 白天的云
    for (let i = 0; i < 9; i++) {
      const cx = r() * W, cy = 40 + r() * 120;
      g.fillStyle = 'rgba(255,255,255,.75)';
      for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(cx + (k - 3) * 26, cy + Math.sin(k) * 8, 40 + r() * 20, 16 + r() * 8, 0, 0, Math.PI * 2); g.fill(); }
    }
  }
  // 远山
  g.fillStyle = p.hill; g.beginPath(); g.moveTo(0, H * 0.62);
  for (let x = 0; x <= W; x += 32) g.lineTo(x, H * 0.6 - Math.sin(x * 0.004) * 30 - Math.sin(x * 0.011) * 14);
  g.lineTo(W, H); g.lineTo(0, H); g.fill();
  // 楼群：远排 + 近排，近排有窗户格子（夜晚部分亮灯）
  const row = (base, minH, maxH, color, detailed) => {
    let x = -20;
    while (x < W) {
      const w = 50 + r() * 90, h = minH + r() * (maxH - minH), top = base - h;
      g.fillStyle = color; g.fillRect(x, top, w, h + 2);
      if (r() < 0.25) g.fillRect(x + w * 0.4, top - 18, 4, 18); // 天线
      if (detailed) {
        for (let wy = top + 10; wy < base - 8; wy += 14) for (let wx = x + 7; wx < x + w - 8; wx += 12) {
          const lit = r() < p.lit;
          g.fillStyle = lit ? `rgba(255,${200 + (r() * 40) | 0},120,${0.75 + r() * 0.25})` : (r() < 0.5 ? p.win[0] : p.win[1]);
          g.globalAlpha = lit ? 1 : 0.55; g.fillRect(wx, wy, 6, 8); g.globalAlpha = 1;
        }
      }
      x += w + 4 + r() * 14;
    }
  };
  row(H * 0.8, 60, 170, p.far, mode !== 'day');
  row(H * 0.9, 90, 260, p.near, true);
  // 行道树
  g.fillStyle = p.tree;
  for (let x = 0; x < W; x += 34 + r() * 30) { g.beginPath(); g.ellipse(x, H * 0.94, 22 + r() * 10, 26 + r() * 10, 0, 0, Math.PI * 2); g.fill(); }
  g.fillRect(0, H * 0.96, W, H * 0.04);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// windows: [{ z, width, height, y, x }]，返回 setMode(name) 给日夜系统调用
export function createWindowScenery(office, windows) {
  const zs = windows.map(w => w.z), minZ = Math.min(...zs) - windows[0].width / 2, span = Math.max(...zs) + windows[0].width / 2 - minZ;
  const textures = {}; const cache = name => textures[name] || (textures[name] = paintSkyline(name));
  const meshes = windows.map(w => {
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w.width, w.height), mat);
    mesh.position.set(w.x, w.y, w.z); mesh.rotation.y = -Math.PI / 2; mesh.renderOrder = -1;
    mesh.userData.u0 = (w.z - w.width / 2 - minZ) / span; mesh.userData.u1 = w.width / span;
    office.add(mesh); return mesh;
  });
  // 窗玻璃反光：一层很淡的高光
  const sheen = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, depthWrite: false });
  windows.forEach(w => { const s = new THREE.Mesh(new THREE.PlaneGeometry(w.width, w.height), sheen); s.position.set(w.x - 0.02, w.y, w.z); s.rotation.y = -Math.PI / 2; office.add(s); });
  const BRIGHT = { day: 1, evening: 0.95, night: 0.9 };
  return {
    setMode(name) {
      const base = cache(name);
      meshes.forEach(m => {
        const t = m.userData.tex?.[name] || ((m.userData.tex ||= {})[name] = base.clone());
        t.repeat.set(m.userData.u1, 1); t.offset.set(m.userData.u0, 0); t.needsUpdate = true;
        m.material.map = t; m.material.color.setScalar(BRIGHT[name]); m.material.needsUpdate = true;
      });
    }
  };
}

// ============ 办公室背景音（Web Audio 即时合成，不需要音频文件） ============
// 内容：空调低噪 + 远处轻微人声嗡嗡 + 键盘敲击（跟随正在打字的人数）+ 偶尔的咖啡机。默认关闭，可开关并记住选择。
export function createOfficeAmbience({ typingCount = () => 0 } = {}) {
  const KEY = 'surestep-ambience';
  let ctx = null, master = null, on = false, timers = [];
  function noiseBuffer(seconds, brown) {
    const len = ctx.sampleRate * seconds, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
    return buf;
  }
  function loop(buf, filterType, freq, q, gain) {
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    const gn = ctx.createGain(); gn.gain.value = gain;
    src.connect(f).connect(gn).connect(master); src.start(); return { src, f, gn };
  }
  function click(time, level) {
    const src = ctx.createBufferSource(); src.buffer = clickBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200 + Math.random() * 1800; f.Q.value = 1.4;
    const gn = ctx.createGain(); gn.gain.setValueAtTime(level, time); gn.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    src.connect(f).connect(gn).connect(master); src.start(time); src.stop(time + 0.06);
  }
  let clickBuf = null, murmur = null;
  function scheduleTyping() {
    if (!on) return;
    const n = typingCount();
    if (n > 0) { // 一小串按键
      const now = ctx.currentTime, keys = 3 + (Math.random() * 7 | 0);
      for (let k = 0; k < keys; k++) click(now + k * (0.07 + Math.random() * 0.09), 0.05 + Math.random() * 0.04);
    }
    timers.push(setTimeout(scheduleTyping, n > 0 ? 900 / Math.min(n, 4) + Math.random() * 1400 : 1500));
  }
  function coffeeMachine() {
    if (!on) return;
    const now = ctx.currentTime, src = ctx.createBufferSource(); src.buffer = noiseBuffer(3, false);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 3;
    const gn = ctx.createGain(); gn.gain.setValueAtTime(0.0001, now); gn.gain.linearRampToValueAtTime(0.025, now + 0.4); gn.gain.linearRampToValueAtTime(0.0001, now + 2.8);
    src.connect(f).connect(gn).connect(master); src.start(now);
    timers.push(setTimeout(coffeeMachine, 45000 + Math.random() * 60000));
  }
  function start() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
      clickBuf = noiseBuffer(0.06, false);
      loop(noiseBuffer(4, true), 'lowpass', 380, 0.5, 0.35);          // 空调低噪
      murmur = loop(noiseBuffer(5, false), 'bandpass', 420, 0.9, 0.012); // 远处人声嗡嗡
    }
    ctx.resume(); on = true;
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 1.2);
    // 人声嗡嗡慢慢起伏
    timers.push(setInterval(() => { if (murmur) murmur.gn.gain.linearRampToValueAtTime(0.006 + Math.random() * 0.014, ctx.currentTime + 3); }, 3500));
    scheduleTyping(); timers.push(setTimeout(coffeeMachine, 15000));
  }
  function stop() {
    on = false; timers.forEach(t => { clearTimeout(t); clearInterval(t); }); timers = [];
    if (ctx) { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5); setTimeout(() => { if (!on) ctx.suspend(); }, 600); }
  }
  return {
    get on() { return on; },
    get wanted() { return localStorage.getItem(KEY) === 'on'; },
    toggle() { if (on) stop(); else start(); localStorage.setItem(KEY, on ? 'on' : 'off'); return on; },
    start, stop
  };
}
