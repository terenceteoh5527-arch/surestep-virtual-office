import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from './vendor/utils/SkeletonUtils.js';
import { RIG_BONES } from './characters.config.js';

const LOOPING_STATES = new Set([
  'idle',
  'walking',
  'standing',
  'sitting',
  'sittingIdle',
  'typing',
  'talking',
  'listening',
  'meeting',
  'thinking',
  'phoning',
  'stretching',
  'drinking'
]);
// 坐着时的小动作：手臂用两段骨骼 IK 伸到目标位置（打电话：右手到耳边；伸懒腰：双手举高；喝水：右手到嘴前）
const GESTURE_STATES = new Set(['phoning', 'stretching', 'drinking']);

// 坐着打字的姿势（UAL 骨骼）：坐正、抬头看屏幕、双手放在键盘上
const TYPING_POSE_UAL = { spine: -0.12, chest: -0.1, head: -0.35, upperArm: -0.7, lowerArm: -0.6 };
const SEATED_STATES = new Set(['sittingDown', 'sitting', 'sittingIdle', 'typing', 'meeting', 'phoning', 'stretching', 'drinking']);
const ADDUCT_STATES = new Set(['idle', 'standing', 'walking', 'turning', 'listening', 'thinking', 'talking']);
const RELAXED_ARM_STATES = new Set(['idle', 'standing', 'walking', 'turning', 'listening', 'talking']);

const STATE_ALIASES = {
  sitting: 'sittingIdle'
};

const KAYKIT_OFFICE_STATE_CLIPS = {
  idle: 'Idle',
  standing: 'Unarmed_Idle',
  walking: 'Walking_A',
  turning: 'Idle',
  sittingDown: 'Sit_Chair_Down',
  sitting: 'Sit_Chair_Idle',
  sittingIdle: 'Sit_Chair_Idle',
  typing: 'Sit_Chair_Idle',
  standingUp: 'Sit_Chair_StandUp',
  talking: 'Interact',
  listening: 'Unarmed_Idle',
  meeting: 'Sit_Chair_Idle',
  thinking: 'Unarmed_Idle'
};

const CORE_BONES = [
  'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r'
];

const POSES = {
  neutral: {},
  stand: {
    spine_02: [0.02, 0, 0],
    upperarm_l: [0, 0, 0.03],
    upperarm_r: [0, 0, -0.03]
  },
  sit: {
    pelvis: [-0.18, 0, 0],
    spine_01: [0.14, 0, 0],
    spine_02: [-0.05, 0, 0],
    thigh_l: [-1.34, 0.03, 0.03],
    thigh_r: [-1.34, -0.03, -0.03],
    calf_l: [1.26, 0, 0],
    calf_r: [1.26, 0, 0],
    foot_l: [0.18, 0, 0],
    foot_r: [0.18, 0, 0]
  },
  type: {
    pelvis: [-0.18, 0, 0],
    spine_01: [0.2, 0, 0],
    spine_02: [-0.04, 0, 0],
    thigh_l: [-1.34, 0.03, 0.03],
    thigh_r: [-1.34, -0.03, -0.03],
    calf_l: [1.26, 0, 0],
    calf_r: [1.26, 0, 0],
    upperarm_l: [-0.55, -0.12, 0.2],
    upperarm_r: [-0.55, 0.12, -0.2],
    lowerarm_l: [-1.03, 0, -0.06],
    lowerarm_r: [-1.03, 0, 0.06],
    hand_l: [0.12, 0, 0],
    hand_r: [0.12, 0, 0]
  }
};

const loader = new GLTFLoader();
const assetCache = new Map();

function loadAsset(url) {
  if (!assetCache.has(url)) {
    assetCache.set(url, new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject)));
  }
  return assetCache.get(url);
}

function addPose(base, overlay = {}) {
  return { ...base, ...overlay };
}

// three.js 会去掉节点名里的点号（hand.r -> handr），查找时两种写法都支持
const sanitize = name => String(name).replace(/[\[\]\.:\/\s]/g, '');
function findBones(model) {
  const bones = new Map();
  model.traverse(object => {
    if (object.isBone && object.name) bones.set(object.name, object);
  });
  return { get: name => bones.get(name) || bones.get(sanitize(name)), set: (k, v) => bones.set(k, v), values: () => bones.values() };
}
function getByName(model, name) {
  return model.getObjectByName(name) || model.getObjectByName(sanitize(name));
}

function poseQuaternion(bone, delta = [0, 0, 0]) {
  const adjustment = new THREE.Quaternion().setFromEuler(new THREE.Euler(delta[0], delta[1], delta[2], 'XYZ'));
  return bone.userData.restQuaternion.clone().multiply(adjustment).normalize();
}

