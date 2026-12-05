import * as THREE from './vendor/three.module.js';
import { installRiggedCharacters, playRiggedState, updateRiggedCharacter } from './character-system.js';
import { CHARACTER_MODELS, CHARACTER_MODELS_UAL } from './characters.config.js';
import { AGENTS, INTEGRATIONS, sendAgentMessage, loadAgentTasks, loadAllTasks, moduleName, assignAgentTask, advanceAssigned, hasPendingAssigned, startBusinessBridge, onTasksChanged, bridgeConnected, canAssignTo, approvalSummary, getHomeStats } from './agents.js';
import { mergeStaticMeshes, createAdaptiveQuality } from './office-performance.js';
import { createWindowScenery, createOfficeAmbience } from './office-atmosphere.js';
import { roundedBoxGeometry, setupEnvironment, addContactShadow, addSunShafts, createAnimatedScreens, addWallDecor, createSpeechBubbles, createDayNight } from './office-enhancements.js';

const $ = (selector) => document.querySelector(selector);
const loading = $('#loading-screen');
const loadingProgress = $('#loading-progress');
const loadingStatus = $('#loading-status');
const fallback = $('#fallback');
const sceneHost = $('#scene');
const detailPanel = $('#detail-panel');
const detailContent = $('#detail-content');
const toast = $('#toast');

function setLoad(percent, message) {
  loadingProgress.style.width = `${percent}%`;
  loadingStatus.textContent = message;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(window.sureStepToast);
  window.sureStepToast = setTimeout(() => toast.classList.remove('show'), 2600);
}

function showFallback(message) {
  loading.classList.add('done');
  fallback.hidden = false;
  const copy = fallback.querySelector('p');
  if (message) copy.textContent = message;
}

setLoad(12, '载入本地 Three.js 实时 3D 引擎…');

const testCanvas = document.createElement('canvas');
if (!testCanvas.getContext('webgl2') && !testCanvas.getContext('webgl')) {
  showFallback('此浏览器没有可用的 WebGL 环境。现有业务系统不会受到影响。');
  throw new Error('WebGL unavailable');
}

setLoad(24, '创建等距办公室场景…');

// 只有手机等小屏幕才默认省电档；普通电脑默认平衡档（以前 4 核电脑也会被当成低配，画面因此变糊）
const lowPowerDevice = innerWidth < 700;
const STARTUP_QUALITY = localStorage.getItem('surestep-quality') || (lowPowerDevice ? 'eco' : 'balanced');
let lowQuality = STARTUP_QUALITY === 'eco';
let animationPaused = false;
let focusedActor = null;
let selectedActor = null;
let selectedObject = null;

// 抗锯齿一律开启：它只能在创建时设定，关掉后切回高画质也无法恢复，边缘会一直有锯齿
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, lowQuality ? 1 : 1.65));
renderer.setSize(sceneHost.clientWidth, sceneHost.clientHeight);
renderer.shadowMap.enabled = !lowQuality;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
sceneHost.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc9d6e2);
scene.fog = new THREE.Fog(0xc9d6e2, 40, 70);

const frustum = 13;
const camera = new THREE.OrthographicCamera(-frustum, frustum, frustum, -frustum, 0.1, 120);
const view = {
  yaw: -Math.PI / 4,
  pitch: THREE.MathUtils.degToRad(41),
  zoom: 1,
  target: new THREE.Vector3(0, 0, 0),
  desiredTarget: new THREE.Vector3(0, 0, 0)
};
let officeReady = false;
const homeView = { zoom: 1, target: new THREE.Vector3() };

function resizeCamera() {
  const aspect = sceneHost.clientWidth / Math.max(1, sceneHost.clientHeight);
  camera.left = -frustum * aspect;
  camera.right = frustum * aspect;
  camera.top = frustum;
  camera.bottom = -frustum;
  camera.updateProjectionMatrix();
  if (officeReady && !focusedActor) fitCameraToOffice(true);
}

function updateCamera() {
  const distance = 34;
  const horizontal = distance * Math.cos(view.pitch);
  camera.position.set(
    view.target.x + horizontal * Math.sin(view.yaw),
    distance * Math.sin(view.pitch),
    view.target.z + horizontal * Math.cos(view.yaw)
  );
  camera.zoom = view.zoom;
  camera.lookAt(view.target.x, 0, view.target.z);
  camera.updateProjectionMatrix();
}

function fitCameraToOffice(immediate = true) {
  const bounds = new THREE.Box3().setFromObject(office).expandByScalar(0.75);
  const center = bounds.getCenter(new THREE.Vector3());
  center.y = 0.9;
  view.target.copy(center);
  view.desiredTarget.copy(center);
  view.zoom = 1;
  updateCamera();

  const min = bounds.min, max = bounds.max;
  const corners = [
    [min.x,min.y,min.z],[min.x,min.y,max.z],[min.x,max.y,min.z],[min.x,max.y,max.z],
    [max.x,min.y,min.z],[max.x,min.y,max.z],[max.x,max.y,min.z],[max.x,max.y,max.z]
  ];
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  corners.forEach(values=>{
    const projected = new THREE.Vector3(...values).project(camera);
    minX=Math.min(minX,projected.x);maxX=Math.max(maxX,projected.x);
    minY=Math.min(minY,projected.y);maxY=Math.max(maxY,projected.y);
  });

  const mobile = sceneHost.clientWidth < 760;
  const safe = mobile
    ? { left: 12, right: 12, top: 76, bottom: 84 }
    : { left: 24, right: 24, top: 90, bottom: 94 };
  const safeWidth = 2 - 2 * (safe.left + safe.right) / Math.max(1,sceneHost.clientWidth);
  const safeHeight = 2 - 2 * (safe.top + safe.bottom) / Math.max(1,sceneHost.clientHeight);
  const objectWidth = Math.max(0.01,maxX-minX);
  const objectHeight = Math.max(0.01,maxY-minY);
  const fittedZoom = Math.min(safeWidth/objectWidth,safeHeight/objectHeight) * 0.94;
  view.zoom = THREE.MathUtils.clamp(fittedZoom,0.42,1.08);
  homeView.zoom = view.zoom;
  homeView.target.copy(center);
  if (immediate) updateCamera();
}

resizeCamera();
updateCamera();

const hemi = new THREE.HemisphereLight(0xf3f6ff, 0x8a7a68, 2.0);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff7e9, 3.6);
sun.position.set(20, 22, 7);
sun.castShadow = !lowQuality;
sun.shadow.mapSize.set(lowQuality ? 512 : 1536, lowQuality ? 512 : 1536);
sun.shadow.camera.left = -22;
sun.shadow.camera.right = 22;
sun.shadow.camera.top = 18;
sun.shadow.camera.bottom = -18;
sun.shadow.bias = -0.0008;
scene.add(sun);
const fillLight = new THREE.DirectionalLight(0xffe2c4, 0.9);
fillLight.position.set(-18, 14, 12);
scene.add(fillLight);

const materials = {
  floor: new THREE.MeshStandardMaterial({ color: 0xe7edf3, roughness: 0.83, metalness: 0.02 }),
  wall: new THREE.MeshStandardMaterial({ color: 0xf4f8fb, roughness: 0.72 }),
  wallBlue: new THREE.MeshStandardMaterial({ color: 0xdce8f3, roughness: 0.72 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x304a65, roughness: 0.42, metalness: 0.25 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x9bc5dc, transparent: true, opacity: 0.25, roughness: 0.08, metalness: 0.05, transmission: lowQuality ? 0 : 0.28 }),
  wood: new THREE.MeshStandardMaterial({ color: 0xa9784f, roughness: 0.48 }),
  woodLight: new THREE.MeshStandardMaterial({ color: 0xc49a70, roughness: 0.5 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x24364a, roughness: 0.42, metalness: 0.16 }),
  screen: new THREE.MeshStandardMaterial({ color: 0x183246, emissive: 0x2e8db0, emissiveIntensity: 0.7, roughness: 0.25 }),
  chair: new THREE.MeshStandardMaterial({ color: 0x33526f, roughness: 0.55 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.56 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x7f95a8, roughness: 0.34, metalness: 0.62 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xd0a45a, roughness: 0.4, metalness: 0.38 }),
  plant: new THREE.MeshStandardMaterial({ color: 0x3f8a67, roughness: 0.8 }),
  plantLight: new THREE.MeshStandardMaterial({ color: 0x68aa76, roughness: 0.8 }),
  pot: new THREE.MeshStandardMaterial({ color: 0xb77d5f, roughness: 0.73 })
};

const animatedScreens = createAnimatedScreens();
const screenMaterials = [];
const lampShadeMat = new THREE.MeshStandardMaterial({ color: 0xd0a45a, roughness: 0.4, metalness: 0.38, emissive: 0x000000 });
const office = new THREE.Group();
office.name = 'SureStep Office';
scene.add(office);
const clickable = [];
const navObstacles = [];

function box(parent, size, position, material, options = {}) {
  // 家具默认圆角（更像动画电影里的道具）；很薄的小物件和地板保持直角
  const minSide = Math.min(size[0], size[1], size[2]);
  const geometry = options.round === false || minSide < 0.09
    ? new THREE.BoxGeometry(size[0], size[1], size[2])
    : roundedBoxGeometry(size[0], size[1], size[2], Math.min(0.06, minSide * 0.22));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  if (options.rotation) mesh.rotation.y = options.rotation;
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  if (options.name) mesh.name = options.name;
  parent.add(mesh);
  return mesh;
}

function cylinder(parent, radiusTop, radiusBottom, height, position, material, sides = 16) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, sides), material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addObstacle(x, z, width, depth, padding = 0.35) {
  navObstacles.push({ minX: x - width / 2 - padding, maxX: x + width / 2 + padding, minZ: z - depth / 2 - padding, maxZ: z + depth / 2 + padding });
}

function makeLabel(text, subtitle, color = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(12,30,52,.86)';
  ctx.beginPath();
  ctx.roundRect(6, 10, 500, 108, 54);
  ctx.fill();
  ctx.fillStyle = '#4d86ff';
  ctx.beginPath();ctx.arc(62, 64, 20, 0, Math.PI * 2);ctx.fill();
  ctx.fillStyle = color;
  ctx.font = '700 36px "Microsoft YaHei","PingFang SC",Arial';
  ctx.fillText(text, 100, 60);
  ctx.fillStyle = '#9fc0e3';
  ctx.font = '500 22px "Microsoft YaHei","PingFang SC",Arial';
  ctx.fillText(subtitle, 100, 94);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false }));
  sprite.scale.set(3.0, 0.75, 1);
  sprite.renderOrder = 5;
  return sprite;
}

function markClickable(object, data) {
  object.userData.pick = data;
  clickable.push(object);
  return object;
}

function addZone(id, title, subtitle, x, z, width, depth, color) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.95, transparent: true, opacity: 0.6 });
  const plate = box(office, [width, 0.06, depth], [x, 0.05, z], material, { castShadow: false, name: title });
  markClickable(plate, { kind: 'zone', id, title, subtitle, department: title, connected: false });
  const label = makeLabel(title, subtitle);
  label.position.set(x - width / 2 + 1.7, 0.6, z - depth / 2 + 0.55);
  office.add(label);
  return plate;
}

// Foundation, architectural shell and circulation.
function makePlankTexture(){
  const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d');
  const tones=['#d9c2a2','#d3b994','#dcc6a8','#cfb38e','#d6bd9b'];
  for(let row=0;row<8;row++){let x=-(row%3)*90;while(x<512){const w=150+((row*37+x)%110);g.fillStyle=tones[(row*3+Math.abs(x))%tones.length];g.fillRect(x,row*64,w,64);g.fillStyle='rgba(120,90,60,.18)';g.fillRect(x,row*64,2,64);
    for(let k=0;k<6;k++){g.fillStyle=`rgba(140,105,70,${.03+((k*13+row)%5)*.012})`;g.fillRect(x+4,row*64+6+k*9,w-8,2)}x+=w}
    g.fillStyle='rgba(110,82,55,.22)';g.fillRect(0,row*64,512,2)}
  const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(5,3.5);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;
}
materials.floor=new THREE.MeshStandardMaterial({ map: makePlankTexture(), roughness: 0.42, metalness: 0.0 });
// ================= 新布局（28 x 20）：北墙 + 东墙，前方开放 =================
// 区域：西北 CEO 办公室｜正北 会议室｜东北 休闲区（吧台 + 绿植墙）｜西南 接待区｜东南 AI 团队开放工位
box(office, [28, 0.45, 20], [0, -0.26, 0], materials.floor, { castShadow: false, round: false });
box(office, [28.3, 3.6, 0.28], [0.15, 1.8, -10.14], materials.wall, { castShadow: false });
box(office, [0.28, 3.6, 20], [14.14, 1.8, 0], materials.wall, { castShadow: false });
box(office, [28.3, 0.12, 0.36], [0.15, 3.66, -9.95], materials.trim, { castShadow: false });
box(office, [0.36, 0.12, 20], [13.95, 3.66, 0], materials.trim, { castShadow: false });
box(office, [28.3, 0.16, 0.08], [0.15, 0.08, -9.98], materials.dark, { castShadow: false });
box(office, [0.08, 0.16, 20], [13.98, 0.08, 0], materials.dark, { castShadow: false });
// 东墙落地窗（休闲区），自然光来源
const windowGlass=new THREE.MeshStandardMaterial({color:0xcfe6f7,emissive:0xbfe0ff,emissiveIntensity:.55,roughness:.1,metalness:.1});
for(const z of [-8.3,-4.5,-0.7]){
  box(office,[.14,.1,3.6],[13.93,.8,z],materials.trim,{castShadow:false});
  box(office,[.14,.1,3.6],[13.93,3.2,z],materials.trim,{castShadow:false});
  for(const dz of [-1.75,0,1.75])box(office,[.14,2.45,.08],[13.93,2.0,z+dz],materials.trim,{castShadow:false});
}
// 窗外景色（城市天际线，跟随日夜切换）
const windowScenery=createWindowScenery(office,[-8.3,-4.5,-0.7].map(z=>({x:13.95,y:2.0,z,width:3.4,height:2.35})));

