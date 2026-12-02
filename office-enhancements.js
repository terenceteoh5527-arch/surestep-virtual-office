// SureStep 办公室加强：环境反射、接触阴影、阳光光束、日夜变化、动态屏幕、墙面装饰、对话气泡与打招呼
import * as THREE from './vendor/three.module.js';

// ---------- 圆角方块（家具更圆润） ----------
const roundedCache = new Map();
export function roundedBoxGeometry(w, h, d, r) {
  const key = [w, h, d, r].map(v => v.toFixed(3)).join('|');
  if (roundedCache.has(key)) return roundedCache.get(key);
  const x = w / 2 - r, y = h / 2 - r;
  const shape = new THREE.Shape();
  shape.moveTo(-x, -h / 2);
  shape.lineTo(x, -h / 2); shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -y);
  shape.lineTo(w / 2, y); shape.quadraticCurveTo(w / 2, h / 2, x, h / 2);
  shape.lineTo(-x, h / 2); shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, y);
  shape.lineTo(-w / 2, -y); shape.quadraticCurveTo(-w / 2, -h / 2, -x, -h / 2);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r * 0.6, bevelSegments: 2, curveSegments: 3 });
  geometry.translate(0, 0, -(d - 2 * r) / 2);
  geometry.computeVertexNormals();
  roundedCache.set(key, geometry);
  return geometry;
}

// ---------- 环境反射：让所有材质有柔和的高光 ----------
export function setupEnvironment(renderer, scene) {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(30, 14, 30), new THREE.MeshBasicMaterial({ color: 0x8fa3b8, side: THREE.BackSide }));
  env.add(room);
  const panel = (color, pos, size) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })); m.position.set(...pos); m.lookAt(0, 0, 0); env.add(m); };
  panel(0xffffff, [0, 6.8, 0], [18, 18]);
  panel(0xfff1dc, [14.8, 3, 0], [10, 6]);
  panel(0xdceeff, [-14.8, 3, 0], [8, 5]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.04);
  scene.environment = target.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  return target;
}

// ---------- 柔和接触阴影贴图 ----------
let blobTexture = null;
function getBlobTexture() {
  if (blobTexture) return blobTexture;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(20,28,40,0.55)'); grad.addColorStop(0.55, 'rgba(20,28,40,0.22)'); grad.addColorStop(1, 'rgba(20,28,40,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  blobTexture = new THREE.CanvasTexture(c);
  return blobTexture;
}
export function addContactShadow(parent, x, z, sx, sz, opacity = 1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: getBlobTexture(), transparent: true, depthWrite: false, opacity }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.035, z); m.scale.set(sx, sz, 1); m.renderOrder = 1;
  parent.add(m);
  return m;
}

// ---------- 窗边阳光光束 ----------
export function addSunShafts(office, windows) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d'); const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255,240,205,0.55)'); grad.addColorStop(1, 'rgba(255,240,205,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  const shafts = [];
  for (const z of windows) {
    // 地面上的光斑（窗户投影）
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.55, blending: THREE.AdditiveBlending }));
    patch.rotation.x = -Math.PI / 2; patch.rotation.z = Math.PI / 2; patch.position.set(12.1, 0.04, z); patch.renderOrder = 2;
    office.add(patch); shafts.push(patch);
    // 斜射的光束
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.6), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.22, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.position.set(12.9, 1.8, z); beam.rotation.set(0, Math.PI / 2, 0.55); beam.renderOrder = 2;
    office.add(beam); shafts.push(beam);
  }
  return shafts;
}