function makeClip(name, duration, frames, bones) {
  const times = frames.map(frame => frame.time);
  const tracks = [];

  for (const boneName of CORE_BONES) {
    const bone = bones.get(boneName);
    if (!bone) continue;
    const values = [];
    for (const frame of frames) {
      values.push(...poseQuaternion(bone, frame.pose?.[boneName]).toArray());
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
  }

  const pelvis = bones.get('pelvis');
  if (pelvis) {
    const values = [];
    for (const frame of frames) {
      const offset = frame.pelvisOffset || [0, 0, 0];
      values.push(
        pelvis.userData.restPosition.x + offset[0],
        pelvis.userData.restPosition.y + offset[1],
        pelvis.userData.restPosition.z + offset[2]
      );
    }
    tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, values));
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

function buildRuntimeClips(model) {
  const bones = findBones(model);
  for (const bone of bones.values()) {
    bone.userData.restQuaternion = bone.quaternion.clone();
    bone.userData.restPosition = bone.position.clone();
  }

  const walkLeft = {
    thigh_l: [0.58, 0, 0], thigh_r: [-0.58, 0, 0],
    calf_l: [0.16, 0, 0], calf_r: [0.72, 0, 0],
    upperarm_l: [-0.46, 0, 0.05], upperarm_r: [0.46, 0, -0.05],
    lowerarm_l: [-0.18, 0, 0], lowerarm_r: [-0.48, 0, 0],
    spine_02: [0, 0.06, 0.02]
  };
  const walkRight = {
    thigh_l: [-0.58, 0, 0], thigh_r: [0.58, 0, 0],
    calf_l: [0.72, 0, 0], calf_r: [0.16, 0, 0],
    upperarm_l: [0.46, 0, 0.05], upperarm_r: [-0.46, 0, -0.05],
    lowerarm_l: [-0.48, 0, 0], lowerarm_r: [-0.18, 0, 0],
    spine_02: [0, -0.06, -0.02]
  };
  const talkA = addPose(POSES.stand, {
    upperarm_r: [-0.62, 0.18, -0.22], lowerarm_r: [-0.92, 0, 0.12],
    upperarm_l: [-0.1, 0, 0.08], Head: [0, 0.08, 0]
  });
  const talkB = addPose(POSES.stand, {
    upperarm_r: [-0.28, -0.15, -0.42], lowerarm_r: [-1.2, 0, -0.08],
    upperarm_l: [-0.26, 0.08, 0.14], lowerarm_l: [-0.44, 0, 0], Head: [0, -0.06, 0]
  });

  return [
    makeClip('idle', 2.4, [
      { time: 0, pose: addPose(POSES.stand, { spine_02: [0.01, 0, 0] }) },
      { time: 1.2, pose: addPose(POSES.stand, { spine_02: [-0.015, 0, 0.015], Head: [0.015, 0.03, 0] }), pelvisOffset: [0, 0.015, 0] },
      { time: 2.4, pose: addPose(POSES.stand, { spine_02: [0.01, 0, 0] }) }
    ], bones),
    makeClip('standing', 2.2, [
      { time: 0, pose: POSES.stand },
      { time: 1.1, pose: addPose(POSES.stand, { Head: [0.02, -0.05, 0], spine_03: [0, 0.025, 0] }) },
      { time: 2.2, pose: POSES.stand }
    ], bones),
    makeClip('walking', 1.0, [
      { time: 0, pose: walkLeft, pelvisOffset: [0, 0, 0] },
      { time: 0.25, pose: POSES.stand, pelvisOffset: [0, 0.055, 0] },
      { time: 0.5, pose: walkRight, pelvisOffset: [0, 0, 0] },
      { time: 0.75, pose: POSES.stand, pelvisOffset: [0, 0.055, 0] },
      { time: 1.0, pose: walkLeft, pelvisOffset: [0, 0, 0] }
    ], bones),
    makeClip('turning', 0.7, [
      { time: 0, pose: POSES.stand },
      { time: 0.35, pose: addPose(POSES.stand, { pelvis: [0, 0.16, 0], spine_02: [0, -0.15, 0], thigh_l: [0.12, 0, 0], thigh_r: [-0.12, 0, 0] }) },
      { time: 0.7, pose: POSES.stand }
    ], bones),
    makeClip('sittingDown', 0.8, [
      { time: 0, pose: POSES.stand },
      { time: 0.4, pose: addPose(POSES.sit, { spine_01: [0.34, 0, 0] }), pelvisOffset: [0, -0.2, 0.12] },
      { time: 0.8, pose: POSES.sit, pelvisOffset: [0, -0.42, 0.08] }
    ], bones),
    makeClip('sittingIdle', 2.0, [
      { time: 0, pose: POSES.sit, pelvisOffset: [0, -0.42, 0.08] },
      { time: 1, pose: addPose(POSES.sit, { spine_02: [-0.02, 0.025, 0], Head: [0.02, -0.04, 0] }), pelvisOffset: [0, -0.405, 0.08] },
      { time: 2, pose: POSES.sit, pelvisOffset: [0, -0.42, 0.08] }
    ], bones),
    makeClip('typing', 1.15, [
      { time: 0, pose: addPose(POSES.type, { hand_l: [0.1, 0, -0.05], hand_r: [0.16, 0, 0.03] }), pelvisOffset: [0, -0.42, 0.08] },
      { time: 0.38, pose: addPose(POSES.type, { hand_l: [0.16, 0, 0.04], hand_r: [0.08, 0, -0.06], Head: [0, 0.035, 0] }), pelvisOffset: [0, -0.42, 0.08] },
      { time: 0.76, pose: addPose(POSES.type, { hand_l: [0.07, 0, -0.04], hand_r: [0.17, 0, 0.05] }), pelvisOffset: [0, -0.42, 0.08] },
      { time: 1.15, pose: addPose(POSES.type, { hand_l: [0.1, 0, -0.05], hand_r: [0.16, 0, 0.03] }), pelvisOffset: [0, -0.42, 0.08] }
    ], bones),
    makeClip('standingUp', 0.8, [
      { time: 0, pose: POSES.sit, pelvisOffset: [0, -0.42, 0.08] },
      { time: 0.4, pose: addPose(POSES.sit, { spine_01: [0.34, 0, 0] }), pelvisOffset: [0, -0.2, 0.12] },
      { time: 0.8, pose: POSES.stand }
    ], bones),
    makeClip('talking', 2.1, [
      { time: 0, pose: talkA },
      { time: 0.7, pose: talkB },
      { time: 1.4, pose: talkA },
      { time: 2.1, pose: POSES.stand }
    ], bones),
    makeClip('listening', 2.4, [
      { time: 0, pose: addPose(POSES.stand, { Head: [0.02, 0.06, 0], upperarm_l: [-0.08, 0, 0.06], upperarm_r: [-0.08, 0, -0.06] }) },
      { time: 1.2, pose: addPose(POSES.stand, { Head: [0.08, 0.03, 0.02], spine_03: [0.025, 0, 0] }) },
      { time: 2.4, pose: addPose(POSES.stand, { Head: [0.02, 0.06, 0] }) }
    ], bones),
    makeClip('meeting', 2.4, [
      { time: 0, pose: addPose(POSES.sit, { upperarm_r: [-0.38, 0.08, -0.28], lowerarm_r: [-0.8, 0, 0] }), pelvisOffset: [0, -0.42, 0.08] },
      { time: 1.2, pose: addPose(POSES.sit, { upperarm_r: [-0.6, -0.1, -0.15], lowerarm_r: [-1.05, 0, 0.1], Head: [0, -0.08, 0] }), pelvisOffset: [0, -0.42, 0.08] },
      { time: 2.4, pose: addPose(POSES.sit, { upperarm_r: [-0.38, 0.08, -0.28], lowerarm_r: [-0.8, 0, 0] }), pelvisOffset: [0, -0.42, 0.08] }
    ], bones),
    makeClip('thinking', 2.6, [
      { time: 0, pose: addPose(POSES.stand, { upperarm_l: [-0.55, 0.1, 0.25], lowerarm_l: [-1.42, 0, -0.15], Head: [0.05, 0.06, -0.02] }) },
      { time: 1.3, pose: addPose(POSES.stand, { upperarm_l: [-0.62, 0.12, 0.2], lowerarm_l: [-1.5, 0, -0.1], Head: [0.09, -0.04, -0.04] }) },
      { time: 2.6, pose: addPose(POSES.stand, { upperarm_l: [-0.55, 0.1, 0.25], lowerarm_l: [-1.42, 0, -0.15], Head: [0.05, 0.06, -0.02] }) }
    ], bones)
  ];
}

class RiggedAnimationController {
  constructor(model, sourceClips = [], options = {}) {
    this.model = model;
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = new Map();
    this.current = null;
    this.currentName = '';
    this.currentState = '';
    this.stateClips = options.stateClips || {};
    this.profile = options.profile || 'generic';
    this.rigBones = RIG_BONES[options.rig] || null;
    this.rigName = options.rig || '';
    this.seatLift = options.seatLift || 0;   // 坐下时整体抬高（让动作库的坐姿落在椅面上）
    this.seatHeight = options.seatHeight || 0;   // 椅面高度（世界单位），有值时自动计算抬高量
    this.seatBlend = 0;
    this.armRelax = options.armRelax || null;   // [上臂下垂角度, 前臂伸直角度]
    this.walkTimeScale = 1.12;
    this.walk = options.walk || null;        // 程序化走路参数（替代原动作库的走路）
    this.walkBlend = 0; this.walkPhase = 0; this.walkCadence = 1.4;
    this.baseY = model.position.y;
    this.phase = Math.random() * 10;
    this.overlayBase = new Map();
    this.bones = findBones(model);
    const clips = sourceClips.length ? sourceClips : buildRuntimeClips(model);
    for (const clip of clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
  }

  play(state, immediate = false) {
    const normalizedState = STATE_ALIASES[state] || state;
    const clipName = this.stateClips[normalizedState] || normalizedState;
    if (clipName === this.currentName && state === this.currentState) return;
    // 同一段动作只是换了状态（例如站立→程序化走路），不用重新播放
    if (clipName === this.currentName && this.current && LOOPING_STATES.has(normalizedState)) { this.currentState = state; return; }
    const next = this.actions.get(clipName) || this.actions.get('idle');
    if (!next) return;

    next.enabled = true;
    next.reset();
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(normalizedState === 'walking' ? this.walkTimeScale : 1);
    if (LOOPING_STATES.has(normalizedState)) {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
    } else {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    next.play();

    // 动作之间柔和过渡（走路起步稍快，其他动作慢一点，避免生硬切换）
    if (this.current && !immediate) next.crossFadeFrom(this.current, normalizedState === 'walking' ? 0.3 : normalizedState === 'turning' ? 0.35 : 0.45, true);
    else if (this.current) this.current.stop();

    this.current = next;
    this.currentName = clipName;
    this.currentState = state;
  }

  // 自动为每个人物找出“手臂自然垂在身体两侧”的角度：
  // 在待机姿势上搜索上臂/前臂旋转，让手腕落到大腿外侧
  fitArms(twist) {
    const idle = this.actions.get(this.stateClips.idle || 'Idle');
    if (!idle) return;
    this.mixer.stopAllAction(); idle.reset().play(); this.mixer.update(0);
    this.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    const local = obj => obj.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
    const map = this.rigBones; const hips = this.bones.get(map.hips);
    const result = { twist };
    for (const side of ['L', 'R']) {
      const up = this.bones.get(map['upperArm' + side]), low = this.bones.get(map['lowerArm' + side]), hand = this.bones.get(map['hand' + side]);
      if (!up || !low || !hand || !hips) return;
      const shoulder = local(up), hip = local(hips);
      // 肩关节在躯干内侧（约躯干半宽的 85%），手要放到躯干外侧才不会挡在身前
      const target = new THREE.Vector3(shoulder.x * 1.42, hip.y + (shoulder.y - hip.y) * 0.12, hip.z);
      const uq = up.quaternion.clone(), lq = low.quaternion.clone();
      const evalCost = ([ux, uy, uz, lx]) => {
        up.quaternion.copy(uq).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(ux, uy, uz)));
        low.quaternion.copy(lq).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(lx, 0, 0)));
        up.updateMatrixWorld(true);
        const h = local(hand), e = local(low);
        // 手腕落在大腿外侧（前后方向权重更高，避免手挡在身前）；手肘不要向外翘
        return Math.hypot(h.x - target.x, h.y - target.y, 1.6 * (h.z - target.z))
          + 0.4 * Math.max(0, Math.abs(e.x) - Math.abs(shoulder.x) * 1.6)
          + 0.15 * Math.abs(lx);
      };
      let best = { v: [0, 0, 0, 0], cost: Infinity };
      for (let ux = -1.5; ux <= 0.61; ux += 0.3) for (let uy = -0.9; uy <= 0.91; uy += 0.3) for (let uz = -1.2; uz <= 1.21; uz += 0.3) for (let lx = -1.2; lx <= 0.31; lx += 0.3) {
        const v = [ux, uy, uz, lx]; const cost = evalCost(v);
        if (cost < best.cost) best = { v, cost };
      }
      // 坐标下降细调
      for (const stepSize of [0.12, 0.05, 0.02]) {
        let improved = true;
        while (improved) {
          improved = false;
          for (let i = 0; i < 4; i++) for (const dir of [-1, 1]) {
            const v = best.v.slice(); v[i] = Math.max(-1.6, Math.min(1.6, v[i] + dir * stepSize));
            const cost = evalCost(v);
            if (cost < best.cost - 1e-5) { best = { v, cost }; improved = true; }
          }
        }
      }
      up.quaternion.copy(uq); low.quaternion.copy(lq); up.updateMatrixWorld(true);
      result[side] = best.v; result[side + 'cost'] = best.cost;
    }
    this.armFit = result;
    this.mixer.stopAllAction(); this.current = null; this.currentName = '';
  }

  // 在待机姿势下量出手臂外张的角度，算出需要往身体收拢多少
  fitAdduction(targetDeg = 7, twist = 0) {
    const idle = this.actions.get(this.stateClips.idle || 'Idle');
    if (!idle || !this.rigBones) return;
    this.mixer.stopAllAction(); idle.reset().play(); this.mixer.update(0);
    this.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    const local = o => o.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
    const result = { twist, maxDeg: targetDeg };
    for (const side of ['L', 'R']) {
      const up = this.bones.get(this.rigBones['upperArm' + side]), hand = this.bones.get(this.rigBones['hand' + side]);
      if (!up || !hand) return;
      const s = local(up), h = local(hand);
      const alpha = Math.atan2(Math.abs(h.x - s.x), Math.max(1e-4, s.y - h.y));
      const delta = Math.max(0, alpha - THREE.MathUtils.degToRad(targetDeg));
      result[side] = side === 'L' ? (h.x > s.x ? -delta : delta) : (h.x < s.x ? delta : -delta);
      result[side + 'deg'] = THREE.MathUtils.radToDeg(alpha);
    }
    this.armAdduct = result;
    this.mixer.stopAllAction(); this.current = null; this.currentName = '';
  }

  // 走路动画的快慢跟着实际移动速度
  setWalkSpeed(v) {
    if (this.currentState !== 'walking' || !this.current || !this.walkRefWorld) return;
    this.current.setEffectiveTimeScale(Math.max(0.55, Math.min(1.4, v / this.walkRefWorld)));
  }

  // 计算打字姿势：坐姿 + 坐正抬头，再搜索手臂角度让手落在桌面键盘的位置（模型空间）
  fitTyping({ handY = 1.03, forward = 0.45, spread = 0.75 } = {}) {
    const sit = this.actions.get(this.stateClips.sittingIdle); const map = this.rigBones;
    if (!sit || !map) return;
    const p = TYPING_POSE_UAL;
    const s = this.model.scale.y;
    const side = new THREE.Vector3(1, 0, 0), fwd = new THREE.Vector3(0, 0, 1);   // 拟合时人物朝向 +Z、未旋转
    const rotAxis = (bone, axis, angle) => {
      if (!bone || !angle) return;
      const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.clone().applyQuaternion(pq).normalize(), angle));
      bone.updateMatrixWorld(true);
    };
    let bestAll = null;
    // 手臂短的人身体会稍微往前倾一点去够键盘（同时保持抬头）
    for (const lean of [p.chest]) {   // 实测前倾对够键盘帮助不大，改为让手短的人坐近一点
      this.mixer.stopAllAction(); sit.reset().play(); this.mixer.update(0);
      this.model.updateMatrixWorld(true);
      rotAxis(this.bones.get(map.spine), side, p.spine); rotAxis(this.bones.get(map.chest), side, lean);
      rotAxis(this.bones.get(map.head), side, p.head - lean * 0.8);
      const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
      const local = o => o.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
      const result = { lean }; let total = 0;
      for (const sd of ['L', 'R']) {
        const up = this.bones.get(map['upperArm' + sd]), low = this.bones.get(map['lowerArm' + sd]), hand = this.bones.get(map['hand' + sd]);
        if (!up || !low || !hand) return;
        const sh = local(up);
        const target = new THREE.Vector3(sh.x * spread, (handY - this.baseY - (this.seatLift || 0)) / s, forward / s);
        const uq = up.quaternion.clone(), lq = low.quaternion.clone();
        const evalCost = ([ux, uz, lx]) => {
          up.quaternion.copy(uq); low.quaternion.copy(lq); up.updateMatrixWorld(true);
          rotAxis(up, side, ux); rotAxis(up, fwd, uz); rotAxis(low, side, lx);
          const h = local(hand), e = local(low);
          return h.distanceTo(target) + 0.3 * Math.max(0, e.y - h.y) + 0.3 * Math.max(0, Math.abs(e.x) - Math.abs(sh.x) * 1.4);
        };
        let best = { v: [0, 0, 0], cost: Infinity };
        for (let ux = -1.8; ux <= 0.41; ux += 0.3) for (let uz = -0.8; uz <= 0.81; uz += 0.27) for (let lx = -2.0; lx <= 0.41; lx += 0.3) {
          const v = [ux, uz, lx], c = evalCost(v); if (c < best.cost) best = { v, cost: c };
        }
        for (const st of [0.08, 0.03, 0.01]) {
          let improved = true;
          while (improved) { improved = false;
            for (let i = 0; i < 3; i++) for (const d of [-1, 1]) { const v = best.v.slice(); v[i] += d * st; const c = evalCost(v); if (c < best.cost - 1e-6) { best = { v, cost: c }; improved = true; } }
          }
        }
        evalCost(best.v); const reached = local(hand).z * s;
        result.reachShort = Math.max(result.reachShort || 0, forward - reached);
        up.quaternion.copy(uq); low.quaternion.copy(lq); up.updateMatrixWorld(true);
        result[sd] = best.v; result[sd + 'cost'] = +(best.cost * s).toFixed(3); total += best.cost * s + lean * 0.05;
      }
      if (!bestAll || total < bestAll.total) bestAll = { ...result, total };
      if (total < 0.06) break;   // 已经够得到，不必再前倾
    }
    this.typingFit = bestAll;
    this.mixer.stopAllAction(); this.current = null; this.currentName = '';
  }

  // 臀部相对模型原点的高度（不受抬高影响）
  pelvisHeight(pelvis) {
    this.model.updateMatrixWorld(true);
    return pelvis.getWorldPosition(new THREE.Vector3()).y - this.model.getWorldPosition(new THREE.Vector3()).y;
  }

  // 记录站立和坐下时臀部骨骼的高度，用来同步坐下抬高
  measurePelvis() {
    const pelvis = this.bones.get(this.rigBones?.hips);
    const stand = this.actions.get(this.stateClips.idle), sit = this.actions.get(this.stateClips.sittingIdle);
    if (!pelvis || !stand || !sit) return;
    this.mixer.stopAllAction(); stand.reset().play(); this.mixer.update(0); this.pelvisStandY = this.pelvisHeight(pelvis);
    this.mixer.stopAllAction(); sit.reset().play(); this.mixer.update(0); this.pelvisSitY = this.pelvisHeight(pelvis);
    // 抬高量 = 椅面高度 − 坐姿臀部高度（每个人身材不同，各自计算）
    if (this.seatHeight) this.seatLift = Math.max(0, this.seatHeight - this.pelvisSitY);
    this.mixer.stopAllAction(); this.current = null; this.currentName = '';
  }

  update(delta, elapsed = 0) {
    if (this.walk) {
      const walking = this.currentState === 'walking';
      this.walkBlend = Math.max(0, Math.min(1, this.walkBlend + (walking ? delta : -delta) * 5));
      if (walking) this.walkPhase = (this.walkPhase + delta * this.walkCadence) % 1;
    }
    // 先还原上一帧叠加前的姿势，避免叠加动作逐帧累积（之前会导致头部无限旋转）
    for (const [bone, base] of this.overlayBase) bone.quaternion.copy(base);
    this.overlayBase.clear();
    this.mixer.update(delta);
    // 坐下抬高：跟着动作里臀部实际下降的程度同步抬高，坐下、起身都不会突然“浮起来”
    if (this.seatLift && this.pelvisStandY !== undefined) {
      const pelvis = this.bones.get(this.rigBones?.hips);
      if (pelvis) {
        const y = this.pelvisHeight(pelvis);
        const f = Math.max(0, Math.min(1, (this.pelvisStandY - y) / Math.max(1e-4, this.pelvisStandY - this.pelvisSitY)));
        this.seatBlend = f;
        this.model.position.y = this.baseY + this.seatLift * f;
      }
    }
    if (this.rigBones) this.applyOfficeOverlay(elapsed);
  }

  // 在原生动画之上叠加办公室动作（打字、交谈、会议、思考），适用于 KayKit 与 Mixamo 骨骼
  // 两段骨骼 IK：转动上臂和前臂，让手伸到 target（世界坐标）；w=0~1 从原本位置渐变过去；pole=手肘朝向的参考点
  reachArm(side, target, w, pole) {
    const map = this.rigBones;
    const up = this.bones.get(map['upperArm' + side]), lo = this.bones.get(map['lowerArm' + side]), hand = this.bones.get(map['hand' + side]);
    if (!up || !lo || !hand || w <= 0) return;
    const wp = b => b.getWorldPosition(new THREE.Vector3());
    const turn = (bone, from, to) => {
      if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return;
      if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
      const q = new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
      const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
      const parentInv = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      bone.quaternion.copy(parentInv.multiply(world)); bone.updateMatrixWorld(true);
    };
    const S = wp(up), E = wp(lo), H = wp(hand);
    const T = H.clone().lerp(target, w);
    const a = S.distanceTo(E), b = E.distanceTo(H);
    const dir = T.clone().sub(S); const d = THREE.MathUtils.clamp(dir.length(), 1e-3, (a + b) * 0.999); dir.normalize();
    const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    let n = dir.clone().cross(pole.clone().sub(S)); if (n.lengthSq() < 1e-10) n.set(0, 1, 0); n.normalize();
    const perp = n.clone().cross(dir);
    const elbow = S.clone().add(dir.clone().multiplyScalar(cosA).add(perp.multiplyScalar(sinA)).multiplyScalar(a));
    turn(up, E.clone().sub(S), elbow.sub(S));
    const E2 = wp(lo), H2 = wp(hand);
    turn(lo, H2.sub(E2), T.clone().sub(E2));
  }

  // 打电话 / 伸懒腰 / 喝水：动作开始和结束时 0.6 秒渐入渐出，并显示手机或杯子
  applyGesture(state, elapsed) {
    const g = this.gesture ||= { kind: null, start: 0, end: -9, ended: false };
    if (GESTURE_STATES.has(state)) { if (g.kind !== state || g.ended) { g.kind = state; g.start = elapsed; g.ended = false; } }
    else if (g.kind && !g.ended) { g.ended = true; g.end = elapsed; }
    if (!g.kind) return this.showGestureProp(null);
    const ease = x => { x = THREE.MathUtils.clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const w = g.ended ? 1 - ease((elapsed - g.end) / 0.6) : ease((elapsed - g.start) / 0.6);
    if (w <= 0.001) { if (g.ended) g.kind = null; return this.showGestureProp(null); }
    const map = this.rigBones, wp = k => this.bones.get(map[k])?.getWorldPosition(new THREE.Vector3());
    const SL = wp('upperArmL'), SR = wp('upperArmR'), head = wp('head'); if (!SL || !SR || !head) return;
    this.model.updateMatrixWorld(true);
    const mq = this.model.getWorldQuaternion(new THREE.Quaternion());
    const up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(mq);
    const lat = SR.clone().sub(SL); const sw = lat.length(); lat.normalize();   // 指向人物右手边
    const t = elapsed - g.start;
    const armLen = sd => { const a = wp('upperArm' + sd), b = wp('lowerArm' + sd), c = wp('hand' + sd); return a.distanceTo(b) + b.distanceTo(c); };
    const k = this.gestureTune || { ear: [0.95, 0.75, 0.05], mouth: [0.1, 0.15, 0.85], stretch: [0.35, 2.3] };
    if (g.kind === 'phoning') {
      const ear = head.clone().addScaledVector(lat, k.ear[0] * sw).addScaledVector(up, k.ear[1] * sw).addScaledVector(fwd, k.ear[2] * sw);
      this.reachArm('R', ear, w, SR.clone().addScaledVector(up, -1).addScaledVector(lat, 0.6).addScaledVector(fwd, 0.2));
      this.headNudge(0, 0, -0.12 * w);
      this.showGestureProp('phone', w, 'R', fwd);
    } else if (g.kind === 'drinking') {
      const sip = 0.5 + 0.5 * Math.sin(Math.min(1, t / 1.2) * Math.PI - Math.PI / 2);   // 先举杯，再停在嘴边
      // Q 版手臂短：杯子举到下巴前方（以手臂长度计算，一定伸得到）
      const L = armLen('R');
      const mouth = SR.clone().addScaledVector(fwd, 0.72 * L).addScaledVector(up, 0.6 * L).addScaledVector(lat, -0.3 * L);
      this.reachArm('R', mouth, w * sip, SR.clone().addScaledVector(up, -1).addScaledVector(lat, 0.8));
      this.headNudge(-0.1 * w * sip, 0, 0);
      this.showGestureProp('cup', w, 'R', fwd, 0.09);
    } else if (g.kind === 'stretching') {
      // 双手往两侧斜上方张开成 V 字，身体往后靠，手慢慢一张一收
      const lift = 0.85 + 0.15 * Math.sin(t * 2.2);
      for (const [sd, S, sgn] of [['L', SL, -1], ['R', SR, 1]]) {
        const L = armLen(sd);
        const top = S.clone().addScaledVector(lat, sgn * 0.78 * L * lift).addScaledVector(up, 0.6 * L * lift).addScaledVector(fwd, 0.12 * L);
        this.reachArm(sd, top, w, S.clone().addScaledVector(up, -1).addScaledVector(fwd, -0.6));
      }
      this.headNudge(-0.18 * w, 0, 0);
      this.boneNudge('chest', -0.16 * w * lift);   // 身体往椅背靠
      this.showGestureProp(null);
    }
  }

  // 以模型左右轴转动某根骨骼（负值 = 往后仰）
  boneNudge(key, angle) {
    const bone = this.bones.get(this.rigBones[key]); if (!bone || !angle) return;
    if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.model.getWorldQuaternion(new THREE.Quaternion()));
    const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(side.applyQuaternion(pq).normalize(), angle)); bone.updateMatrixWorld(true);
  }
  headNudge(x, y, z) {
    const bone = this.bones.get(this.rigBones.head); if (!bone) return;
    if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
    bone.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))); bone.updateMatrixWorld(true);
  }

  // 手机、杯子：每帧放到手的位置（放在人物根节点下，不受骨骼缩放影响）
  showGestureProp(kind, w = 0, side = 'R', fwd = null, ahead = 0.04) {
    const root = this.model.parent; if (!root) return;
    const props = this.gestureProps ||= {};
    for (const [name, m] of Object.entries(props)) m.visible = name === kind && w > 0.35;
    if (!kind || w <= 0.35) return;
    let m = props[kind];
    if (!m) {
      if (kind === 'phone') {
        m = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.018), new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.35, metalness: 0.4 }));
      } else {
        m = new THREE.Group();
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.14, 16), new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.5 }));
        const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.058, 16), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.3 }));
        coffee.rotation.x = -Math.PI / 2; coffee.position.y = 0.071; m.add(cup, coffee);
      }
      root.add(m); props[kind] = m;
    }
    const hand = this.bones.get(this.rigBones['hand' + side]); if (!hand) return;
    const p = hand.getWorldPosition(new THREE.Vector3()).addScaledVector(fwd, ahead);
    const s = root.getWorldScale(new THREE.Vector3()).x || 1;
    m.position.copy(root.worldToLocal(p)); m.scale.setScalar(1 / s);
    // 手机竖直贴在脸旁、屏幕朝向侧面；杯子保持直立
    const rootYaw = new THREE.Euler().setFromQuaternion(root.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
    const yaw = Math.atan2(fwd.x, fwd.z) - rootYaw;
    m.rotation.set(0, yaw + (kind === 'phone' ? Math.PI / 2 : 0), kind === 'phone' ? -0.25 : 0);
  }


  applyOfficeOverlay(elapsed) {
    const map = this.rigBones;
    const apply = (key, x = 0, y = 0, z = 0) => {
      const bone = this.bones.get(map[key]);
      if (!bone) return;
      if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
      // 每个轴的叠加角度限制在约 ±60 度以内（头部约 ±35 度）
      const limit = key === 'head' ? 0.6 : 1.6;
      const c = v => Math.max(-limit, Math.min(limit, v));
      bone.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(c(x), c(y), c(z), 'XYZ'))).normalize();
    };
    const t = elapsed + this.phase;
    const state = this.currentState;

    // AI 生成的人物手臂是张开、手心向上的姿势，套用动作后会像端着托盘；
    // 站立、行走时把上臂放下、前臂伸直，手臂自然垂在身体两侧
    if (this.armRelax && RELAXED_ARM_STATES.has(state)) {
      // 手臂自然垂在身体两侧，掌心朝内（AI 模型原本是手心向上张开的造型）
      const fit = this.armFit;
      const k = state === 'talking' ? 0.5 : 1;
      if (fit) {
        apply('upperArmL', fit.L[0] * k, fit.L[1] * k, fit.L[2] * k);
        apply('lowerArmL', fit.L[3] * k, fit.twist * k, 0);
        apply('upperArmR', fit.R[0] * k, fit.R[1] * k, fit.R[2] * k);
        apply('lowerArmR', fit.R[3] * k, -fit.twist * k, 0);
      }
    }

    // 量身定做的走路动作：小步、膝盖在迈步时弯曲、手臂与对侧腿同步轻摆、身体微微起伏和扭转
    const w = this.walkBlend;
    if (this.walk && w > 0.001) {
      const g = this.walk; const ph = this.walkPhase * Math.PI * 2;
      const s = Math.sin(ph), c = Math.cos(ph);
      apply('upperLegL', -g.thigh * s * w, 0, 0);
      apply('upperLegR', g.thigh * s * w, 0, 0);
      apply('lowerLegL', (0.06 + g.knee * Math.pow(Math.max(0, c), 1.4)) * w, 0, 0);
      apply('lowerLegR', (0.06 + g.knee * Math.pow(Math.max(0, -c), 1.4)) * w, 0, 0);
      apply('upperArmL', 0, 0, g.arm * s * w);
      apply('upperArmR', 0, 0, g.arm * s * w);
      apply('hips', 0, g.twist * s * w, 0);
      apply('chest', 0.04 * w, -g.twist * 1.3 * s * w, 0);
      apply('head', 0, g.twist * 0.5 * s * w, 0);
      this.model.position.y = this.baseY + g.bob * this.model.scale.y * Math.cos(ph * 2) * w;
    } else if (this.walk) {
      this.model.position.y = this.baseY;
    }

    // 动作捕捉骨骼（UAL）：交谈、开会等动作本身就很自然，只补充打字手势与轻微的头部动作
    if (this.rigName === 'ual') {
      // 动作库是瘦长的人体比例，套到 Q 版胖胖的身体上手臂会向外张开：
      // 以模型的前后轴为轴，把上臂往身体收拢（角度在载入时按每个人自动计算）
      if (this.armAdduct && ADDUCT_STATES.has(state)) {
        // 每一帧量一次手臂外张的角度，超过上限就绕身体前后轴收回来（走路摆臂时也适用）
        this.model.updateMatrixWorld(true);
        const mq = this.model.getWorldQuaternion(new THREE.Quaternion());
        const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(mq);
        const maxRad = THREE.MathUtils.degToRad(this.armAdduct.maxDeg ?? 6);
        for (const side of ['L', 'R']) {
          const bone = this.bones.get(this.rigBones['upperArm' + side]);
          const hand = this.bones.get(this.rigBones['hand' + side]);
          if (!bone || !hand) continue;
          const sp = bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
          const hp = hand.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
          const outward = side === 'L' ? hp.x - sp.x : sp.x - hp.x;   // 手相对肩膀往外的距离
          const alpha = Math.atan2(outward, Math.max(1e-4, sp.y - hp.y));
          if (alpha <= maxRad) continue;
          if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
          const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          const axis = fwd.clone().applyQuaternion(pq).normalize();
          const angle = (alpha - maxRad) * (side === 'L' ? -1 : 1);
          bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, angle));
          bone.updateMatrixWorld(true);
          const low = this.bones.get(this.rigBones['lowerArm' + side]);
          if (low && this.armAdduct.twist) {
            if (!this.overlayBase.has(low)) this.overlayBase.set(low, low.quaternion.clone());
            low.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.armAdduct.twist * (side === 'L' ? 1 : -1)));
          }
        }
      }
      if (state === 'typing') {
        // 以模型的左右轴旋转（不依赖各骨骼自己的轴向）：负角度 = 抬头/挺直/手往前伸
        const p = this.typingPose || TYPING_POSE_UAL;
        this.model.updateMatrixWorld(true);
        const mq = this.model.getWorldQuaternion(new THREE.Quaternion());
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(mq);
        const rot = (key, angle) => {
          const bone = this.bones.get(map[key]); if (!bone || !angle) return;
          if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
          const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
          bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(side.clone().applyQuaternion(pq).normalize(), angle));
          bone.updateMatrixWorld(true);
        };
        const tapL = Math.sin(t * 11) * 0.05, tapR = Math.sin(t * 12.3 + 1.2) * 0.05;
        const lean = this.typingFit ? this.typingFit.lean : p.chest;
        rot('spine', p.spine); rot('chest', lean);
        rot('head', p.head - (this.typingFit ? lean * 0.8 : 0) + Math.sin(t * 0.7) * 0.015);
        const fitT = this.typingFit;
        if (fitT) {
          // 按每个人的手臂长度算好的姿势：前臂和手搭在键盘上
          const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(mq);
          const rotAxis = (key, axis, angle) => {
            const bone = this.bones.get(map[key]); if (!bone || !angle) return;
            if (!this.overlayBase.has(bone)) this.overlayBase.set(bone, bone.quaternion.clone());
            const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
            bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.clone().applyQuaternion(pq).normalize(), angle));
            bone.updateMatrixWorld(true);
          };
          for (const sd of ['L', 'R']) {
            const [ux, uz, lx] = fitT[sd]; const tap = sd === 'L' ? tapL : -tapR;
            rotAxis('upperArm' + sd, side, ux); rotAxis('upperArm' + sd, fwd, uz); rotAxis('lowerArm' + sd, side, lx + tap);
          }
        } else {
          rot('upperArmL', p.upperArm); rot('upperArmR', p.upperArm);
          rot('lowerArmL', p.lowerArm + tapL); rot('lowerArmR', p.lowerArm - tapR);
        }
        apply('head', 0, Math.sin(t * 0.45) * 0.05, 0);
      }
      this.applyGesture(state, elapsed);
      if (this.debugExtra) for (const [k, x, y, z] of this.debugExtra) apply(k, x, y, z); else if (state === 'listening') {
        apply('head', 0.05 + Math.max(0, Math.sin(t * 1.6)) * 0.07, Math.sin(t * 0.9) * 0.05, 0);
      } else if (state === 'thinking') {
        apply('head', 0.06, Math.sin(t * 0.8) * 0.08, -0.05);
      }
      return;
    }

    if (state === 'typing') {
      const tapL = Math.sin(t * 11) * 0.075;
      const tapR = Math.sin(t * 12.3 + 1.2) * 0.075;
      apply('chest', 0.08, 0, 0);
      apply('upperArmL', -0.32, -0.06, 0.18);
      apply('upperArmR', -0.32, 0.06, -0.18);
      apply('lowerArmL', -0.48 + tapL, 0, -0.08);
      apply('lowerArmR', -0.48 - tapR, 0, 0.08);
      apply('handL', 0.08 + tapL * 0.5, 0, 0);
      apply('handR', 0.08 - tapR * 0.5, 0, 0);
      apply('head', 0.1 + Math.sin(t * 0.7) * 0.02, Math.sin(t * 0.45) * 0.06, 0);
    } else if (state === 'talking') {
      const beat = Math.sin(t * 3.1);
      const beat2 = Math.sin(t * 2.3 + 0.8);
      apply('upperArmR', -0.35 - beat * 0.12, 0.1, -0.35 - beat2 * 0.12);
      apply('lowerArmR', -0.85 + beat * 0.25, 0, 0.1);
      apply('handR', 0, beat2 * 0.25, 0);
      apply('upperArmL', -0.12 - Math.max(0, beat2) * 0.25, 0, 0.12);
      apply('lowerArmL', -0.35 - Math.max(0, beat2) * 0.4, 0, 0);
      apply('head', Math.sin(t * 4.2) * 0.04, Math.sin(t * 1.1) * 0.12, Math.sin(t * 1.7) * 0.03);
      apply('chest', 0, Math.sin(t * 1.3) * 0.05, 0);
    } else if (state === 'thinking') {
      apply('head', 0.04, Math.sin(t * 0.8) * 0.08, -0.06);
      apply('upperArmR', -0.48, 0.12, -0.22);
      apply('lowerArmR', -1.1, 0, 0.08);
    } else if (state === 'listening') {
      apply('head', 0.05 + Math.max(0, Math.sin(t * 1.6)) * 0.08, Math.sin(t * 0.9) * 0.06, 0.04);
    } else if (state === 'meeting') {
      const speaking = Math.sin(t * 0.35) > 0.2;
      apply('head', 0.02, Math.sin(t * 0.75) * 0.12, 0);
      if (speaking) {
        const beat = Math.sin(t * 3);
        apply('upperArmR', -0.3 - beat * 0.1, 0.08, -0.25);
        apply('lowerArmR', -0.7 + beat * 0.25, 0, 0.06);
      } else {
        apply('lowerArmR', -0.16 + Math.sin(t * 1.7) * 0.05, 0, 0.04);
        apply('head', 0.06 * Math.max(0, Math.sin(t * 1.4)), 0, 0);
      }
    } else if (state === 'idle' || state === 'standing') {
      apply('head', 0, Math.sin(t * 0.5) * 0.1, 0);
    }
  }
}