// 玻璃隔断：CEO 办公室（东、南两面，转角留门）与会议室（南面中间留门）
function glassWall(x,z,w,d){box(office,[w,3.1,d],[x,1.55,z],materials.glass,{castShadow:false});box(office,[w+.04,.08,d+.04],[x,3.1,z],materials.trim,{castShadow:false});addObstacle(x,z,w,d,0.08)}
glassWall(-5,-7.3,.16,5.4);      // CEO 东墙
glassWall(-10.6,-2,6.8,.16);     // CEO 南墙
glassWall(-3.5,-6.75,.16,6.5);   // 会议室西墙
glassWall(5,-6.75,.16,6.5);      // 会议室东墙
glassWall(-1.875,-3.5,3.25,.16); // 会议室南墙（左）
glassWall(3.375,-3.5,3.25,.16);  // 会议室南墙（右）

addZone('ceo', 'CEO 办公室', 'Terence · Founder', -9.5, -6, 9, 8, 0xdce9f5);
addZone('meeting', '会议室', '策略讨论 · 团队会议', 0.75, -6.75, 8.5, 6.5, 0xdce7ee);
addZone('lounge', '休闲区', '咖啡吧 · 绿植墙', 9.5, -6.5, 9, 7, 0xe0e9e7);
addZone('team', 'AI 团队开放工位', 'Ethan · Ava · Ryan · Sophia', 3.2, 4.4, 16, 7.6, 0xdfe8f2);
addZone('reception', '接待区', '访客接待 · 咨询', -10, 4.6, 8, 8.4, 0xe6edf2);

function createChair(parent, x, z, rotation = 0, colorMaterial = materials.chair) {
  const chair = new THREE.Group();
  chair.position.set(x, 0, z);
  chair.rotation.y = rotation;
  box(chair, [0.8, 0.18, 0.75], [0, 0.72, 0], colorMaterial);
  box(chair, [0.78, 0.95, 0.15], [0, 1.18, 0.3], colorMaterial);
  cylinder(chair, 0.07, 0.07, 0.72, [0, 0.32, 0], materials.trim, 10);
  const base = box(chair, [0.78, 0.08, 0.08], [0, 0.06, 0], materials.trim);
  const base2 = base.clone();
  base2.rotation.y = Math.PI / 2;
  chair.add(base2);
  parent.add(chair);
  // 椅子也是障碍物：走路会绕开（坐下时由入座动作移到椅子上）
  parent.updateMatrixWorld(true);const cw=chair.getWorldPosition(new THREE.Vector3());addObstacle(cw.x,cw.z,0.62,0.62,0);
  return chair;
}

// 工位：使用笔记本电脑（矮，不挡住人物的脸）
// 桌面高度：按 Q 版人物坐着的高度调低到约 1.0
const DESK_SCALE_Y = 0.82;
function createDesk(config) {
  const { id, title, department, x, z, width = 3.0, rotation = 0, accent = 0x4e87d9, lamp = true } = config;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotation;
  office.add(group);
  // 桌子本体按 Q 版身高调低（椅子不缩放）
  const body = new THREE.Group(); body.scale.y = DESK_SCALE_Y; group.add(body);
  const top = box(body, [width, 0.18, 1.35], [0, 1.13, 0], materials.woodLight, { name: `${title} desk` });
  markClickable(top, { kind: 'desk', id, title: `${title} 的工位`, subtitle: department, department, connected: false });
  for (const [lx, lz] of [[-1,-1],[1,-1],[-1,1],[1,1]]) box(body, [0.13, 1.05, 0.13], [lx*(width/2-0.22), 0.56, lz*0.45], materials.trim);
  box(body, [width-0.2, 0.5, 0.05], [0, 0.72, -0.6], materials.trim);
  // 笔记本电脑：底座 + 微微后仰的屏幕，屏幕朝向坐着的人
  const laptop = new THREE.Group(); laptop.position.set(0, 1.23, 0.42); body.add(laptop);
  box(laptop, [0.66, 0.035, 0.44], [0, 0, 0], materials.metal);
  const lid = new THREE.Group(); lid.position.set(0, 0.01, -0.21); lid.rotation.x = -0.22; laptop.add(lid);
  box(lid, [0.66, 0.42, 0.025], [0, 0.21, 0], materials.metal);
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x16344b, map: animatedScreens.laptopTex, emissive: new THREE.Color(accent).lerp(new THREE.Color(0xffffff), 0.55), emissiveMap: animatedScreens.laptopTex, emissiveIntensity: 0.9, roughness: 0.18 });
  screenMaterials.push(screenMat);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.36), screenMat); scr.position.set(0, 0.21, 0.03); lid.add(scr);
  if (lamp) {
    cylinder(body, 0.17, 0.2, 0.06, [-width/2+.42,1.26,-.35], materials.metal, 14);
    cylinder(body, 0.03, 0.03, 0.6, [-width/2+.42,1.55,-.35], materials.metal, 9);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(.2,.26,16,1,true),lampShadeMat);
    shade.rotation.z=-.52;shade.position.set(-width/2+.27,1.83,-.35);shade.castShadow=true;body.add(shade);
  }
  box(body,[.5,.04,.34],[width/2-.5,1.24,.2],new THREE.MeshStandardMaterial({color:0x315b87,roughness:.8}));
  const mug=cylinder(body,.1,.085,.22,[width/2-.4,1.34,-.3],materials.white,14);mug.castShadow=true;
  const plantPot=cylinder(body,.12,.1,.2,[width/2-.85,1.32,-.38],materials.pot,12);plantPot.castShadow=true;
  const sprout=new THREE.Mesh(new THREE.SphereGeometry(.17,10,8),materials.plantLight);sprout.position.set(width/2-.85,1.52,-.38);sprout.castShadow=true;body.add(sprout);
  createChair(group, 0, 0.98, 0); // 椅背朝外，座面朝向桌子
  // 桌面小物：文件夹、笔筒、相框
  for (let i = 0; i < 3; i++) box(body, [.42, .035, .3], [-width/2+.62, 1.24+i*.035, .22], new THREE.MeshStandardMaterial({ color: [0xf3eee4, 0xdfe7f1, 0xf6e7c9][i], roughness: .9 }), { castShadow: i === 2 });
  const penCup = cylinder(body, .07, .07, .17, [-width/2+.3, 1.31, -.05], materials.dark, 12); penCup.castShadow = true;
  for (let i = 0; i < 3; i++) { const pen = cylinder(body, .012, .012, .22, [-width/2+.28+i*.025, 1.43, -.05+(i-1)*.02], new THREE.MeshStandardMaterial({ color: [0x3d7cff, 0xeb6482, 0x2a2f38][i] }), 6); pen.rotation.z = (i-1)*.18; }
  const frame = new THREE.Group(); frame.position.set(width/2-.95, 1.22, .05); frame.rotation.set(-.25, 0, 0); body.add(frame);
  box(frame, [.26, .2, .02], [0, .1, 0], materials.dark, { round: false });
  box(frame, [.21, .15, .005], [0, .1, .012], new THREE.MeshStandardMaterial({ color: 0x8cc6a2, roughness: .6 }), { round: false });
  addContactShadow(office, x, z, (Math.abs(Math.sin(rotation)) > 0.5 ? 2.0 : width + 0.7), (Math.abs(Math.sin(rotation)) > 0.5 ? width + 0.7 : 2.6), 0.75);
  // 障碍区只覆盖桌面远离椅子的部分，让人物能走到椅子前坐下
  const turned = Math.abs(Math.sin(rotation)) > 0.5;
  const cx = x - Math.sin(rotation) * 0.25, cz = z - Math.cos(rotation) * 0.25;
  addObstacle(cx, cz, turned ? 0.95 : width, turned ? width : 0.95, 0.1);
  return group;
}

// CEO 工位（面向镜头），后方书柜，前方两张访客椅
createDesk({ id: 'terence-desk', title: 'Terence', department: 'CEO 办公室', x: -9.5, z: -7.2, width: 4.1, rotation: Math.PI, accent: 0x3f7cff });
const ceoShelf=new THREE.Group();ceoShelf.position.set(-9.5,0,-9.72);office.add(ceoShelf);
box(ceoShelf,[4.2,2.7,.5],[0,1.35,0],materials.wood);
for(let r=0;r<3;r++){box(ceoShelf,[4.0,.06,.44],[0,.6+r*.72,.05],materials.woodLight);
  for(let k=0;k<9;k++)box(ceoShelf,[.15,.42+((k*7+r)%3)*.06,.3],[-1.75+k*.38+(r%2)*.1,.85+r*.72,.06],new THREE.MeshStandardMaterial({color:[0x2b4f7a,0xc9a66b,0x8a3a3a,0x3f6f5a,0xe6e1d6][(k+r)%5],roughness:.8}))}
addObstacle(-9.5,-9.72,4.2,.5,.2);
const leather=new THREE.MeshStandardMaterial({color:0x6b4a35,roughness:.55});
createChair(office,-10.5,-5.5,0,leather);
createChair(office,-8.5,-5.5,0,leather);
addObstacle(-9.5,-5.5,2.8,.8,.1);
const ceoRug=new THREE.Mesh(new THREE.PlaneGeometry(4.6,3.0),new THREE.MeshStandardMaterial({color:0x3b5a80,roughness:.95}));ceoRug.rotation.x=-Math.PI/2;ceoRug.position.set(-11.6,.09,-3.9);ceoRug.receiveShadow=true;office.add(ceoRug);
const ceoSofa=new THREE.Group();ceoSofa.position.set(-13.2,0,-4.0);ceoSofa.rotation.y=Math.PI/2;office.add(ceoSofa);
box(ceoSofa,[2.6,.45,.9],[0,.4,0],leather);box(ceoSofa,[2.6,.7,.25],[0,.85,-.38],leather);box(ceoSofa,[.22,.6,.9],[-1.3,.55,0],leather);box(ceoSofa,[.22,.6,.9],[1.3,.55,0],leather);
addObstacle(-13.2,-4.0,.9,2.6,.2);
box(office,[1.3,.45,.8],[-11.5,.23,-4.0],materials.woodLight);addObstacle(-11.5,-4.0,1.3,.8,.15);
box(office,[2.4,.75,.08],[-12.6,2.2,-9.95],new THREE.MeshStandardMaterial({color:0x8db7dc,roughness:.62}),{castShadow:false});

// 会议室（居中）：椭圆会议桌、北墙大屏
const meetingTable = new THREE.Group();
meetingTable.position.set(0.75, 0, -7.0);
office.add(meetingTable);
const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, 0.22, 28), materials.woodLight);
tableTop.scale.z = 0.65;
tableTop.position.y = 1.05;
tableTop.castShadow = tableTop.receiveShadow = true;
markClickable(tableTop, { kind: 'zone', id: 'meeting-table', title: '会议桌', subtitle: '团队策略会议', department: '会议室', connected: false });
meetingTable.add(tableTop);
cylinder(meetingTable, 0.22, 0.35, 0.92, [0, 0.52, 0], materials.trim, 14);
// 椅背朝外、座面朝向会议桌
[[0,-2.0,Math.PI],[-2.6,-.7,-Math.PI/2],[-2.6,.7,-Math.PI/2],[2.6,-.7,Math.PI/2],[2.6,.7,Math.PI/2],[0,2.0,0]].forEach(([x,z,r])=>createChair(meetingTable,x,z,r));
const conferencePhone=box(meetingTable,[.7,.16,.42],[0,1.23,0],materials.dark);
conferencePhone.rotation.y=.28;
addObstacle(0.75, -7.0, 3.6, 2.0, 0);
box(office,[4.8,2.25,.12],[0.75,2.15,-9.92],materials.dark,{castShadow:false});
const meetingScreenMat=new THREE.MeshStandardMaterial({color:0x17394f,map:animatedScreens.chartTex,emissive:0xffffff,emissiveMap:animatedScreens.chartTex,emissiveIntensity:.9,roughness:.2});screenMaterials.push(meetingScreenMat);
const meetingScreen=new THREE.Mesh(new THREE.PlaneGeometry(4.45,1.9),meetingScreenMat);meetingScreen.position.set(0.75,2.15,-9.83);office.add(meetingScreen);