// ---------- 动态屏幕：会议室大屏图表 + 笔记本屏幕 ----------
export function createAnimatedScreens() {
  const chart = document.createElement('canvas'); chart.width = 512; chart.height = 220;
  const chartTex = new THREE.CanvasTexture(chart); chartTex.colorSpace = THREE.SRGBColorSpace;
  const laptop = document.createElement('canvas'); laptop.width = 256; laptop.height = 160;
  const laptopTex = new THREE.CanvasTexture(laptop); laptopTex.colorSpace = THREE.SRGBColorSpace;
  const bars = Array.from({ length: 12 }, (_, i) => 0.3 + 0.5 * Math.abs(Math.sin(i * 1.7)));
  const line = Array.from({ length: 24 }, (_, i) => 0.5 + 0.3 * Math.sin(i * 0.6));
  let t = 0, acc = 0;
  function draw() {
    const g = chart.getContext('2d');
    g.fillStyle = '#0f2740'; g.fillRect(0, 0, 512, 220);
    g.fillStyle = '#9fc6ff'; g.font = '700 20px "Microsoft YaHei",Arial'; g.fillText('本月询盘与成交', 18, 30);
    g.fillStyle = '#5dd29c'; g.font = '700 26px Arial'; g.fillText('+' + (18 + Math.round(4 * Math.sin(t))) + '%', 400, 32);
    bars.forEach((v, i) => { const h = v * 140; g.fillStyle = i % 3 === 0 ? '#5dd29c' : '#3d7cff'; g.fillRect(24 + i * 38, 200 - h, 24, h); });
    g.strokeStyle = '#f1a84b'; g.lineWidth = 3; g.beginPath();
    line.forEach((v, i) => { const x = 24 + i * 20, y = 200 - v * 150; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    chartTex.needsUpdate = true;
    const l = laptop.getContext('2d');
    l.fillStyle = '#10243a'; l.fillRect(0, 0, 256, 160);
    for (let i = 0; i < 9; i++) { l.fillStyle = ['#3d7cff', '#5dd29c', '#9fc6ff', '#f1a84b'][(i + Math.floor(t * 2)) % 4]; l.fillRect(14, 14 + i * 15, 40 + ((i * 47 + Math.floor(t * 6) * 13) % 170), 7); }
    laptopTex.needsUpdate = true;
  }
  draw();
  return {
    chartTex, laptopTex,
    update(dt) {
      t += dt; acc += dt;
      if (acc < 0.5) return; acc = 0;
      for (let i = 0; i < bars.length; i++) bars[i] = THREE.MathUtils.clamp(bars[i] + (Math.random() - 0.5) * 0.12, 0.15, 0.95);
      line.push(THREE.MathUtils.clamp(line[line.length - 1] + (Math.random() - 0.48) * 0.15, 0.2, 0.95)); line.shift();
      draw();
    }
  };
}

// ---------- 墙面装饰：照片墙、奖牌、业绩看板 ----------
function canvasPanel(w, h, painter) {
  const c = document.createElement('canvas'); c.width = Math.round(w * 160); c.height = Math.round(h * 160);
  painter(c.getContext('2d'), c.width, c.height);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}
export function addWallDecor(office, logoTexture) {
  const group = new THREE.Group(); office.add(group);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.4, metalness: 0.3 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a94f, roughness: 0.3, metalness: 0.8 });
  // 照片墙（CEO 办公室北墙，书柜右侧）：团队合影风格的色块照片
  const photos = [[-6.6, 2.5, 0.9, 0.7, '#7fb3d8', '团队'], [-5.6, 2.55, 0.7, 0.9, '#e5b57a', '项目'], [-6.15, 1.55, 1.2, 0.75, '#8cc6a2', '客户']];
  photos.forEach(([x, y, w, h, color, word]) => {
    const tex = canvasPanel(w, h, (g, W, H) => { const grad = g.createLinearGradient(0, 0, W, H); grad.addColorStop(0, color); grad.addColorStop(1, '#2f4f6f'); g.fillStyle = grad; g.fillRect(0, 0, W, H); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(W * .35, H * .45, H * .16, 0, 7); g.arc(W * .62, H * .48, H * .14, 0, 7); g.fill(); g.fillRect(W * .2, H * .62, W * .6, H * .3); g.fillStyle = '#123'; g.font = `700 ${Math.round(H * .14)}px "Microsoft YaHei",Arial`; g.fillText(word, W * .06, H * .18); });
    const f = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.05), frameMat); f.position.set(x, y, -9.97); group.add(f);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 })); p.position.set(x, y, -9.94); group.add(p);
  });
  // 奖牌墙（会议室北墙两侧）
  [[-2.6, 2.4], [-2.6, 1.6], [4.1, 2.4], [4.1, 1.6]].forEach(([x, y], i) => {
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.04), new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.5 })); plaque.position.set(x, y, -9.97); group.add(plaque);
    const medal = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.03, 24), goldMat); medal.rotation.x = Math.PI / 2; medal.position.set(x, y + 0.08, -9.93); group.add(medal);
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.1), new THREE.MeshStandardMaterial({ color: 0xd4a94f, metalness: 0.7, roughness: 0.3 })); tag.position.set(x, y - 0.2, -9.94); group.add(tag);
  });
  // 业绩看板（东墙，团队区南侧）
  const board = canvasPanel(2.6, 1.5, (g, W, H) => {
    g.fillStyle = '#0f2740'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffffff'; g.font = `700 ${Math.round(H * .11)}px "Microsoft YaHei",Arial`; g.fillText('本月团队业绩', W * .05, H * .15);
    const rows = [['Ethan 营销', .78, '#32b2a3'], ['Ava 品牌', .64, '#f1a84b'], ['Ryan 广告', .86, '#9576e2'], ['Sophia 销售', .72, '#eb6482']];
    rows.forEach(([n, v, c], i) => { const y = H * (.3 + i * .17); g.fillStyle = '#9fc6ff'; g.font = `500 ${Math.round(H * .075)}px "Microsoft YaHei",Arial`; g.fillText(n, W * .05, y + H * .06); g.fillStyle = '#1d3a5c'; g.fillRect(W * .38, y, W * .55, H * .08); g.fillStyle = c; g.fillRect(W * .38, y, W * .55 * v, H * .08); });
  });
  const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.5), new THREE.MeshStandardMaterial({ map: board, emissive: 0xffffff, emissiveMap: board, emissiveIntensity: 0.35, roughness: 0.4 }));
  boardMesh.position.set(13.96, 2.2, 8.4); boardMesh.rotation.y = -Math.PI / 2; group.add(boardMesh);
  const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.6, 2.7), frameMat); boardFrame.position.set(13.99, 2.2, 8.4); group.add(boardFrame);
  return { group, boardMesh };
}

