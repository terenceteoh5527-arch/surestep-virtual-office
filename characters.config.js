// SureStep 人物模型配置（换模型只需改这里）
// ------------------------------------------------------------
// 每名员工对应一个 GLB 文件。最终 Q 版模型到位后：
//   1. 把 GLB 放进 dist/assets/characters/final/
//   2. 把下面对应人物的 url 改成新文件，并把 placeholder 改成 false
//   3. 如果模型使用 Mixamo 骨骼，把 rig 改成 'mixamo'，
//      并在 clips 里填上模型内动画的真实名称（Idle/Walking/Sitting/Typing/Talking/Meeting）
// 缺少的动作会自动用程序化姿态补齐，不会报错。
// ------------------------------------------------------------

const KAYKIT_PLACEHOLDER = {
  url: './assets/characters/kaykit-terence-chibi-test.glb',
  rig: 'kaykit',
  targetHeight: 2.12,
  placeholder: true,
  hiddenNodes: ['1H_Axe_Offhand', 'Barbarian_Round_Shield', '1H_Axe', '2H_Axe', 'Mug', 'Barbarian_Hat', 'Barbarian_Cape'],
  // 只给衣服部分上色，头部和手臂保持原样
  outfitMeshes: ['Barbarian_Body', 'Barbarian_LegLeft', 'Barbarian_LegRight'],
  clips: {
    idle: 'Idle',
    standing: 'Idle',
    walking: 'Walking_A',
    turning: 'Idle',               // 原地转身用站姿，不再原地踏步
    sittingDown: 'Sit_Chair_Down',
    sitting: 'Sit_Chair_Idle',
    sittingIdle: 'Sit_Chair_Idle',
    typing: 'Sit_Chair_Idle',      // + 程序化打字手部叠加
    standingUp: 'Sit_Chair_StandUp',
    talking: 'Idle',               // + 程序化手势叠加
    listening: 'Idle',
    meeting: 'Sit_Chair_Idle',     // + 程序化会议手势叠加
    thinking: 'Idle',
    greeting: 'Cheer'              // 被点击时挥手打招呼
  }
};

// AI 生成人物（Blender 自动绑骨 + KayKit 动作）的共用设置
const FINAL_RIG = {
  clips: { ...KAYKIT_PLACEHOLDER.clips, walking: 'Idle' },   // 走路改用程序化动作，底层只保留待机的呼吸感
  armRelax: { twist: 0.8 },   // 手臂自然下垂：角度在载入时按每个人物自动计算；twist=前臂内旋让掌心朝内
  // 程序化走路：stride=原始尺寸下每个步态周期前进距离；thigh/knee/arm=摆动幅度；bob=身体起伏
  walk: { stride: 0.68, thigh: 0.38, knee: 0.62, arm: 0.32, twist: 0.06, bob: 0.012 },
  walkReference: 0.854
};

// 动作捕捉版本：五个人物改绑到 Quaternius Universal Animation Library（CC0）骨骼，直接播放真人动作
const UAL_RIG = {
  rig: 'ual', placeholder: false, hiddenNodes: [], outfitMeshes: [], targetHeight: 1.95,
  armRelax: null, walk: null,
  walkReference: 0.882,   // Walk_Formal_Loop 在原始尺寸下每秒前进的距离，用于同步步频
  seatLift: 0.5,          // 动作库是正常人比例，坐下时抬高到椅面
  seatHeight: 0.8,        // 椅面高度：每个人按自己的坐姿自动算出抬高量
  typing: { handY: 1.04, forward: 0.42, spread: 0.7 },   // 打字时手的位置：桌面键盘高度、离身体的前后距离（世界单位）
  adduct: { targetDeg: 6, maxDeg: 6, twist: 1.2 },   // 手臂外张上限（度）：每帧检查，超过就收回贴近身体；twist=前臂内旋让掌心朝向大腿
  clips: {
    idle: 'Idle_Loop', standing: 'Idle_Loop', walking: 'Walk_Formal_Loop', turning: 'Idle_Loop',
    sittingDown: 'Sitting_Enter', sitting: 'Sitting_Idle_Loop', sittingIdle: 'Sitting_Idle_Loop',
    typing: 'Sitting_Idle_Loop', standingUp: 'Sitting_Exit', talking: 'Idle_Talking_Loop',
    listening: 'Idle_Loop', meeting: 'Sitting_Talking_Loop', thinking: 'Idle_Loop', greeting: 'Interact',
    phoning: 'Sitting_Talking_Loop', stretching: 'Sitting_Idle_Loop', drinking: 'Sitting_Idle_Loop'
  }
};
const ual = (name, label, extra = {}) => ({ ...KAYKIT_PLACEHOLDER, ...UAL_RIG, typingFit: TYPING_FITS[name], url: `./assets/characters/ual/${name}.glb`, label: `${label} · AI 生成 Q 版模型 + 真人动作捕捉动画（Quaternius CC0）`, ...extra });

