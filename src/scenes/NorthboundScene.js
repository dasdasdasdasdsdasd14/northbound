import * as THREE from 'three';
import { Scene } from '../scene.js';
import { addButton, addText, clearHUD } from '../hud.js';
import { haptic } from '../haptics.js';
import { CHAPTERS } from '../chapters.js';
import { installNorthboundShaders } from '../graphics.js';

const GAME_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'Space', 'Enter',
  'Escape', 'KeyP', 'KeyE', 'KeyQ', 'KeyR', 'Digit1', 'Digit2'
]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const STEALTH_STORAGE_KEY = 'northbound-stealth-badges';
const STEALTH_ALARM_LEVEL = 65;
const STEALTH_RESULT_RANK = { clear: 1, unseen: 2 };
const isStealthChapter = (chapter) => chapter.type === 'stealth' || chapter.type === 'finale';
const JOURNAL_STORAGE_KEY = 'northbound-field-journal';
const JOURNAL_EVIDENCE_IDS = new Set(
  CHAPTERS.flatMap((chapter) => (chapter.targets ?? []).filter((target) => target.optional).map((target) => target.id))
);
const JOURNAL_DECISION_OPTIONS = {
  evacuation: new Set(['shelter', 'decoy']),
  apprehension: new Set(['surrender', 'negotiator'])
};
const JOURNAL_DECISION_LABELS = {
  'evacuation:shelter': 'FAMILIES SHELTERED',
  'evacuation:decoy': 'DECOY DIVERTED PATROLS',
  'apprehension:surrender': 'SAFE SURRENDER',
  'apprehension:negotiator': 'RANGER NEGOTIATOR'
};
const DOWNLOAD_BASE = 'https://github.com/dasdasdasdasdsdasd14/northbound/releases/latest/download/';
const DOWNLOAD_LINKS = [
  { icon: 'smartphone', label: 'iOS · .IPA download', text: 'iOS · .IPA', file: 'Northbound-iOS.ipa' },
  { icon: 'monitor-down', label: 'PC · Windows download', text: 'PC · Windows .zip', file: 'Northbound-PC-win64.zip' }
];

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function canvasTexture(width, height, draw, repeatX = 1, repeatY = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function pineLayerGeometry(radius, height) {
  const profile = [
    new THREE.Vector2(0, -height * 0.5),
    new THREE.Vector2(radius * 0.74, -height * 0.38),
    new THREE.Vector2(radius, -height * 0.27),
    new THREE.Vector2(radius * 0.77, -height * 0.16),
    new THREE.Vector2(radius * 0.59, height * 0.02),
    new THREE.Vector2(radius * 0.72, height * 0.12),
    new THREE.Vector2(radius * 0.43, height * 0.29),
    new THREE.Vector2(radius * 0.32, height * 0.39),
    new THREE.Vector2(0, height * 0.5)
  ];
  return new THREE.LatheGeometry(profile, 20);
}

export class NorthboundScene extends Scene {
  create() {
    this.textures = this.createTextures();
    this.root.background = this.textures.sky;
    this.root.environment = this.textures.environment;
    this.root.environmentIntensity = 0.58;
    this.root.fog = new THREE.Fog(0xc8b9a2, 65, 235);
    this.game.camera.fov = 72;
    this.game.camera.near = 0.1;
    this.game.camera.far = 320;
    this.game.camera.rotation.order = 'YXZ';

    this.elapsed = 0;
    this.mode = 'start';
    this.maxUnlockedChapter = 0;
    try {
      const savedChapter = Number.parseInt(localStorage.getItem('northbound-unlocked-chapter') ?? '0', 10);
      if (Number.isFinite(savedChapter)) this.maxUnlockedChapter = clamp(savedChapter, 0, CHAPTERS.length - 1);
    } catch {}
    this.stealthRecords = {};
    try {
      const storedRecords = JSON.parse(localStorage.getItem(STEALTH_STORAGE_KEY) ?? '{}');
      if (storedRecords && typeof storedRecords === 'object') {
        for (const key of Object.keys(storedRecords)) {
          const chapterIndex = Number(key);
          const tier = storedRecords[key];
          if (Number.isInteger(chapterIndex) && CHAPTERS[chapterIndex] && STEALTH_RESULT_RANK[tier]) {
            this.stealthRecords[String(chapterIndex)] = tier;
          }
        }
      }
    } catch {}
    this.stealthAlarmed = false;
    this.journalOpen = false;
    this.journalSelectedIndex = 0;
    this.journalRecords = { evidence: {}, decisions: {} };
    try {
      const storedJournal = JSON.parse(localStorage.getItem(JOURNAL_STORAGE_KEY) ?? '{}');
      if (storedJournal && typeof storedJournal === 'object') {
        const storedEvidence = storedJournal.evidence;
        if (storedEvidence && typeof storedEvidence === 'object') {
          for (const id of Object.keys(storedEvidence)) {
            if (JOURNAL_EVIDENCE_IDS.has(id) && storedEvidence[id]) this.journalRecords.evidence[id] = true;
          }
        }
        const storedDecisions = storedJournal.decisions;
        if (storedDecisions && typeof storedDecisions === 'object') {
          for (const kind of Object.keys(JOURNAL_DECISION_OPTIONS)) {
            const value = storedDecisions[kind];
            if (JOURNAL_DECISION_OPTIONS[kind].has(value)) this.journalRecords.decisions[kind] = value;
          }
        }
      }
    } catch {}
    this.currentChapterIndex = this.maxUnlockedChapter;
    this.selectedChapterIndex = this.maxUnlockedChapter;
    this.chapterTimer = 0;
    this.suspicion = 0;
    this.crouching = false;
    this.touchCrouching = false;
    this.rescueStep = 0;
    this.investigationCount = 0;
    this.sideGoalComplete = false;
    this.interactionRefreshTimer = 0;
    this.nearInteraction = null;
    this.missionTargets = [];
    this.chapterTargets = [];
    this.requiredChapterTargets = [];
    this.keys = new Set();
    this.isTouch = this.game.device ? this.game.device.touch : window.matchMedia('(any-pointer: coarse)').matches;
    this.yaw = 0;
    this.pitch = 0;
    this.lookPointerId = null;
    this.lastLookX = 0;
    this.lastLookY = 0;
    this.joystickX = 0;
    this.joystickY = 0;
    this.touchAttacking = false;
    this.fireCooldown = 0;
    this.attackTime = 0;
    this.playerArms = [];
    this.playerLegs = [];
    this.playerFeet = [];
    this.playerHead = null;
    this.playerFlinch = 0;
    this.hudCooldown = 0;
    this.reticleFlash = 0;
    this.health = 100;
    this.cacheCount = 0;
    this.takedownCount = 0;
    this.crewOpen = false;
    this.scoutTimer = 0;
    this.healTimer = 0;
    this.crewFeedbackTimer = 0;
    this.crewUIRefreshTimer = 0;
    this.crewContacts = [
      { id: 'medic', name: 'Mina', role: 'Field medic', action: 'Restore up to 35 vitals', cooldown: 0, cooldownLength: 24, icon: 'heart', shortcut: '1' },
      { id: 'scout', name: 'Oren', role: 'Lookout', action: 'Mark active raiders for 8 sec', cooldown: 0, cooldownLength: 20, icon: 'eye', shortcut: '2' }
    ];
    this.player = { x: -7, z: 66 };
    this.spawn = { x: -7, z: 66 };
    this.cacheRadius = 3.2;
    this.nearCache = null;
    this.treeSpots = [];
    this.solidSpots = [];
    this.enemies = [];
    this.enemyBolts = [];
    this.effects = [];
    this.tmpForward = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.tmpMove = new THREE.Vector3();
    this.tmpTarget = new THREE.Vector3();
    this.tmpCamPos = new THREE.Vector3();
    this.tmpCamLook = new THREE.Vector3();
    this.cameraPos = new THREE.Vector3();
    this.cameraLook = new THREE.Vector3();
    this.cameraShake = 0;
    this.cameraInitialized = false;
    this.walkCycle = 0;
    this.localMoveX = 0;
    this.moveLean = 0;
    this.playerVelocity = new THREE.Vector2();
    this.playerKnees = [];
    this.playerElbows = [];

    const textures = this.textures;
    this.materials = {
      soil: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.grass, roughness: 1 }),
      trail: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.dirt, roughness: 1 }),
      clearing: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.dirtPatch, roughness: 1 }),
      water: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.water, roughness: 0.18, metalness: 0.06 }),
      rock: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.rock, roughness: 0.94 }),
      bark: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.bark, roughness: 0.98 }),
      pineLow: new THREE.MeshStandardMaterial({ color: 0x283f35, roughness: 0.96 }),
      pineMid: new THREE.MeshStandardMaterial({ color: 0x365142, roughness: 0.96 }),
      pineHigh: new THREE.MeshStandardMaterial({ color: 0x49634c, roughness: 0.96 }),
      cabinWood: new THREE.MeshStandardMaterial({ color: 0xffffff, map: textures.wood, roughness: 0.92 }),
      cabinLog: new THREE.MeshStandardMaterial({ color: 0xdccbb5, map: textures.wood, roughness: 0.9 }),
      cabinRoof: new THREE.MeshStandardMaterial({ color: 0x303c3b, roughness: 0.78, metalness: 0.18 }),
      window: new THREE.MeshStandardMaterial({ color: 0xffc56b, emissive: 0x874419, emissiveIntensity: 0.55, roughness: 0.42 }),
      crate: new THREE.MeshStandardMaterial({ color: 0x8d7447, roughness: 0.87 }),
      crateEdge: new THREE.MeshStandardMaterial({ color: 0x37372d, roughness: 0.8, metalness: 0.12 }),
      ledgerCover: new THREE.MeshStandardMaterial({ color: 0x493628, roughness: 0.92 }),
      ledgerPages: new THREE.MeshStandardMaterial({ color: 0xd4c59b, roughness: 1 }),
      ledgerSpine: new THREE.MeshStandardMaterial({ color: 0x33271e, roughness: 0.92 }),
      ledgerStrap: new THREE.MeshStandardMaterial({ color: 0x80603a, roughness: 0.88 }),
      ledgerClasp: new THREE.MeshStandardMaterial({ color: 0xb68a4c, roughness: 0.45, metalness: 0.42 }),
      supply: new THREE.MeshStandardMaterial({ color: 0x8dcea7, emissive: 0x276d4e, emissiveIntensity: 1.2, roughness: 0.3 }),
      canvas: new THREE.MeshStandardMaterial({ color: 0x756a55, roughness: 1, side: THREE.DoubleSide }),
      fire: new THREE.MeshBasicMaterial({ color: 0xff9c48 }),
      shadow: new THREE.MeshBasicMaterial({ map: textures.shadow, transparent: true, opacity: 0.46, depthWrite: false }),
      pulse: new THREE.MeshBasicMaterial({ color: 0x7ce8ff }),
      hostilePulse: new THREE.MeshBasicMaterial({ color: 0xffb05c }),
      scoutMark: new THREE.MeshBasicMaterial({ color: 0xffd675, depthTest: false }),
      healGlow: new THREE.MeshBasicMaterial({ color: 0x80f0bf, depthTest: false }),
      chapterMarker: new THREE.MeshBasicMaterial({ color: 0x8be9cf, depthTest: false }),
      sideMarker: new THREE.MeshBasicMaterial({ color: 0xe8b26a, depthTest: false })
    };
    this.chapterCrystalGeometry = new THREE.OctahedronGeometry(0.29, 1);
    this.chapterRingGeometry = new THREE.TorusGeometry(0.48, 0.035, 12, 40);
    this.pulseGeometry = new THREE.SphereGeometry(0.14, 18, 12);
    this.hostilePulseGeometry = new THREE.SphereGeometry(0.2, 16, 10);
    this.scoutMarkGeometry = new THREE.OctahedronGeometry(0.19, 1);
    this.shadowGeometry = new THREE.PlaneGeometry(1.9, 1.9);
    this.buildWorld();
    this.buildTruck();
    this.buildPlayer();
    this.buildCaches();
    this.buildEnemies();
    this.buildChapterTargets();
    this.setupChapter(this.currentChapterIndex);
    this.updateGraphics = installNorthboundShaders(this.root, {
      waterMaterial: this.materials.water,
      windMaterials: [this.materials.pineLow, this.materials.pineMid, this.materials.pineHigh]
    });
    this.buildHUD();
    this.bindInput();
    this.updateCamera(0);
    this.refreshHUD();
  }

  createTextures() {
    const grass = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#48643f';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(1337);
      for (let i = 0; i < 3800; i++) {
        const tone = rnd();
        ctx.fillStyle = tone < 0.45 ? 'rgba(58,84,48,.5)' : tone < 0.75 ? 'rgba(96,116,68,.42)' : tone < 0.92 ? 'rgba(40,62,37,.48)' : 'rgba(124,112,78,.26)';
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, 0.7 + rnd() * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 900; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        ctx.strokeStyle = rnd() < 0.5 ? 'rgba(122,148,89,.3)' : 'rgba(34,56,32,.34)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rnd() - 0.5) * 2.4, y - 2 - rnd() * 4.6);
        ctx.stroke();
      }
    }, 28, 30);

    const dirt = canvasTexture(128, 512, (ctx, w, h) => {
      ctx.fillStyle = '#7d6a52';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(4242);
      for (let i = 0; i < 620; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(92,75,57,.35)' : 'rgba(150,130,100,.3)';
        ctx.beginPath();
        ctx.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 9, 1 + rnd() * 4, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const rutX of [w * 0.29, w * 0.71]) {
        ctx.fillStyle = 'rgba(58,46,35,.3)';
        ctx.fillRect(rutX - 8, 0, 16, h);
        ctx.fillStyle = 'rgba(165,146,116,.22)';
        ctx.fillRect(rutX - 13, 0, 4, h);
      }
      for (let i = 0; i < 150; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(176,160,130,.5)' : 'rgba(62,52,42,.5)';
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, 0.8 + rnd() * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    const dirtPatch = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#77664f';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(9898);
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(92,77,58,.34)' : 'rgba(148,129,101,.28)';
        ctx.beginPath();
        ctx.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 8, 1 + rnd() * 4, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = rnd() < 0.6 ? 'rgba(56,46,36,.42)' : 'rgba(168,152,124,.4)';
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, 0.7 + rnd() * 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 6, 6);

    const wood = canvasTexture(256, 256, (ctx, w, h) => {
      const rnd = seededRandom(9001);
      for (let row = 0; row < 8; row++) {
        const y = row * 32;
        const shade = 0.82 + rnd() * 0.3;
        ctx.fillStyle = `rgb(${Math.round(104 * shade)}, ${Math.round(80 * shade)}, ${Math.round(56 * shade)})`;
        ctx.fillRect(0, y, w, 32);
        ctx.fillStyle = 'rgba(40,29,20,.5)';
        ctx.fillRect(0, y + 30, w, 2);
        for (let i = 0; i < 18; i++) {
          ctx.strokeStyle = rnd() < 0.5 ? 'rgba(58,42,29,.32)' : 'rgba(148,118,84,.25)';
          ctx.lineWidth = 0.8;
          const gy = y + 4 + rnd() * 24;
          ctx.beginPath();
          ctx.moveTo(rnd() * w, gy);
          ctx.bezierCurveTo(rnd() * w, gy + (rnd() - 0.5) * 4, rnd() * w, gy + (rnd() - 0.5) * 4, w, gy + (rnd() - 0.5) * 3);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(36,26,18,.55)';
        ctx.beginPath();
        ctx.arc(12 + rnd() * (w - 24), y + 15, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }, 2, 2);

    const rock = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#72776f';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(6161);
      for (let i = 0; i < 1400; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(95,101,94,.42)' : 'rgba(160,164,154,.28)';
        ctx.beginPath();
        ctx.ellipse(rnd() * w, rnd() * h, 2 + rnd() * 12, 1 + rnd() * 6, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 70; i++) {
        ctx.strokeStyle = 'rgba(48,54,50,.4)';
        ctx.lineWidth = 0.8;
        let x = rnd() * w;
        let y = rnd() * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 4; k++) {
          x += (rnd() - 0.5) * 26;
          y += (rnd() - 0.5) * 26;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }, 2, 2);

    const bark = canvasTexture(128, 256, (ctx, w, h) => {
      ctx.fillStyle = '#4b3c2f';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(2727);
      for (let i = 0; i < 240; i++) {
        ctx.strokeStyle = rnd() < 0.55 ? 'rgba(36,27,20,.55)' : 'rgba(124,102,78,.34)';
        ctx.lineWidth = 0.7 + rnd() * 2.2;
        const x = rnd() * w;
        const y = rnd() * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + (rnd() - 0.5) * 8, y + 18, x + (rnd() - 0.5) * 8, y + 36, x + (rnd() - 0.5) * 6, y + 58);
        ctx.stroke();
      }
    }, 1, 2);

    const water = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#2d5863';
      ctx.fillRect(0, 0, w, h);
      const rnd = seededRandom(808);
      for (let i = 0; i < 520; i++) {
        ctx.strokeStyle = rnd() < 0.6 ? 'rgba(118,164,170,.28)' : 'rgba(20,48,56,.34)';
        ctx.lineWidth = 0.8 + rnd() * 2;
        const y = rnd() * h;
        const x = rnd() * w;
        const len = 10 + rnd() * 44;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + len * 0.5, y + (rnd() - 0.5) * 6, x + len, y);
        ctx.stroke();
      }
    }, 16, 40);

    const cloud = canvasTexture(256, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const rnd = seededRandom(5151);
      for (let i = 0; i < 22; i++) {
        const x = 34 + rnd() * (w - 68);
        const y = 44 + rnd() * 44;
        const r = 16 + rnd() * 32;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,252,244,.34)');
        g.addColorStop(0.55, 'rgba(245,240,232,.16)');
        g.addColorStop(1, 'rgba(245,240,232,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    const shadow = canvasTexture(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(8,12,9,.72)');
      g.addColorStop(0.55, 'rgba(8,12,9,.36)');
      g.addColorStop(1, 'rgba(8,12,9,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });

    const environment = canvasTexture(512, 256, (ctx, w, h) => {
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, '#496b7d');
      gradient.addColorStop(0.34, '#8aa6aa');
      gradient.addColorStop(0.52, '#d6c09f');
      gradient.addColorStop(0.7, '#b6b29a');
      gradient.addColorStop(1, '#354139');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
      const sunGlow = ctx.createRadialGradient(w * 0.72, h * 0.46, 1, w * 0.72, h * 0.46, 72);
      sunGlow.addColorStop(0, 'rgba(255,225,174,.7)');
      sunGlow.addColorStop(0.18, 'rgba(255,218,168,.24)');
      sunGlow.addColorStop(1, 'rgba(255,218,168,0)');
      ctx.fillStyle = sunGlow;
      ctx.fillRect(0, 0, w, h);
    });
    environment.mapping = THREE.EquirectangularReflectionMapping;
    environment.wrapS = THREE.RepeatWrapping;
    environment.wrapT = THREE.ClampToEdgeWrapping;
    environment.anisotropy = 4;

    const sky = canvasTexture(64, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#456d8c');
      g.addColorStop(0.38, '#8eaab4');
      g.addColorStop(0.62, '#d9c5a6');
      g.addColorStop(0.76, '#cbbca2');
      g.addColorStop(1, '#7d8a79');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    sky.wrapS = THREE.ClampToEdgeWrapping;
    sky.wrapT = THREE.ClampToEdgeWrapping;
    sky.repeat.set(1, 1);

    return { grass, dirt, dirtPatch, wood, rock, bark, water, cloud, shadow, sky, environment };
  }

  box(parent, size, position, material, rotationY = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.y = rotationY;
    parent.add(mesh);
    return mesh;
  }

  buildWorld() {
    this.root.add(new THREE.HemisphereLight(0xbcd3dd, 0x4a422f, 1.12));
    const sunlight = new THREE.DirectionalLight(0xffd0a2, 2.35);
    sunlight.position.set(-35, 58, 28);
    this.root.add(sunlight);

    const land = new THREE.Mesh(new THREE.PlaneGeometry(220, 230), this.materials.soil);
    land.rotation.x = -Math.PI / 2;
    land.position.y = -0.32;
    this.root.add(land);

    const water = new THREE.Mesh(new THREE.PlaneGeometry(118, 250), this.materials.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set(100, -0.42, 0);
    this.root.add(water);
    this.box(this.root, [1.8, 0.38, 250], [40.1, -0.16, 0], this.materials.rock);

    this.buildClouds();
    this.buildMountains();
    this.buildForest();
    this.buildTrail();
    this.buildCabin();
    this.buildCamp();
    this.buildRocks();
    this.buildGroundCover();
  }

  buildClouds() {
    const material = new THREE.SpriteMaterial({
      map: this.textures.cloud,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false
    });
    const cloudShapes = [
      [-78, 52, -120, 62, 22], [12, 60, -150, 84, 28], [82, 50, -96, 56, 20],
      [-98, 46, 42, 52, 18], [46, 62, 118, 70, 22], [-4, 54, -64, 44, 16],
      [62, 44, 12, 46, 16]
    ];
    for (const [x, y, z, width, height] of cloudShapes) {
      const sprite = new THREE.Sprite(material);
      sprite.position.set(x, y, z);
      sprite.scale.set(width, height, 1);
      this.root.add(sprite);
    }
  }

  buildTrail() {
    const points = [
      [-7, 69], [-8, 52], [-4, 34], [2, 14], [4, -4],
      [0, -23], [-2, -40], [0, -55]
    ];
    this.trailPoints = points;
    const vertices = [];
    const uvs = [];
    const indices = [];
    const half = 3.6;
    let travelled = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz) || 1;
      const ox = (-dz / length) * half;
      const oz = (dx / length) * half;
      const start = vertices.length / 3;
      vertices.push(
        x0 + ox, 0.012, z0 + oz,
        x0 - ox, 0.012, z0 - oz,
        x1 + ox, 0.012, z1 + oz,
        x1 - ox, 0.012, z1 - oz
      );
      const v0 = travelled / 9;
      const v1 = (travelled + length) / 9;
      travelled += length;
      uvs.push(0, v0, 1, v0, 0, v1, 1, v1);
      indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const trail = new THREE.Mesh(geometry, this.materials.trail);
    trail.material.side = THREE.DoubleSide;
    this.root.add(trail);
    const clearing = new THREE.Mesh(new THREE.CircleGeometry(15, 24), this.materials.clearing);
    clearing.rotation.x = -Math.PI / 2;
    clearing.position.set(0, 0.008, -55);
    this.root.add(clearing);
  }

  distanceToTrail(x, z) {
    const points = this.trailPoints;
    if (!points) return Infinity;
    let best = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lengthSq = dx * dx + dz * dz || 1;
      const t = clamp(((x - x0) * dx + (z - z0) * dz) / lengthSq, 0, 1);
      const px = x0 + dx * t - x;
      const pz = z0 + dz * t - z;
      const distance = px * px + pz * pz;
      if (distance < best) best = distance;
    }
    return Math.sqrt(best);
  }

  buildGroundCover() {
    const rnd = seededRandom(7719);
    const dummy = new THREE.Object3D();

    const bushGeometry = new THREE.SphereGeometry(0.62, 12, 8);
    const bushMaterial = new THREE.MeshStandardMaterial({ color: 0x36523a, roughness: 1 });
    const bushCount = 190;
    const bushes = new THREE.InstancedMesh(bushGeometry, bushMaterial, bushCount);
    const bushTint = new THREE.Color();
    for (let i = 0; i < bushCount; i++) {
      const shade = 0.86 + (i % 8) * 0.018;
      bushTint.setRGB(shade, shade * 1.02, shade * 0.94);
      bushes.setColorAt(i, bushTint);
      let placed = false;
      for (let tries = 0; tries < 24 && !placed; tries++) {
        const x = -90 + rnd() * 124;
        const z = -88 + rnd() * 170;
        if (x > 36) continue;
        if (Math.abs(x) < 17 && z < -36 && z > -72) continue;
        if (x > -20 && x < 9 && z > 42 && z < 68) continue;
        if (this.distanceToTrail(x, z) < 5.6) continue;
        if (this.treeSpots.some((spot) => (spot.x - x) ** 2 + (spot.z - z) ** 2 < 9)) continue;
        const size = 0.55 + rnd() * 0.85;
        dummy.position.set(x, 0.16 * size, z);
        dummy.rotation.set(0, rnd() * Math.PI, 0);
        dummy.scale.set(size * (1 + rnd() * 0.5), size * (0.62 + rnd() * 0.3), size * (1 + rnd() * 0.5));
        dummy.updateMatrix();
        bushes.setMatrixAt(i, dummy.matrix);
        placed = true;
      }
      if (!placed) {
        dummy.position.set(0, -10, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        bushes.setMatrixAt(i, dummy.matrix);
      }
    }
    bushes.instanceMatrix.needsUpdate = true;
    bushes.instanceColor.needsUpdate = true;
    bushes.computeBoundingSphere();
    this.root.add(bushes);

    const stoneGeometry = new THREE.DodecahedronGeometry(0.27, 1);
    const stoneCount = 170;
    const stones = new THREE.InstancedMesh(stoneGeometry, this.materials.rock, stoneCount);
    const stoneTint = new THREE.Color();
    for (let i = 0; i < stoneCount; i++) {
      const shade = 0.88 + (i % 6) * 0.02;
      stoneTint.setRGB(shade, shade * 0.99, shade * 0.96);
      stones.setColorAt(i, stoneTint);
      let placed = false;
      for (let tries = 0; tries < 24 && !placed; tries++) {
        const x = -90 + rnd() * 124;
        const z = -88 + rnd() * 170;
        if (x > 36) continue;
        if (Math.abs(x) < 15 && z < -38 && z > -70) continue;
        if (x > -18 && x < 7 && z > 44 && z < 66) continue;
        if (this.distanceToTrail(x, z) < 4.4) continue;
        const size = 0.5 + rnd() * 1.1;
        dummy.position.set(x, 0.08 * size, z);
        dummy.rotation.set(rnd() * 0.5, rnd() * Math.PI, rnd() * 0.4);
        dummy.scale.set(size, size * (0.55 + rnd() * 0.35), size * (0.8 + rnd() * 0.4));
        dummy.updateMatrix();
        stones.setMatrixAt(i, dummy.matrix);
        placed = true;
      }
      if (!placed) {
        dummy.position.set(0, -10, 0);
        dummy.scale.setScalar(0.001);
        dummy.updateMatrix();
        stones.setMatrixAt(i, dummy.matrix);
      }
    }
    stones.instanceMatrix.needsUpdate = true;
    stones.instanceColor.needsUpdate = true;
    stones.computeBoundingSphere();
    this.root.add(stones);
  }

  buildTruck() {
    const bodyMaterial = new THREE.MeshPhysicalMaterial({ color: 0x68734d, roughness: 0.58, metalness: 0.08, clearcoat: 0.34, clearcoatRoughness: 0.28 });
    const trimMaterial = new THREE.MeshStandardMaterial({ color: 0x313a35, roughness: 0.78, metalness: 0.2 });
    const glassMaterial = new THREE.MeshPhysicalMaterial({ color: 0x32464a, roughness: 0.2, metalness: 0.12, clearcoat: 0.9, clearcoatRoughness: 0.08 });
    const bedMaterial = new THREE.MeshStandardMaterial({ color: 0x4b5841, roughness: 0.95 });
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x202522, roughness: 0.98 });
    const rimMaterial = new THREE.MeshStandardMaterial({ color: 0x9c9c86, roughness: 0.52, metalness: 0.58 });
    const grilleMaterial = new THREE.MeshStandardMaterial({ color: 0x202b29, roughness: 0.76, metalness: 0.22 });
    const headlightMaterial = new THREE.MeshStandardMaterial({ color: 0xffd99a, emissive: 0xc17a2f, emissiveIntensity: 0.7, roughness: 0.3 });
    const tailLightMaterial = new THREE.MeshStandardMaterial({ color: 0xa24334, emissive: 0x681b14, emissiveIntensity: 0.38, roughness: 0.42 });
    const group = new THREE.Group();
    group.rotation.order = 'YXZ';
    group.position.set(-4, 0, 64);
    this.root.add(group);
    this.truckShadow = new THREE.Mesh(this.shadowGeometry, this.materials.shadow);
    this.truckShadow.rotation.x = -Math.PI / 2;
    this.truckShadow.position.set(-4, 0.035, 64);
    this.truckShadow.scale.set(1.6, 2.75, 1);
    this.root.add(this.truckShadow);

    this.box(group, [1.88, 0.34, 4.18], [0, 0.62, 0], trimMaterial);
    this.box(group, [2.02, 0.67, 1.42], [0, 1.03, -1.36], bodyMaterial);
    this.box(group, [1.82, 1.32, 1.86], [0, 1.46, -0.12], bodyMaterial);
    this.box(group, [1.94, 0.18, 1.94], [0, 2.19, -0.12], trimMaterial);

    const windshield = this.box(group, [1.54, 0.66, 0.055], [0, 1.68, -1.065], glassMaterial);
    windshield.rotation.x = -0.18;
    const rearWindow = this.box(group, [1.48, 0.59, 0.055], [0, 1.67, 0.82], glassMaterial);
    rearWindow.rotation.x = 0.12;
    for (const side of [-1, 1]) {
      this.box(group, [0.055, 0.65, 1.03], [side * 0.93, 1.68, -0.12], glassMaterial);
      this.box(group, [0.055, 0.09, 0.34], [side * 0.96, 1.05, 0.28], trimMaterial);
      this.box(group, [0.05, 0.07, 0.22], [side * 0.94, 1.28, -0.36], trimMaterial);
      this.box(group, [0.16, 0.09, 0.86], [side * 1.02, 0.62, -0.3], trimMaterial);
      const mirror = this.box(group, [0.2, 0.15, 0.23], [side * 1.06, 1.67, -0.82], trimMaterial);
      mirror.rotation.y = side * -0.12;
    }

    this.box(group, [1.76, 0.13, 1.62], [0, 0.89, 1.35], bedMaterial);
    this.box(group, [0.12, 0.46, 1.72], [-0.84, 1.16, 1.35], bodyMaterial);
    this.box(group, [0.12, 0.46, 1.72], [0.84, 1.16, 1.35], bodyMaterial);
    this.box(group, [1.78, 0.46, 0.12], [0, 1.16, 2.18], bodyMaterial);
    this.box(group, [2.18, 0.2, 0.18], [0, 0.54, -2.19], trimMaterial);
    this.box(group, [2.18, 0.2, 0.18], [0, 0.54, 2.24], trimMaterial);
    this.box(group, [0.68, 0.34, 0.055], [0, 0.98, -2.09], grilleMaterial);
    for (let slat = 0; slat < 4; slat++) {
      this.box(group, [0.58, 0.035, 0.025], [0, 0.86 + slat * 0.09, -2.13], trimMaterial);
    }
    for (const side of [-1, 1]) {
      this.box(group, [0.34, 0.26, 0.07], [side * 0.77, 1.17, -2.1], headlightMaterial);
      this.box(group, [0.31, 0.28, 0.07], [side * 0.76, 1.09, 2.13], tailLightMaterial);
    }

    const tireGeometry = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 32);
    const rimGeometry = new THREE.CylinderGeometry(0.27, 0.27, 0.37, 24);
    const sidewallGeometry = new THREE.TorusGeometry(0.34, 0.025, 8, 32);
    const rimLipGeometry = new THREE.TorusGeometry(0.235, 0.018, 8, 28);
    const hubGeometry = new THREE.CylinderGeometry(0.105, 0.105, 0.045, 24);
    const wheels = [];
    for (const z of [-1.43, 1.43]) {
      for (const x of [-1.02, 1.02]) {
        const mount = new THREE.Group();
        mount.position.set(x, 0.49, z);
        group.add(mount);
        const spin = new THREE.Group();
        mount.add(spin);
        const tire = new THREE.Mesh(tireGeometry, tireMaterial);
        tire.rotation.z = Math.PI / 2;
        spin.add(tire);
        const rim = new THREE.Mesh(rimGeometry, rimMaterial);
        rim.rotation.z = Math.PI / 2;
        spin.add(rim);
        for (const side of [-1, 1]) {
          const sidewall = new THREE.Mesh(sidewallGeometry, tireMaterial);
          sidewall.rotation.y = Math.PI / 2;
          sidewall.position.x = side * 0.172;
          spin.add(sidewall);
          const lip = new THREE.Mesh(rimLipGeometry, rimMaterial);
          lip.rotation.y = Math.PI / 2;
          lip.position.x = side * 0.19;
          spin.add(lip);
          const hub = new THREE.Mesh(hubGeometry, rimMaterial);
          hub.rotation.z = Math.PI / 2;
          hub.position.x = side * 0.19;
          spin.add(hub);
        }
        wheels.push({ mount, spin, front: z < 0 });
      }
    }

    this.truck = {
      group,
      spawn: { x: -4, z: 64, yaw: 0 },
      yaw: 0,
      speed: 0,
      steering: 0,
      steerVisual: 0,
      roll: 0,
      pitch: 0,
      bounce: 0,
      wheels,
      collisionRadius: 2.55,
      maxForwardSpeed: 12.5,
      maxReverseSpeed: 4.5
    };
    this.isDrivingTruck = false;
    this.touchDrive = { left: false, right: false, forward: false, reverse: false };
  }

  resetTruck() {
    if (!this.truck) return;
    this.isDrivingTruck = false;
    this.touchDrive = { left: false, right: false, forward: false, reverse: false };
    this.truck.group.position.set(this.truck.spawn.x, 0, this.truck.spawn.z);
    this.truck.yaw = this.truck.spawn.yaw;
    this.truck.speed = 0;
    this.truck.steering = 0;
    this.truck.steerVisual = 0;
    this.truck.roll = 0;
    this.truck.pitch = 0;
    this.truck.bounce = 0;
    this.truck.collisionCooldown = 0;
    this.truck.group.rotation.set(0, this.truck.yaw, 0);
    if (this.truckShadow) this.truckShadow.position.set(this.truck.spawn.x, 0.035, this.truck.spawn.z);
    for (const wheel of this.truck.wheels) {
      wheel.mount.rotation.y = 0;
      wheel.spin.rotation.x = 0;
    }
    if (this.playerRig) this.playerRig.visible = true;
  }

  buildPlayer() {
    const coat = new THREE.MeshStandardMaterial({ color: 0x344f46, roughness: 0.88 });
    const coatTrim = new THREE.MeshStandardMaterial({ color: 0xb7804d, roughness: 0.82 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x343b37, roughness: 0.92 });
    const boots = new THREE.MeshStandardMaterial({ color: 0x292c29, roughness: 0.88 });
    const scarf = new THREE.MeshStandardMaterial({ color: 0x9b6847, roughness: 0.9 });
    const face = new THREE.MeshStandardMaterial({ color: 0xb88f70, roughness: 0.92 });
    this.playerRig = new THREE.Group();
    this.playerRig.position.set(this.player.x, 0, this.player.z);
    this.root.add(this.playerRig);

    const playerShadow = new THREE.Mesh(this.shadowGeometry, this.materials.shadow);
    playerShadow.rotation.x = -Math.PI / 2;
    playerShadow.position.y = 0.035;
    playerShadow.scale.set(0.9, 0.9, 1);
    playerShadow.renderOrder = 2;
    this.playerRig.add(playerShadow);

    const body = new THREE.Group();
    body.position.y = 0.9;
    this.playerRig.add(body);
    this.playerBody = body;

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.68, 20), coat);
    torso.position.y = 0.34;
    body.add(torso);
    const harnessGeometry = new THREE.BoxGeometry(0.075, 0.5, 0.04);
    for (const side of [-1, 1]) {
      const harness = new THREE.Mesh(harnessGeometry, pants);
      harness.position.set(side * 0.19, 0.4, -0.365);
      harness.rotation.z = side * -0.24;
      body.add(harness);
    }
    const rangerPatch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.035), coatTrim);
    rangerPatch.position.set(0.13, 0.52, -0.405);
    body.add(rangerPatch);
    const shoulderPadGeometry = new THREE.SphereGeometry(0.17, 16, 10);
    for (const side of [-1, 1]) {
      const shoulderPad = new THREE.Mesh(shoulderPadGeometry, coatTrim);
      shoulderPad.scale.set(1.1, 0.62, 1.05);
      shoulderPad.position.set(side * 0.32, 0.57, -0.015);
      body.add(shoulderPad);
    }
    this.box(body, [0.46, 0.3, 0.11], [0, 0.4, -0.22], pants);
    this.box(body, [0.5, 0.1, 0.32], [0, 0.03, 0], coatTrim);
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.24), pants);
    backpack.position.set(0, 0.38, 0.28);
    body.add(backpack);
    const backpackFlap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.04), coatTrim);
    backpackFlap.position.set(0, 0.56, 0.41);
    body.add(backpackFlap);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.78, -0.015);
    body.add(headGroup);
    this.playerHead = headGroup;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), face);
    head.position.set(0, 0.12, 0);
    headGroup.add(head);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 14), coat);
    cap.position.set(0, 0.28, 0.02);
    cap.scale.set(1.1, 0.66, 1.08);
    headGroup.add(cap);
    this.box(headGroup, [0.22, 0.045, 0.16], [0, 0.325, -0.105], coatTrim);
    this.box(body, [0.36, 0.12, 0.21], [0, 0.76, -0.16], scarf);

    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.37, 0.6, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.44, 16), coat);
      upper.position.y = -0.22;
      arm.add(upper);
      const elbow = new THREE.Group();
      elbow.position.set(0, -0.44, 0);
      arm.add(elbow);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.135, 0.38, 16), coat);
      forearm.position.set(0, -0.19, -0.01);
      elbow.add(forearm);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.03, 10, 20), coatTrim);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, -0.37, -0.01);
      elbow.add(cuff);
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 10), boots);
      glove.position.set(0, -0.44, -0.03);
      elbow.add(glove);
      body.add(arm);
      this.playerArms.push(arm);
      this.playerElbows.push(elbow);

      const leg = new THREE.Group();
      leg.position.set(side * 0.17, 0.9, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.125, 0.4, 16), pants);
      thigh.position.y = -0.2;
      leg.add(thigh);
      const knee = new THREE.Group();
      knee.position.set(0, -0.4, 0);
      leg.add(knee);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.105, 0.36, 16), pants);
      shin.position.y = -0.18;
      knee.add(shin);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.38), boots);
      boot.position.set(0, -0.43, -0.06);
      knee.add(boot);
      this.playerFeet.push(boot);
      this.playerRig.add(leg);
      this.playerLegs.push(leg);
      this.playerKnees.push(knee);
    }
    this.healRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.58, 0.04, 12, 36),
      this.materials.healGlow
    );
    this.healRing.rotation.x = Math.PI / 2;
    this.healRing.position.y = 1.05;
    this.healRing.visible = false;
    this.healRing.renderOrder = 10;
    this.playerRig.add(this.healRing);
    this.playerRigParts = {
      body,
      head: headGroup,
      feet: this.playerFeet,
      baseY: 0.9,
      legs: this.playerLegs,
      knees: this.playerKnees,
      arms: this.playerArms,
      elbows: this.playerElbows,
      phase: 0,
      smooth: null
    };
  }

  buildMountains() {
    const ridgeMaterial = new THREE.MeshStandardMaterial({ color: 0x67766b, roughness: 1 });
    const farMaterial = new THREE.MeshStandardMaterial({ color: 0x566962, roughness: 1 });
    const snowMaterial = new THREE.MeshStandardMaterial({ color: 0xa8b3a7, roughness: 1 });
    const peaks = [
      [-88, -97, 34, 58], [-49, -103, 42, 69], [-4, -108, 38, 64],
      [41, -100, 46, 76], [86, -97, 35, 58], [-93, 8, 30, 48],
      [-99, 63, 38, 62], [-48, 102, 36, 60], [3, 107, 43, 72],
      [43, 103, 37, 61], [88, 97, 42, 70]
    ];
    // One instanced cone per material keeps the whole ring of peaks to three
    // draw calls instead of two dozen, which matters on a tablet GPU.
    const cone = new THREE.ConeGeometry(1, 1, 16, 4);
    const evenCount = Math.ceil(peaks.length / 2);
    const oddCount = Math.floor(peaks.length / 2);
    const evenPeaks = new THREE.InstancedMesh(cone, farMaterial, evenCount);
    const oddPeaks = new THREE.InstancedMesh(cone, ridgeMaterial, oddCount);
    const snowcaps = new THREE.InstancedMesh(cone, snowMaterial, peaks.length);
    const dummy = new THREE.Object3D();
    let evenIndex = 0;
    let oddIndex = 0;
    for (let i = 0; i < peaks.length; i++) {
      const [x, z, radius, height] = peaks[i];
      const rotation = i * 0.41;
      dummy.position.set(x, height * 0.47 - 1.5, z);
      dummy.rotation.set(0, rotation, 0);
      dummy.scale.set(radius, height, radius);
      dummy.updateMatrix();
      if (i % 2) oddPeaks.setMatrixAt(oddIndex++, dummy.matrix);
      else evenPeaks.setMatrixAt(evenIndex++, dummy.matrix);
      dummy.position.set(x - radius * 0.06, height * 0.78, z - radius * 0.04);
      dummy.scale.set(radius * 0.25, height * 0.32, radius * 0.25);
      dummy.updateMatrix();
      snowcaps.setMatrixAt(i, dummy.matrix);
    }
    for (const mesh of [evenPeaks, oddPeaks, snowcaps]) {
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.root.add(mesh);
    }
  }

  buildForest() {
    let seed = 4917;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const spots = [];
    let attempts = 0;
    while (spots.length < 86 && attempts < 600) {
      attempts++;
      const x = -91 + random() * 128;
      const z = -84 + random() * 166;
      if (x > 38 || (x > -21 && x < 15)) continue;
      if (z < -34 && x > -22 && x < 22) continue;
      if (Math.abs(x + 7) < 14 && z > 42) continue;
      if (Math.abs(x) < 14 && z > -71 && z < -36) continue;
      const scale = 0.78 + random() * 0.48;
      if (spots.some((spot) => (spot.x - x) ** 2 + (spot.z - z) ** 2 < 45)) continue;
      spots.push({ x, z, scale });
    }
    this.treeSpots = spots;

    const parts = [
      [new THREE.CylinderGeometry(0.25, 0.36, 2.8, 16), this.materials.bark, 1.32],
      [pineLayerGeometry(2.5, 4.4), this.materials.pineLow, 3.35],
      [pineLayerGeometry(1.95, 3.8), this.materials.pineMid, 5.65],
      [pineLayerGeometry(1.4, 3.2), this.materials.pineHigh, 7.75]
    ];
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const tint = new THREE.Color();
    for (const [geometry, material, baseY] of parts) {
      const instanced = new THREE.InstancedMesh(geometry, material, spots.length);
      instanced.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      for (let i = 0; i < spots.length; i++) {
        const spot = spots[i];
        position.set(spot.x, baseY * spot.scale, spot.z);
        scale.setScalar(spot.scale);
        matrix.compose(position, quaternion, scale);
        instanced.setMatrixAt(i, matrix);
        const shade = 0.88 + ((i * 7) % 9) * 0.015;
        tint.setRGB(shade, Math.min(1, shade + 0.025), shade * 0.94);
        instanced.setColorAt(i, tint);
      }
      instanced.instanceMatrix.needsUpdate = true;
      instanced.instanceColor.needsUpdate = true;
      instanced.computeBoundingSphere();
      this.root.add(instanced);
    }
  }

  buildCabin() {
    const x = -7;
    const z = 55;
    this.cabin = new THREE.Group();
    this.cabin.position.set(x, 0, z);
    this.root.add(this.cabin);
    this.box(this.cabin, [9.2, 0.55, 7.2], [0, 0.25, 0], this.materials.rock);
    this.box(this.cabin, [8.1, 3.5, 6.2], [0, 2.05, 0], this.materials.cabinWood);
    for (let row = 0; row < 5; row++) {
      const y = 0.85 + row * 0.58;
      this.box(this.cabin, [8.45, 0.12, 0.12], [0, y, -3.13], this.materials.cabinLog);
      this.box(this.cabin, [8.45, 0.12, 0.12], [0, y, 3.13], this.materials.cabinLog);
      this.box(this.cabin, [0.12, 0.12, 6.2], [-4.08, y, 0], this.materials.cabinLog);
      this.box(this.cabin, [0.12, 0.12, 6.2], [4.08, y, 0], this.materials.cabinLog);
    }
    const leftRoof = this.box(this.cabin, [5.6, 0.34, 7.2], [-1.45, 4.18, 0], this.materials.cabinRoof);
    leftRoof.rotation.z = 0.47;
    const rightRoof = this.box(this.cabin, [5.6, 0.34, 7.2], [1.45, 4.18, 0], this.materials.cabinRoof);
    rightRoof.rotation.z = -0.47;
    this.box(this.cabin, [0.24, 0.2, 7.4], [0, 4.82, 0], this.materials.cabinLog);
    for (const side of [-1, 1]) {
      this.box(this.cabin, [0.18, 0.14, 7.4], [side * 4.05, 2.98, 0], this.materials.cabinRoof);
    }
    this.box(this.cabin, [1.65, 2.5, 0.16], [0, 1.48, -3.21], this.materials.cabinWood);
    this.box(this.cabin, [1.65, 2.35, 0.2], [0, 1.27, -3.34], this.materials.cabinRoof);
    this.box(this.cabin, [2.8, 0.18, 2.2], [0, 0.92, -4.1], this.materials.cabinLog);
    this.box(this.cabin, [0.16, 2.45, 0.16], [-1.3, 1.25, -4.1], this.materials.cabinWood);
    this.box(this.cabin, [0.16, 2.45, 0.16], [1.3, 1.25, -4.1], this.materials.cabinWood);
    for (const wx of [-2.8, 2.8]) {
      this.box(this.cabin, [1.05, 1.05, 0.12], [wx, 2.25, -3.2], this.materials.window);
      this.box(this.cabin, [0.1, 1.25, 0.16], [wx, 2.25, -3.3], this.materials.cabinWood);
      this.box(this.cabin, [1.25, 0.1, 0.16], [wx, 2.25, -3.3], this.materials.cabinWood);
    }
    this.solidSpots.push({ x, z, radius: 6.4 });
    const porchLight = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 10), this.materials.window);
    porchLight.position.set(0, 3.0, -3.5);
    this.cabin.add(porchLight);
  }

  buildCamp() {
    const x = 0;
    const z = -55;
    const campClear = new THREE.Mesh(new THREE.CircleGeometry(17, 26), this.materials.clearing);
    campClear.rotation.x = -Math.PI / 2;
    campClear.position.set(x, 0.009, z);
    this.root.add(campClear);

    const tent = new THREE.Mesh(new THREE.ConeGeometry(3.4, 3.6, 4), this.materials.canvas);
    tent.position.set(-14, 1.8, -58);
    tent.rotation.y = Math.PI / 4;
    this.root.add(tent);
    const tent2 = new THREE.Mesh(new THREE.ConeGeometry(2.8, 3.1, 4), this.materials.canvas);
    tent2.position.set(14, 1.55, -44);
    tent2.rotation.y = Math.PI / 4;
    this.root.add(tent2);

    const fireRing = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 0.32, 20), this.materials.rock);
    fireRing.position.set(0, 0.1, -55);
    this.root.add(fireRing);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.8, 14), this.materials.fire);
    flame.position.set(0, 1.0, -55);
    this.campFlame = flame;
    this.root.add(flame);

    for (let i = 0; i < 4; i++) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 1.35, 18), this.materials.crateEdge);
      const angle = i * Math.PI / 2 + 0.4;
      barrel.position.set(Math.cos(angle) * 11, 0.68, -55 + Math.sin(angle) * 10);
      this.root.add(barrel);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.055, 10, 28), this.materials.crate);
      band.rotation.x = Math.PI / 2;
      band.position.set(barrel.position.x, 0.78, barrel.position.z);
      this.root.add(band);
    }
  }

  buildRocks() {
    const geometry = new THREE.SphereGeometry(1, 18, 12);
    const vertexPositions = geometry.attributes.position;
    for (let i = 0; i < vertexPositions.count; i++) {
      const x = vertexPositions.getX(i);
      const y = vertexPositions.getY(i);
      const z = vertexPositions.getZ(i);
      const roughness = 1
        + Math.sin(x * 7.1 + z * 4.3) * 0.045
        + Math.sin(y * 8.7 - x * 3.9) * 0.028
        + Math.cos(z * 8.3 + y * 3.1) * 0.018;
      vertexPositions.setXYZ(i, x * roughness, y * roughness, z * roughness);
    }
    vertexPositions.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const material = this.materials.rock;
    const positions = [
      [-25, 7, 13, 2.8], [-30, 0, -19, 2.1], [24, 0, 16, 2.5],
      [27, 0, -17, 2.2], [-20, 0, -75, 2.7], [28, 0, 70, 2.4],
      [-35, 0, 71, 3.3], [34, 0, 8, 1.8], [20, 0, -75, 2.5]
    ];
    for (const [x, y, z, size] of positions) {
      const rock = new THREE.Mesh(geometry, material);
      rock.position.set(x, y + size * 0.44, z);
      rock.scale.set(size * 1.25, size * 0.65, size);
      rock.rotation.y = x * 0.07;
      this.root.add(rock);
      this.solidSpots.push({ x, z, radius: size * 0.8 });
    }
  }

  buildCaches() {
    const positions = [[-8, -51], [2, -62], [9, -48]];
    this.caches = positions.map(([x, z], index) => {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      this.root.add(group);
      this.box(group, [1.65, 1.25, 1.35], [0, 0.72, 0], this.materials.crate);
      this.box(group, [1.76, 0.11, 0.11], [0, 0.2, -0.69], this.materials.crateEdge);
      this.box(group, [1.76, 0.11, 0.11], [0, 1.22, -0.69], this.materials.crateEdge);
      this.box(group, [0.11, 1.1, 0.11], [-0.75, 0.72, -0.69], this.materials.crateEdge);
      this.box(group, [0.11, 1.1, 0.11], [0.75, 0.72, -0.69], this.materials.crateEdge);
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), this.materials.supply);
      beacon.position.set(0, 1.62, 0);
      group.add(beacon);
      group.userData.cacheIndex = index;
      return { group, x, z, active: true, phase: index * 1.7 };
    });
  }

  makeRaider(x, z, phase) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.root.add(group);
    const fabric = new THREE.MeshStandardMaterial({ color: phase % 2 ? 0x38483e : 0x4a493b, roughness: 0.94 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x252c29, roughness: 0.9 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x5b4634, roughness: 0.96 });
    const amber = new THREE.MeshBasicMaterial({ color: 0xffbd6b });
    const actor = {
      group, homeX: x, homeZ: z, phase, hits: 0, disabled: false,
      takedownCounted: false, scoutMarker: null,
      fireTimer: 0.7 + phase * 0.19,
      walk: 0, active: true, legs: [], knees: [], arms: [], elbows: [], feet: [],
      body: null, head: null, baseY: 0.9, fabric, dark, leather,
      flinch: 0, down: 0, smooth: null
    };

    const shadow = new THREE.Mesh(this.shadowGeometry, this.materials.shadow);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.035;
    shadow.scale.set(0.95, 0.95, 1);
    shadow.renderOrder = 2;
    group.add(shadow);

    const body = new THREE.Group();
    body.position.y = 0.9;
    group.add(body);
    actor.body = body;

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.68, 18), fabric);
    torso.position.y = 0.34;
    body.add(torso);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.4, 0.12), dark);
    vest.position.set(0, 0.42, -0.29);
    body.add(vest);
    const shoulderPadGeometry = new THREE.SphereGeometry(0.17, 16, 10);
    const pouchGeometry = new THREE.BoxGeometry(0.13, 0.15, 0.09);
    for (const side of [-1, 1]) {
      const shoulderPad = new THREE.Mesh(shoulderPadGeometry, dark);
      shoulderPad.scale.set(1.08, 0.62, 1.05);
      shoulderPad.position.set(side * 0.32, 0.57, -0.015);
      body.add(shoulderPad);
      const pouch = new THREE.Mesh(pouchGeometry, leather);
      pouch.position.set(side * 0.19, 0.16, -0.31);
      body.add(pouch);
    }
    const vestPatch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.025), leather);
    vestPatch.position.set(0.12, 0.49, -0.36);
    body.add(vestPatch);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.12, 20), leather);
    belt.position.y = 0.04;
    body.add(belt);
    const beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.035), dark);
    beltBuckle.position.set(0, 0.04, -0.385);
    body.add(beltBuckle);
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.24), leather);
    backpack.position.set(0, 0.38, 0.29);
    body.add(backpack);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.78, 0);
    body.add(headGroup);
    actor.head = headGroup;
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.29, 20, 14), fabric);
    hood.position.set(0, 0.16, 0.02);
    hood.scale.set(1.03, 1.05, 0.98);
    headGroup.add(hood);
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.19, 0.13), dark);
    mask.position.set(0, 0.04, -0.24);
    headGroup.add(mask);
    for (const eyeX of [-0.105, 0.105]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8), amber);
      eye.position.set(eyeX, 0.185, -0.252);
      headGroup.add(eye);
    }

    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.37, 0.6, 0);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.42, 14), fabric);
      upper.position.y = -0.21;
      arm.add(upper);
      const elbow = new THREE.Group();
      elbow.position.set(0, -0.42, 0);
      arm.add(elbow);
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.34, 14), fabric);
      forearm.position.set(0, -0.17, -0.01);
      elbow.add(forearm);
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), dark);
      glove.position.set(0, -0.39, -0.025);
      elbow.add(glove);
      body.add(arm);
      actor.arms.push(arm);
      actor.elbows.push(elbow);

      const leg = new THREE.Group();
      leg.position.set(side * 0.17, 0.9, 0);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.125, 0.4, 14), leather);
      thigh.position.y = -0.2;
      leg.add(thigh);
      const knee = new THREE.Group();
      knee.position.set(0, -0.4, 0);
      leg.add(knee);
      const kneePad = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 10), dark);
      kneePad.scale.set(1.18, 0.65, 0.42);
      kneePad.position.set(0, -0.04, -0.12);
      knee.add(kneePad);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.105, 0.35, 14), leather);
      shin.position.y = -0.175;
      knee.add(shin);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.16, 0.4), dark);
      boot.position.set(0, -0.43, -0.06);
      knee.add(boot);
      actor.feet.push(boot);
      group.add(leg);
      actor.legs.push(leg);
      actor.knees.push(knee);
    }

    actor.scoutMarker = new THREE.Mesh(this.scoutMarkGeometry, this.materials.scoutMark);
    actor.scoutMarker.position.set(0, 2.35, 0);
    actor.scoutMarker.visible = false;
    actor.scoutMarker.renderOrder = 10;
    group.add(actor.scoutMarker);
    this.enemies.push(actor);
    return actor;
  }

  buildEnemies() {
    this.makeRaider(-12, -43, 1);
    this.makeRaider(11, -43, 2);
    this.makeRaider(-9, -69, 3);
    this.makeRaider(12, -64, 4);
  }

  buildChapterTargets() {
    for (let chapterIndex = 0; chapterIndex < CHAPTERS.length; chapterIndex++) {
      const chapter = CHAPTERS[chapterIndex];
      for (const data of chapter.targets ?? []) {
        const group = new THREE.Group();
        group.position.set(data.x, 0, data.z);
        const ring = new THREE.Mesh(
          this.chapterRingGeometry,
          data.optional ? this.materials.sideMarker : this.materials.chapterMarker
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.045;
        group.add(ring);
        const crystal = new THREE.Mesh(
          this.chapterCrystalGeometry,
          data.optional ? this.materials.sideMarker : this.materials.chapterMarker
        );
        crystal.position.y = 1.08;
        crystal.renderOrder = 10;
        group.add(crystal);
        if (data.prop === 'ledger') this.buildRouteLedger(group);
        group.visible = false;
        this.root.add(group);
        this.missionTargets.push({ ...data, chapterIndex, group, crystal, active: false, phase: this.missionTargets.length * 0.71 });
      }
    }
  }

  buildRouteLedger(parent) {
    const ledger = new THREE.Group();
    ledger.position.set(0, 0.025, 0);
    ledger.rotation.y = -0.28;
    parent.add(ledger);

    this.box(ledger, [0.88, 0.055, 0.64], [0, 0.035, 0], this.materials.ledgerCover);
    this.box(ledger, [0.79, 0.035, 0.54], [0, 0.08, 0], this.materials.ledgerPages);
    this.box(ledger, [0.88, 0.045, 0.64], [0, 0.12, 0], this.materials.ledgerCover);
    this.box(ledger, [0.1, 0.16, 0.66], [-0.39, 0.08, 0], this.materials.ledgerSpine);
    this.box(ledger, [0.055, 0.16, 0.66], [0.24, 0.08, 0], this.materials.ledgerStrap);
    this.box(ledger, [0.13, 0.025, 0.11], [0.24, 0.17, -0.2], this.materials.ledgerClasp);
  }

  setupChapter(index) {
    const chapter = CHAPTERS[index];
    this.currentChapterIndex = index;
    this.selectedChapterIndex = index;
    this.spawn.x = chapter.spawn.x;
    this.spawn.z = chapter.spawn.z;
    this.player.x = chapter.spawn.x;
    this.player.z = chapter.spawn.z;
    this.resetTruck();
    this.yaw = chapter.type === 'rescue' ? Math.PI : 0;
    this.pitch = 0;
    this.playerVelocity.set(0, 0);
    this.walkCycle = 0;
    this.localMoveX = 0;
    this.moveLean = 0;
    this.cameraShake = 0;
    this.cameraInitialized = false;
    this.crouchBlend = 0;
    if (this.playerBody) {
      this.playerBody.position.y = 0.9;
      this.playerBody.rotation.set(0, 0, 0);
    }
    if (this.playerRigParts) this.playerRigParts.smooth = null;
    if (this.playerHead) this.playerHead.rotation.set(0, 0, 0);
    for (const foot of this.playerFeet) foot.rotation.set(0, 0, 0);
    this.playerFlinch = 0;
    this.keys.clear();
    this.touchAttacking = false;
    this.reticleFlash = 0;
    this.health = 100;
    this.cacheCount = 0;
    this.takedownCount = 0;
    this.fireCooldown = 0;
    this.attackTime = 0;
    this.chapterTimer = 0;
    this.suspicion = 0;
    this.stealthAlarmed = false;
    this.investigationCount = 0;
    this.rescueStep = 0;
    this.finaleStage = 0;
    this.finaleChoice = null;
    this.finaleResolution = null;
    this.finaleBystandersSafe = false;
    this.finaleDecisionOpen = false;
    this.finaleDecisionKind = null;
    this.finaleDecisionTimer = 0;
    this.finalBoss = null;
    this.sideGoalComplete = false;
    this.ledgerRecovered = false;
    this.relayActivated = false;
    this.crouching = false;
    this.touchCrouching = false;
    this.nearCache = null;
    this.nearInteraction = null;
    this.interactionRefreshTimer = 0;
    this.crewOpen = false;
    this.scoutTimer = 0;
    this.healTimer = 0;
    this.crewFeedbackTimer = 0;
    this.crewUIRefreshTimer = 0;
    for (const contact of this.crewContacts) contact.cooldown = 0;
    for (const bolt of this.enemyBolts) this.root.remove(bolt.mesh);
    this.enemyBolts.length = 0;
    for (const effect of this.effects) this.root.remove(effect.mesh);
    this.effects.length = 0;

    for (const cache of this.caches) {
      cache.active = chapter.type === 'recovery';
      cache.group.visible = cache.active;
    }
    this.activeEnemyCount = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      const active = chapter.type === 'recovery'
        || (chapter.type === 'stealth' && i < 3)
        || (chapter.type === 'pursuit' && i === 0)
        || chapter.type === 'finale';
      enemy.group.position.set(enemy.homeX, 0, enemy.homeZ);
      enemy.group.rotation.set(0, 0, 0);
      enemy.group.scale.set(1, 1, 1);
      enemy.hits = 0;
      enemy.disabled = false;
      enemy.takedownCounted = false;
      enemy.flinch = 0;
      enemy.down = 0;
      enemy.smooth = null;
      enemy.fireTimer = 0.8 + enemy.phase * 0.18;
      enemy.walk = 0;
      enemy.body.position.y = enemy.baseY;
      enemy.body.rotation.set(0, 0, 0);
      for (const limb of enemy.legs) limb.rotation.set(0, 0, 0);
      for (const knee of enemy.knees) knee.rotation.set(0, 0, 0);
      for (const limb of enemy.arms) limb.rotation.set(0, 0, 0);
      for (const elbow of enemy.elbows) elbow.rotation.set(0, 0, 0);
      if (enemy.head) enemy.head.rotation.set(0, 0, 0);
      for (const foot of enemy.feet) foot.rotation.set(0, 0, 0);
      enemy.active = active;
      if (active) this.activeEnemyCount++;
      enemy.group.visible = active;
      enemy.scoutMarker.visible = false;
      enemy.scoutMarker.scale.setScalar(1);
    }
    this.runner = null;
    if (chapter.type === 'pursuit') {
      this.runner = this.enemies[0];
      this.runner.group.position.set(chapter.runner.x, 0, chapter.runner.z);
      this.runner.group.rotation.y = 0;
      this.runner.runSpeed = chapter.runner.speed;
      this.runner.scoutMarker.visible = true;
    }
    if (chapter.type === 'finale') {
      this.finalBoss = this.enemies[0];
      this.finalBoss.scoutMarker.scale.setScalar(1.7);
    }

    this.chapterTargets = this.missionTargets.filter((target) => target.chapterIndex === index);
    this.requiredChapterTargets = this.chapterTargets.filter((target) => !target.optional);
    for (const target of this.missionTargets) {
      target.active = target.chapterIndex === index;
      target.group.visible = target.active;
      target.crystal.position.y = 1.08;
    }
    this.tmpMove.set(0, 0, 0);
    if (this.crewFeedbackText) this.crewFeedbackText.textContent = '';
    if (this.healRing) {
      this.healRing.visible = false;
      this.healRing.scale.setScalar(1);
    }
    if (this.healthText) this.healthText.classList.remove('nb-damaged');
    if (this.reticle) this.reticle.classList.remove('nb-tagged');
    if (this.useButton) this.useButton.style.display = 'none';
    if (this.alertText) this.alertText.classList.remove('nb-alerted');
    if (this.crewContacts[0].button) this.updateCrewPanel();
  }

  buildHUD() {
    this.objectiveText = addText('', { left: '18px', top: '18px' });
    this.objectiveText.classList.add('nb-objective');
    this.headingText = addText('', { left: '50%', right: 'auto', top: '18px', transform: 'translateX(-50%)' });
    this.headingText.classList.add('nb-heading');
    this.healthText = addText('', { left: '18px', bottom: '24px' });
    this.healthText.classList.add('nb-health');
    this.alertText = addText('', { right: '18px', bottom: '24px' });
    this.alertText.classList.add('nb-alert');
    this.alertText.style.display = 'none';
    this.interactionHint = addText('', {});
    this.interactionHint.classList.add('nb-interaction-hint');
    this.interactionHint.style.display = 'none';
    this.reticle = addText('', {});
    this.reticle.classList.add('nb-reticle');

    this.menuPanel = addText('', {});
    this.menuPanel.classList.add('nb-menu');
    this.menuTitle = addText('NORTHBOUND\nFIELD RECOVERY', { position: 'relative' });
    this.menuTitle.classList.add('nb-menu-title');
    this.menuCopy = addText('', { position: 'relative' });
    this.menuCopy.classList.add('nb-menu-copy');
    this.chapterNav = document.createElement('div');
    this.chapterNav.className = 'nb-chapter-nav';
    this.previousChapterButton = addButton({
      icon: 'chevron-left', label: 'Select previous unlocked chapter',
      style: { position: 'relative' },
      onPress: () => this.selectChapter(-1)
    });
    this.chapterIndexText = addText('', { position: 'relative' });
    this.chapterIndexText.classList.add('nb-chapter-index');
    this.nextChapterButton = addButton({
      icon: 'chevron-right', label: 'Select next unlocked chapter',
      style: { position: 'relative' },
      onPress: () => this.selectChapter(1)
    });
    this.chapterNav.append(this.previousChapterButton, this.chapterIndexText, this.nextChapterButton);
    this.stealthBadge = document.createElement('div');
    this.stealthBadge.className = 'nb-stealth-badge';
    this.stealthBadge.setAttribute('role', 'status');
    this.stealthBadge.style.display = 'none';
    const stealthBadgeIcon = document.createElement('span');
    stealthBadgeIcon.className = 'nb-stealth-badge-icon';
    this.stealthBadgeText = document.createElement('span');
    this.stealthBadgeText.className = 'nb-stealth-badge-text';
    this.stealthBadge.append(stealthBadgeIcon, this.stealthBadgeText);
    this.stealthBadgeIcon = stealthBadgeIcon;
    this.startButton = addButton({
      icon: 'play', label: 'Start or continue mission',
      style: { position: 'relative', width: '58px', height: '58px' },
      onPress: () => this.advanceFromMenu()
    });
    this.startButton.classList.add('nb-action-button');
    this.journalButton = addButton({
      icon: 'book-open', label: 'Open field journal',
      style: { position: 'relative', width: '46px', height: '46px' },
      onPress: () => this.openJournal()
    });
    this.journalButton.classList.add('nb-journal-button');
    this.menuActions = document.createElement('div');
    this.menuActions.className = 'nb-menu-actions';
    this.menuActions.append(this.journalButton, this.startButton);
    this.downloadRow = document.createElement('div');
    this.downloadRow.className = 'nb-downloads';
    for (const item of DOWNLOAD_LINKS) {
      const link = document.createElement('a');
      link.className = 'nb-download';
      link.href = `${DOWNLOAD_BASE}${item.file}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', item.label);
      const icon = document.createElement('span');
      icon.className = 'nb-download-icon';
      icon.style.backgroundImage = `var(--icon-${item.icon})`;
      const text = document.createElement('span');
      text.className = 'nb-download-text';
      text.textContent = item.text;
      link.append(icon, text);
      this.downloadRow.append(link);
    }
    this.menuPanel.append(this.menuTitle, this.menuCopy, this.chapterNav, this.stealthBadge, this.menuActions, this.downloadRow);
    this.onMenuPointerDown = (event) => {
      if (!event.target.closest('button, a')) this.advanceFromMenu();
    };
    this.menuPanel.addEventListener('pointerdown', this.onMenuPointerDown);

    this.journalPanel = addText('', {});
    this.journalPanel.classList.add('nb-journal');
    this.journalPanel.style.display = 'none';
    const journalHead = document.createElement('div');
    journalHead.className = 'nb-journal-head';
    const journalTitle = document.createElement('div');
    journalTitle.className = 'nb-journal-title';
    journalTitle.textContent = 'FIELD JOURNAL';
    this.journalCloseButton = addButton({
      icon: 'x', label: 'Close field journal',
      style: { position: 'relative' },
      onPress: () => this.closeJournal()
    });
    journalHead.append(journalTitle, this.journalCloseButton);
    const journalBody = document.createElement('div');
    journalBody.className = 'nb-journal-body';
    this.journalList = document.createElement('div');
    this.journalList.className = 'nb-journal-list';
    this.journalDetail = document.createElement('div');
    this.journalDetail.className = 'nb-journal-detail';
    journalBody.append(this.journalList, this.journalDetail);
    this.journalPanel.append(journalHead, journalBody);

    this.pauseButton = addButton({
      icon: 'pause', label: 'Pause game',
      style: { position: 'absolute', top: '18px', right: '18px' },
      onPress: () => this.togglePause()
    });
    this.pauseButton.classList.add('nb-action-button', 'nb-pause-button');

    this.phoneButton = addButton({
      icon: 'phone', label: 'Open crew phone',
      style: { position: 'absolute', top: '18px', right: '76px' },
      onPress: () => this.toggleCrewPhone()
    });
    this.phoneButton.classList.add('nb-action-button', 'nb-phone-button');
    this.buildCrewPhone();

    this.crouchButton = addButton({
      icon: 'eye-off', label: 'Hold crouch to stay low',
      style: { position: 'absolute', right: '34px', bottom: '190px', display: 'none' },
      onPress: () => { this.touchCrouching = true; this.crouching = true; },
      onRelease: () => { this.touchCrouching = false; this.crouching = this.keys.has('KeyC'); }
    });
    this.crouchButton.classList.add('nb-action-button', 'nb-crouch-button');

    this.fireButton = addButton({
      icon: 'hand', label: 'Non-graphic takedown',
      style: { position: 'absolute', right: '28px', bottom: '28px', display: this.isTouch ? 'grid' : 'none' },
      onPress: () => { this.touchAttacking = true; this.performTakedown(); },
      onRelease: () => { this.touchAttacking = false; }
    });
    this.fireButton.classList.add('nb-action-button', 'nb-fire-button');

    this.useButton = addButton({
      icon: 'box', label: 'Interact with nearby objective',
      style: { position: 'absolute', right: '37px', bottom: '112px', display: 'none' },
      onPress: () => this.interact()
    });
    this.useButton.classList.add('nb-action-button', 'nb-use-button');

    this.driveButtons = [];
    const addDriveButton = (icon, label, style, action) => {
      const button = addButton({
        icon,
        label,
        style: { position: 'absolute', display: 'none', ...style },
        onPress: () => { this.touchDrive[action] = true; },
        onRelease: () => { this.touchDrive[action] = false; }
      });
      button.classList.add('nb-action-button', 'nb-drive-button');
      this.driveButtons.push(button);
      return button;
    };
    if (this.isTouch) {
      addDriveButton('arrow-left', 'Steer field truck left', { left: '20px', bottom: '25px' }, 'left');
      addDriveButton('arrow-right', 'Steer field truck right', { left: '91px', bottom: '25px' }, 'right');
      addDriveButton('arrow-up', 'Accelerate field truck', { right: '20px', bottom: '103px' }, 'forward');
      addDriveButton('arrow-down', 'Brake or reverse field truck', { right: '20px', bottom: '25px' }, 'reverse');
    }
    this.exitTruckButton = addButton({
      icon: 'door-open',
      label: 'Exit field truck',
      style: { position: 'absolute', right: '20px', bottom: '181px', display: 'none' },
      onPress: () => this.exitTruck()
    });
    this.exitTruckButton.classList.add('nb-action-button', 'nb-exit-truck-button');

    this.finalDecisionPanel = addText('', {});
    this.finalDecisionPanel.classList.add('nb-finale-choice');
    this.finalDecisionPanel.style.display = 'none';
    this.finalDecisionTitle = addText('', { position: 'relative' });
    this.finalDecisionTitle.classList.add('nb-finale-title');
    this.finalDecisionCopy = addText(
      '1 · KEEP FAMILIES IN THE REINFORCED SHELTER — all remain safe; guards stay.\n2 · SEND AN EMPTY RANGER DECOY — the shelter stays sealed; two patrols divert.',
      { position: 'relative' }
    );
    this.finalDecisionCopy.classList.add('nb-finale-copy');
    const finalDecisionButtons = document.createElement('div');
    finalDecisionButtons.className = 'nb-finale-options';
    this.shelterChoiceButton = addButton({
      icon: 'house',
      label: 'Choice 1: Keep families in the county shelter',
      style: { position: 'relative', width: '58px', height: '58px' },
      onPress: () => this.chooseFinaleOption(
        this.finalDecisionKind === 'evacuation' ? 'shelter' : 'surrender'
      )
    });
    this.decoyChoiceButton = addButton({
      icon: 'radio',
      label: 'Choice 2: Send an empty ranger radio decoy',
      style: { position: 'relative', width: '58px', height: '58px' },
      onPress: () => this.chooseFinaleOption(
        this.finalDecisionKind === 'evacuation' ? 'decoy' : 'negotiator'
      )
    });
    this.shelterChoiceButton.classList.add('nb-action-button', 'nb-finale-choice-button');
    this.decoyChoiceButton.classList.add('nb-action-button', 'nb-finale-choice-button');
    finalDecisionButtons.append(this.shelterChoiceButton, this.decoyChoiceButton);
    this.finalDecisionPanel.append(this.finalDecisionTitle, this.finalDecisionCopy, finalDecisionButtons);

    this.joystick = null;
    if (this.isTouch) this.createJoystick();
    this.updateMenuCopy();
    this.updateHUDVisibility();
  }

  buildCrewPhone() {
    this.crewFeedbackText = addText('', { left: '50%', top: '82px' });
    this.crewFeedbackText.classList.add('nb-crew-feedback');

    this.crewPanel = addText('', {});
    this.crewPanel.classList.add('nb-crew-panel');
    this.crewPanel.style.display = 'none';
    const header = document.createElement('div');
    header.className = 'nb-crew-header';
    const title = addText('CREW PHONE', { position: 'relative' });
    title.classList.add('nb-crew-title');
    const close = addButton({
      icon: 'x', label: 'Close crew phone',
      style: { position: 'relative', width: '38px', height: '38px' },
      onPress: () => this.toggleCrewPhone(false)
    });
    close.classList.add('nb-action-button', 'nb-crew-close');
    header.append(title, close);
    this.crewPanel.appendChild(header);

    for (const contact of this.crewContacts) {
      const row = document.createElement('div');
      row.className = 'nb-crew-row';
      const details = document.createElement('div');
      details.className = 'nb-crew-details';
      contact.copy = addText(`${contact.name} · ${contact.role}\n${contact.action}\nKEY ${contact.shortcut}`, { position: 'relative' });
      contact.copy.classList.add('nb-crew-copy');
      contact.status = addText('', { position: 'relative' });
      contact.status.classList.add('nb-crew-status');
      details.append(contact.copy, contact.status);
      contact.button = addButton({
        icon: contact.icon,
        label: `Call ${contact.name}: ${contact.action}`,
        style: { position: 'relative', width: '48px', height: '48px' },
        onPress: () => this.callCrew(contact.id)
      });
      contact.button.classList.add('nb-action-button', 'nb-crew-call');
      row.append(details, contact.button);
      this.crewPanel.appendChild(row);
    }
    this.updateCrewPanel();
  }

  createJoystick() {
    const hud = document.getElementById('hud');
    const base = document.createElement('div');
    base.className = 'nb-joystick';
    base.setAttribute('aria-label', 'Movement joystick');
    const knob = document.createElement('div');
    knob.className = 'nb-joystick-knob';
    base.appendChild(knob);
    hud.appendChild(base);
    this.joystick = { base, knob, pointerId: null, maxDistance: 48 };
    base.addEventListener('pointerdown', (event) => {
      if (this.mode !== 'playing') return;
      event.preventDefault();
      this.joystick.pointerId = event.pointerId;
      base.setPointerCapture(event.pointerId);
      this.moveJoystick(event);
    });
    base.addEventListener('pointermove', (event) => this.moveJoystick(event));
    for (const type of ['pointerup', 'pointercancel']) {
      base.addEventListener(type, (event) => {
        if (event.pointerId !== this.joystick.pointerId) return;
        this.joystick.pointerId = null;
        this.joystickX = 0;
        this.joystickY = 0;
        knob.style.transform = 'translate(0px, 0px)';
      });
    }
  }

  moveJoystick(event) {
    if (!this.joystick || event.pointerId !== this.joystick.pointerId) return;
    const rect = this.joystick.base.getBoundingClientRect();
    let dx = event.clientX - (rect.left + rect.width / 2);
    let dy = event.clientY - (rect.top + rect.height / 2);
    const distance = Math.hypot(dx, dy);
    if (distance > this.joystick.maxDistance) {
      dx = (dx / distance) * this.joystick.maxDistance;
      dy = (dy / distance) * this.joystick.maxDistance;
    }
    this.joystick.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.joystickX = dx / this.joystick.maxDistance;
    this.joystickY = -dy / this.joystick.maxDistance;
  }

  bindInput() {
    this.canvas = this.game.renderer.domElement;
    this.onKeyDown = (event) => {
      if (!GAME_KEYS.has(event.code)) return;
      event.preventDefault();
      if (this.journalOpen) {
        if (event.code === 'Escape') {
          if (!event.repeat) this.closeJournal();
        } else if (!event.repeat && (event.code === 'ArrowUp' || event.code === 'ArrowLeft')) {
          this.selectJournalEntry(-1);
        } else if (!event.repeat && (event.code === 'ArrowDown' || event.code === 'ArrowRight')) {
          this.selectJournalEntry(1);
        }
        return;
      }
      if (this.finalDecisionOpen && event.code !== 'Escape' && event.code !== 'KeyP'
        && event.code !== 'Digit1' && event.code !== 'Digit2') return;
      if (event.code === 'ArrowLeft' && !event.repeat && this.mode !== 'playing' && this.mode !== 'paused') {
        this.selectChapter(-1);
        return;
      }
      if (event.code === 'ArrowRight' && !event.repeat && this.mode !== 'playing' && this.mode !== 'paused') {
        this.selectChapter(1);
        return;
      }
      if (event.code === 'Enter' && !event.repeat && this.mode !== 'playing') {
        this.advanceFromMenu();
        return;
      }
      if (event.code === 'Space' && this.mode !== 'playing' && !event.repeat) {
        this.advanceFromMenu();
        return;
      }
      if (event.code === 'Escape' || event.code === 'KeyP') {
        if (!event.repeat) this.togglePause();
        return;
      }
      if (event.code === 'KeyR' && (this.mode === 'won' || this.mode === 'lost')) {
        this.startChapter(this.currentChapterIndex);
        return;
      }
      if (event.code === 'KeyE' && !event.repeat && this.mode === 'playing') {
        if (this.isDrivingTruck) this.exitTruck();
        else this.interact();
        return;
      }
      if (event.code === 'KeyQ' && !event.repeat && this.mode === 'playing') {
        this.toggleCrewPhone();
        return;
      }
      if (event.code === 'Digit1' || event.code === 'Digit2') {
        if (!event.repeat && this.mode === 'playing' && this.finalDecisionOpen) {
          const first = event.code === 'Digit1';
          const choice = this.finalDecisionKind === 'evacuation'
            ? first ? 'shelter' : 'decoy'
            : first ? 'surrender' : 'negotiator';
          this.chooseFinaleOption(choice);
        } else if (!event.repeat && this.mode === 'playing' && this.crewOpen) {
          this.callCrew(this.crewContacts[event.code === 'Digit1' ? 0 : 1].id);
        }
        return;
      }
      this.keys.add(event.code);
      if (event.code === 'KeyC' && this.mode === 'playing') this.crouching = true;
      if (event.code === 'Space' && !event.repeat && this.mode === 'playing') this.performTakedown();
    };
    this.onKeyUp = (event) => {
      this.keys.delete(event.code);
      if (event.code === 'KeyC') this.crouching = this.touchCrouching;
    };
    this.onBlur = () => {
      this.keys.clear();
      this.touchCrouching = false;
      this.crouching = false;
      this.touchAttacking = false;
      this.joystickX = 0;
      this.joystickY = 0;
      this.touchDrive = { left: false, right: false, forward: false, reverse: false };
      if (this.joystick) {
        this.joystick.pointerId = null;
        this.joystick.knob.style.transform = 'translate(0px, 0px)';
      }
      this.lookPointerId = null;
    };
    this.onPointerDown = (event) => {
      if (this.journalOpen) {
        this.closeJournal();
        return;
      }
      if (this.mode !== 'playing') {
        this.advanceFromMenu();
        if (!this.isTouch) this.canvas.requestPointerLock?.();
        return;
      }
      if (event.pointerType === 'mouse') {
        this.lookPointerId = event.pointerId;
        this.lastLookX = event.clientX;
        this.lastLookY = event.clientY;
        this.canvas.requestPointerLock?.();
        this.performTakedown();
      } else {
        this.lookPointerId = event.pointerId;
        this.lastLookX = event.clientX;
        this.lastLookY = event.clientY;
      }
    };
    this.onPointerMove = (event) => {
      if (this.mode !== 'playing') return;
      if (document.pointerLockElement === this.canvas) {
        this.applyLook(event.movementX || 0, event.movementY || 0, 1);
      } else if (event.pointerId === this.lookPointerId) {
        const dx = event.clientX - this.lastLookX;
        const dy = event.clientY - this.lastLookY;
        this.lastLookX = event.clientX;
        this.lastLookY = event.clientY;
        this.applyLook(dx, dy, event.pointerType === 'touch' ? 0.7 : 1);
      }
    };
    this.onPointerUp = (event) => {
      if (event.pointerId === this.lookPointerId) this.lookPointerId = null;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
  }

  applyLook(dx, dy, sensitivity) {
    this.yaw -= dx * 0.0026 * sensitivity;
    this.pitch = clamp(this.pitch - dy * 0.0023 * sensitivity, -0.18, 0.48);
  }

  updateMenuCopy() {
    const selected = CHAPTERS[this.selectedChapterIndex];
    const current = CHAPTERS[this.currentChapterIndex];
    const controls = this.isTouch
      ? 'Touch: left pad moves · drag to look · action button interacts or enters truck · hand takedowns · phone for crew · hold crouch in stealth chapters.'
      : 'Computer: WASD/arrows move · mouse looks · E interacts or enters/exits truck · Space/click takedowns · C holds crouch · Q crew phone · ←/→ choose chapters.';
    this.startButton.style.backgroundImage = 'var(--icon-play)';

    if (this.mode === 'start') {
      this.menuTitle.textContent = selected.title;
      this.menuCopy.textContent = `${selected.intro}\n\n${controls}`;
      this.startButton.setAttribute('aria-label', `Start ${selected.title}`);
    } else if (this.mode === 'paused') {
      this.menuTitle.textContent = 'PAUSED';
      this.menuCopy.textContent = 'The North Valley will wait. Resume when ready.';
      this.startButton.setAttribute('aria-label', 'Resume mission');
    } else if (this.mode === 'won') {
      const stealthTier = isStealthChapter(current) ? this.stealthRecordFor(this.currentChapterIndex) : '';
      const stealthResult = stealthTier
        ? `\n\nSTEALTH CLEARANCE · ${stealthTier === 'unseen' ? 'UNSEEN — STEALTH BADGE EARNED' : 'ALARM RAISED — BADGE NOT EARNED'}`
        : '';
      const sideResult = current.type !== 'finale' && current.sideGoal
        ? this.sideGoalComplete
          ? `Optional goal complete: ${current.sideGoal}`
          : `Optional goal skipped: ${current.sideGoal}`
        : '';
      const ledgerResult = current.type === 'finale'
        ? `\n\nOPTIONAL EVIDENCE · PINEGLASS ROUTE LEDGER ${this.ledgerRecovered ? 'RECOVERED' : 'NOT RECOVERED'}`
        : '';
      const finaleChoices = current.type === 'finale'
        ? `\n\nFIELD DECISIONS\nEVACUATION · ${this.finaleChoice === 'decoy'
          ? 'An empty ranger decoy drew two patrols away from camp.'
          : 'Families stayed inside the reinforced shelter; patrols held position.'}\nAPPREHENSION · ${this.finaleResolution === 'negotiator'
          ? 'An off-site ranger negotiator completed a calm handoff.'
          : 'Calder Wren accepted a safe surrender.'}`
        : '';
      const epilogue = current.type === 'finale'
        ? `${finaleChoices}\n\nEPILOGUE · The North Valley aid route opens again. The crew returns to quiet work, with every family safe at home.\n\nCREDITS\nNORTHBOUND · A FICTIONAL FIELD STORY\nStory · Design · North Valley field team`
        : '';
      const nextBrief = this.selectedChapterIndex === this.currentChapterIndex
        ? 'Choose an unlocked chapter to replay.'
        : this.selectedChapterIndex === this.currentChapterIndex + 1
          ? `NEXT · ${selected.title}\n${selected.intro}`
          : `REPLAY SELECTION · ${selected.title}\n${selected.intro}`;
      this.menuTitle.textContent = current.type === 'finale'
        ? 'THE VALLEY IS SAFE'
        : `CHAPTER ${String(this.currentChapterIndex + 1).padStart(2, '0')} COMPLETE`;
      this.menuCopy.textContent = `${current.outro}${sideResult ? `\n\n${sideResult}` : ''}${stealthResult}${ledgerResult}${epilogue}\n\n${nextBrief}\n\n${controls}`;
      this.startButton.setAttribute('aria-label', `Start ${selected.title}`);
    } else if (this.mode === 'lost') {
      const replayBrief = this.selectedChapterIndex === this.currentChapterIndex
        ? `RETRY · ${selected.title}`
        : `SELECTED REPLAY · ${selected.title}\n${selected.intro}`;
      this.menuTitle.textContent = 'MISSION INTERRUPTED';
      this.menuCopy.textContent = `${current.failure}\n\n${replayBrief}\n\n${controls}`;
      this.startButton.setAttribute('aria-label', `Retry ${selected.title}`);
    }

    if (this.chapterNav) {
      this.chapterNav.style.display = this.mode === 'paused' ? 'none' : 'flex';
      this.chapterIndexText.textContent = `${String(this.selectedChapterIndex + 1).padStart(2, '0')} / ${String(CHAPTERS.length).padStart(2, '0')}`;
      this.previousChapterButton.disabled = this.selectedChapterIndex <= 0;
      this.nextChapterButton.disabled = this.selectedChapterIndex >= this.maxUnlockedChapter;
    }
    if (this.stealthBadge) {
      const record = this.mode === 'paused' ? '' : this.stealthRecordFor(this.selectedChapterIndex);
      this.stealthBadge.style.display = record ? 'flex' : 'none';
      this.stealthBadge.classList.toggle('is-earned', record === 'unseen');
      this.stealthBadge.classList.toggle('is-alarmed', record === 'clear');
      this.stealthBadgeIcon.style.backgroundImage = record === 'unseen'
        ? 'var(--icon-shield-check)'
        : 'var(--icon-shield-alert)';
      this.stealthBadgeText.textContent = record === 'unseen'
        ? 'STEALTH CLEAR · UNSEEN'
        : 'CLEARED · ALARM RAISED';
      this.stealthBadge.setAttribute('aria-label', record === 'unseen'
        ? 'Stealth clear badge earned for this chapter'
        : 'Chapter cleared with the alarm raised');
    }
  }

  stealthRecordFor(chapterIndex) {
    const chapter = CHAPTERS[chapterIndex];
    if (!chapter || !isStealthChapter(chapter)) return '';
    return this.stealthRecords[String(chapterIndex)] ?? '';
  }

  recordStealthResult(chapterIndex, tier) {
    const key = String(chapterIndex);
    const previous = this.stealthRecords[key] ?? '';
    if ((STEALTH_RESULT_RANK[previous] ?? 0) >= (STEALTH_RESULT_RANK[tier] ?? 0)) return;
    this.stealthRecords[key] = tier;
    try {
      localStorage.setItem(STEALTH_STORAGE_KEY, JSON.stringify(this.stealthRecords));
    } catch {}
  }

  saveJournalRecords() {
    try {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(this.journalRecords));
    } catch {}
  }

  recordJournalEvidence(id) {
    if (!JOURNAL_EVIDENCE_IDS.has(id) || this.journalRecords.evidence[id]) return;
    this.journalRecords.evidence[id] = true;
    this.saveJournalRecords();
    if (this.journalOpen) this.renderJournal();
  }

  recordJournalDecision(kind, value) {
    if (!JOURNAL_DECISION_OPTIONS[kind]?.has(value)) return;
    if (this.journalRecords.decisions[kind] === value) return;
    this.journalRecords.decisions[kind] = value;
    this.saveJournalRecords();
    if (this.journalOpen) this.renderJournal();
  }

  openJournal() {
    if (this.mode === 'playing' || this.journalOpen) return;
    this.journalOpen = true;
    this.journalSelectedIndex = clamp(this.selectedChapterIndex, 0, this.maxUnlockedChapter);
    this.menuPanel.style.display = 'none';
    this.journalPanel.style.display = 'flex';
    this.renderJournal();
  }

  closeJournal() {
    if (!this.journalOpen) return;
    this.journalOpen = false;
    this.journalPanel.style.display = 'none';
    this.updateHUDVisibility();
    this.updateMenuCopy();
  }

  selectJournalEntry(direction) {
    if (!this.journalOpen) return;
    this.journalSelectedIndex = clamp(this.journalSelectedIndex + direction, 0, this.maxUnlockedChapter);
    this.renderJournal();
  }

  hasJournalFindings(index) {
    const chapter = CHAPTERS[index];
    if (!chapter) return false;
    if ((chapter.targets ?? []).some((target) => target.optional && this.journalRecords.evidence[target.id])) return true;
    if (chapter.type === 'finale') {
      return Object.keys(JOURNAL_DECISION_OPTIONS).some((kind) => this.journalRecords.decisions[kind]);
    }
    return false;
  }

  journalSection(title, items, emptyText) {
    const block = document.createElement('div');
    block.className = 'nb-journal-block';
    const label = document.createElement('div');
    label.className = 'nb-journal-section';
    label.textContent = title;
    block.append(label);
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nb-journal-empty';
      empty.textContent = emptyText;
      block.append(empty);
      return block;
    }
    const stamps = document.createElement('div');
    stamps.className = 'nb-journal-stamps';
    for (const item of items) {
      const stamp = document.createElement('span');
      stamp.className = 'nb-journal-stamp';
      stamp.textContent = item;
      stamps.append(stamp);
    }
    block.append(stamps);
    return block;
  }

  renderJournal() {
    if (!this.journalPanel) return;
    const unlocked = Math.max(0, this.maxUnlockedChapter);
    this.journalSelectedIndex = clamp(this.journalSelectedIndex, 0, unlocked);
    this.journalList.replaceChildren();
    for (let index = 0; index <= unlocked; index++) {
      const chapter = CHAPTERS[index];
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.className = 'nb-journal-entry';
      if (index === this.journalSelectedIndex) entry.classList.add('is-selected');
      if (this.hasJournalFindings(index)) entry.classList.add('has-finds');
      entry.setAttribute('aria-pressed', index === this.journalSelectedIndex ? 'true' : 'false');
      const number = document.createElement('span');
      number.className = 'nb-journal-entry-num';
      number.textContent = String(index + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.className = 'nb-journal-entry-name';
      name.textContent = chapter.title.split('·').pop().trim();
      entry.append(number, name);
      entry.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.journalSelectedIndex = index;
        this.renderJournal();
      });
      this.journalList.append(entry);
    }

    const chapter = CHAPTERS[this.journalSelectedIndex];
    this.journalDetail.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'nb-journal-chapter';
    heading.textContent = chapter.title;
    const brief = document.createElement('p');
    brief.className = 'nb-journal-brief';
    brief.textContent = chapter.intro;
    this.journalDetail.append(heading, brief);

    const evidence = (chapter.targets ?? [])
      .filter((target) => target.optional && this.journalRecords.evidence[target.id])
      .map((target) => target.label);
    this.journalDetail.append(this.journalSection(
      'OPTIONAL EVIDENCE',
      evidence,
      'NO OPTIONAL EVIDENCE RECORDED'
    ));
    if (chapter.type === 'finale') {
      const decisions = [];
      for (const kind of Object.keys(JOURNAL_DECISION_OPTIONS)) {
        const value = this.journalRecords.decisions[kind];
        const label = value ? JOURNAL_DECISION_LABELS[`${kind}:${value}`] : '';
        if (label) decisions.push(label);
      }
      this.journalDetail.append(this.journalSection(
        'FIELD DECISIONS',
        decisions,
        'NO FIELD DECISIONS RECORDED'
      ));
    }
  }

  selectChapter(direction) {
    if (this.mode === 'playing' || this.mode === 'paused') return;
    this.selectedChapterIndex = clamp(this.selectedChapterIndex + direction, 0, this.maxUnlockedChapter);
    this.updateMenuCopy();
  }

  startChapter(index = this.selectedChapterIndex) {
    const selected = clamp(index, 0, this.maxUnlockedChapter);
    this.setupChapter(selected);
    this.mode = 'playing';
    this.keys.clear();
    this.touchAttacking = false;
    this.updateMenuCopy();
    this.updateHUDVisibility();
    this.refreshHUD();
    this.updateCamera(0);
    this.canvas?.focus?.();
  }

  updateHUDVisibility() {
    const playing = this.mode === 'playing';
    const driving = playing && this.isDrivingTruck;
    const choosingFinale = playing && this.finaleDecisionOpen;
    const chapter = CHAPTERS[this.currentChapterIndex];
    const stealth = playing && (chapter.type === 'stealth' || chapter.type === 'finale');
    this.menuPanel.style.display = playing || this.journalOpen ? 'none' : 'flex';
    this.pauseButton.style.display = playing ? 'grid' : 'none';
    this.phoneButton.style.display = playing && !choosingFinale ? 'grid' : 'none';
    this.fireButton.style.display = playing && !choosingFinale && !this.isDrivingTruck && this.isTouch && (chapter.type === 'recovery' || chapter.type === 'pursuit') ? 'grid' : 'none';
    this.crouchButton.style.display = stealth && this.isTouch && !this.isDrivingTruck && !choosingFinale ? 'grid' : 'none';
    this.alertText.style.display = stealth ? 'block' : 'none';
    this.interactionHint.style.display = 'none';
    this.finalDecisionPanel.style.display = choosingFinale ? 'flex' : 'none';
    if (choosingFinale) this.useButton.style.display = 'none';
    this.exitTruckButton.style.display = driving ? 'grid' : 'none';
    for (const button of this.driveButtons) button.style.display = driving && this.isTouch ? 'grid' : 'none';
    if (this.joystick) this.joystick.base.style.display = playing && !this.isDrivingTruck && !choosingFinale ? 'block' : 'none';
    if (!playing) {
      this.useButton.style.display = 'none';
      this.crewOpen = false;
      this.crewPanel.style.display = 'none';
      this.crouching = false;
      this.touchCrouching = false;
      this.touchDrive = { left: false, right: false, forward: false, reverse: false };
    }
  }

  toggleCrewPhone(open) {
    if (this.mode !== 'playing') return;
    this.crewOpen = typeof open === 'boolean' ? open : !this.crewOpen;
    this.crewPanel.style.display = this.crewOpen ? 'flex' : 'none';
    if (this.crewOpen) this.updateCrewPanel();
  }

  updateCrewPanel() {
    if (!this.crewContacts) return;
    const hasActiveRaider = this.enemies.some((enemy) => enemy.active && !enemy.disabled);
    for (const contact of this.crewContacts) {
      const seconds = Math.ceil(contact.cooldown);
      const fullVitals = contact.id === 'medic' && this.health >= 100;
      const noTargets = contact.id === 'scout' && !hasActiveRaider;
      contact.button.disabled = seconds > 0 || fullVitals || noTargets;
      if (seconds > 0) contact.status.textContent = `COOLDOWN · ${seconds}s`;
      else if (fullVitals) contact.status.textContent = 'VITALS FULL';
      else if (noTargets) contact.status.textContent = 'NO ACTIVE RAIDERS';
      else contact.status.textContent = 'READY';
    }
  }

  callCrew(contactId) {
    if (this.mode !== 'playing') return;
    const contact = this.crewContacts.find((entry) => entry.id === contactId);
    if (!contact || contact.cooldown > 0) return;

    if (contactId === 'medic') {
      if (this.health >= 100) return;
      const restored = Math.min(35, 100 - this.health);
      this.health += restored;
      contact.cooldown = contact.cooldownLength;
      this.healTimer = 1.7;
      this.healRing.visible = true;
      this.crewFeedbackText.textContent = `${contact.name.toUpperCase()} ON COMMS · +${restored} VITALS`;
    } else if (contactId === 'scout') {
      if (!this.enemies.some((enemy) => enemy.active && !enemy.disabled)) return;
      this.scoutTimer = 8;
      contact.cooldown = contact.cooldownLength;
      for (const enemy of this.enemies) enemy.scoutMarker.visible = enemy.active && !enemy.disabled;
      this.crewFeedbackText.textContent = `${contact.name.toUpperCase()} ON COMMS · RAIDERS MARKED FOR 8s`;
    } else {
      return;
    }

    this.crewFeedbackTimer = 2.8;
    haptic('tick');
    this.refreshHUD();
    this.updateCrewPanel();
  }

  updateCrewEffects(dt) {
    for (const contact of this.crewContacts) {
      contact.cooldown = Math.max(0, contact.cooldown - dt);
    }
    this.scoutTimer = Math.max(0, this.scoutTimer - dt);
    this.healTimer = Math.max(0, this.healTimer - dt);
    const chapterType = CHAPTERS[this.currentChapterIndex].type;
    for (const enemy of this.enemies) {
      const pursuitMark = chapterType === 'pursuit' && enemy === this.runner;
      const finaleMark = chapterType === 'finale' && enemy === this.finalBoss && this.finaleBystandersSafe;
      enemy.scoutMarker.visible = enemy.active && !enemy.disabled
        && (this.scoutTimer > 0 || pursuitMark || finaleMark);
      if (enemy.scoutMarker.visible) enemy.scoutMarker.rotation.y += dt * 1.8;
    }
    this.healRing.visible = this.healTimer > 0;
    if (this.healRing.visible) {
      this.healRing.rotation.y += dt * 1.9;
      this.healRing.scale.setScalar(1 + Math.sin(this.elapsed * 12) * 0.08);
    } else {
      this.healRing.scale.setScalar(1);
    }
    if (this.crewFeedbackTimer > 0) {
      this.crewFeedbackTimer = Math.max(0, this.crewFeedbackTimer - dt);
      if (this.crewFeedbackTimer === 0) this.crewFeedbackText.textContent = '';
    }
    this.crewUIRefreshTimer -= dt;
    if (this.crewUIRefreshTimer <= 0) {
      this.crewUIRefreshTimer = 0.2;
      this.updateCrewPanel();
    }
  }

  advanceFromMenu() {
    if (this.mode === 'start' || this.mode === 'won' || this.mode === 'lost') {
      this.startChapter(this.selectedChapterIndex);
      return;
    }
    if (this.mode !== 'paused') return;
    this.mode = 'playing';
    this.updateMenuCopy();
    this.updateHUDVisibility();
    this.canvas?.focus?.();
  }

  togglePause() {
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.keys.clear();
      this.touchAttacking = false;
      this.playerVelocity.set(0, 0);
      this.localMoveX = 0;
      if (document.pointerLockElement) document.exitPointerLock?.();
    } else if (this.mode === 'paused') {
      this.mode = 'playing';
    } else {
      return;
    }
    this.updateMenuCopy();
    this.updateHUDVisibility();
  }

  resetMission() {
    this.startChapter(this.currentChapterIndex);
  }

  animateBiped(rig, phase, stride, moving, attack = 0, crouch = 0, leanZ = 0, dt = 0, opts = null) {
    const step = dt > 0 ? Math.min(dt, 0.05) : 0;
    const extra = opts ?? {};
    if (!rig.smooth) {
      rig.smooth = {
        move: moving ? 1 : 0,
        stride: moving ? stride : 0,
        crouch: 0,
        flinch: 0,
        down: 0,
        lean: 0,
        scan: 0
      };
    }
    const smoothState = rig.smooth;
    const ease = (key, target, rate) => {
      const blend = step > 0 ? 1 - Math.exp(-step * rate) : 1;
      smoothState[key] += (target - smoothState[key]) * blend;
      return smoothState[key];
    };
    const walk = ease('move', moving ? 1 : 0, 9);
    const strideAmt = clamp(ease('stride', moving ? stride : 0, 7), 0, 1) * walk;
    const crouchBlend = clamp(ease('crouch', crouch, 10), 0, 1);
    const flinch = clamp(ease('flinch', extra.flinch ?? 0, 15), 0, 1);
    const down = clamp(ease('down', extra.down ?? 0, 5), 0, 1);
    const lean = ease('lean', leanZ, 10);
    const scan = ease('scan', extra.scan ?? 0, 4);
    const punch = clamp(attack, 0, 1.4);
    const rigPhase = rig.phase ?? 0;

    // Crouching and slumping share one folded-limb posture so the feet stay planted.
    const fold = Math.min(crouchBlend + down * 1.15, 1.5);
    const thighFold = 0.8 * fold;
    const kneeFold = 1.6 * fold;
    const hipDrop = 0.91 * (1 - Math.cos(Math.min(thighFold, 1.5)));

    for (let i = 0; i < rig.legs.length; i++) {
      const side = i === 0 ? -1 : 1;
      const legPhase = phase + (i === 0 ? 0 : Math.PI);
      const swingWave = Math.sin(legPhase);
      const liftWave = Math.cos(legPhase);
      const swingAmp = 0.18 + 0.65 * strideAmt;
      const swingFlex = Math.max(0, liftWave);
      const stanceFlex = Math.max(0, -liftWave);
      const thigh = swingWave * swingAmp * walk + thighFold;
      const knee = 0.07
        + swingFlex * (0.2 + 0.9 * strideAmt) * walk
        + stanceFlex * 0.24 * strideAmt * walk
        + kneeFold;
      const footRoll = -(thigh - knee)
        + walk * (swingFlex * -0.22 + Math.max(0, swingWave) * 0.18);
      rig.legs[i].rotation.x = thigh;
      rig.legs[i].rotation.z = side * (0.02 + fold * 0.07);
      rig.knees[i].rotation.x = -knee;
      if (rig.feet) rig.feet[i].rotation.x = footRoll;
    }

    const armSwingAmp = 0.12 + 0.5 * strideAmt;
    for (let i = 0; i < rig.arms.length; i++) {
      const side = i === 0 ? -1 : 1;
      const armPhase = phase + (i === 0 ? Math.PI : 0);
      const armWave = Math.sin(armPhase);
      const forward = Math.max(0, armWave);
      const striking = i === 1 ? punch : 0;
      const swing = armWave * armSwingAmp * walk
        + fold * 0.2
        + striking * 1.22
        - flinch * 0.18;
      let elbow = 0.28
        + (0.1 + 0.58 * strideAmt) * (0.55 + 0.45 * forward) * walk
        + fold * 0.4
        + flinch * 0.35;
      elbow = elbow * (1 - striking * 0.72) + striking * 0.1;
      rig.arms[i].rotation.x = swing;
      rig.arms[i].rotation.z = side * (0.09 + 0.03 * strideAmt + fold * 0.07 + flinch * 0.22)
        - side * striking * 0.1;
      rig.elbows[i].rotation.x = elbow;
    }

    const breath = Math.sin(this.elapsed * 1.7 + rigPhase) * 0.007;
    const idleSway = (1 - walk) * Math.sin(this.elapsed * 0.55 + rigPhase) * 0.012;
    const stepBob = Math.abs(Math.sin(phase)) * 0.03 * strideAmt;
    rig.body.position.y = rig.baseY - hipDrop + breath + stepBob;
    rig.body.position.x = -Math.sin(phase) * 0.03 * strideAmt + idleSway;
    const leanX = -0.1 * strideAmt - fold * 0.3 - punch * 0.14 + flinch * 0.26 + breath * 0.35;
    const twist = Math.sin(phase) * 0.12 * strideAmt + punch * 0.34 - flinch * 0.12;
    const roll = Math.sin(phase) * 0.04 * strideAmt + lean;
    rig.body.rotation.x = leanX;
    rig.body.rotation.y = twist;
    rig.body.rotation.z = roll;
    if (rig.head) {
      rig.head.rotation.x = -leanX * 0.62 + flinch * 0.22 - down * 0.3
        + Math.sin(phase * 2) * 0.02 * strideAmt;
      rig.head.rotation.y = -twist * 0.65 + scan
        + (1 - walk) * Math.sin(this.elapsed * 0.5 + rigPhase) * 0.07;
      rig.head.rotation.z = -roll * 0.4;
    }
  }

  updateCamera(dt) {
    const driving = this.isDrivingTruck;
    const subjectX = driving ? this.truck.group.position.x : this.player.x;
    const subjectZ = driving ? this.truck.group.position.z : this.player.z;
    const subjectYaw = driving ? this.truck.yaw : this.yaw;
    const planarSpeed = Math.hypot(this.playerVelocity.x, this.playerVelocity.y);
    if (this.mode === 'playing' && !driving && planarSpeed > 0.2) {
      this.walkCycle += dt * (2.4 + planarSpeed * 1.65);
    }
    const moving = this.mode === 'playing' && (driving
      ? Math.abs(this.truck.speed) > 0.12
      : planarSpeed > 0.3);
    const stride = moving && !driving ? clamp(planarSpeed / 6.2, 0, 1) : 0;
    const targetLean = this.mode === 'playing' && !driving ? -this.localMoveX * 0.075 * stride : 0;
    this.moveLean += (targetLean - this.moveLean) * Math.min(1, dt * 8);
    const chapterType = CHAPTERS[this.currentChapterIndex].type;
    const crouchTarget = this.crouching && (chapterType === 'stealth' || chapterType === 'finale') ? 1 : 0;
    this.crouchBlend = (this.crouchBlend ?? 0) + (crouchTarget - (this.crouchBlend ?? 0)) * Math.min(1, dt * 10);
    const strike = this.attackTime > 0
      ? Math.sin((1 - this.attackTime / 0.42) * Math.PI)
      : 0;
    if (this.playerRig) {
      this.playerRig.position.set(this.player.x, 0, this.player.z);
      this.playerRig.rotation.y = this.yaw;
      this.playerRig.scale.y = 1;
      this.playerFlinch = Math.max(0, (this.playerFlinch ?? 0) - dt * 3.2);
      this.animateBiped(
        this.playerRigParts,
        this.walkCycle,
        stride,
        moving && !driving,
        strike,
        this.crouchBlend,
        this.moveLean,
        dt,
        { flinch: this.playerFlinch }
      );
    }

    const pitch = clamp(this.pitch, -0.18, 0.48);
    const distance = driving ? 9.2 : 7.2;
    const horizontal = distance * Math.cos(pitch);
    const behindX = Math.sin(subjectYaw) * horizontal;
    const behindZ = Math.cos(subjectYaw) * horizontal;
    const shoulderX = Math.cos(subjectYaw) * 0.82;
    const shoulderZ = -Math.sin(subjectYaw) * 0.82;
    this.tmpCamPos.set(
      subjectX + behindX + shoulderX,
      (driving ? 3.15 : 2.65) + distance * Math.sin(pitch),
      subjectZ + behindZ + shoulderZ
    );
    if (this.cameraShake > 0.001) {
      this.tmpCamPos.x += Math.sin(this.elapsed * 53) * this.cameraShake * 0.16;
      this.tmpCamPos.y += Math.cos(this.elapsed * 47) * this.cameraShake * 0.12;
    }
    this.tmpCamLook.set(
      subjectX - Math.sin(subjectYaw) * (driving ? 4.2 : 3.4),
      1.35,
      subjectZ - Math.cos(subjectYaw) * (driving ? 4.2 : 3.4)
    );
    const smooth = this.cameraInitialized && dt > 0 ? 1 - Math.exp(-dt * 10) : 1;
    this.cameraPos.lerp(this.tmpCamPos, smooth);
    this.cameraLook.lerp(this.tmpCamLook, smooth);
    this.game.camera.position.copy(this.cameraPos);
    this.game.camera.lookAt(this.cameraLook);
    this.cameraInitialized = true;
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.8);
  }

  getMoveAxis() {
    const keyboardX = (this.keys.has('ArrowRight') || this.keys.has('KeyD') ? 1 : 0)
      - (this.keys.has('ArrowLeft') || this.keys.has('KeyA') ? 1 : 0);
    const keyboardY = (this.keys.has('ArrowUp') || this.keys.has('KeyW') ? 1 : 0)
      - (this.keys.has('ArrowDown') || this.keys.has('KeyS') ? 1 : 0);
    let x = keyboardX || this.joystickX;
    let z = keyboardY || this.joystickY;
    const length = Math.hypot(x, z);
    if (length > 1) { x /= length; z /= length; }
    return [x, z];
  }

  blocked(x, z, radius = 0.48, ignoreTruck = false) {
    const boundaryPadding = radius > 0.48 ? radius : 0;
    if (x < -101 + boundaryPadding || x > 38.5 - boundaryPadding
      || z < -101 + boundaryPadding || z > 101 - boundaryPadding) return true;
    for (const spot of this.treeSpots) {
      const dx = x - spot.x;
      const dz = z - spot.z;
      const combinedRadius = 1.05 * spot.scale + radius;
      if (dx * dx + dz * dz < combinedRadius * combinedRadius) return true;
    }
    for (const spot of this.solidSpots) {
      const dx = x - spot.x;
      const dz = z - spot.z;
      const combinedRadius = spot.radius + radius;
      if (dx * dx + dz * dz < combinedRadius * combinedRadius) return true;
    }
    if (!ignoreTruck && !this.isDrivingTruck && this.truck) {
      const dx = x - this.truck.group.position.x;
      const dz = z - this.truck.group.position.z;
      const combinedRadius = this.truck.collisionRadius + radius;
      if (dx * dx + dz * dz < combinedRadius * combinedRadius) return true;
    }
    return false;
  }

  movePlayer(dt) {
    const [moveX, moveZ] = this.getMoveAxis();
    const chapterType = CHAPTERS[this.currentChapterIndex].type;
    const speed = this.crouching && (chapterType === 'stealth' || chapterType === 'finale') ? 2.65 : 6.2;
    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.tmpMove.copy(this.tmpRight).multiplyScalar(moveX).addScaledVector(this.tmpForward, moveZ);
    const moving = this.tmpMove.lengthSq() > 0.001;
    this.localMoveX = moving ? moveX : 0;
    const targetX = this.tmpMove.x * speed;
    const targetZ = this.tmpMove.z * speed;
    const blend = 1 - Math.exp(-(moving ? 12 : 9) * dt);
    this.playerVelocity.x += (targetX - this.playerVelocity.x) * blend;
    this.playerVelocity.y += (targetZ - this.playerVelocity.y) * blend;
    if (!moving && this.playerVelocity.lengthSq() < 0.02) this.playerVelocity.set(0, 0);
    if (this.playerVelocity.lengthSq() < 0.0004) return;
    const stepX = this.playerVelocity.x * dt;
    const stepZ = this.playerVelocity.y * dt;
    if (!this.blocked(this.player.x + stepX, this.player.z)) this.player.x += stepX;
    else this.playerVelocity.x = 0;
    if (!this.blocked(this.player.x, this.player.z + stepZ)) this.player.z += stepZ;
    else this.playerVelocity.y = 0;
  }

  getDriveInput() {
    const left = this.keys.has('ArrowLeft') || this.keys.has('KeyA') || this.touchDrive.left;
    const right = this.keys.has('ArrowRight') || this.keys.has('KeyD') || this.touchDrive.right;
    const forward = this.keys.has('ArrowUp') || this.keys.has('KeyW') || this.touchDrive.forward;
    const reverse = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.touchDrive.reverse;
    return {
      steering: clamp((right ? 1 : 0) - (left ? 1 : 0), -1, 1),
      throttle: clamp((forward ? 1 : 0) - (reverse ? 1 : 0), -1, 1)
    };
  }

  updateTruck(dt) {
    const input = this.getDriveInput();
    const truck = this.truck;
    const absSpeed = Math.abs(truck.speed);
    if (input.throttle !== 0) {
      const changingDirection = truck.speed !== 0 && Math.sign(truck.speed) !== Math.sign(input.throttle);
      const acceleration = changingDirection ? 16 : 8.6 - Math.min(3.4, absSpeed * 0.28);
      truck.speed = clamp(
        truck.speed + input.throttle * acceleration * dt,
        -truck.maxReverseSpeed,
        truck.maxForwardSpeed
      );
    } else {
      const drag = (1.5 + absSpeed * 0.2) * dt;
      truck.speed = absSpeed <= drag ? 0 : truck.speed - Math.sign(truck.speed) * drag;
    }

    const steerRate = input.steering === 0 ? 5.2 : 3.8;
    truck.steerVisual += (input.steering - truck.steerVisual) * Math.min(1, dt * steerRate);
    truck.steering = truck.steerVisual;
    if (Math.abs(truck.speed) > 0.05) {
      const speedFactor = 0.22 + 0.78 * Math.min(1, Math.abs(truck.speed) / 5);
      truck.yaw -= truck.steerVisual * 1.38 * speedFactor * Math.sign(truck.speed) * dt;
    }

    const speedBefore = truck.speed;
    const stepX = -Math.sin(truck.yaw) * truck.speed * dt;
    const stepZ = -Math.cos(truck.yaw) * truck.speed * dt;
    const px = truck.group.position.x;
    const pz = truck.group.position.z;
    truck.collisionCooldown = Math.max(0, (truck.collisionCooldown ?? 0) - dt);
    if (Math.abs(truck.speed) > 0.015) {
      const nextX = px + stepX;
      const nextZ = pz + stepZ;
      if (!this.blocked(nextX, nextZ, truck.collisionRadius, true)) {
        truck.group.position.x = nextX;
        truck.group.position.z = nextZ;
      } else {
        let moved = false;
        if (!this.blocked(px + stepX, pz, truck.collisionRadius, true)) {
          truck.group.position.x = px + stepX;
          moved = true;
        }
        if (!this.blocked(truck.group.position.x, pz + stepZ, truck.collisionRadius, true)) {
          truck.group.position.z = pz + stepZ;
          moved = true;
        }
        if (moved) {
          truck.speed *= Math.max(0, 1 - dt * 3.6);
        }
        if (Math.abs(speedBefore) > 1.3 && truck.collisionCooldown <= 0) {
          haptic('impact');
          this.cameraShake = Math.max(this.cameraShake, Math.min(0.55, Math.abs(speedBefore) * 0.055));
          truck.collisionCooldown = 0.48;
        }
        if (!moved) truck.speed *= -0.16;
        else if (Math.abs(speedBefore) > 4) truck.speed *= 0.58;
      }
    }

    const speedNorm = clamp(truck.speed / truck.maxForwardSpeed, -1, 1);
    const targetRoll = clamp(truck.steerVisual * speedNorm * 0.105, -0.11, 0.11);
    const targetPitch = clamp(input.throttle * 0.03 * (1 - Math.min(1, Math.abs(truck.speed) / 7)), -0.035, 0.035);
    truck.roll += (targetRoll - truck.roll) * Math.min(1, dt * 6);
    truck.pitch += (targetPitch - truck.pitch) * Math.min(1, dt * 5);
    truck.bounce += dt * (2.4 + Math.abs(truck.speed) * 1.5);
    truck.group.position.y = Math.sin(truck.bounce) * 0.008 * Math.min(1, Math.abs(truck.speed) / 5);
    truck.group.rotation.set(truck.pitch, truck.yaw, truck.roll);

    for (const wheel of truck.wheels) {
      wheel.mount.rotation.y = wheel.front ? truck.steerVisual * 0.42 : 0;
      wheel.spin.rotation.x -= truck.speed * dt / 0.48;
    }
    if (this.truckShadow) {
      this.truckShadow.position.set(truck.group.position.x, 0.035, truck.group.position.z);
    }
    this.player.x = truck.group.position.x;
    this.player.z = truck.group.position.z;
    this.yaw = truck.yaw;
    this.tmpMove.set(0, 0, 0);
    this.playerVelocity.set(0, 0);
    this.localMoveX = 0;
  }

  nearestCache() {
    if (CHAPTERS[this.currentChapterIndex].type !== 'recovery') return null;
    if (this.takedownCount < this.activeEnemyCount) return null;
    let selected = null;
    let nearest = this.cacheRadius * this.cacheRadius;
    for (const cache of this.caches) {
      if (!cache.active) continue;
      const distance = (cache.x - this.player.x) ** 2 + (cache.z - this.player.z) ** 2;
      if (distance <= nearest) {
        nearest = distance;
        selected = cache;
      }
    }
    return selected;
  }

  collectCache() {
    if (this.mode !== 'playing') return;
    const cache = this.nearestCache();
    if (!cache) return;
    cache.active = false;
    cache.group.visible = false;
    this.cacheCount++;
    this.nearCache = null;
    haptic('tick');
    this.refreshHUD();
  }

  getNearbyInteraction() {
    const chapter = CHAPTERS[this.currentChapterIndex];
    let best = null;
    let bestDistance = Infinity;
    const consider = (kind, target, x, z, label, icon, hint, radius = this.cacheRadius) => {
      const dx = x - this.player.x;
      const dz = z - this.player.z;
      const distance = dx * dx + dz * dz;
      if (distance <= radius * radius && distance < bestDistance) {
        bestDistance = distance;
        best = { kind, target, label, icon, hint };
      }
    };

    if (this.isDrivingTruck) return null;
    if (this.truck) {
      consider('truck-enter', this.truck, this.truck.group.position.x, this.truck.group.position.z,
        'Enter field truck', 'car-front', 'ENTER FIELD TRUCK', 4.3);
    }
    if (chapter.type === 'recovery') {
      const cache = this.nearestCache();
      if (cache) consider('cache', cache, cache.x, cache.z, 'Recover supply case', 'box', 'RECOVER CASE');
    }
    for (const target of this.chapterTargets) {
      if (!target.active) continue;
      if (target.optional) {
        consider('target', target, target.x, target.z, `Collect ${target.label}`, 'package', 'OPTIONAL SIDE GOAL');
      } else if (chapter.type === 'investigation') {
        consider('target', target, target.x, target.z, `Inspect ${target.label}`, 'search', 'INSPECT CLUE');
      } else if (chapter.type === 'stealth') {
        consider('target', target, target.x, target.z, `Activate ${target.label}`, 'radio', 'ACTIVATE RELAY');
      } else if (chapter.type === 'rescue' && this.rescueStep === 0) {
        consider('target', target, target.x, target.z, 'Raise the hikers’ SOS signal', 'radio', 'RAISE SOS');
      } else if (chapter.type === 'finale' && this.finaleStage === 0 && !this.finalDecisionOpen) {
        consider('target', target, target.x, target.z, 'Confirm the West Ford shelter plan', 'radio', 'PROTECT BYSTANDERS');
      }
    }
    if (chapter.type === 'finale' && this.finaleStage === 1 && this.finaleBystandersSafe
      && this.finalBoss?.active && !this.finalBoss.disabled) {
      consider('finale-boss', this.finalBoss, this.finalBoss.group.position.x, this.finalBoss.group.position.z,
        `Begin a safe approach to ${chapter.bossName}`, 'hand', 'SAFE APPREHENSION', 3.2);
    }
    if (chapter.type === 'pursuit' && this.runner?.active && !this.runner.disabled) {
      consider('runner', this.runner, this.runner.group.position.x, this.runner.group.position.z,
        'Safely apprehend the courier', 'hand', 'APPREHEND COURIER');
    }
    if (chapter.type === 'rescue' && this.rescueStep === 1) {
      consider('extract', null, this.cabin.position.x, this.cabin.position.z,
        'Confirm rescue extraction at the cabin', 'radio', 'CONFIRM EXTRACTION', 8.5);
    }
    return best;
  }

  updateInteractionHUD() {
    const interaction = this.mode === 'playing' ? this.getNearbyInteraction() : null;
    if (!interaction) {
      this.nearInteraction = null;
      this.useButton.style.display = 'none';
      this.interactionHint.style.display = 'none';
      return;
    }
    this.nearInteraction = interaction;
    this.useButton.style.backgroundImage = `var(--icon-${interaction.icon})`;
    this.useButton.setAttribute('aria-label', interaction.label);
    this.useButton.style.display = 'grid';
    this.interactionHint.textContent = `${this.isTouch ? 'TAP' : 'E'} · ${interaction.hint}`;
    this.interactionHint.style.display = 'block';
  }

  showMissionFeedback(text) {
    this.crewFeedbackText.textContent = text;
    this.crewFeedbackTimer = 3.1;
  }

  beginFinaleDecision(kind) {
    if (this.mode !== 'playing' || this.finalDecisionOpen
      || CHAPTERS[this.currentChapterIndex].type !== 'finale') return;
    this.finalDecisionKind = kind;
    this.finalDecisionOpen = true;
    this.finalDecisionTimer = kind === 'evacuation' ? 12 : 9;
    if (kind === 'apprehension') this.finaleStage = 2;
    this.keys.clear();
    this.touchAttacking = false;
    this.crouching = false;
    this.touchCrouching = false;
    this.crewOpen = false;
    this.crewPanel.style.display = 'none';

    if (kind === 'evacuation') {
      this.finalDecisionTitle.textContent = 'EVACUATION CALL · 12s';
      this.finalDecisionCopy.textContent = '1 · KEEP FAMILIES IN THE REINFORCED SHELTER — all remain safe; guards stay.\n2 · SEND AN EMPTY RANGER DECOY — the shelter stays sealed; two patrols divert.';
      this.shelterChoiceButton.style.backgroundImage = 'var(--icon-house)';
      this.decoyChoiceButton.style.backgroundImage = 'var(--icon-radio)';
      this.shelterChoiceButton.setAttribute('aria-label', 'Choice 1: Keep families safely in the county shelter');
      this.decoyChoiceButton.setAttribute('aria-label', 'Choice 2: Send an empty ranger decoy and divert two patrols');
    } else {
      this.finalDecisionTitle.textContent = 'SAFE APPREHENSION · 9s';
      this.finalDecisionCopy.textContent = '1 · OFFER A SAFE SURRENDER — tell Calder Wren the shelter is secure.\n2 · CALL THE RANGER NEGOTIATOR — make a calm, off-site handoff.';
      this.shelterChoiceButton.style.backgroundImage = 'var(--icon-hand)';
      this.decoyChoiceButton.style.backgroundImage = 'var(--icon-phone)';
      this.shelterChoiceButton.setAttribute('aria-label', 'Choice 1: Offer Calder Wren a safe surrender');
      this.decoyChoiceButton.setAttribute('aria-label', 'Choice 2: Call the ranger negotiator for a calm handoff');
    }
    this.updateHUDVisibility();
    this.updateInteractionHUD();
    this.refreshHUD();
  }

  chooseFinaleOption(option) {
    if (!this.finalDecisionOpen || this.mode !== 'playing') return;
    const kind = this.finalDecisionKind;
    const firstChoice = kind === 'evacuation'
      ? option === 'shelter'
      : option === 'surrender';
    this.finalDecisionOpen = false;
    this.finalDecisionKind = null;
    this.finalDecisionPanel.style.display = 'none';

    if (kind === 'evacuation') {
      this.finaleChoice = firstChoice ? 'shelter' : 'decoy';
      this.recordJournalDecision('evacuation', this.finaleChoice);
      this.finaleBystandersSafe = true;
      this.finaleStage = 1;
      if (this.finaleChoice === 'decoy') {
        for (const guard of this.enemies.slice(2)) {
          guard.active = false;
          guard.group.visible = false;
          guard.scoutMarker.visible = false;
        }
        this.activeEnemyCount = this.enemies.filter((enemy) => enemy.active).length;
        this.showMissionFeedback('FAMILIES SECURE · EMPTY DECOY DIVERTS TWO PATROLS');
      } else {
        this.showMissionFeedback('FAMILIES SECURE · SHELTER HOLDS · PATROLS UNCHANGED');
      }
      this.finalBoss.scoutMarker.visible = true;
      haptic('tick');
      this.updateHUDVisibility();
      this.updateInteractionHUD();
      this.refreshHUD();
      return;
    }

    if (kind === 'apprehension') {
      this.finaleResolution = firstChoice ? 'surrender' : 'negotiator';
      this.recordJournalDecision('apprehension', this.finaleResolution);
      this.finaleStage = 3;
      this.finalBoss.active = false;
      this.finalBoss.disabled = true;
      this.finalBoss.group.visible = false;
      this.finalBoss.scoutMarker.visible = false;
      this.showMissionFeedback(this.finaleResolution === 'surrender'
        ? 'CALDER WREN SURRENDERS · DETAINED WITHOUT INJURY · FAMILIES SAFE'
        : 'RANGER NEGOTIATOR ON SCENE · CALDER WREN DETAINED WITHOUT INJURY');
      this.endMission('won');
    }
  }

  enterTruck() {
    if (this.mode !== 'playing' || this.isDrivingTruck) return;
    const dx = this.player.x - this.truck.group.position.x;
    const dz = this.player.z - this.truck.group.position.z;
    if (dx * dx + dz * dz > 4.3 * 4.3) return;

    this.isDrivingTruck = true;
    this.player.x = this.truck.group.position.x;
    this.player.z = this.truck.group.position.z;
    this.yaw = this.truck.yaw;
    this.playerRig.visible = false;
    this.joystickX = 0;
    this.joystickY = 0;
    this.tmpMove.set(0, 0, 0);
    this.touchDrive = { left: false, right: false, forward: false, reverse: false };
    if (this.joystick) {
      this.joystick.pointerId = null;
      this.joystick.knob.style.transform = 'translate(0px, 0px)';
    }
    this.updateHUDVisibility();
    this.updateInteractionHUD();
    this.refreshHUD();
    this.updateCamera(0);
  }

  exitTruck() {
    if (!this.isDrivingTruck) return;
    const truck = this.truck;
    this.isDrivingTruck = false;
    truck.speed = 0;
    this.touchDrive = { left: false, right: false, forward: false, reverse: false };
    this.joystickX = 0;
    this.joystickY = 0;
    this.tmpMove.set(0, 0, 0);
    const exitDistance = truck.collisionRadius + 0.7;
    let exitPosition = null;
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const x = truck.group.position.x + Math.cos(angle) * exitDistance;
      const z = truck.group.position.z + Math.sin(angle) * exitDistance;
      if (!this.blocked(x, z, 0.48, true)) {
        exitPosition = { x, z };
        break;
      }
    }
    if (!exitPosition) {
      exitPosition = {
        x: truck.group.position.x + Math.cos(truck.yaw) * exitDistance,
        z: truck.group.position.z - Math.sin(truck.yaw) * exitDistance
      };
    }
    this.player.x = exitPosition.x;
    this.player.z = exitPosition.z;
    this.yaw = truck.yaw;
    this.playerRig.visible = true;
    this.updateHUDVisibility();
    this.updateInteractionHUD();
    this.refreshHUD();
    this.updateCamera(0);
  }

  interact() {
    if (this.mode !== 'playing') return;
    const interaction = this.getNearbyInteraction();
    if (!interaction) return;
    haptic('tick');

    if (interaction.kind === 'truck-enter') {
      this.enterTruck();
      return;
    }
    if (interaction.kind === 'cache') {
      this.collectCache();
      return;
    }
    if (interaction.kind === 'finale-boss') {
      this.beginFinaleDecision('apprehension');
      return;
    }
    if (interaction.kind === 'runner') {
      this.runner.disabled = true;
      this.runner.active = false;
      this.runner.group.visible = false;
      this.showMissionFeedback('COURIER SAFELY APPREHENDED · RADIO RECOVERED');
      this.endMission('won');
      return;
    }
    if (interaction.kind === 'extract') {
      this.showMissionFeedback('TWO HIKERS ACCOUNTED FOR · RESCUE CREW DISPATCHED');
      this.endMission('won');
      return;
    }

    const target = interaction.target;
    target.active = false;
    target.group.visible = false;
    if (target.optional) {
      this.sideGoalComplete = true;
      this.recordJournalEvidence(target.id);
      if (target.id === 'pineglass-route-ledger') {
        this.ledgerRecovered = true;
        this.showMissionFeedback('PINEGLASS ROUTE LEDGER RECOVERED · OPTIONAL EVIDENCE');
      } else {
        this.showMissionFeedback(`OPTIONAL GOAL COMPLETE · ${target.label.toUpperCase()}`);
      }
    } else if (CHAPTERS[this.currentChapterIndex].type === 'investigation') {
      this.investigationCount++;
      this.showMissionFeedback(`CLUE LOGGED · ${this.investigationCount} / ${this.requiredChapterTargets.length}`);
      if (this.investigationCount >= this.requiredChapterTargets.length) this.endMission('won');
    } else if (CHAPTERS[this.currentChapterIndex].type === 'stealth') {
      this.relayActivated = true;
      this.showMissionFeedback('MORROW RELAY ONLINE · COURIER ROUTE FOUND');
      this.endMission('won');
    } else if (CHAPTERS[this.currentChapterIndex].type === 'rescue') {
      this.rescueStep = 1;
      this.showMissionFeedback('HOLLOW CREEK SOS LOCKED · RETURN TO THE CABIN');
    } else if (CHAPTERS[this.currentChapterIndex].type === 'finale') {
      this.beginFinaleDecision('evacuation');
    }
    this.refreshHUD();
    this.updateInteractionHUD();
  }

  performTakedown() {
    const chapterType = CHAPTERS[this.currentChapterIndex].type;
    if (this.mode !== 'playing' || this.isDrivingTruck || this.fireCooldown > 0
      || (chapterType !== 'recovery' && chapterType !== 'pursuit')) return;
    this.fireCooldown = 0.58;
    this.attackTime = 0.42;

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    let target = null;
    let nearestDistance = 2.8 * 2.8;
    for (const enemy of this.enemies) {
      if (!enemy.active || enemy.disabled) continue;
      const dx = enemy.group.position.x - this.player.x;
      const dz = enemy.group.position.z - this.player.z;
      const distance = dx * dx + dz * dz;
      if (distance > nearestDistance || distance < 0.04) continue;
      const facing = (dx * forwardX + dz * forwardZ) / Math.sqrt(distance);
      if (facing < 0.22) continue;
      target = enemy;
      nearestDistance = distance;
    }
    if (!target) return;

    target.hits++;
    target.flinch = 1;
    this.reticleFlash = 0.15;
    this.reticle.classList.add('nb-tagged');
    const flash = new THREE.Mesh(this.pulseGeometry, this.materials.pulse);
    flash.position.set(target.group.position.x, 1.3, target.group.position.z);
    flash.scale.setScalar(0.85);
    this.root.add(flash);
    this.effects.push({ mesh: flash, life: 0.12, maxLife: 0.12 });
    haptic('impact');

    if (target.hits >= 2) {
      target.disabled = true;
      target.down = 0.12;
      target.group.scale.set(1, 1, 1);
      target.group.rotation.x = 0;
      if (!target.takedownCounted) {
        target.takedownCounted = true;
        this.takedownCount++;
        this.refreshHUD();
      }
      if (chapterType === 'pursuit' && target === this.runner) {
        target.active = false;
        target.group.visible = false;
        this.showMissionFeedback('COURIER SAFELY APPREHENDED · RADIO RECOVERED');
        this.endMission('won');
      }
    }
  }

  spawnEnemyBolt(enemy) {
    const mesh = new THREE.Mesh(this.hostilePulseGeometry, this.materials.hostilePulse);
    const origin = new THREE.Vector3(enemy.group.position.x, 1.45, enemy.group.position.z);
    const target = new THREE.Vector3(this.player.x, 1.48, this.player.z);
    const velocity = target.sub(origin).normalize().multiplyScalar(19);
    mesh.position.copy(origin);
    this.root.add(mesh);
    this.enemyBolts.push({ mesh, velocity, life: 3.5 });
  }

  updateEnemies(dt) {
    const chapterType = CHAPTERS[this.currentChapterIndex].type;
    if (chapterType === 'pursuit') {
      if (this.runner?.active && !this.runner.disabled) {
        const runner = this.runner;
        runner.group.position.z -= runner.runSpeed * dt;
        runner.walk += dt * (5.2 + runner.runSpeed * 1.15);
        this.animateBiped(runner, runner.walk, 1, true, 0, 0, 0.035, dt);
        if (runner.group.position.z <= CHAPTERS[this.currentChapterIndex].runner.escapeZ
          || this.chapterTimer >= CHAPTERS[this.currentChapterIndex].runner.timeLimit) {
          this.endMission('lost');
        }
      }
      return;
    }
    if (chapterType === 'stealth' || chapterType === 'finale') {
      this.updateStealthGuards(dt);
      return;
    }

    for (const enemy of this.enemies) {
      if (!enemy.active) continue;
      enemy.flinch = Math.max(0, (enemy.flinch ?? 0) - dt * 3.6);
      if (enemy.disabled) {
        enemy.down = Math.min(1, (enemy.down ?? 0) + dt * 2.6);
        this.animateBiped(enemy, enemy.walk + enemy.phase, 0, false, 0, 0, 0, dt, {
          down: enemy.down,
          flinch: enemy.flinch
        });
        continue;
      }
      const dx = this.player.x - enemy.group.position.x;
      const dz = this.player.z - enemy.group.position.z;
      const distSq = dx * dx + dz * dz;
      let moveX = 0;
      let moveZ = 0;
      if (distSq < 34 * 34 && distSq > 8 * 8) {
        const length = Math.sqrt(distSq) || 1;
        moveX = dx / length;
        moveZ = dz / length;
      } else if (distSq >= 34 * 34) {
        const angle = this.elapsed * 0.18 + enemy.phase;
        const homeX = enemy.homeX + Math.cos(angle) * 2.4;
        const homeZ = enemy.homeZ + Math.sin(angle) * 2.4;
        const hx = homeX - enemy.group.position.x;
        const hz = homeZ - enemy.group.position.z;
        const len = Math.hypot(hx, hz) || 1;
        moveX = hx / len;
        moveZ = hz / len;
      }
      const moving = moveX * moveX + moveZ * moveZ > 0.01;
      let stepTaken = false;
      if (moving) {
        const speed = distSq < 34 * 34 ? 1.55 : 0.48;
        const nextX = enemy.group.position.x + moveX * speed * dt;
        const nextZ = enemy.group.position.z + moveZ * speed * dt;
        if (!this.blocked(nextX, nextZ, 0.55, true)) {
          enemy.group.position.x = nextX;
          enemy.group.position.z = nextZ;
          enemy.group.rotation.y = Math.atan2(-moveX, -moveZ);
          enemy.walk += dt * (distSq < 34 * 34 ? 6.4 : 2.4);
          stepTaken = true;
        }
      }
      const stride = distSq < 34 * 34 ? 0.86 : 0.26;
      this.animateBiped(enemy, enemy.walk + enemy.phase, stride, stepTaken, 0, 0, 0, dt, {
        flinch: enemy.flinch
      });

      enemy.fireTimer -= dt;
      if (distSq < 24 * 24 && enemy.fireTimer <= 0) {
        enemy.fireTimer = 1.4 + enemy.phase * 0.11;
        this.spawnEnemyBolt(enemy);
      }
    }
  }

  updateStealthGuards(dt) {
    let exposed = false;
    let inBrush = false;
    for (const spot of this.treeSpots) {
      const dx = this.player.x - spot.x;
      const dz = this.player.z - spot.z;
      if (dx * dx + dz * dz < 4.2 * 4.2) {
        inBrush = true;
        break;
      }
    }

    for (const enemy of this.enemies) {
      if (!enemy.active || enemy.disabled) continue;
      const angle = this.elapsed * 0.42 + enemy.phase;
      const waypointX = enemy.homeX + Math.cos(angle) * 2.5;
      const waypointZ = enemy.homeZ + Math.sin(angle) * 2.5;
      const moveX = waypointX - enemy.group.position.x;
      const moveZ = waypointZ - enemy.group.position.z;
      const length = Math.hypot(moveX, moveZ);
      let stepTaken = false;
      if (length > 0.12) {
        const nextX = enemy.group.position.x + (moveX / length) * 0.62 * dt;
        const nextZ = enemy.group.position.z + (moveZ / length) * 0.62 * dt;
        if (!this.blocked(nextX, nextZ, 0.55, true)) {
          enemy.group.position.x = nextX;
          enemy.group.position.z = nextZ;
          enemy.group.rotation.y = Math.atan2(-moveX, -moveZ);
          enemy.walk += dt * 2.9;
          stepTaken = true;
        }
      }
      this.animateBiped(enemy, enemy.walk + enemy.phase, 0.22, stepTaken, 0, 0, 0, dt, {
        scan: Math.sin(this.elapsed * 0.7 + enemy.phase) * 0.22
      });

      const dx = this.player.x - enemy.group.position.x;
      const dz = this.player.z - enemy.group.position.z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq < 18 * 18 && distanceSq > 0.01) {
        const inverseDistance = 1 / Math.sqrt(distanceSq);
        const facingX = -Math.sin(enemy.group.rotation.y);
        const facingZ = -Math.cos(enemy.group.rotation.y);
        const facing = (dx * facingX + dz * facingZ) * inverseDistance;
        if (facing > 0.38 && !this.crouching && !inBrush) exposed = true;
      }
    }

    this.suspicion = clamp(this.suspicion + (exposed ? dt * 15 : -dt * 11), 0, 100);
    if (this.suspicion >= STEALTH_ALARM_LEVEL) this.stealthAlarmed = true;
    this.alertText.textContent = this.suspicion < 1 ? 'UNSEEN' : `DETECTION ${Math.round(this.suspicion)}%`;
    this.alertText.classList.toggle('nb-alerted', this.suspicion >= STEALTH_ALARM_LEVEL);
    if (this.suspicion >= 100) this.endMission('lost');
  }

  updateBolts(dt) {
    for (let i = this.enemyBolts.length - 1; i >= 0; i--) {
      const bolt = this.enemyBolts[i];
      bolt.mesh.position.addScaledVector(bolt.velocity, dt);
      bolt.life -= dt;
      const dx = bolt.mesh.position.x - this.player.x;
      const dy = bolt.mesh.position.y - 1.55;
      const dz = bolt.mesh.position.z - this.player.z;
      if (dx * dx + dy * dy + dz * dz < 0.85 * 0.85) {
        this.health = Math.max(0, this.health - 12);
        haptic('impact');
        this.playerFlinch = 1;
        this.cameraShake = Math.max(this.cameraShake, 0.42);
        this.root.remove(bolt.mesh);
        this.enemyBolts.splice(i, 1);
        this.healthText.textContent = `VITALS  ${this.health}%`;
        this.healthText.classList.add('nb-damaged');
        if (this.health <= 0) this.endMission('lost');
      } else if (bolt.life <= 0 || Math.abs(bolt.mesh.position.x) > 110 || Math.abs(bolt.mesh.position.z) > 120) {
        this.root.remove(bolt.mesh);
        this.enemyBolts.splice(i, 1);
      }
    }
  }

  updateEffects(dt) {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const effect = this.effects[i];
      effect.life -= dt;
      const progress = 1 - Math.max(0, effect.life) / effect.maxLife;
      effect.mesh.scale.setScalar(1.6 + progress * 1.4);
      if (effect.life <= 0) {
        this.root.remove(effect.mesh);
        this.effects.splice(i, 1);
      }
    }
  }

  endMission(result) {
    this.mode = result;
    if (this.isDrivingTruck) this.exitTruck();
    this.keys.clear();
    this.touchAttacking = false;
    this.crouching = false;
    this.touchCrouching = false;
    if (result === 'won') {
      this.maxUnlockedChapter = Math.max(
        this.maxUnlockedChapter,
        Math.min(this.currentChapterIndex + 1, CHAPTERS.length - 1)
      );
      this.selectedChapterIndex = Math.min(this.currentChapterIndex + 1, this.maxUnlockedChapter);
      try {
        localStorage.setItem('northbound-unlocked-chapter', String(this.maxUnlockedChapter));
      } catch {}
      if (isStealthChapter(CHAPTERS[this.currentChapterIndex])) {
        this.recordStealthResult(this.currentChapterIndex, this.stealthAlarmed ? 'clear' : 'unseen');
      }
    } else if (result === 'lost') {
      this.selectedChapterIndex = this.currentChapterIndex;
    }
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.updateMenuCopy();
    this.updateHUDVisibility();
  }

  refreshHUD() {
    const chapter = CHAPTERS[this.currentChapterIndex];
    const sideLine = chapter.sideGoal
      ? this.sideGoalComplete ? 'OPTIONAL GOAL · COMPLETE' : `OPTIONAL · ${chapter.sideGoal}`
      : `BYSTANDERS · ${this.finaleBystandersSafe ? 'SHELTERED' : 'MUST BE SECURED'}`;
    let progress = '';
    if (chapter.type === 'recovery') {
      if (this.takedownCount < this.activeEnemyCount) {
        progress = `GANG TAKEDOWNS  ${this.takedownCount} / ${this.activeEnemyCount}`;
      } else if (this.cacheCount < 3) {
        progress = `SUPPLY CASES  ${this.cacheCount} / 3`;
      } else {
        progress = 'RETURN TO RANGER CABIN';
      }
    } else if (chapter.type === 'investigation') {
      progress = `CAMP CLUES  ${this.investigationCount} / ${this.requiredChapterTargets.length}`;
    } else if (chapter.type === 'stealth') {
      progress = this.relayActivated ? 'MORROW RELAY ONLINE' : 'REACH THE LOOKOUT RELAY';
      this.alertText.textContent = this.suspicion < 1 ? 'UNSEEN' : `DETECTION ${Math.round(this.suspicion)}%`;
      this.alertText.classList.toggle('nb-alerted', this.suspicion >= STEALTH_ALARM_LEVEL);
    } else if (chapter.type === 'finale') {
      if (this.finalDecisionOpen) {
        progress = `${this.finalDecisionKind === 'evacuation' ? 'EVACUATION' : 'APPREHENSION'} DECISION · ${Math.ceil(this.finalDecisionTimer)}s`;
      } else if (this.finaleStage === 0) {
        progress = 'REACH THE WEST FORD SHELTER RADIO';
      } else {
        progress = `APPROACH ${chapter.bossName.toUpperCase()} · STAY UNSEEN`;
      }
      this.alertText.textContent = this.suspicion < 1 ? 'UNSEEN' : `DETECTION ${Math.round(this.suspicion)}%`;
      this.alertText.classList.toggle('nb-alerted', this.suspicion >= STEALTH_ALARM_LEVEL);
    } else if (chapter.type === 'pursuit') {
      const distance = this.runner && !this.runner.disabled
        ? Math.hypot(this.runner.group.position.x - this.player.x, this.runner.group.position.z - this.player.z)
        : 0;
      const timeLeft = Math.max(0, Math.ceil(chapter.runner.timeLimit - this.chapterTimer));
      progress = `COURIER DISTANCE  ${Math.round(distance)}m · ${timeLeft}s`;
    } else if (chapter.type === 'rescue') {
      progress = this.rescueStep === 0 ? 'LOCATE THE HOLLOW CREEK SOS' : 'HIKERS LOCATED 2 / 2 · RETURN TO CABIN';
    }
    this.healthText.textContent = `VITALS  ${this.health}%`;
    const driveLine = this.isDrivingTruck
      ? `\nTRUCK · ${this.isTouch ? 'STEER / THROTTLE · EXIT BUTTON' : 'WASD / ARROWS DRIVE · E EXIT'}`
      : '';
    this.objectiveText.textContent = `${chapter.title}\n${progress}\n${sideLine}${driveLine}`;
    const headingNames = ['N', 'NW', 'W', 'SW', 'S', 'SE', 'E', 'NE'];
    const headingIndex = ((Math.round(this.yaw / (Math.PI / 4)) % 8) + 8) % 8;
    this.headingText.textContent = `${headingNames[headingIndex]}  ·  NORTH VALLEY`;
  }

  updateChapterTargets(dt) {
    for (const target of this.chapterTargets) {
      if (!target.active) continue;
      target.crystal.rotation.y += dt * 1.7;
      target.crystal.position.y = 1.08 + Math.sin(this.elapsed * 3 + target.phase) * 0.13;
    }
  }

  update(dt) {
    this.elapsed += dt;
    this.updateGraphics?.(this.elapsed);
    if (this.textures?.water) {
      this.textures.water.offset.x = Math.sin(this.elapsed * 0.06) * 0.03;
      this.textures.water.offset.y = this.elapsed * 0.012;
    }
    if (this.campFlame) {
      const flicker = 1 + Math.sin(this.elapsed * 13.7) * 0.08 + Math.sin(this.elapsed * 23.1) * 0.05;
      this.campFlame.scale.set(0.92 + Math.sin(this.elapsed * 9.3) * 0.08, flicker, 0.92 + Math.cos(this.elapsed * 8.1) * 0.08);
      this.campFlame.rotation.y = this.elapsed * 0.8;
    }
    if (this.mode !== 'playing') {
      this.updateCamera(dt);
      return;
    }
    if (this.finalDecisionOpen) {
      this.finalDecisionTimer = Math.max(0, this.finalDecisionTimer - dt);
      const decision = this.finalDecisionKind === 'evacuation' ? 'EVACUATION CALL' : 'SAFE APPREHENSION';
      this.finalDecisionTitle.textContent = `${decision} · ${Math.ceil(this.finalDecisionTimer)}s`;
      if (this.finalDecisionTimer <= 0) {
        this.chooseFinaleOption(this.finalDecisionKind === 'evacuation' ? 'shelter' : 'surrender');
      }
      this.updateChapterTargets(dt);
      this.updateCamera(dt);
      return;
    }
    this.chapterTimer += dt;
    if (this.isDrivingTruck) this.updateTruck(dt);
    else this.movePlayer(dt);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.attackTime = Math.max(0, this.attackTime - dt);
    if (this.keys.has('Space') || this.touchAttacking) this.performTakedown();
    this.updateEnemies(dt);
    this.updateBolts(dt);
    this.updateEffects(dt);
    this.updateCrewEffects(dt);
    this.updateChapterTargets(dt);
    this.updateCamera(dt);
    this.crouchButton.classList.toggle('is-active', this.crouching);

    for (const item of this.caches) {
      if (item.active) item.group.children[item.group.children.length - 1].rotation.y += dt * 1.2;
    }
    this.interactionRefreshTimer -= dt;
    if (this.interactionRefreshTimer <= 0) {
      this.interactionRefreshTimer = 0.1;
      this.updateInteractionHUD();
    }

    const chapter = CHAPTERS[this.currentChapterIndex];
    if (chapter.type === 'recovery' && this.takedownCount >= this.activeEnemyCount && this.cacheCount >= 3) {
      const dx = this.player.x - this.cabin.position.x;
      const dz = this.player.z - this.cabin.position.z;
      if (dx * dx + dz * dz < 8.5 * 8.5) this.endMission('won');
    }

    this.hudCooldown -= dt;
    if (this.hudCooldown <= 0) {
      this.hudCooldown = 0.14;
      this.refreshHUD();
    }
    this.reticleFlash = Math.max(0, this.reticleFlash - dt);
    if (this.reticleFlash <= 0) this.reticle.classList.remove('nb-tagged');
  }

  resize(width, height) {
    this.game.camera.fov = width < height ? 76 : 68;
    this.game.camera.updateProjectionMatrix();
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas?.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas?.removeEventListener('pointermove', this.onPointerMove);
    this.canvas?.removeEventListener('pointerup', this.onPointerUp);
    this.canvas?.removeEventListener('pointercancel', this.onPointerUp);
    this.menuPanel?.removeEventListener('pointerdown', this.onMenuPointerDown);
    if (document.pointerLockElement) document.exitPointerLock?.();
    clearHUD();
    this.pulseGeometry?.dispose();
    this.hostilePulseGeometry?.dispose();
    this.shadowGeometry?.dispose();
    this.materials?.pulse?.dispose();
    this.materials?.hostilePulse?.dispose();
    this.textures?.sky?.dispose();
    this.textures?.environment?.dispose();
  }
}
