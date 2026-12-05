import * as THREE from './vendor/three.module.js';
import { mergeGeometries } from './vendor/utils/BufferGeometryUtils.js';

// ============ 静态家具合并（大幅减少每帧绘制次数，手机和低配电脑更流畅） ============
// 把不会动、不能点击、不透明的家具按"材质外观"分组合并成少数几个大网格。
// 会被程序改动的材质（灯罩、屏幕、窗户等）放在 protect 里，不参与合并。
function materialKey(m) {
  const c = v => (v && v.isColor ? v.getHexString() : '');
  return [m.type, c(m.color), c(m.emissive), m.emissiveIntensity, m.roughness, m.metalness, m.map?.uuid, m.side, m.flatShading, m.vertexColors, m.envMapIntensity].join('|');
}

export function mergeStaticMeshes(root, { exclude = [], protect = [] } = {}) {
  const excluded = new Set(exclude), protectedMats = new Set(protect);
  root.updateMatrixWorld(true);
  const groups = new Map(), before = { meshes: 0 };
  const skip = obj => { for (let o = obj; o; o = o.parent) { if (excluded.has(o) || o.visible === false || o.userData.pick) return true; } return false; };
  root.traverse(m => {
    if (!m.isMesh) return; before.meshes++;
    if (m.isSkinnedMesh || m.isInstancedMesh || Array.isArray(m.material) || m.renderOrder !== 0) return;
    const mat = m.material;
    if (!mat || mat.transparent || protectedMats.has(mat) || mat.userData?.live || skip(m)) return;
    const g = m.geometry;
    if (!g.attributes.position || !g.attributes.normal || g.morphAttributes?.position) return;
    const key = materialKey(mat) + '|' + m.castShadow + '|' + m.receiveShadow;
    if (!groups.has(key)) groups.set(key, { mat, cast: m.castShadow, receive: m.receiveShadow, items: [] });
    groups.get(key).items.push(m);
  });
  let merged = 0, removed = 0;
  const holder = new THREE.Group(); holder.name = 'static-batches';
  for (const { mat, cast, receive, items } of groups.values()) {
    if (items.length < 2) continue;
    const geos = items.map(m => {
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.clearGroups(); g.applyMatrix4(m.matrixWorld); return g;
    });
    const geo = mergeGeometries(geos, false); geos.forEach(g => g.dispose());
    if (!geo) continue;
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = cast; mesh.receiveShadow = receive; mesh.matrixAutoUpdate = false;
    holder.add(mesh); merged++;
    items.forEach(m => { m.parent.remove(m); removed++; });
  }
  // 合并后放在场景最外层（几何已是世界坐标）
  let top = root; while (top.parent) top = top.parent; top.add(holder);
  return { before: before.meshes, removed, batches: merged };
}

// ============ 自适应分辨率 + 阴影节流 ============
// 每 2 秒看一次平均帧时间：太慢就降低渲染分辨率，很流畅就慢慢升回去。
export function createAdaptiveQuality(renderer, { min = 1, max = 1.5, onChange } = {}) {
  let ratio = Math.min(devicePixelRatio, max), acc = 0, frames = 0, enabled = true;
  renderer.setPixelRatio(ratio);
  return {
    get ratio() { return ratio; },
    set enabled(v) { enabled = v; },
    setMax(v) { max = Math.max(v, min); ratio = Math.min(devicePixelRatio, max); renderer.setPixelRatio(ratio); },
    frame(dt) {
      if (!enabled || document.hidden) return;
      acc += dt; frames++;
      if (acc < 2) return;
      const avg = acc / frames; acc = 0; frames = 0;
      let next = ratio;
      if (avg > 1 / 28 && ratio > min) next = Math.max(min, ratio - 0.15);
      else if (avg < 1 / 55 && ratio < Math.min(devicePixelRatio, max)) next = Math.min(Math.min(devicePixelRatio, max), ratio + 0.1);
      if (Math.abs(next - ratio) > 0.01) { ratio = next; renderer.setPixelRatio(ratio); onChange?.(ratio, avg); }
    }
  };
}