// 预先算好的打字姿势（每个人的手臂长度不同）；换模型后删掉对应项即可在浏览器里重新计算
const TYPING_FITS = {"ava": {"lean": -0.1, "reachShort": 0.2446, "L": [-1.22, -0.06, 0.87], "R": [-1.04, 0.56, 0.57]}, "sophia": {"lean": -0.1, "reachShort": 0.1202, "L": [-0.68, -0.42, 0.7], "R": [-0.8, 0.61, 0.8]}, "ryan": {"lean": -0.1, "reachShort": 0.1225, "L": [-0.96, -0.48, 0.54], "R": [-0.99, 0.78, 0.55]}, "terence": {"lean": -0.1, "reachShort": 0.053, "L": [-0.91, -0.5, 0.52], "R": [-0.9, 0.72, 0.54]}, "ethan": {"lean": -0.1, "reachShort": 0.049, "L": [-0.88, -0.59, 0.46], "R": [-0.91, 0.77, 0.49]}};

export const CHARACTER_MODELS_UAL = {
  terence: ual('terence', 'Terence'),
  marketing: ual('ethan', 'Ethan 艾森'),
  brand: ual('ava', 'Ava 艾娃', { patches: [{ bone: 'Head', center: [-0.0192, 2.0679, 0.246], radius: 0.0323, flatten: 0.15, uv: [0.18, 0.29] }] }),
  ads: ual('ryan', 'Ryan 瑞恩', { props: [{ type: 'tablet', bone: 'hand_r', offset: [0, 0.1, 0.06], rotation: [-Math.PI / 2, 0, Math.PI / 2], size: [0.43, 0.57, 0.036],
    hideIn: ['sittingDown', 'sitting', 'sittingIdle', 'typing', 'meeting', 'standingUp', 'phoning', 'stretching', 'drinking'] }] }),
  sales: ual('sophia', 'Sophia 索菲亚')
};