function tintOutfit(model, meshNames, color) {
  const tint = new THREE.Color(0xffffff).lerp(new THREE.Color(color), 0.72);
  for (const name of meshNames) {
    const node = model.getObjectByName(name);
    if (!node) continue;
    node.traverse(object => {
      if (!object.isMesh) return;
      object.material = object.material.clone();
      object.material.color.copy(tint);
    });
  }
}

// 在模型表面贴一小块与周围皮肤同色的补丁（修补 AI 网格的小破洞），跟随指定骨骼移动
function applyPatches(model, patches) {
  if (!patches.length) return;
  model.updateMatrixWorld(true);
  let mesh = null;
  model.traverse(object => { if (!mesh && object.isSkinnedMesh) mesh = object; });
  if (!mesh) return;
  for (const patch of patches) {
    const bone = getByName(model, patch.bone || 'head');
    if (!bone) continue;
    const geometry = new THREE.SphereGeometry(patch.radius, 16, 10);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, patch.uv[0], patch.uv[1]);
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const dot = new THREE.Mesh(geometry, material);
    const local = new THREE.Matrix4().compose(new THREE.Vector3(...patch.center), new THREE.Quaternion(), new THREE.Vector3(1, 1, patch.flatten ?? 0.35));
    const toBone = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(mesh.matrixWorld).multiply(local);
    toBone.decompose(dot.position, dot.quaternion, dot.scale);
    dot.name = 'SkinPatch';
    bone.add(dot);
  }
}