// 休闲区：东墙咖啡吧台 + 吧椅、北墙绿植墙、沙发与单人椅
const coffeeBar=new THREE.Group();coffeeBar.position.set(13.2,0,-6.4);coffeeBar.rotation.y=-Math.PI/2;office.add(coffeeBar);
box(coffeeBar,[3.2,1.05,.7],[0,.52,0],materials.wood);box(coffeeBar,[3.4,.08,.85],[0,1.08,0],materials.white);
box(coffeeBar,[.5,.55,.42],[-.9,1.4,-.1],materials.dark);box(coffeeBar,[.3,.08,.2],[-.9,1.2,.12],materials.metal);
for(let i=0;i<3;i++){const cup=cylinder(coffeeBar,.07,.06,.14,[.3+i*.3,1.19,.1],materials.white,10);cup.castShadow=true}
markClickable(coffeeBar.children[1],{kind:'zone',id:'coffee-bar',title:'咖啡吧',subtitle:'休闲区 · 咖啡与轻松交流',department:'休闲区',connected:false});
addObstacle(13.2,-6.4,.7,3.2,.2);
addObstacle(12.35,-6.4,0.5,2.5,0);
for(let i=0;i<3;i++){const stool=new THREE.Group();stool.position.set(12.35,0,-7.4+i*1.0);office.add(stool);cylinder(stool,.22,.22,.08,[0,.82,0],materials.chair,16);cylinder(stool,.04,.04,.8,[0,.41,0],materials.metal,8);cylinder(stool,.2,.22,.04,[0,.02,0],materials.metal,16)}
const greenWall=new THREE.Group();greenWall.position.set(9.0,0,-9.93);office.add(greenWall);
box(greenWall,[6.4,2.6,.08],[0,1.75,0],new THREE.MeshStandardMaterial({color:0x2f5d45,roughness:.9}),{castShadow:false});
for(let i=0;i<70;i++){const leaf=new THREE.Mesh(new THREE.SphereGeometry(.2+((i*37)%7)*.025,8,6),i%3?materials.plant:materials.plantLight);leaf.scale.z=.45;leaf.position.set(-3.0+((i*53)%61)/10,0.55+((i*29)%23)/10,.08);greenWall.add(leaf)}
const loungeRug=new THREE.Mesh(new THREE.CircleGeometry(2.2,32),new THREE.MeshStandardMaterial({color:0x8eb6b3,roughness:.96}));
loungeRug.rotation.x=-Math.PI/2;loungeRug.scale.set(1.3,.8,1);loungeRug.position.set(8.8,.075,-7.2);loungeRug.receiveShadow=true;office.add(loungeRug);
const loungeSofa=new THREE.Group();loungeSofa.position.set(8.8,0,-8.9);office.add(loungeSofa);
box(loungeSofa,[3.1,0.48,0.9],[0,0.47,0],materials.chair);box(loungeSofa,[3.1,1.08,0.3],[0,0.9,-0.35],materials.chair);
addObstacle(8.8,-8.9,3.1,.9,.2);
box(office,[1.6,0.22,0.8],[8.8,0.55,-7.3],materials.woodLight);addObstacle(8.8,-7.3,1.6,.8,.15);
function createArmchair(x,z,r){const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=r;office.add(g);const fabric=new THREE.MeshStandardMaterial({color:0xd8c3a5,roughness:.9});box(g,[1.0,.42,.9],[0,.38,0],fabric);box(g,[1.0,.65,.2],[0,.8,-.38],fabric);box(g,[.16,.45,.9],[-.5,.6,0],fabric);box(g,[.16,.45,.9],[.5,.6,0],fabric);addObstacle(x,z,1.0,.9,.15)}
createArmchair(6.6,-7.2,Math.PI/2);createArmchair(11.0,-7.2,-Math.PI/2);
const waterCooler=new THREE.Group();waterCooler.position.set(13.3,0,-2.4);office.add(waterCooler);addObstacle(13.3,-2.4,0.6,0.6,0);
cylinder(waterCooler,.27,.27,.76,[0,.38,0],materials.white,18);
cylinder(waterCooler,.22,.3,.66,[0,1.08,0],new THREE.MeshPhysicalMaterial({color:0x9fd8ed,transparent:true,opacity:.52,roughness:.1}),18);
box(waterCooler,[.36,.26,.12],[-.25,.72,0],materials.dark);

// AI 团队开放工位：四张桌子并排成一组，全部面向镜头
const teamDesks=[
  { id: 'marketing-desk', title: 'Ethan 艾森', department: 'AI 营销经理', x: -1.6, accent: 0x32b2a3 },
  { id: 'brand-desk', title: 'Ava 艾娃', department: 'AI 品牌大使', x: 1.6, accent: 0xf1a84b },
  { id: 'ads-desk', title: 'Ryan 瑞恩', department: 'AI 广告投手', x: 4.8, accent: 0x9576e2 },
  { id: 'sales-desk', title: 'Sophia 索菲亚', department: 'AI 销售顾问', x: 8.0, accent: 0xeb6482 }
];
for(const d of teamDesks){
  createDesk({ ...d, z: 3.4, width: 3.0, rotation: Math.PI, lamp: false });
  const tag=makeLabel(d.title,d.department);tag.scale.set(2.0,.5,1);tag.position.set(d.x,.45,4.55);office.add(tag);
}
// 四张桌子连成一排：整排作为一个障碍，避免人从桌缝中间穿过
addObstacle(3.2,3.65,13.0,1.15,0.1);
// 工位后方：团队矮柜、绿植与白板，填满空地
function createStorage(x,z,width=2.4,rotation=0){
  const storage=new THREE.Group();storage.position.set(x,0,z);storage.rotation.y=rotation;office.add(storage);
  box(storage,[width,1.2,.48],[0,.6,0],materials.white);
  for(let i=-1;i<=1;i++){box(storage,[.04,1.0,.51],[i*width/3,.6,.01],materials.trim);box(storage,[.08,.14,.04],[i*width/3+.22,.72,.27],materials.metal)}
  return storage;
}
createStorage(0.0,7.6,3.0);createStorage(6.4,7.6,3.0);addObstacle(3.2,7.6,9.4,.5,.15);
const teamBoard=new THREE.Group();teamBoard.position.set(10.9,0,6.4);teamBoard.rotation.y=-Math.PI/4;office.add(teamBoard);
box(teamBoard,[2.2,1.4,.06],[0,1.55,0],materials.white);box(teamBoard,[2.3,.06,.1],[0,.85,0],materials.metal);
box(teamBoard,[.06,1.6,.06],[-1.0,.8,0],materials.metal);box(teamBoard,[.06,1.6,.06],[1.0,.8,0],materials.metal);
for(let i=0;i<4;i++)box(teamBoard,[.9-i*.12,.05,.02],[-.4,1.95-i*.22,.04],new THREE.MeshBasicMaterial({color:[0x3d7cff,0x75a8d1,0x67c5a2,0xf1a84b][i]}),{castShadow:false});
markClickable(teamBoard.children[0],{kind:'zone',id:'team-board',title:'团队白板',subtitle:'本周任务与目标',department:'AI 团队开放工位',connected:false});
addObstacle(10.9,6.4,1.8,1.0,.1);
const printerStation=new THREE.Group();printerStation.position.set(12.9,0,8.9);office.add(printerStation);
box(printerStation,[1.65,.8,.75],[0,.4,0],materials.white);box(printerStation,[1.15,.58,.62],[0,1.02,0],materials.dark);box(printerStation,[.84,.035,.45],[0,1.32,.12],materials.white);
addObstacle(12.9,8.9,1.65,.75,.2);

// 接待区：前台正面印 Logo，等候椅
const reception = new THREE.Group();
reception.position.set(-10, 0, 4.4);
office.add(reception);
const receptionTop = box(reception, [4.4, 1.15, 0.8], [0, 0.58, 0], materials.white);
markClickable(receptionTop, { kind: 'zone', id: 'reception-desk', title: '前台', subtitle: '访客接待点', department: '接待区', connected: false });
box(reception, [4.0, 0.24, 0.18], [0, 0.8, -0.45], materials.trim);
addObstacle(-10, 4.4, 4.4, 0.8, 0.3);
const logoTexture=new THREE.TextureLoader().load('./assets/brand/surestep-logo.png');logoTexture.colorSpace=THREE.SRGBColorSpace;logoTexture.anisotropy=8;
const deskLogo=new THREE.Mesh(new THREE.CircleGeometry(.45,48),new THREE.MeshBasicMaterial({map:logoTexture}));deskLogo.position.set(0,.6,.41);reception.add(deskLogo);
const recRug=new THREE.Mesh(new THREE.PlaneGeometry(4.2,2.8),new THREE.MeshStandardMaterial({color:0xb9a38a,roughness:.95}));recRug.rotation.x=-Math.PI/2;recRug.position.set(-11.4,.09,7.6);recRug.receiveShadow=true;office.add(recRug);
createArmchair(-12.8,7.4,Math.PI/2);createArmchair(-10.0,7.4,-Math.PI/2);createArmchair(-11.4,8.7,Math.PI);
box(office,[1.0,.4,.7],[-11.4,.2,7.4],materials.woodLight);

// SureStep 正式 Logo 墙：东墙，面向团队工位
const logoWall=new THREE.Group();logoWall.position.set(13.93,0,4.4);logoWall.rotation.y=-Math.PI/2;office.add(logoWall);
box(logoWall,[6.4,3.5,.1],[0,1.75,0],new THREE.MeshStandardMaterial({color:0x13294a,roughness:.55}),{castShadow:false});
for(let i=0;i<11;i++)box(logoWall,[.05,3.5,.06],[-3.0+i*.6,1.75,.07],new THREE.MeshStandardMaterial({color:0x1d3a63,roughness:.5}),{castShadow:false});
const logoDisc=new THREE.Mesh(new THREE.CircleGeometry(1.32,64),new THREE.MeshBasicMaterial({map:logoTexture}));logoDisc.position.set(0,1.95,.13);logoWall.add(logoDisc);
const logoRim=new THREE.Mesh(new THREE.TorusGeometry(1.36,.05,10,64),materials.brass);logoRim.position.set(0,1.95,.13);logoWall.add(logoRim);
const logoGlow=new THREE.PointLight(0xcfe3ff,lowQuality?.6:1.4,6,2);logoGlow.position.set(12.4,2.0,4.4);scene.add(logoGlow);
markClickable(logoDisc,{kind:'zone',id:'logo-wall',title:'SureStep 安步防滑',subtitle:'Anti-Slip Solutions · Every Step Assured',department:'品牌墙',connected:false});
const wallDecor=addWallDecor(office,logoTexture);
markClickable(wallDecor.boardMesh,{kind:'zone',id:'results-board',title:'团队实况看板',subtitle:'连接业务系统后显示真实活动、任务与审批数字',department:'AI 团队开放工位',connected:false});
const sunShafts=addSunShafts(office,[-8.3,-4.5,-0.7]);
// 家具接触阴影：让家具“落地”
[[0.75,-7.0,5.2,3.6],[8.8,-8.9,3.6,1.4],[8.8,-7.3,2.0,1.2],[13.2,-6.4,1.3,3.8],[-13.2,-4.0,1.4,3.2],[-11.5,-4.0,1.7,1.2],[-10,4.4,5.0,1.4],[-9.5,-9.72,4.6,1.0],[0,7.6,3.4,.9],[6.4,7.6,3.4,.9],[12.9,8.9,2.0,1.1],[-11.4,7.6,3.6,2.4]].forEach(([x,z,w,d])=>addContactShadow(office,x,z,w,d,.6));

function createPlant(x, z, scale = 1) {
  const plant = new THREE.Group();
  plant.position.set(x, 0, z);
  plant.scale.setScalar(scale);
  cylinder(plant, 0.42, 0.32, 0.62, [0, 0.31, 0], materials.pot, 14);
  cylinder(plant, 0.07, 0.08, 1.1, [0, 1.0, 0], new THREE.MeshStandardMaterial({ color: 0x745037 }), 9);
  [[0,1.7,0],[-.36,1.45,.08],[.35,1.45,-.1],[0,1.38,.35]].forEach((p,i)=>{
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 8), i%2?materials.plant:materials.plantLight);
    leaf.scale.set(0.7,1.15,0.7);
    leaf.position.set(...p);
    leaf.castShadow = true;
    plant.add(leaf);
  });
  office.add(plant);
  addObstacle(x,z,0.75*scale,0.75*scale,0);
}
[[-13.3,-9.3,.8],[-5.8,-9.3,.7],[-3.0,-9.3,.65],[4.4,-9.3,.65],[5.8,-3.6,.7],[-13.3,1.0,.7],[-13.3,9.2,.75],[-6.4,9.2,.7],[-4.4,8.6,.65],[13.2,1.4,.75],[3.2,7.6,.55]].forEach(([x,z,sc])=>createPlant(x,z,sc));

// 灯光：补光（俯视角下不放天花灯板，避免遮挡画面）
for(const [x,z] of [[-9,-4],[1,-6],[9,-6],[3,3],[-10,5]]){const lamp=new THREE.PointLight(0xfff3e0,lowQuality?0.8:1.25,9,2);lamp.position.set(x,3.5,z);scene.add(lamp)}

setupEnvironment(renderer, scene);
materials.glass.transmission = 0; materials.glass.opacity = 0.16; materials.glass.roughness = 0.04; materials.glass.metalness = 0.2;
setLoad(55, '建立人物、动作与安全行走路线…');

const stateLabels = {
  idle:'Idle · 待机', walking:'Walking · 行走', turning:'Turning · 转身',
  phoning:'Phone Call · 打电话', stretching:'Stretching · 伸懒腰', drinking:'Drinking · 喝咖啡', sittingDown:'Sitting Down · 正在坐下', sitting:'Sitting Idle · 坐姿待机', sittingIdle:'Sitting Idle · 坐姿待机',
  standing:'Standing · 站立', standingUp:'Standing Up · 正在起身',
  typing:'Typing · 操作电脑', talking:'Talking · 讨论工作', listening:'Listening · 倾听',
  thinking:'Thinking · 思考', meeting:'Meeting · 会议中'
};
const departmentInfo = {
  ceo:'Leadership & strategy', marketing:'Campaign planning', brand:'Content & community', advertising:'Media performance', sales:'Leads & consultation'
};

const actorConfigs = [
  {id:'terence',name:'Terence',role:'CEO / Founder',department:'CEO 办公室',color:0x2b64d8,skin:0xd8a27d,start:[-9.5,-8.08],speed:1.08},
  {id:'marketing',name:'Ethan 艾森',role:'AI 营销经理',department:'营销部',color:0x2c9d8d,skin:0xbe805f,start:[-1.6,2.52],speed:1.02},
  {id:'brand',name:'Ava 艾娃',role:'AI 品牌大使',department:'品牌工作室',color:0xe58c3a,skin:0xe0aa83,start:[1.6,2.52],speed:0.98},
  {id:'ads',name:'Ryan 瑞恩',role:'AI 广告投手',department:'广告投放部',color:0x7a5bc7,skin:0xc98767,start:[4.8,2.52],speed:1.05},
  {id:'sales',name:'Sophia 索菲亚',role:'AI 销售顾问',department:'销售部',color:0xd84f71,skin:0xd49b72,start:[8.0,2.52],speed:1.03}
];