export const CHARACTER_MODELS = {
  terence: {
    ...KAYKIT_PLACEHOLDER,
    url: './assets/characters/final/terence.glb',
    placeholder: false,
    hiddenNodes: [],
    outfitMeshes: [],
    targetHeight: 1.95,
    ...FINAL_RIG,
    label: 'Terence · AI 生成 Q 版模型（FLUX + TRELLIS）+ KayKit CC0 骨骼动作'
  },
  marketing: {
    ...KAYKIT_PLACEHOLDER, url: './assets/characters/final/ethan.glb', placeholder: false,
    hiddenNodes: [], outfitMeshes: [], targetHeight: 1.95, ...FINAL_RIG,
    label: 'Ethan 艾森 · AI 生成 Q 版模型 + KayKit CC0 骨骼动作',
    fallback: { ...KAYKIT_PLACEHOLDER, outfitColor: 0x1b2d4f, label: 'Ethan 艾森 · 深蓝西装 + 白衬衫 + 深蓝领带 + 口袋巾' }
  },
  brand: {
    ...KAYKIT_PLACEHOLDER, url: './assets/characters/final/ava.glb', placeholder: false,
    // 额头小破洞的补丁（模型局部坐标、周围皮肤的贴图坐标）
    patches: [{ bone: 'head', center: [-0.0107, 1.1514, 0.137], radius: 0.018, flatten: 0.15, uv: [0.18, 0.29] }],
    hiddenNodes: [], outfitMeshes: [], targetHeight: 1.95, ...FINAL_RIG,
    label: 'Ava 艾娃 · AI 生成 Q 版模型 + KayKit CC0 骨骼动作',
    fallback: { ...KAYKIT_PLACEHOLDER, outfitColor: 0x1e2c48, label: 'Ava 艾娃 · 深棕及肩短发 + 白衬衫 + 深蓝裤子 + 耳环' }
  },
  ads: {
    ...KAYKIT_PLACEHOLDER, url: './assets/characters/final/ryan.glb', placeholder: false,
    // 手持平板：站立、走路、交谈时拿着；坐下办公和开会时收起
    props: [{ type: 'tablet', bone: 'hand.r', offset: [0, 0.06, 0.035], rotation: [Math.PI / 2, 0, Math.PI / 2], size: [0.24, 0.32, 0.02],
      hideIn: ['sittingDown', 'sitting', 'sittingIdle', 'typing', 'meeting', 'standingUp'] }],
    hiddenNodes: [], outfitMeshes: [], targetHeight: 1.95, ...FINAL_RIG,
    label: 'Ryan 瑞恩 · AI 生成 Q 版模型 + KayKit CC0 骨骼动作',
    fallback: { ...KAYKIT_PLACEHOLDER, outfitColor: 0xb9bec6, label: 'Ryan 瑞恩 · 蓬松黑发 + 浅灰西装 + 深蓝领带 + 平板' }
  },
  sales: {
    ...KAYKIT_PLACEHOLDER, url: './assets/characters/final/sophia.glb', placeholder: false,
    hiddenNodes: [], outfitMeshes: [], targetHeight: 1.95, ...FINAL_RIG,
    label: 'Sophia 索菲亚 · AI 生成 Q 版模型 + KayKit CC0 骨骼动作',
    fallback: { ...KAYKIT_PLACEHOLDER, outfitColor: 0x22365e, label: 'Sophia 索菲亚 · 深棕长卷发 + 珍珠耳环 + 深蓝西装外套' }
  },
};

// 不同骨骼命名的对照表，用于打字、交谈、会议等程序化叠加动作
export const RIG_BONES = {
  // Quaternius Universal Animation Library（UE 风格命名）
  ual: {
    head: 'Head', chest: 'spine_03', spine: 'spine_02', hips: 'pelvis',
    upperLegL: 'thigh_l', upperLegR: 'thigh_r', lowerLegL: 'calf_l', lowerLegR: 'calf_r',
    upperArmL: 'upperarm_l', upperArmR: 'upperarm_r', lowerArmL: 'lowerarm_l', lowerArmR: 'lowerarm_r',
    handL: 'hand_l', handR: 'hand_r'
  },
  kaykit: {
    head: 'head', chest: 'chest', spine: 'spine', hips: 'hips',
    upperLegL: 'upperleg.l', upperLegR: 'upperleg.r', lowerLegL: 'lowerleg.l', lowerLegR: 'lowerleg.r',
    upperArmL: 'upperarm.l', upperArmR: 'upperarm.r',
    lowerArmL: 'lowerarm.l', lowerArmR: 'lowerarm.r',
    handL: 'hand.l', handR: 'hand.r'
  },
  mixamo: {
    head: 'mixamorigHead', chest: 'mixamorigSpine2', spine: 'mixamorigSpine1',
    upperArmL: 'mixamorigLeftArm', upperArmR: 'mixamorigRightArm',
    lowerArmL: 'mixamorigLeftForeArm', lowerArmR: 'mixamorigRightForeArm',
    handL: 'mixamorigLeftHand', handR: 'mixamorigRightHand'
  }
};