// 道具（例如平板）：挂在骨骼上，尺寸以世界单位计算
function attachProps(model, props) {
  model.updateMatrixWorld(true);
  const attached = [];
  for (const prop of props) {
    const bone = getByName(model, prop.bone);
    if (!bone) continue;
    const group = new THREE.Group();
    const [w, h, d] = prop.size || [0.24, 0.32, 0.02];
    if (prop.type === 'tablet') {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.35, metalness: 0.4 }));
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.88, h * 0.88), new THREE.MeshStandardMaterial({ color: 0x0d2a44, emissive: 0x3d8bff, emissiveIntensity: 0.55, roughness: 0.2 }));
      screen.position.z = d / 2 + 0.001;
      for (let i = 0; i < 3; i++) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(w * (0.3 + i * 0.15), h * 0.05), new THREE.MeshBasicMaterial({ color: i === 2 ? 0x67e0a3 : 0x9cc6ff }));
        bar.position.set(-w * 0.2, h * (0.25 - i * 0.14), d / 2 + 0.002);
        group.add(bar);
      }
      frame.castShadow = true;
      group.add(frame, screen);
    }
    const boneScale = new THREE.Vector3(); bone.getWorldScale(boneScale);
    const modelScale = new THREE.Vector3(); model.getWorldScale(modelScale);
    // 尺寸与偏移以模型原始单位计算，随人物缩放
    group.scale.set(modelScale.x / boneScale.x, modelScale.y / boneScale.y, modelScale.z / boneScale.z);
    const off = prop.offset || [0, 0, 0];
    group.position.set(off[0] * modelScale.x / boneScale.x, off[1] * modelScale.y / boneScale.y, off[2] * modelScale.z / boneScale.z);
    if (prop.rotation) group.rotation.set(...prop.rotation);
    group.userData.hideIn = new Set(prop.hideIn || []);
    group.name = `Prop_${prop.type}`;
    bone.add(group);
    attached.push(group);
  }
  return attached;
}