const destinations = {
  // 坐下的位置：椅子往桌子方向约 0.1（动作捕捉的坐姿会让臀部后移约 0.1，正好落在椅面上）；所有工位都面向镜头
  terenceDesk:new THREE.Vector3(-9.5,0,-8.08), marketingDesk:new THREE.Vector3(-1.6,0,2.52), brandDesk:new THREE.Vector3(1.6,0,2.52), adsDesk:new THREE.Vector3(4.8,0,2.52), salesDesk:new THREE.Vector3(8.0,0,2.52),
  meetingWest:new THREE.Vector3(-1.75,0,-6.3), meetingEast:new THREE.Vector3(3.25,0,-6.3), meetingNorth:new THREE.Vector3(0.75,0,-5.1), meetingWest2:new THREE.Vector3(-1.75,0,-7.7), meetingEast2:new THREE.Vector3(3.25,0,-7.7),
  lounge:new THREE.Vector3(11.6,0,-5.5), reception:new THREE.Vector3(-10,0,2.9), corridorWest:new THREE.Vector3(-4.2,0,-1), corridorEast:new THREE.Vector3(6,0,-1.5),
  marketingTalk:new THREE.Vector3(0.0,0,0.7), brandTalk:new THREE.Vector3(1.3,0,0.7), adsStand:new THREE.Vector3(10.4,0,1.4), salesTalk:new THREE.Vector3(-8.2,0,2.9)
};
const destinationFacing = {
  terenceDesk:0,marketingDesk:0,brandDesk:0,adsDesk:0,salesDesk:0,
  meetingWest:Math.PI/2,meetingEast:-Math.PI/2,meetingNorth:Math.PI,meetingWest2:Math.PI/2,meetingEast2:-Math.PI/2,
  lounge:Math.PI/2,reception:Math.PI,marketingTalk:Math.PI/2,brandTalk:-Math.PI/2,adsStand:-Math.PI/4,salesTalk:-Math.PI/2
};

// ================= 导航：细网格 + 身体宽度避障 + 视线平滑 =================
const NAV = { cell: 0.25, minX: -13.6, maxX: 13.6, minZ: -9.7, maxZ: 9.7, radius: 0.3, grid: null, w: 0, h: 0 };
function navBuildGrid() {
  NAV.w = Math.round((NAV.maxX - NAV.minX) / NAV.cell) + 1;
  NAV.h = Math.round((NAV.maxZ - NAV.minZ) / NAV.cell) + 1;
  NAV.grid = new Uint8Array(NAV.w * NAV.h);
  const r = NAV.radius;
  for (let j = 0; j < NAV.h; j++) for (let i = 0; i < NAV.w; i++) {
    const x = NAV.minX + i * NAV.cell, z = NAV.minZ + j * NAV.cell;
    const edge = x < NAV.minX + 0.3 || x > NAV.maxX - 0.3 || z < NAV.minZ + 0.3 || z > NAV.maxZ - 0.3;
    NAV.grid[j * NAV.w + i] = edge || navObstacles.some(o => x > o.minX - r && x < o.maxX + r && z > o.minZ - r && z < o.maxZ + r) ? 1 : 0;
  }
}
const navIndex = (i, j) => j * NAV.w + i;
const navCellOf = p => ({ i: Math.round((p.x - NAV.minX) / NAV.cell), j: Math.round((p.z - NAV.minZ) / NAV.cell) });
const navPoint = (i, j) => new THREE.Vector3(NAV.minX + i * NAV.cell, 0, NAV.minZ + j * NAV.cell);
const navFree = (i, j) => i >= 0 && j >= 0 && i < NAV.w && j < NAV.h && !NAV.grid[navIndex(i, j)];
function navNearestFree(c) {
  if (navFree(c.i, c.j)) return c;
  for (let r = 1; r < 12; r++) {
    let best = null, bd = Infinity;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !navFree(c.i + di, c.j + dj)) continue;
      const d = di * di + dj * dj; if (d < bd) { bd = d; best = { i: c.i + di, j: c.j + dj }; }
    }
    if (best) return best;
  }
  return c;
}
// 视线检查：两点之间的直线经过的格子都可以走
function navLineFree(a, b) {
  const d = a.distanceTo(b), steps = Math.max(2, Math.ceil(d / (NAV.cell * 0.5)));
  for (let k = 1; k < steps; k++) {
    const p = a.clone().lerp(b, k / steps), c = navCellOf(p);
    if (!navFree(c.i, c.j)) return false;
  }
  return true;
}
function findPath(from, to) {
  if (!NAV.grid) navBuildGrid();
  const s = navNearestFree(navCellOf(from)), g = navNearestFree(navCellOf(to));
  const N = NAV.w * NAV.h, gScore = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const heap = []; // [f, index]
  const push = (f, idx) => { heap.push([f, idx]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  const hFn = (i, j) => { const dx = Math.abs(i - g.i), dz = Math.abs(j - g.j); return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz); };
  const si = navIndex(s.i, s.j), gi = navIndex(g.i, g.j);
  gScore[si] = 0; push(hFn(s.i, s.j), si);
  const dirs = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,Math.SQRT2],[1,-1,Math.SQRT2],[-1,1,Math.SQRT2],[-1,-1,Math.SQRT2]];
  let found = false, guard = 0;
  while (heap.length && guard++ < 40000) {
    const [, cur] = pop(); if (closed[cur]) continue; closed[cur] = 1;
    if (cur === gi) { found = true; break; }
    const ci = cur % NAV.w, cj = (cur / NAV.w) | 0;
    for (const [di, dj, cost] of dirs) {
      const ni = ci + di, nj = cj + dj;
      if (!navFree(ni, nj)) continue;
      if (di && dj && (!navFree(ci + di, cj) || !navFree(ci, cj + dj))) continue; // 斜走不能切过墙角
      const ni2 = navIndex(ni, nj), tg = gScore[cur] + cost;
      if (tg < gScore[ni2]) { gScore[ni2] = tg; came[ni2] = cur; push(tg + hFn(ni, nj), ni2); }
    }
  }
  if (!found) return [to.clone()];
  const cells = []; for (let c = gi; c !== -1; c = came[c]) cells.push(navPoint(c % NAV.w, (c / NAV.w) | 0)); cells.reverse();
  // 视线平滑：能直接走过去的点就跳过
  const pts = [from.clone(), ...cells.slice(1, -1), to.clone()], out = [];
  let a = 0;
  while (a < pts.length - 1) { let b = pts.length - 1; while (b > a + 1 && !navLineFree(pts[a], pts[b])) b--; out.push(pts[b]); a = b; }
  return out;
}
function edgeClear() { return true; }
function lineClear(a, b) { if (!NAV.grid) navBuildGrid(); return navLineFree(a, b); }

// 座位：先走到椅子后方的“入座点”，转身后边坐下边移到椅子上
const SEAT_KEYS = new Set(['terenceDesk', 'marketingDesk', 'brandDesk', 'adsDesk', 'salesDesk', 'meetingWest', 'meetingEast', 'meetingNorth', 'meetingWest2', 'meetingEast2']);

function createLimb(parent,x,y,z,material,length=.68){
  const pivot=new THREE.Group();pivot.position.set(x,y,z);parent.add(pivot);
  const mesh=new THREE.Mesh(new THREE.CapsuleGeometry(.105,Math.max(.12,length-.21),4,8),material);mesh.position.y=-length/2;mesh.castShadow=true;pivot.add(mesh);return pivot;
}

function createCharacter(config){
  const root=new THREE.Group();root.position.set(config.start[0],0,config.start[1]);root.name=config.name;
  const body=new THREE.Group();root.add(body);
  const outfit=new THREE.MeshStandardMaterial({color:config.color,roughness:.68});
  const outfitDark=new THREE.MeshStandardMaterial({color:new THREE.Color(config.color).multiplyScalar(.7),roughness:.72});
  const skin=new THREE.MeshStandardMaterial({color:config.skin,roughness:.78});
  const shoes=new THREE.MeshStandardMaterial({color:0x182535,roughness:.65});
  const torso=new THREE.Mesh(new THREE.CapsuleGeometry(.32,.55,5,10),outfit);torso.position.y=1.25;torso.scale.set(1,.98,.72);torso.castShadow=true;body.add(torso);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.32,14,11),skin);head.position.y=2.0;head.castShadow=true;body.add(head);
  const hair=new THREE.Mesh(new THREE.SphereGeometry(.325,12,7,0,Math.PI*2,0,Math.PI*.46),new THREE.MeshStandardMaterial({color:config.id==='terence'?0x17202b:0x2b2522,roughness:.9}));hair.position.y=2.08;hair.castShadow=true;body.add(hair);
  const leftArm=createLimb(body,-.4,1.48,0,outfit,.65),rightArm=createLimb(body,.4,1.48,0,outfit,.65);
  const leftLeg=createLimb(body,-.18,.85,0,outfitDark,.76),rightLeg=createLimb(body,.18,.85,0,outfitDark,.76);
  const leftShoe=box(leftLeg,[.22,.15,.38],[0,-.72,.08],shoes);const rightShoe=box(rightLeg,[.22,.15,.38],[0,-.72,.08],shoes);
  leftShoe.castShadow=rightShoe.castShadow=true;
  const ring=new THREE.Mesh(new THREE.RingGeometry(.58,.72,32),new THREE.MeshBasicMaterial({color:config.color,transparent:true,opacity:.85,side:THREE.DoubleSide}));ring.rotation.x=-Math.PI/2;ring.position.y=.035;ring.visible=false;root.add(ring);
  const marker=new THREE.Mesh(new THREE.CylinderGeometry(.06,.06,.12,10),new THREE.MeshBasicMaterial({color:0x5de1a5}));marker.position.set(.31,2.22,.05);root.add(marker);
  let photoPlane=null;
  if(config.id==='terence'){photoPlane=new THREE.Mesh(new THREE.CircleGeometry(.255,24),new THREE.MeshBasicMaterial({transparent:true,opacity:0,side:THREE.DoubleSide}));photoPlane.position.set(0,2.0,.265);body.add(photoPlane)}
  root.traverse(child=>{if(child.isMesh){child.userData.pick={kind:'character',id:config.id};clickable.push(child)}});
  addContactShadow(root,0,0,1.3,1.3,.9);
  office.add(root);
  return {...config,group:root,body,torso,head,leftArm,rightArm,leftLeg,rightLeg,ring,marker,photoPlane,state:'idle',stateTime:0,path:[],pathIndex:0,currentAction:null,actionIndex:0,actionTime:0,desiredYaw:0};
}

const actors=actorConfigs.map(createCharacter);
const actorMap=new Map(actors.map(actor=>[actor.id,actor]));window.__office={actors,renderer};actors.forEach(actor=>{actor.group.rotation.y=0});

let riggedCharacterReport=[];
setLoad(62, '载入五名员工的骨骼人物模型…');
async function installModel(actor,model){
  return installRiggedCharacters([actor],{
    url:model.url,clickable,lowQuality,targetHeight:model.targetHeight,hiddenNodes:model.hiddenNodes||[],
    stateClips:model.clips||{},rig:model.rig,patches:model.patches||[],props:model.props||[],armRelax:model.armRelax||null,walkReference:model.walkReference||0,walk:model.walk||null,seatLift:model.seatLift||0,seatHeight:model.seatHeight||0,adduct:model.adduct||null,typing:model.typing||null,typingFit:model.typingFit||null,outfitMeshes:model.outfitMeshes||[],outfitColor:model.outfitColor,
    profile:model.rig||'generic',
    modelStatus:model.placeholder?`临时占位模型 · ${model.label}`:model.label
  });
}
for(const actor of actors){
  // 优先使用动作捕捉版本；载入失败时退回上一版模型
  let model=CHARACTER_MODELS_UAL[actor.id]?{...CHARACTER_MODELS_UAL[actor.id],fallback:CHARACTER_MODELS[actor.id]}:CHARACTER_MODELS[actor.id];
  if(!model)continue;
  try{
    riggedCharacterReport.push(await installModel(actor,model));
    actor.modelPlaceholder=!!model.placeholder;
  }catch(error){
    // 正式模型还没生成好时，自动退回临时占位模型
    if(model.fallback){
      try{riggedCharacterReport.push(await installModel(actor,model.fallback));actor.modelPlaceholder=true;continue}
      catch(fallbackError){console.error(fallbackError)}
    }
    console.error(`Character model failed for ${actor.id}; using procedural fallback.`,error);
    actor.modelStatus='几何备用人物 · GLB 加载失败';
  }
}
console.info('Rigged character pipeline ready',riggedCharacterReport);

destinations.teamBoard=new THREE.Vector3(10.0,0,7.3);destinationFacing.teamBoard=3*Math.PI/4;
// 日程：平时坐在自己的位子上工作；聊天、开会、喝咖啡由下面的“办公室生活”安排
const schedules={
  // 工作循环里穿插小动作：打电话、喝水、伸懒腰
  terence:[{state:'typing',duration:40},{state:'phoning',duration:9},{state:'typing',duration:30},{state:'drinking',duration:4.5},{state:'typing',duration:26},{state:'thinking',duration:6}],
  marketing:[{state:'typing',duration:36},{state:'drinking',duration:4.5},{state:'typing',duration:30},{state:'thinking',duration:5},{state:'typing',duration:28},{state:'stretching',duration:4}],
  brand:[{state:'typing',duration:32},{state:'phoning',duration:7},{state:'typing',duration:34},{state:'drinking',duration:4.5},{state:'typing',duration:26},{state:'thinking',duration:5}],
  ads:[{state:'typing',duration:38},{state:'stretching',duration:4},{state:'typing',duration:28},{state:'drinking',duration:4.5},{state:'typing',duration:30},{state:'thinking',duration:5}],
  sales:[{state:'typing',duration:30},{state:'phoning',duration:10},{state:'typing',duration:36},{state:'drinking',duration:4.5},{state:'typing',duration:24},{state:'phoning',duration:8}]
};

function setActorState(actor,state){
  if(actor.state===state)return;
  actor.state=state;actor.stateTime=0;
  playRiggedState(actor,state);
  if(selectedActor===actor)updateDetailActivity(actor);
}