// ---------- 对话气泡 ----------
const PHRASES = {
  terence: ['这个季度目标再冲一冲！', '报价发给客户了吗？', '大家辛苦了 👍', '下午开个短会'],
  marketing: ['新活动方案准备好了', '这周内容排期已更新', '我们试试新渠道', '数据看起来不错'],
  brand: ['客户案例拍好了！', '这篇贴文反响很好', '品牌规范我再检查', '有新的五星好评 ⭐'],
  ads: ['广告 ROAS 又涨了', '预算我调整一下', 'A/B 测试结果出来了', 'CPL 降了 12%'],
  sales: ['新询盘来了！', '报价单马上发出', '明天去现场勘察', '这个客户成交了 🎉']
};
export function createSpeechBubbles(actors, office) {
  const bubbles = new Map();
  function makeBubble(text) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 140;
    const g = c.getContext('2d');
    g.font = '700 34px "Microsoft YaHei","PingFang SC",Arial';
    const w = Math.min(500, g.measureText(text).width + 56);
    g.fillStyle = 'rgba(255,255,255,.96)'; g.strokeStyle = 'rgba(61,124,255,.55)'; g.lineWidth = 4;
    g.beginPath(); g.roundRect((512 - w) / 2, 8, w, 86, 30); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(236, 92); g.lineTo(256, 128); g.lineTo(276, 92); g.closePath(); g.fill();
    g.fillStyle = '#16314f'; g.textAlign = 'center'; g.fillText(text, 256, 63);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    s.scale.set(2.6, 0.71, 1); s.renderOrder = 10;
    return s;
  }
  function say(actor, text, seconds = 3.2) {
    const old = bubbles.get(actor); if (old) { office.remove(old.sprite); old.sprite.material.map.dispose(); }
    const sprite = makeBubble(text); office.add(sprite);
    bubbles.set(actor, { sprite, until: seconds, age: 0 });
  }
  let cooldown = 2;
  return {
    say,
    update(dt) {
      for (const [actor, b] of bubbles) {
        b.age += dt;
        b.sprite.position.set(actor.group.position.x, 3.05, actor.group.position.z);
        const fade = Math.min(1, b.age * 4, (b.until - b.age) * 3);
        b.sprite.material.opacity = Math.max(0, fade);
        if (b.age >= b.until) { office.remove(b.sprite); b.sprite.material.map.dispose(); bubbles.delete(actor); }
      }
      cooldown -= dt;
      if (cooldown > 0) return;
      cooldown = 2.5 + Math.random() * 2;
      const talkers = actors.filter(a => ['talking', 'meeting', 'listening'].includes(a.state) && !bubbles.has(a));
      if (!talkers.length) return;
      const actor = talkers[Math.floor(Math.random() * talkers.length)];
      const list = PHRASES[actor.id] || ['好的'];
      say(actor, list[Math.floor(Math.random() * list.length)]);
    }
  };
}