function normalizeModel(model, targetHeight) {
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  const height = Math.max(0.001, bounds.max.y - bounds.min.y);
  const scale = targetHeight / height;
  model.scale.setScalar(scale);
  model.updateMatrixWorld(true);
  const scaledBounds = new THREE.Box3().setFromObject(model);
  model.position.y -= scaledBounds.min.y;
  model.rotation.y = 0; // GLB 人物正面朝 +Z，与行走方向一致
  model.updateMatrixWorld(true);
}

function attachPicking(model, actor, clickable, lowQuality) {
  let skinnedMeshCount = 0;
  let boneCount = 0;
  model.traverse(object => {
    if (object.isBone) boneCount += 1;
    if (!object.isMesh) return;
    if (object.isSkinnedMesh) skinnedMeshCount += 1;
    object.castShadow = !lowQuality;
    object.receiveShadow = false;
    object.frustumCulled = true;
    object.userData.pick = { kind: 'character', id: actor.id };
    clickable.push(object);
  });
  return { skinnedMeshCount, boneCount };
}

export async function installRiggedCharacters(actors, options) {
  const {
    url,
    clickable,
    lowQuality = false,
    targetHeight = 2.24,
    hiddenNodes = [],
    stateClips = {},
    profile = 'generic',
    rig = null,
    outfitMeshes = [],
    outfitColor = null,
    patches = [],
    props = [],
    armRelax = null,
    walk = null,
    seatLift = 0,
    seatHeight = 0,
    adduct = null,
    typing = null,
    typingFit = null,
    walkReference = 0,
    modelStatus = 'Rigged GLB · CC0 技术验证模型'
  } = options;
  const gltf = await loadAsset(url);
  const results = [];

  for (const actor of actors) {
    const model = cloneSkeleton(gltf.scene);
    model.name = `${actor.name} Rigged GLB Test Model`;
    for (const nodeName of hiddenNodes) {
      const node = model.getObjectByName(nodeName);
      if (node) node.visible = false;
    }
    if (outfitColor != null && outfitMeshes.length) tintOutfit(model, outfitMeshes, outfitColor);
    normalizeModel(model, targetHeight);
    actor.group.add(model);
    applyPatches(model, patches);
    actor.props = attachProps(model, props);
    actor.body.visible = false;
    const stats = attachPicking(model, actor, clickable, lowQuality);
    actor.riggedModel = model;
    actor.rigController = new RiggedAnimationController(model, gltf.animations, { stateClips, profile, rig, armRelax, walk, seatLift, seatHeight });
    if (armRelax) {
      // 在原点、未旋转的状态下计算手臂角度，避免受场景中位置/朝向影响
      const g = actor.group, pos = g.position.clone(), rot = g.rotation.y;
      g.position.set(0, 0, 0); g.rotation.y = 0; g.updateMatrixWorld(true);
      actor.rigController.fitArms(armRelax.twist ?? 0.8);
      g.position.copy(pos); g.rotation.y = rot; g.updateMatrixWorld(true);
    }
    if (adduct) {
      const g = actor.group, pos = g.position.clone(), rot = g.rotation.y;
      g.position.set(0, 0, 0); g.rotation.y = 0; g.updateMatrixWorld(true);
      actor.rigController.fitAdduction(adduct.targetDeg ?? 7, adduct.twist ?? 0);
      g.position.copy(pos); g.rotation.y = rot; g.updateMatrixWorld(true);
    }
    if (seatLift) {
      const g = actor.group, pos = g.position.clone(), rot = g.rotation.y;
      g.position.set(0, 0, 0); g.rotation.y = 0; g.updateMatrixWorld(true);
      actor.rigController.measurePelvis();
      if (typingFit) actor.rigController.typingFit = typingFit;
      else if (typing) {
        // 打字姿势计算较慢：算一次后存在浏览器里，下次打开直接用
        const key = `surestep-typing-v1:${url}:${JSON.stringify(typing)}:${seatHeight}`;
        let cached = null;
        try { cached = JSON.parse(localStorage.getItem(key) || 'null'); } catch {}
        if (cached) actor.rigController.typingFit = cached;
        else { actor.rigController.fitTyping(typing); try { localStorage.setItem(key, JSON.stringify(actor.rigController.typingFit)); } catch {} }
      }
      g.position.copy(pos); g.rotation.y = rot; g.updateMatrixWorld(true);
    }
    if (walkReference) actor.rigController.walkRefWorld = walkReference * model.scale.x;
    if (walk && actor.speed) actor.rigController.walkCadence = actor.speed / (walk.stride * model.scale.x);
    // 让走路动画的步频与实际移动速度一致，避免脚底打滑
    if (walkReference && actor.speed) actor.rigController.walkTimeScale = Math.min(1.5, Math.max(0.7, actor.speed / (walkReference * model.scale.x)));
    actor.rigController.play(actor.state, true);
    actor.modelStatus = modelStatus;
    actor.modelStats = stats;
    results.push({ id: actor.id, ...stats });
  }

  return {
    url,
    sourceAnimations: gltf.animations.length,
    runtimeClips: actors[0]?.rigController?.actions.size || 0,
    actors: results
  };
}

export function playRiggedState(actor, state) {
  actor.rigController?.play(state);
  for (const prop of actor.props || []) prop.visible = !prop.userData.hideIn.has(state);
}

export function updateRiggedCharacter(actor, delta, elapsed = 0) {
  actor.rigController?.update(delta, elapsed);
}

export { KAYKIT_OFFICE_STATE_CLIPS, attachProps, applyPatches };