function startActorAction(actor){
  // 有安排好的活动（聊天、开会、喝咖啡）时先执行安排，做完再回到平时的日程
  if(actor.plan&&actor.plan.length){actor.currentAction=actor.plan.shift();if(!actor.plan.length)actor.plan=null}
  else{const schedule=schedules[actor.id];actor.currentAction=schedule[actor.actionIndex%schedule.length];actor.actionIndex++}
  actor.actionTime=0;
  actor.waitTime=0;actor.replanned=false;
  // 同一段待机/工作不要每次都一样长，看起来更像真人
  const fixed=new Set(['sittingDown','standingUp']);
  actor.actionDuration=actor.currentAction.duration*(fixed.has(actor.currentAction.state)?1:0.8+Math.random()*0.45);
  if(actor.currentAction.move){
    const key=actor.currentAction.move;
    actor.moveDestinationKey=key;
    // 去座位：先走到椅子后方的入座点
    actor.moveTarget=SEAT_KEYS.has(key)?seatApproach(key):destinations[key].clone();
    if(SEAT_KEYS.has(key))actor.seatKey=key;
    actor.path=findPath(actor.group.position,actor.moveTarget);actor.pathIndex=0;
    // 还坐在椅子上就要走：先退到入座点再出发，不从椅子里穿出去
    if(actor.seated&&actor.seatKey&&actor.seatKey!==key){const out=seatApproach(actor.seatKey);actor.path=[out,...findPath(out,actor.moveTarget)];actor.seated=false}
    actor.curSpeed=actor.curSpeed||0;
    setActorState(actor,'walking');
  }else{
    const st=actor.currentAction.state;
    // 坐下：从入座点移到椅子上；起身：从椅子退回入座点
    if(st==='sittingDown'&&actor.seatKey){actor.slideFrom=actor.group.position.clone();actor.slideTo=seatPosition(actor,actor.seatKey);actor.seated=true}
    else if(st==='standingUp'&&actor.seatKey&&actor.seated){actor.slideFrom=actor.group.position.clone();actor.slideTo=seatApproach(actor.seatKey);actor.seated=false}
    else{actor.slideFrom=null}
    setActorState(actor,st);
  }
}

// 实际坐的位置：手臂短的人在工位上坐得靠前一点，好让手放到键盘上
function seatPosition(actor,key){
  const seat=destinations[key].clone();
  if(!key.endsWith('Desk'))return seat;
  const short=Math.min(0.22,Math.max(0,(actor.rigController?.typingFit?.reachShort||0)-0.04));
  const yaw=destinationFacing[key];
  return seat.add(new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw)).multiplyScalar(short));
}
// 座位入座点（大部分是椅子正后方；CEO 座位后面是书柜，改从侧后方入座）
const APPROACH_OVERRIDE={terenceDesk:new THREE.Vector3(-8.45,0,-8.45)};
function seatApproach(key){
  if(APPROACH_OVERRIDE[key])return APPROACH_OVERRIDE[key].clone();
  const seat=destinations[key],yaw=destinationFacing[key];
  return seat.clone().add(new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)).multiplyScalar(0.95));
}

actors.forEach((actor,index)=>{
  actor.actionIndex=index%3;
  // 开场时坐在工位上的人，记住自己的座位
  const deskKey={terence:'terenceDesk',marketing:'marketingDesk',brand:'brandDesk',ads:'adsDesk',sales:'salesDesk'}[actor.id];
  actor.seatKey=deskKey;actor.seated=true;actor.actionIndex=0;
  startActorAction(actor);actor.actionTime=-index*4-Math.random()*6;
  actor.group.position.copy(seatPosition(actor,deskKey));
});

function shortestAngle(from,to){return Math.atan2(Math.sin(to-from),Math.cos(to-from))}

function positionHitsObstacle(position){
  return navObstacles.some(o=>position.x>o.minX&&position.x<o.maxX&&position.z>o.minZ&&position.z<o.maxZ);
}

function actorCanMove(actor,nextPosition){
  if((actor.waitTime||0)>2.5)return true;
  const actorIndex=actors.indexOf(actor);
  return !actors.some((other,index)=>{
    if(other===actor||other.state!=='walking')return false;
    const distance=nextPosition.distanceTo(other.group.position);
    if(distance>=0.82)return false;
    return index<actorIndex;
  });
}

function resolveActorSpacing(){
  for(let i=0;i<actors.length;i++)for(let j=i+1;j<actors.length;j++){
    const a=actors[i],b=actors[j];
    if(a.state!=='walking'||b.state!=='walking')continue;
    const offset=a.group.position.clone().sub(b.group.position);offset.y=0;
    const distance=offset.length();
    if(distance>=0.78)continue;
    if(distance<0.001)offset.set(1,0,0);else offset.normalize();
    const correction=(0.78-distance)*.5;
    a.group.position.addScaledVector(offset,correction);b.group.position.addScaledVector(offset,-correction);
  }
}

// 路径上前方一小段的点（让转弯是圆弧而不是折线）
function lookaheadPoint(actor,dist){
  const pos=actor.group.position;let remain=dist;let from=pos.clone();
  for(let k=actor.pathIndex;k<actor.path.length;k++){
    const seg=actor.path[k].clone().sub(from);seg.y=0;const len=seg.length();
    if(len>=remain)return from.add(seg.multiplyScalar(remain/Math.max(len,1e-6)));
    remain-=len;from=actor.path[k].clone();
  }
  return actor.path[actor.path.length-1]?.clone()||pos.clone();
}
function remainingPathLength(actor){
  let total=0,from=actor.group.position;
  for(let k=actor.pathIndex;k<actor.path.length;k++){total+=Math.hypot(actor.path[k].x-from.x,actor.path[k].z-from.z);from=actor.path[k]}
  return total;
}

const WALK={accel:1.6,decel:1.4,turnRate:3.2,lookahead:0.75};
function updateActor(actor,dt,elapsed){
  if(actor.greetTime>0){
    actor.greetTime-=dt;
    if(actor.greetYaw!==undefined)actor.group.rotation.y+=shortestAngle(actor.group.rotation.y,actor.greetYaw)*Math.min(1,dt*6);
    if(actor.greetTime<=0){actor.greetYaw=undefined;const resume=actor.greetResume;actor.state='';setActorState(actor,resume||'standing')}
    animateActorPose(actor,dt,elapsed);return;
  }
  actor.stateTime+=dt;actor.actionTime+=dt;
  actor.waiting=false;
  const action=actor.currentAction;
  if(action.move){
    // 到达后只剩一点点距离时直接对齐
    while(actor.pathIndex<actor.path.length&&Math.hypot(actor.path[actor.pathIndex].x-actor.group.position.x,actor.path[actor.pathIndex].z-actor.group.position.z)<(actor.pathIndex===actor.path.length-1?0.06:0.35))actor.pathIndex++;
    if(actor.pathIndex<actor.path.length){
      const remaining=remainingPathLength(actor);
      const aim=lookaheadPoint(actor,Math.min(WALK.lookahead,remaining));
      const dir=aim.sub(actor.group.position);dir.y=0;
      if(dir.lengthSq()<1e-6){actor.pathIndex=actor.path.length}else{
        dir.normalize();
        const desiredYaw=Math.atan2(dir.x,dir.z);
        const turn=shortestAngle(actor.group.rotation.y,desiredYaw);
        // 起步时角度很大：先原地转身（不走路），转到差不多再迈步
        if(Math.abs(turn)>1.7&&(actor.curSpeed||0)<0.25){
          actor.curSpeed=0;setActorState(actor,'turning');
          actor.group.rotation.y+=Math.sign(turn)*Math.min(Math.abs(turn),WALK.turnRate*dt);
          animateActorPose(actor,dt,elapsed);return;
        }
        // 速度：起步加速、快到时减速；转弯越急走得越慢
        const maxSpeed=actor.speed*Math.max(0.45,Math.cos(Math.min(Math.abs(turn),1.4)));
        const stopSpeed=Math.sqrt(2*WALK.decel*Math.max(0,remaining-0.02))+0.15;
        const target=Math.min(maxSpeed,stopSpeed);
        actor.curSpeed=(actor.curSpeed||0)+Math.max(-WALK.decel*dt*2,Math.min(WALK.accel*dt,target-(actor.curSpeed||0)));
        actor.group.rotation.y+=Math.sign(turn)*Math.min(Math.abs(turn),WALK.turnRate*dt);
        const step=Math.min(remaining,actor.curSpeed*dt);
        const nextPosition=actor.group.position.clone().addScaledVector(dir,step);
        if(actorCanMove(actor,nextPosition)){
          actor.waitTime=0;setActorState(actor,'walking');
          actor.group.position.copy(nextPosition);
          actor.rigController?.setWalkSpeed?.(actor.curSpeed);
        }else{
          actor.waiting=true;actor.waitTime=(actor.waitTime||0)+dt;actor.curSpeed=0;
          setActorState(actor,'standing');
          if(actor.waitTime>4&&!actor.replanned){actor.replanned=true;actor.path=findPath(actor.group.position,actor.moveTarget);actor.pathIndex=0}
          if(actor.waitTime>8){actor.waitTime=0;actor.replanned=false;startActorAction(actor)}
        }
      }
    }else{
      actor.curSpeed=0;
      const facing=destinationFacing[actor.moveDestinationKey];
      if(Number.isFinite(facing)){
        const turn=shortestAngle(actor.group.rotation.y,facing);
        if(Math.abs(turn)>.05){
          setActorState(actor,'turning');
          actor.group.rotation.y+=Math.sign(turn)*Math.min(Math.abs(turn),WALK.turnRate*0.8*dt);
          animateActorPose(actor,dt,elapsed);
          return;
        }
      }
      startActorAction(actor);
    }
  }else{
    // 坐下/起身时平滑移到椅子上或退回入座点
    if(actor.slideFrom&&actor.slideTo){
      const t=Math.min(1,actor.actionTime/Math.max(0.1,actor.actionDuration));
      const e=t*t*(3-2*t);
      actor.group.position.copy(actor.slideFrom).lerp(actor.slideTo,e);
    }
    if(actor.actionTime>=actor.actionDuration)startActorAction(actor);
  }
  animateActorPose(actor,dt,elapsed);
}

function animateActorPose(actor,dt,t){
  if(actor.rigController){
    updateRiggedCharacter(actor,dt,t);
    actor.marker.material.color.set(actor.state==='walking'?0x5d9eff:actor.state==='turning'?0xa58cff:actor.state==='meeting'?0xf2bf5e:0x5de1a5);
    return;
  }
  const smooth=(value,target,speed=8)=>THREE.MathUtils.lerp(value,target,1-Math.exp(-speed*dt));
  const reset=()=>{actor.leftArm.rotation.x=smooth(actor.leftArm.rotation.x,0);actor.rightArm.rotation.x=smooth(actor.rightArm.rotation.x,0);actor.leftArm.rotation.z=smooth(actor.leftArm.rotation.z,0);actor.rightArm.rotation.z=smooth(actor.rightArm.rotation.z,0);actor.leftLeg.rotation.x=smooth(actor.leftLeg.rotation.x,0);actor.rightLeg.rotation.x=smooth(actor.rightLeg.rotation.x,0);actor.body.position.y=smooth(actor.body.position.y,0)};
  reset();
  const phase=t*7.5+actors.indexOf(actor)*1.1;
  if(actor.state==='walking'&&!actor.waiting){
    const swing=Math.sin(phase)*.62;actor.leftLeg.rotation.x=swing;actor.rightLeg.rotation.x=-swing;actor.leftArm.rotation.x=-swing*.7;actor.rightArm.rotation.x=swing*.7;actor.body.position.y=Math.abs(Math.sin(phase))*.045;
  }else if(actor.state==='sitting'||actor.state==='sittingIdle'||actor.state==='sittingDown'||actor.state==='typing'||actor.state==='meeting'){
    actor.body.position.y=smooth(actor.body.position.y,.18);actor.leftLeg.rotation.x=smooth(actor.leftLeg.rotation.x,-1.18);actor.rightLeg.rotation.x=smooth(actor.rightLeg.rotation.x,-1.18);
    if(actor.state==='typing'){actor.leftArm.rotation.x=smooth(actor.leftArm.rotation.x,-1.15);actor.rightArm.rotation.x=smooth(actor.rightArm.rotation.x,-1.15);actor.leftArm.rotation.z=Math.sin(t*9)*.08;actor.rightArm.rotation.z=-Math.sin(t*8.5)*.08}
    if(actor.state==='meeting'){actor.rightArm.rotation.x=smooth(actor.rightArm.rotation.x,-.65);actor.rightArm.rotation.z=Math.sin(t*2.4)*.25}
  }else if(actor.state==='talking'||actor.state==='listening'){
    actor.rightArm.rotation.x=smooth(actor.rightArm.rotation.x,-.72);actor.rightArm.rotation.z=Math.sin(t*3.5)*.4;actor.body.rotation.y=Math.sin(t*1.8)*.05;
  }else if(actor.state==='thinking'){
    actor.leftArm.rotation.x=smooth(actor.leftArm.rotation.x,-1.75);actor.leftArm.rotation.z=smooth(actor.leftArm.rotation.z,-.32);actor.head.rotation.z=Math.sin(t*.8)*.08-.08;
  }else if(actor.state==='idle')actor.body.position.y=Math.sin(t*1.5)*.018;
  actor.marker.material.color.set(actor.state==='walking'?0x5d9eff:actor.state==='meeting'?0xf2bf5e:0x5de1a5);
}

setLoad(78, '连接互动、人物聚焦与控制系统…');

function updateDetailActivity(actor){
  const target=detailPanel.querySelector('[data-current-activity]');
  if(target)target.textContent=stateLabels[actor.state]||actor.state;
}