// ---------- 日夜变化 ----------
export function createDayNight({ scene, hemi, sun, fillLight, renderer, windowMaterial, lampShades, screenMaterials, pointLights, shafts, scenery }) {
  const presets = {
    day:     { bg: 0xc9d6e2, hemi: [0xf3f6ff, 0x8a7a68, 2.0], sun: [0xfff7e9, 3.6], fill: 0.9, exposure: 1.08, win: [0xcfe6f7, 0xbfe0ff, 0.55], lamp: 0.0, screen: 0.9, points: 1.0, shafts: 1, env: 0.55 },
    evening: { bg: 0xcfb3a0, hemi: [0xffd9b8, 0x5a4a40, 1.35], sun: [0xffa860, 2.6], fill: 0.6, exposure: 1.02, win: [0xf2b27a, 0xff9a52, 0.8], lamp: 1.2, screen: 1.1, points: 1.5, shafts: 0.7, env: 0.4 },
    night:   { bg: 0x1a2a45, hemi: [0x9fb4e6, 0x2a3040, 0.95], sun: [0x9fb6ff, 0.5], fill: 0.35, exposure: 1.12, win: [0x1a2c4a, 0x0d1a30, 0.4], lamp: 2.2, screen: 1.6, points: 2.4, shafts: 0, env: 0.2 }
  };
  const lerpColor = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
  let mode = 'auto', current = 'day';
  function auto() { const h = new Date().getHours(); return h >= 7 && h < 17 ? 'day' : h >= 17 && h < 19 ? 'evening' : 'night'; }
  function apply(name) {
    current = name; const p = presets[name];
    scene.background = new THREE.Color(p.bg); if (scene.fog) scene.fog.color = new THREE.Color(p.bg);
    hemi.color.set(p.hemi[0]); hemi.groundColor.set(p.hemi[1]); hemi.intensity = p.hemi[2];
    sun.color.set(p.sun[0]); sun.intensity = p.sun[1]; fillLight.intensity = p.fill;
    renderer.toneMappingExposure = p.exposure; scene.environmentIntensity = p.env;
    scenery?.setMode(name);
    windowMaterial.color.set(p.win[0]); windowMaterial.emissive.set(p.win[1]); windowMaterial.emissiveIntensity = p.win[2];
    lampShades.forEach(m => { m.emissive = m.emissive || new THREE.Color(); m.emissive.set(0xffc879); m.emissiveIntensity = p.lamp; });
    screenMaterials.forEach(m => { m.emissiveIntensity = p.screen; });
    pointLights.forEach(l => { l.intensity = (l.userData.baseIntensity ?? (l.userData.baseIntensity = l.intensity)) * p.points; });
    shafts.forEach(s => { s.visible = p.shafts > 0; s.material.opacity = (s.userData.baseOpacity ?? (s.userData.baseOpacity = s.material.opacity)) * p.shafts; });
  }
  apply(auto());
  return {
    get mode() { return mode; }, get current() { return current; },
    cycle() { const order = ['auto', 'day', 'evening', 'night']; mode = order[(order.indexOf(mode) + 1) % order.length]; apply(mode === 'auto' ? auto() : mode); return mode; },
    tick() { if (mode === 'auto' && auto() !== current) apply(auto()); }
  };
}