const chatHistory=new Map();
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function renderChat(actor){
  const log=detailPanel.querySelector('[data-chat-log]');if(!log)return;
  const items=chatHistory.get(actor.id)||[];
  log.innerHTML=items.length?items.map(m=>`<div class="chat-msg ${m.from}">${escapeHtml(m.text)}</div>`).join(''):'<div class="chat-empty">选择上方快捷任务，或直接输入指令。</div>';
  log.scrollTop=log.scrollHeight;
}

async function submitAgentMessage(actor,text){
  text=text.trim();if(!text)return;
  const items=chatHistory.get(actor.id)||[];items.push({from:'me',text});chatHistory.set(actor.id,items);renderChat(actor);
  try{const result=await sendAgentMessage(actor.id,text);items.push({from:result.ok?'agent':'system',text:result.reply})}
  catch(error){items.push({from:'system',text:`发送失败：${error.message}`})}
  if(selectedActor===actor)renderChat(actor);
}

async function fillTasks(actor){
  const box=detailPanel.querySelector('[data-task-list]'),src=detailPanel.querySelector('[data-task-source]');
  const data=await loadAgentTasks(actor.id);
  if(selectedActor!==actor||!box)return;
  src.textContent=data.live?'已连接真实系统':`${data.source}${data.updatedAt?' · '+data.updatedAt:''}`;src.classList.toggle('online',!!data.live);
  box.innerHTML=data.tasks.length?data.tasks.map(t=>{const pct=Math.round((t.progress||0)*100);return `<div class="task"><div class="task-top"><span class="task-module">${escapeHtml(t.moduleLabel||moduleName(t.module))}</span><b>${escapeHtml(t.title)}</b><i>${pct}%</i></div><div class="task-bar"><span style="width:${pct}%"></span></div><small>${escapeHtml(t.detail||'')}</small></div>`}).join(''):'<div class="chat-empty">今天没有任务</div>';
  // KPI：按任务数据统计
  const kpi=detailPanel.querySelectorAll('.agent-kpis b');
  if(kpi.length>=3&&data.tasks.length){kpi[0].textContent=data.tasks.length;kpi[1].textContent=data.tasks.filter(t=>(t.progress||0)>=1).length;kpi[2].textContent=Math.round(100*data.tasks.reduce((a,t)=>a+(t.progress||0),0)/data.tasks.length)+'%';
    const labels=detailPanel.querySelectorAll('.agent-kpis small');labels[0].textContent='今日任务';labels[1].textContent='已完成';labels[2].textContent='平均进度'}
}

function showCharacter(actor){
  selectedActor=actor;selectedObject=null;
  actors.forEach(item=>item.ring.visible=item===actor);
  const agent=AGENTS[actor.id];
  const hex=`#${actor.color.toString(16).padStart(6,'0')}`;
  const modelStatus=actor.modelStatus||'几何备用人物';
  const kpis=agent.kpis.map(([label,value])=>`<div><small>${label}</small><b>${value}</b></div>`).join('');
  const actions=agent.actions.map(text=>`<button data-agent-action="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join('');
  const links=agent.integrations.map(key=>{const item=INTEGRATIONS[key];const on=Boolean(item.endpoint);return `<span class="integration ${on?'on':''}" title="${on?'已连接':'接口已预留，未连接'}"><i></i>${item.name}</span>`}).join('');
  const aiOnline=Boolean(INTEGRATIONS.aiGateway.endpoint);
  detailContent.innerHTML=`<div class="person-heading"><span class="person-avatar" style="--avatar:${hex}">${actor.name.charAt(0)}</span><div><h2>${actor.name}</h2><p>${actor.role} · ${actor.department}</p></div></div>
  <div class="agent-title"><small>AI AGENT WORKSPACE</small><b>${agent.title}</b><p>${agent.mission}</p></div>
  <div class="activity-status"><small>当前动作</small><b data-current-activity>${stateLabels[actor.state]}</b></div>
  ${actor.id==='terence'&&approvalState.total?`<div class="agent-section approvals"><small>等你审批 <em class="${approvalState.live?'online':''}">${approvalState.live?'业务系统':'示例数据'}</em></small>${approvalState.items.map(i=>`<div class="approval-item"><b>${escapeHtml(i.agentName)}</b><span>${escapeHtml(i.title)}</span></div>`).join('')}<p class="simulation-note">${approvalState.live?'请到业务系统的「审批」页面处理，处理完后这里会自动更新。':'这是示例数据；连接业务系统后显示真实待审批任务。'}</p></div>`:''}
  <div class="agent-section"><small>今日任务 <em data-task-source>载入中…</em></small><div class="task-list" data-task-list></div></div>
  <form class="assign-form" data-assign-form><select aria-label="业务模块" ${bridgeConnected()?'hidden':''}>${[...new Set([...agent.integrations.filter(k=>k!=='database'),'crm','quotation','invoice','jobs','warranty','clients','metaAds'])].map(k=>`<option value="${k}">${moduleName(k)}</option>`).join('')}</select><input type="text" placeholder="派任务给 ${escapeHtml(actor.name)}，例如：跟进 ABC 公司报价" maxlength="80"><button type="submit">派任务</button></form>
  <div class="agent-kpis">${kpis}</div>
  <div class="agent-section"><small>快捷任务</small><div class="agent-actions">${actions}</div></div>
  <div class="agent-section"><small>对话 <em class="${aiOnline?'online':''}">${aiOnline?'AI 已连接':'AI 网关未连接'}</em></small><div class="chat-log" data-chat-log></div>
  <form class="chat-form" data-chat-form><input type="text" placeholder="给 ${escapeHtml(actor.name)} 下达指令…" maxlength="500"><button type="submit">发送</button></form></div>
  <div class="agent-section"><small>业务系统接口</small><div class="integrations">${links}</div></div>
  <div class="panel-actions"><button class="focus-person" data-focus-person="${actor.id}">镜头跟随</button></div>
  <p class="simulation-note">人物模型：${modelStatus}。KPI 显示“—”表示数据接口尚未连接。</p>`;
  renderChat(actor);
  fillTasks(actor);
  detailPanel.classList.add('open','agent-mode');detailPanel.setAttribute('aria-hidden','false');
}

function showObject(data){
  detailPanel.classList.remove('agent-mode');selectedActor=null;selectedObject=data;actors.forEach(item=>item.ring.visible=false);
  if(data.id==='meeting-table'||data.id==='meeting'){
    const busy=actors.some(inMeeting);
    detailContent.innerHTML=`<div class="person-heading"><span class="zone-icon">◎</span><div class="zone-copy"><h2>会议室</h2><p>可容纳 5 人 · 团队策略会议</p></div></div><div class="panel-meta"><div><small>状态</small><b data-meeting-status>${busy?'会议进行中':'空闲'}</b></div><div><small>参会</small><b>全员 5 人</b></div></div><div class="panel-actions"><button class="open-workspace" data-start-meeting ${busy?'disabled':''}>召开全员会议</button></div><p class="simulation-note">点击后 Terence 召集大家到会议室开会约半分钟，结束后各自回到工位。</p>`;
    detailPanel.classList.add('open');detailPanel.setAttribute('aria-hidden','false');return;
  }
  detailContent.innerHTML=`<div class="person-heading"><span class="zone-icon">⌂</span><div class="zone-copy"><h2>${data.title}</h2><p>${data.subtitle||data.department}</p></div></div><div class="panel-meta"><div><small>TYPE</small><b>${data.kind==='desk'?'Workstation':'Office Zone'}</b></div><div><small>STATUS</small><b>3D Prototype</b></div></div><div class="not-connected">此工作区尚未检测到对应业务页面，暂未接入。</div><div class="panel-actions"><button class="open-workspace" data-open-workspace="${data.id}">Open Workspace</button></div>`;
  detailPanel.classList.add('open');detailPanel.setAttribute('aria-hidden','false');
}

function closeDetail(){detailPanel.classList.remove('open','agent-mode');detailPanel.setAttribute('aria-hidden','true');selectedActor=null;selectedObject=null;actors.forEach(item=>item.ring.visible=false)}

function focusCharacter(id){
  document.querySelectorAll('.focus-chip').forEach(chip=>chip.classList.toggle('active',chip.dataset.focus===id));
  if(id==='all'){focusedActor=null;view.desiredTarget.copy(homeView.target);view.zoom=homeView.zoom;showToast('已恢复办公室全景');return}
  focusedActor=actorMap.get(id);if(!focusedActor)return;view.desiredTarget.copy(focusedActor.group.position);view.zoom=2.6;showToast(`正在跟随 ${focusedActor.name}`);
}

detailPanel.addEventListener('click',event=>{
  const workspace=event.target.closest('[data-open-workspace]');
  const focus=event.target.closest('[data-focus-person]');
  const quick=event.target.closest('[data-agent-action]');
  if(workspace)showToast('此业务页面尚未接入当前原型');
  if(focus)focusCharacter(focus.dataset.focusPerson);
  if(quick&&selectedActor)submitAgentMessage(selectedActor,quick.dataset.agentAction);
  const meet=event.target.closest('[data-start-meeting]');
  if(meet&&startTeamMeeting()){meet.disabled=true;const st=detailPanel.querySelector('[data-meeting-status]');if(st)st.textContent='会议进行中'}
});
detailPanel.addEventListener('submit',async event=>{
  const assign=event.target.closest('[data-assign-form]');
  if(assign&&selectedActor){
    event.preventDefault();const input=assign.querySelector('input'),title=input.value.trim();if(!title)return;
    const actor=selectedActor;input.value='';
    if(!canAssignTo(actor.id)){showToast(`业务系统里没有对应 ${actor.name} 的 AI 员工`);return}
    if(bridgeConnected()){showToast('已送到业务系统的桥接页面，请到那边按「确认送出」');try{window.opener?.focus()}catch{}}
    const task=await assignAgentTask(actor.id,title,assign.querySelector('select').value);
    if(task.viaBusinessSystem){
      if(task.ok){speech.say(actor,`收到！马上处理：${title}`,3.2);showToast(`已送进业务系统，交给 ${actor.name}`);setTimeout(()=>{if(selectedActor===actor)fillTasks(actor)},1500)}
      else showToast(task.code==='OWNER_CANCELLED'?'你取消了这项任务':`没有送出（${task.code||'未知原因'}）`);
      return;
    }
    speech.say(actor,`收到！马上处理：${title}`,3.2);
    if(!SEATED.has(actor.state)&&!actor.plan)greetActor(actor);
    showToast(task.remote?`已把任务发给 ${actor.name}`:`已派给 ${actor.name}（本地模拟，AI 网关未连接）`);
    if(selectedActor===actor)fillTasks(actor);return;
  }
  const form=event.target.closest('[data-chat-form]');if(!form||!selectedActor)return;
  event.preventDefault();const input=form.querySelector('input');submitAgentMessage(selectedActor,input.value);input.value='';
});
$('#panel-close').addEventListener('click',closeDetail);
document.querySelectorAll('.focus-chip').forEach(chip=>chip.addEventListener('click',()=>focusCharacter(chip.dataset.focus)));

const photoInput=$('#terence-photo');
photoInput.addEventListener('change',()=>{
  const file=photoInput.files?.[0];if(!file)return;
  if(file.size>6*1024*1024){showToast('图片请小于 6 MB');return}
  const reader=new FileReader();
  reader.onload=()=>{const actor=actorMap.get('terence');actor.referencePhoto=reader.result;showToast('参考照片仅保存在本机内存；测试模型脸部不会伪装成真人')};
  reader.readAsDataURL(file);
});

document.querySelectorAll('.rail-item[data-module]').forEach(button=>button.addEventListener('click',()=>{
  const module=button.dataset.module;if(module==='office')return;
  const names={crm:'CRM',customers:'Customer Database',quotation:'Quotation',invoice:'Invoice',jobs:'Job Management',warranty:'Warranty',settings:'Settings'};
  showToast(`${names[module]||module} 尚未在当前工作区接入`);
}));
$('#fallback-dashboard').addEventListener('click',()=>showToast('当前工作区没有可用的业务入口路由'));

const raycaster=new THREE.Raycaster();
const pointer=new THREE.Vector2();
let dragStart=null,dragLast=null,dragged=false;

const speech=createSpeechBubbles(actors,office);

// ================= 办公室生活：每隔一阵子安排一次聊天、开会或喝咖啡 =================
const DESK_OF={terence:'terenceDesk',marketing:'marketingDesk',brand:'brandDesk',ads:'adsDesk',sales:'salesDesk'};
const LIFE_SPOTS={
  chat:[[3.2,0.3],[6.4,0.4],[0.0,0.3]],   // 工位后面的走道里两人面对面站着聊
  coffee:[{x:11.6,z:-5.5,f:Math.PI/2},{x:10.6,z:-5.2,f:Math.PI*0.6}],
  meeting:['meetingNorth','meetingWest','meetingEast','meetingWest2','meetingEast2']
};
let lifeTimer=12+Math.random()*8,lifeCount=0;
function atDesk(actor){return !hasPendingAssigned(actor.id)&&actor.seated&&!actor.plan&&actor.seatKey===DESK_OF[actor.id]&&['typing','sitting','thinking','drinking','stretching'].includes(actor.state)&&!(actor.greetTime>0)}
function backToDesk(actor){return [{move:DESK_OF[actor.id]},{state:'sittingDown',duration:1.29}]}
function placeSpot(key,x,z,f){destinations[key]=new THREE.Vector3(x,0,z);destinationFacing[key]=f}
function beginPlan(actor,plan){actor.plan=[...(actor.seated?[{state:'standingUp',duration:1.0}]:[]),...plan,...backToDesk(actor)];actor.actionTime=999;actor.actionDuration=0}
function planChat(a,b){
  const [x,z]=LIFE_SPOTS.chat[lifeCount%LIFE_SPOTS.chat.length];
  placeSpot('chat_'+a.id,x-0.55,z,Math.PI/2);placeSpot('chat_'+b.id,x+0.55,z,-Math.PI/2);
  beginPlan(a,[{move:'chat_'+a.id},{state:'talking',duration:5},{state:'listening',duration:4},{state:'talking',duration:4}]);
  beginPlan(b,[{move:'chat_'+b.id},{state:'listening',duration:5},{state:'talking',duration:4},{state:'listening',duration:4}]);
}
function planCoffee(list){
  list.forEach((a,i)=>{const sp=LIFE_SPOTS.coffee[i];placeSpot('coffee_'+a.id,sp.x,sp.z,sp.f);
    beginPlan(a,[{move:'coffee_'+a.id},{state:'listening',duration:4},{state:'talking',duration:4},{state:'listening',duration:3}])});
}
function planMeeting(list,duration=22){
  list.forEach((a,i)=>beginPlan(a,[{move:LIFE_SPOTS.meeting[i]},{state:'sittingDown',duration:1.29},{state:'meeting',duration},{state:'standingUp',duration:1.0}]));
}
// 点会议桌 →「召开全员会议」：全部 5 人到会议室开会，结束后回到工位
const inMeeting=a=>a.state==='meeting'||(a.plan||[]).some(p=>p.state==='meeting')||(a.currentAction?.move||'').startsWith('meeting');
function startTeamMeeting(){
  if(actors.some(inMeeting)){showToast('会议正在进行中');return false}
  const boss=actorMap.get('terence');const order=[boss,...actors.filter(a=>a!==boss)];
  planMeeting(order,32);lifeTimer=Math.max(lifeTimer,70);
  speech.say(boss,'全员到会议室开会！',3);setTimeout(()=>actors.filter(a=>a!==boss).forEach((a,i)=>setTimeout(()=>speech.say(a,['马上到','来了！','好的','收到'][i%4],2),i*500)),1200);
  showToast('已召集全员会议：大家正前往会议室');return true;
}
window.__office.startTeamMeeting=startTeamMeeting;window.__office.showAgent=id=>showCharacter(actorMap.get(id));window.__office.setState=(id,st,sec=30)=>{const a=actorMap.get(id);a.currentAction={state:st,duration:sec};a.actionTime=0;a.actionDuration=sec;setActorState(a,st)};
window.__office.life={planChat:(...a)=>planChat(...a),planMeeting:(...a)=>planMeeting(...a),planCoffee:(...a)=>planCoffee(...a)};
// 坐着工作时，头上不时显示正在处理的任务和进度
let taskBubbleTimer=8;
async function taskBubbles(dt){
  taskBubbleTimer-=dt;if(taskBubbleTimer>0)return;taskBubbleTimer=14+Math.random()*10;
  const working=actors.filter(a=>a.state==='typing');if(!working.length)return;
  const a=working[Math.floor(Math.random()*working.length)];
  const all=await loadAllTasks();const list=(all.agents||{})[a.id]||[];if(!list.length)return;
  const t=list[Math.floor(Math.random()*list.length)];
  speech.say(a,`📋 ${t.title} · ${Math.round((t.progress||0)*100)}%`,3.5);
}
loadAllTasks();   // 开场就载入今日任务（派发的任务也在里面）
// 由业务系统的桥接页面打开时：改用业务系统的真实任务
if(startBusinessBridge()){
  onTasksChanged(()=>{
    const st=document.querySelector('.system-status b');if(st)st.textContent='已连接 SureStep 业务系统 · 真实任务';
    if(selectedActor)fillTasks(selectedActor);
    if(!window.__bridgeToast){window.__bridgeToast=1;showToast('已连接业务系统，正在显示真实任务')}
  });
}
// ================= 审批提醒：有任务等你审批时，员工头上出现 ❗，Terence 头上显示总数 =================
function makeBadge(){
  const c=document.createElement('canvas');c.width=256;c.height=96;
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false,depthTest:false}));
  sp.renderOrder=9;sp.visible=false;sp.userData.canvas=c;sp.userData.text='';return sp;
}
function drawBadge(sp,text){
  if(sp.userData.text===text)return;sp.userData.text=text;
  const c=sp.userData.canvas,g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);
  g.font='700 40px "Microsoft YaHei","PingFang SC",Arial';const w=Math.min(250,Math.max(84,g.measureText(text).width+64));
  const x=(c.width-w)/2;g.fillStyle='#f2a93b';g.beginPath();g.roundRect(x,10,w,76,38);g.fill();
  g.strokeStyle='rgba(255,255,255,.9)';g.lineWidth=5;g.stroke();
  g.fillStyle='#241503';g.textAlign='center';g.textBaseline='middle';g.fillText(text,c.width/2,50);
  sp.material.map.needsUpdate=true;sp.scale.set(1.75*(c.width/256),0.66,1);
}
actors.forEach(a=>{a.badge=makeBadge();a.badge.position.set(0,2.7,0);a.group.add(a.badge);a.badge.userData.pick={kind:'character',id:a.id};clickable.push(a.badge)});
let approvalState={total:0,byAgent:{}};
function refreshApprovals(){
  approvalState=approvalSummary();
  actors.forEach(a=>{
    const n=a.id==='terence'?approvalState.total:(approvalState.byAgent[a.id]||0);
    a.badge.visible=n>0;
    if(n>0)drawBadge(a.badge,a.id==='terence'?`待你审批 ${n}`:'❗ 待审批');
  });
}
loadAllTasks().then(refreshApprovals);onTasksChanged(refreshApprovals);
// ================= 团队业绩看板：显示业务系统的真实数字（未连接时显示示例） =================
const EVENT_WORDS={TASK:'任务',CAMPAIGN:'活动',APPROVAL:'审批',OUTPUT:'产出',AGENT:'员工',RUN:'执行',STAGE:'阶段',CREATED:'已建立',COMPLETED:'已完成',APPROVED:'已批准',REJECTED:'已退回',STARTED:'已开始',FAILED:'失败',UPDATED:'已更新',REQUESTED:'已提出',ASSIGNED:'已分派',SUBMITTED:'已提交',CANCELLED:'已取消',READY:'就绪'};
const humanEvent=t=>String(t||'').split(/[_.\s]+/).filter(Boolean).map(w=>EVENT_WORDS[w.toUpperCase()]||w.toLowerCase()).join('');
async function drawResultsBoard(){
  const tex=wallDecor.boardMesh.material.map,c=tex.image,g=c.getContext('2d'),W=c.width,H=c.height;
  const stats=getHomeStats(),tasks=await loadAllTasks();
  const ap=approvalSummary();
  const rows=[['marketing','Ethan 营销','#32b2a3'],['brand','Ava 品牌','#f1a84b'],['ads','Ryan 广告','#9576e2'],['sales','Sophia 销售','#eb6482']].map(([id,n,col])=>{
    const list=(tasks.agents||{})[id]||[];const avg=list.length?list.reduce((a,t)=>a+(t.progress||0),0)/list.length:0;
    return {n,col,avg,open:list.filter(t=>(t.progress||0)<1).length,total:list.length};
  });
  const openTasks=stats?stats.counts.openTasks:rows.reduce((a,r)=>a+r.open,0);
  const kpis=[['进行中活动',stats?stats.counts.campaigns:'—'],['未完成任务',openTasks],['待你审批',stats?stats.counts.pendingApprovals:ap.total],['本月 AI 用量',stats?`${Math.round(stats.budgetPct)}%`:'—']];
  const f=(w,px)=>`${w} ${Math.round(H*px)}px "Microsoft YaHei","PingFang SC",Arial`;
  g.fillStyle='#0f2740';g.fillRect(0,0,W,H);
  g.fillStyle='#ffffff';g.font=f(700,.085);g.textBaseline='alphabetic';g.fillText('团队实况',W*.04,H*.11);
  const live=!!(stats||tasks.live);
  g.font=f(600,.05);g.fillStyle=live?'#5dd29c':'#f1a84b';const tag=live?'● 业务系统 · 实时':'● 示例数据';g.fillText(tag,W*.96-g.measureText(tag).width,H*.1);
  // KPI 方块
  kpis.forEach(([label,val],i)=>{const x=W*(.04+i*.235),y=H*.16,w=W*.215,h=H*.2;
    g.fillStyle='#173558';g.fillRect(x,y,w,h);
    g.fillStyle=i===2&&Number(val)>0?'#f2a93b':'#ffffff';g.font=f(700,.085);g.fillText(String(val),x+w*.08,y+h*.55);
    g.fillStyle='#9fc0e3';g.font=f(500,.045);g.fillText(label,x+w*.08,y+h*.86)});
  // 每人任务进度
  rows.forEach((r,i)=>{const y=H*(.44+i*.105);
    g.fillStyle='#cfe0f5';g.font=f(500,.05);g.fillText(r.n,W*.04,y+H*.05);
    g.fillStyle='#1d3a5c';g.fillRect(W*.3,y+H*.012,W*.5,H*.05);g.fillStyle=r.col;g.fillRect(W*.3,y+H*.012,W*.5*r.avg,H*.05);
    g.fillStyle='#9fc0e3';g.font=f(500,.042);g.fillText(r.total?`${r.open} 项进行中`:'暂无任务',W*.82,y+H*.05)});
  // 最近动态
  g.fillStyle='#8fb2d8';g.font=f(500,.042);
  const recent=stats?.recent?.length?stats.recent.slice(0,2).map(r=>`${r.agentName||'系统'} · ${humanEvent(r.eventType)}${r.campaignName?' · '+r.campaignName:''}`):['连接业务系统后，这里显示最新动态'];
  recent.forEach((line,i)=>g.fillText(line.length>34?line.slice(0,33)+'…':line,W*.04,H*(.9+i*.065)));
  tex.needsUpdate=true;
}
loadAllTasks().then(drawResultsBoard);onTasksChanged(drawResultsBoard);
window.__office.drawBoard=drawResultsBoard;

function pulseBadges(t){actors.forEach(a=>{if(!a.badge.visible)return;const k=1+Math.sin(t*4)*.06;a.badge.scale.y=.66*k;a.badge.position.y=2.7+Math.sin(t*2)*.04})}
let assignTick=0;
function progressAssigned(dt){
  assignTick+=dt;if(assignTick<1)return;const step=assignTick;assignTick=0;
  actors.forEach(a=>{if(a.state!=='typing')return;const done=advanceAssigned(a.id,step/45);   // 约 45 秒打字完成一项
    if(done){speech.say(a,`✅ 完成：${done.title}`,3.5);if(selectedActor===a)fillTasks(a)}});
  if(selectedActor&&detailPanel.querySelector('[data-task-list]'))fillTasks(selectedActor);
}
const PHONE_LINES={sales:['您好，这里是 SureStep 安步防滑','好的，我马上把报价发给您','明天下午可以去现场勘察'],terence:['这个项目我们可以做','下周一签约没问题'],brand:['案例照片已经拍好了','这周会发贴文'],marketing:['活动预算我再确认一下'],ads:['广告今天已经上线了']};
function gestureLines(){actors.forEach(a=>{if(a.state==='phoning'){if(!a._phoneSaid&&a.stateTime>0.8){a._phoneSaid=true;const l=PHONE_LINES[a.id]||['好的'];speech.say(a,'📞 '+l[Math.floor(Math.random()*l.length)],3.2)}}else a._phoneSaid=false})}
function officeLife(dt){
  taskBubbles(dt);progressAssigned(dt);pulseBadges(elapsed);gestureLines();
  lifeTimer-=dt;if(lifeTimer>0)return;
  lifeTimer=35+Math.random()*20;
  const free=actors.filter(atDesk).sort(()=>Math.random()-0.5);
  const busy=actors.length-free.length;
  if(busy>=3||free.length<1)return;            // 同时最多两三个人离开座位，大部分人仍在工作
  lifeCount++;
  const kind=lifeCount%4;
  if(kind===0){const boss=free.find(a=>a.id==='terence');const others=free.filter(a=>a.id!=='terence');if(boss&&others.length>=2){planMeeting([boss,others[0],others[1]]);speech.say(boss,'大家来会议室开个短会',3)}}
  else if(kind===2&&free.length>=1){const team=free.filter(a=>a.id!=='terence');if(!team.length)return;planCoffee(team.slice(0,Math.min(2,team.length)));free[0]=team[0];speech.say(free[0],'去倒杯咖啡 ☕',2.5)}
  else{const team=free.filter(a=>a.id!=='terence');if(team.length>=2){planChat(team[0],team[1]);speech.say(team[0],'有空聊两句吗？',2.5)}}
}
const GREETINGS={terence:'你好！我是 Terence 👋',marketing:'嗨，我是营销经理 Ethan',brand:'你好呀，我是品牌大使 Ava ✨',ads:'嘿！我是广告投手 Ryan',sales:'您好，我是销售顾问 Sophia'};
const SEATED=new Set(['typing','sitting','sittingIdle','meeting','sittingDown','standingUp','phoning','stretching','drinking']);
function greetActor(actor){
  if(!actor||actor.greetTime>0)return;
  speech.say(actor,GREETINGS[actor.id]||'你好！',2.8);
  if(SEATED.has(actor.state))return;
  const dx=camera.position.x-actor.group.position.x,dz=camera.position.z-actor.group.position.z;
  actor.greetYaw=Math.atan2(dx,dz);actor.greetResume=actor.state==='walking'||actor.state==='turning'?'standing':actor.state;actor.greetTime=1.9;
  actor.state='';playRiggedState(actor,'greeting');actor.state='greeting';
}
window.__office.greet=id=>greetActor(actorMap.get(id));window.__office.start=startActorAction;window.__office.NAV=NAV;window.__office.navFree=navFree;window.__office.navCellOf=navCellOf;window.__office.findPath=findPath;window.__office.obstacles=navObstacles;window.__office.destinations=destinations;
const dayNight=createDayNight({scene,hemi,sun,fillLight,renderer,windowMaterial:windowGlass,lampShades:[lampShadeMat],screenMaterials,pointLights:(()=>{const l=[];scene.traverse(o=>{if(o.isPointLight)l.push(o)});return l})(),shafts:sunShafts,scenery:windowScenery});
const TIME_LABELS={auto:'自动时间',day:'白天',evening:'傍晚',night:'夜晚'};
$('#time-toggle').addEventListener('click',event=>{const mode=dayNight.cycle();event.currentTarget.querySelector('span').textContent=TIME_LABELS[mode];showToast(mode==='auto'?'已跟随电脑时间切换日夜':`已切换为${TIME_LABELS[mode]}`)});
setInterval(()=>dayNight.tick(),60000);
// 办公室背景音：默认关闭；上次打开过的话，第一次点击页面时自动恢复（浏览器规定声音必须由用户操作启动）
const ambience=createOfficeAmbience({typingCount:()=>actors.filter(a=>a.state==='typing').length});
const soundBtn=$('#sound-toggle');
function syncSound(){soundBtn.querySelector('span').textContent=ambience.on?'声音 开':'声音 关';soundBtn.classList.toggle('is-on',ambience.on)}
soundBtn.addEventListener('click',()=>{const on=ambience.toggle();syncSound();showToast(on?'已开启办公室背景音':'已关闭背景音')});
if(ambience.wanted)window.addEventListener('pointerdown',function resume(){window.removeEventListener('pointerdown',resume);if(!ambience.on){ambience.start();syncSound()}},{once:true});
syncSound();window.__office.ambience=ambience;window.__office.view=view;window.__office.dayNight=dayNight;

function pickAt(clientX,clientY){
  const rect=renderer.domElement.getBoundingClientRect();pointer.x=((clientX-rect.left)/rect.width)*2-1;pointer.y=-((clientY-rect.top)/rect.height)*2+1;raycaster.setFromCamera(pointer,camera);
  const hits=raycaster.intersectObjects(clickable,false).filter(h=>h.object.visible);if(!hits.length){closeDetail();return}
  const data=hits[0].object.userData.pick;if(!data)return;
  if(data.kind==='character'){const actor=actorMap.get(data.id);showCharacter(actor);greetActor(actor)}else showObject(data);
}

renderer.domElement.addEventListener('pointerdown',event=>{renderer.domElement.setPointerCapture(event.pointerId);dragStart={x:event.clientX,y:event.clientY};dragLast={...dragStart};dragged=false;sceneHost.classList.add('dragging')});
renderer.domElement.addEventListener('pointermove',event=>{
  if(!dragLast)return;const dx=event.clientX-dragLast.x,dy=event.clientY-dragLast.y;if(Math.hypot(event.clientX-dragStart.x,event.clientY-dragStart.y)>5)dragged=true;
  if(dragged){view.yaw-=dx*.008;view.pitch=THREE.MathUtils.clamp(view.pitch+dy*.006,THREE.MathUtils.degToRad(28),THREE.MathUtils.degToRad(62))}
  dragLast={x:event.clientX,y:event.clientY};
});
renderer.domElement.addEventListener('pointerup',event=>{sceneHost.classList.remove('dragging');if(!dragged)pickAt(event.clientX,event.clientY);dragStart=dragLast=null});
renderer.domElement.addEventListener('pointercancel',()=>{sceneHost.classList.remove('dragging');dragStart=dragLast=null});
renderer.domElement.addEventListener('wheel',event=>{event.preventDefault();view.zoom=THREE.MathUtils.clamp(view.zoom*(event.deltaY>0?.92:1.08),.52,3.4)},{passive:false});

$('#reset-camera').addEventListener('click',()=>{stopTour(true);focusedActor=null;view.yaw=-Math.PI/4;view.pitch=THREE.MathUtils.degToRad(41);fitCameraToOffice(true);document.querySelectorAll('.focus-chip').forEach(chip=>chip.classList.toggle('active',chip.dataset.focus==='all'));showToast('镜头已自动适配完整办公室')});
$('#pause-animation').addEventListener('click',event=>{animationPaused=!animationPaused;event.currentTarget.classList.toggle('active',animationPaused);event.currentTarget.querySelector('span').textContent=animationPaused?'Resume':'Pause';event.currentTarget.querySelector('path').setAttribute('d',animationPaused?'M8 5v14l11-7L8 5Z':'M8 5v14M16 5v14');showToast(animationPaused?'人物动画已暂停':'人物动画已继续')});
// 画质三档：省电（手机/低配）· 平衡 · 高清。选择会被记住；省电和平衡档会按实际帧率自动调整分辨率。
const QUALITY={
  eco:{label:'Eco Mode',toast:'省电模式：关闭实时阴影和部分灯光，画面保持清晰',shadows:false,map:512,maxRatio:1,shadowEvery:0},
  balanced:{label:'Balanced',toast:'平衡画质：柔和阴影，按帧率自动调整分辨率',shadows:true,map:1536,maxRatio:1.4,shadowEvery:2},
  high:{label:'High',toast:'高清画质：更细致的阴影与更高分辨率',shadows:true,map:2048,maxRatio:2,shadowEvery:1}
};
let qualityMode=STARTUP_QUALITY;if(!QUALITY[qualityMode])qualityMode='balanced';
// 分辨率下限 = 屏幕原生分辨率（最多 1）。以前可降到 0.6，画面会像被放大的低清图片一样模糊
const adaptive=createAdaptiveQuality(renderer,{min:Math.min(1,devicePixelRatio),max:QUALITY[qualityMode].maxRatio});
let shadowFrame=0;
// 省电档：关掉逐像素很贵的点光源和环境反射，用一盏柔和的环境补光代替（低配显卡快约 2-3 倍）
const ecoFill=new THREE.AmbientLight(0xf2f4ff,.6);ecoFill.visible=false;scene.add(ecoFill);
let envTexture=null;const pointLightList=[];
function applyQuality(mode,announce){
  qualityMode=mode;const q=QUALITY[mode];lowQuality=mode==='eco';
  if(!envTexture){envTexture=scene.environment;scene.traverse(o=>{if(o.isPointLight)pointLightList.push(o)})}
  pointLightList.forEach(l=>l.visible=!lowQuality);scene.environment=lowQuality?null:envTexture;ecoFill.visible=lowQuality;
  const shadowChanged=renderer.shadowMap.enabled!==q.shadows;
  renderer.shadowMap.enabled=q.shadows;sun.castShadow=q.shadows;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
  if(sun.shadow.mapSize.x!==q.map){sun.shadow.mapSize.set(q.map,q.map);sun.shadow.map?.dispose();sun.shadow.map=null}
  sun.shadow.normalBias=.025;sun.shadow.bias=-.0004;
  if(shadowChanged)scene.traverse(o=>{if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m.needsUpdate=true)});
  adaptive.enabled=mode!=='high';adaptive.setMax(q.maxRatio);
  const btn=$('#quality-toggle');btn.classList.toggle('active',mode==='eco');btn.querySelector('span').textContent=q.label;
  localStorage.setItem('surestep-quality',mode);if(announce)showToast(q.toast);
}
$('#quality-toggle').addEventListener('click',()=>{const order=['eco','balanced','high'];applyQuality(order[(order.indexOf(qualityMode)+1)%3],true)});

window.addEventListener('resize',()=>{renderer.setSize(sceneHost.clientWidth,sceneHost.clientHeight);resizeCamera()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)renderer.setAnimationLoop(null);else renderer.setAnimationLoop(render)});

// ================= 一键巡视：镜头自动带你走一圈各个区域 =================
const tourCaption=document.createElement('div');tourCaption.className='tour-caption';tourCaption.setAttribute('aria-live','polite');sceneHost.appendChild(tourCaption);
const actorName=id=>actorMap.get(id)?.name||id;
const nowDoing=id=>(stateLabels[actorMap.get(id)?.state]||'').split('·').pop().trim();
const TOUR=[
  {title:'SureStep AI 总部',sub:()=>`${actors.length} 名 AI 员工正在上班`,home:true,hold:4},
  {title:'CEO 办公室',sub:()=>`Terence 正在${nowDoing('terence')||'工作'}`,target:[-10.2,-6.4],zoom:2.3,yaw:-0.55,pitch:0.62,hold:5},
  {title:'会议室',sub:()=>{const n=actors.filter(a=>a.state==='meeting').length;return n?`${n} 人正在开会`:'现在空闲 · 点会议桌可以召开全员会议'},target:[0.75,-6.6],zoom:2.5,yaw:-0.95,pitch:0.6,hold:5},
  {title:'休闲区 · 咖啡吧',sub:()=>'喝杯咖啡、轻松聊聊',target:[10.4,-6.4],zoom:2.4,yaw:-1.2,pitch:0.55,hold:4.5},
  {title:'AI 团队开放工位',sub:()=>{const a=approvalSummary();const w=actors.filter(x=>x.state==='typing').length;return `${w} 人正在电脑前工作${a.total?` · ${a.total} 项等你审批`:''}`},target:[3.6,2.4],zoom:2.0,yaw:-0.35,pitch:0.55,hold:6},
  {title:'SureStep 安步防滑',sub:()=>'Anti-Slip Solutions · Every Step Assured',target:[12.2,4.4],zoom:2.6,yaw:-1.38,pitch:0.42,hold:4.5},
  {title:'巡视结束',sub:()=>'拖动画面可以自己逛，点员工打开 AI 工作台',home:true,hold:3.5}
];
const tour={on:false,i:0,t:0,yaw:0,pitch:0,zoom:1};
function setTourStop(i){
  tour.i=i;tour.t=0;const s=TOUR[i];
  if(s.home){view.desiredTarget.copy(homeView.target);tour.yaw=-Math.PI/4;tour.pitch=THREE.MathUtils.degToRad(41);tour.zoom=homeView.zoom}
  else{view.desiredTarget.set(s.target[0],0,s.target[1]);tour.yaw=s.yaw;tour.pitch=s.pitch;tour.zoom=s.zoom}
  tourCaption.innerHTML=`<small>${i+1} / ${TOUR.length}</small><b>${escapeHtml(s.title)}</b><span>${escapeHtml(s.sub())}</span>`;
  tourCaption.classList.remove('show');void tourCaption.offsetWidth;tourCaption.classList.add('show');
}
function startTour(){focusedActor=null;closeDetail();tour.on=true;setTourStop(0);$('#tour-toggle').classList.add('active');$('#tour-toggle span').textContent='停止巡视'}
function stopTour(silent){if(!tour.on)return;tour.on=false;tourCaption.classList.remove('show');$('#tour-toggle').classList.remove('active');$('#tour-toggle span').textContent='巡视';if(!silent)showToast('已停止巡视')}
function updateTour(){
  if(!tour.on){tour.last=0;return}
  // 用真实时间（低配电脑帧率低时，巡视速度也不会变慢）
  const now=performance.now();const dt=tour.last?Math.min(.5,(now-tour.last)/1000):0;tour.last=now;
  const k=1-Math.exp(-1.7*dt);
  view.yaw+=shortestAngle(view.yaw,tour.yaw)*k;view.pitch+=(tour.pitch-view.pitch)*k;view.zoom+=(tour.zoom-view.zoom)*k;
  tour.t+=dt;
  if(tour.t>TOUR[tour.i].hold+1.4){if(tour.i+1<TOUR.length)setTourStop(tour.i+1);else{stopTour(true);showToast('巡视完成')}}
}
$('#tour-toggle').addEventListener('click',()=>tour.on?stopTour():startTour());
renderer.domElement.addEventListener('pointerdown',()=>stopTour());
renderer.domElement.addEventListener('wheel',()=>stopTour(),{passive:true});
window.addEventListener('keydown',e=>{if(e.key==='Escape')stopTour()});
window.__office.tour={start:startTour,stop:stopTour,state:tour,stops:TOUR.length,jump:i=>{if(!tour.on)startTour();setTourStop(i);view.yaw=tour.yaw;view.pitch=tour.pitch;view.zoom=tour.zoom;view.target.copy(view.desiredTarget)}};

officeReady=true;
// 合并不会动的家具，减少绘制次数（人物、可点击物件、玻璃、会变色的灯罩和屏幕不合并）
const batchInfo=mergeStaticMeshes(office,{exclude:actors.map(a=>a.group),protect:[lampShadeMat,windowGlass,...screenMaterials]});
console.info('静态合并',batchInfo);window.__office.batchInfo=batchInfo;window.__office.camera=camera;window.__office.scene=scene;window.__office.adaptive=adaptive;
applyQuality(qualityMode,false);
fitCameraToOffice(true);
setLoad(94, '进行最终光照与性能校准…');

const clock=new THREE.Clock();
let elapsed=0;
function render(){
  const dt=Math.min(clock.getDelta(),.05);elapsed+=dt;
  if(!animationPaused){actors.forEach(actor=>updateActor(actor,dt,elapsed));resolveActorSpacing();speech.update(dt);animatedScreens.update(dt);officeLife(dt)}
  updateTour();
  if(focusedActor)view.desiredTarget.copy(focusedActor.group.position);
  view.target.lerp(view.desiredTarget,1-Math.exp(-4*dt));
  updateCamera();
  // 阴影不必每帧重画：平衡档每 2 帧更新一次
  const every=QUALITY[qualityMode].shadowEvery;if(every&&++shadowFrame>=every){shadowFrame=0;renderer.shadowMap.needsUpdate=true}
  adaptive.frame(dt);
  if(ecoFill.visible)ecoFill.intensity=.35+scene.environmentIntensity*1.1;
  renderer.render(scene,camera);
}

renderer.setAnimationLoop(render);
// 调试用：在不渲染的情况下快速模拟人物活动
window.__office.simulate=(seconds,dt=1/30)=>{let t=0;while(t<seconds){actors.forEach(actor=>updateActor(actor,dt,elapsed+t));resolveActorSpacing();officeLife(dt);t+=dt}elapsed+=seconds;return actors.map(a=>`${a.id}:${a.state}@${a.group.position.x.toFixed(1)},${a.group.position.z.toFixed(1)}${a.waiting?'(等待)':''}`).join(' | ')};
setLoad(100,'办公室已准备完成');
setTimeout(()=>loading.classList.add('done'),520);
setTimeout(()=>showToast('拖动场景开始探索 SureStep 3D Office'),1000);
