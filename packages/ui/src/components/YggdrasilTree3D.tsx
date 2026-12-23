import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export interface YggdrasilTree3DProps {
  readonly level: number;
  readonly totalXp?: number;
  readonly progressPercent: number;
  readonly totalCompletedActivities?: number;
  /** Maximum square dimension in pixels; scales responsively inside smaller containers */
  readonly maxSize?: number;
  readonly className?: string;
}

export interface TreeGrowthStageInfo {
  readonly stageIndex: number;
  readonly roman: string;
  readonly name: string;
  readonly canopyScalePercent: number;
  readonly growthRatio: number;
  readonly branchCount: number;
  readonly rootCount: number;
}

/**
 * Deterministic botanical growth stage derived strictly from real persisted
 * level, XP, and completed activities. Never uses fabricated progress.
 */
export function computeTreeGrowthStage(
  level: number,
  totalXp: number,
  progressPercent: number,
  totalCompletedActivities: number
): TreeGrowthStageInfo {
  const levelProgressFrac = Math.max(0, Math.min(1, progressPercent / 100));
  const rawContinuous =
    totalXp <= 0 && totalCompletedActivities <= 0
      ? 0
      : Math.min(
          1,
          0.18 +
            Math.min(level - 1, 6) * 0.12 +
            levelProgressFrac * 0.1 +
            Math.min(totalCompletedActivities, 60) * 0.0018
        );

  // Physical scale resonance: grows visibly from 56% (Living Sapling) -> 100% (World-Tree Yggdrasil)
  const canopyScalePercent = Math.round(56 + rawContinuous * 44);

  if (totalXp === 0 && totalCompletedActivities === 0) {
    return {
      stageIndex: 1,
      roman: 'I',
      name: 'Living Seed',
      canopyScalePercent,
      growthRatio: 0,
      branchCount: 4,
      rootCount: 4
    };
  }
  if (level <= 1) {
    return {
      stageIndex: 2,
      roman: 'II',
      name: 'Awakening Sapling',
      canopyScalePercent,
      growthRatio: rawContinuous,
      branchCount: 6,
      rootCount: 5
    };
  }
  if (level <= 3) {
    return {
      stageIndex: 3,
      roman: 'III',
      name: 'Rising Bough',
      canopyScalePercent,
      growthRatio: rawContinuous,
      branchCount: 8,
      rootCount: 6
    };
  }
  if (level <= 5) {
    return {
      stageIndex: 4,
      roman: 'IV',
      name: 'Flourishing Crown',
      canopyScalePercent,
      growthRatio: rawContinuous,
      branchCount: 10,
      rootCount: 7
    };
  }
  return {
    stageIndex: 5,
    roman: 'V',
    name: 'World-Tree Yggdrasil',
    canopyScalePercent,
    growthRatio: rawContinuous,
    branchCount: 12,
    rootCount: 8
  };
}

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface Particle3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly size: number;
  readonly tone: 'ivory' | 'champagne' | 'gold' | 'amber' | 'bronze';
  readonly alphaBase: number;
  readonly glow?: boolean;
}

interface VeinSegment3D {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly width: number;
  readonly kind: 'trunk' | 'branch' | 'root' | 'orbit';
}

/** Deterministic PRNG so 3D voxel particles stay rock-steady across every frame */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const GOLDEN_ANGLE = 2.399963229728653;

function evalQuadBezier(p0: Vec3, p1: Vec3, p2: Vec3, t: number): Vec3 {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    z: u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z
  };
}

function evalQuadTangent(p0: Vec3, p1: Vec3, p2: Vec3, t: number): Vec3 {
  const tx = 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
  const ty = 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
  const tz = 2 * (1 - t) * (p1.z - p0.z) + 2 * t * (p2.z - p1.z);
  const len = Math.hypot(tx, ty, tz) || 1;
  return { x: tx / len, y: ty / len, z: tz / len };
}

/**
 * Builds an iconic, unmistakable organic 3D World-Tree sculpture in crisp micro-square
 * point-cloud voxels + subtle inner golden structural veins:
 * - Sculpted organic S-curved trunk flaring naturally into sweeping gnarled roots
 * - Gracefully arching Bezier primary boughs & natural secondary forks
 * - Layered, cloud-like botanical canopy pads (ellipsoidal overlapping tiers — never plain balls on sticks)
 * - Subtle 3D tilted celestial astrolabe ring + luminous floating embers
 */
function buildSculptedYggdrasil(stage: TreeGrowthStageInfo): {
  particles: Particle3D[];
  veins: VeinSegment3D[];
} {
  const rand = createSeededRandom(9421 + stage.stageIndex * 1301);
  const particles: Particle3D[] = [];
  const veins: VeinSegment3D[] = [];

  const g = stage.growthRatio; // 0.0 -> 1.0
  // Resonant physical size scaling: visibly grows larger & fuller as user progresses
  const scale = 0.62 + g * 0.38;

  const addCurvedLimb = (
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    radiusStart: number,
    radiusEnd: number,
    particleCount: number,
    veinSteps: number,
    kind: 'trunk' | 'branch' | 'root',
    tonePrimary: Particle3D['tone'],
    toneAccent: Particle3D['tone']
  ): void => {
    // Inner luminous structural vein along the curve for unmistakable silhouette readability
    let prev = p0;
    for (let s = 1; s <= veinSteps; s += 1) {
      const next = evalQuadBezier(p0, p1, p2, s / veinSteps);
      const t = s / veinSteps;
      veins.push({
        a: prev,
        b: next,
        width: Math.max(0.65, (radiusStart + (radiusEnd - radiusStart) * t) * 24),
        kind
      });
      prev = next;
    }

    // Crisp micro-square voxel bark/wood particles wrapped around the curved limb
    for (let i = 0; i < particleCount; i += 1) {
      const t = (i + rand() * 0.9) / particleCount;
      const center = evalQuadBezier(p0, p1, p2, t);
      const tan = evalQuadTangent(p0, p1, p2, t);

      const refX = Math.abs(tan.y) < 0.9 ? 0 : 1;
      const refY = Math.abs(tan.y) < 0.9 ? 1 : 0;
      let px = tan.y * 0 - tan.z * refY;
      let py = tan.z * refX - tan.x * 0;
      let pz = tan.x * refY - tan.y * refX;
      const pLen = Math.hypot(px, py, pz) || 1;
      px /= pLen;
      py /= pLen;
      pz /= pLen;
      const qx = tan.y * pz - tan.z * py;
      const qy = tan.z * px - tan.x * pz;
      const qz = tan.x * py - tan.y * px;

      const rMax = radiusStart + (radiusEnd - radiusStart) * t;
      const r = rMax * (0.35 + Math.pow(rand(), 0.45) * 0.68);
      const theta = rand() * Math.PI * 2;

      particles.push({
        x: center.x + (px * Math.cos(theta) + qx * Math.sin(theta)) * r,
        y: center.y + (py * Math.cos(theta) + qy * Math.sin(theta)) * r,
        z: center.z + (pz * Math.cos(theta) + qz * Math.sin(theta)) * r,
        size: (kind === 'trunk' ? 1.8 : 1.45) + rand() * 1.1,
        tone: rand() < 0.72 ? tonePrimary : toneAccent,
        alphaBase: 0.74 + rand() * 0.24
      });
    }
  };

  /**
   * Sculpted organic botanical foliage cloud-pad (flattened scalloped dome with
   * shimmering champagne-gold upper crown rim and deeper bronze underside —
   * reads instantly like an organic World-Tree / sacred bonsai canopy).
   */
  const addFoliageCloud = (
    center: Vec3,
    radiusXZ: number,
    radiusY: number,
    count: number,
    richness: number
  ): void => {
    for (let i = 0; i < count; i += 1) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / count);
      const theta = i * GOLDEN_ANGLE + (rand() - 0.5) * 0.35;

      // Subtle organic scalloped cloud contour (3-lobe undulating edge)
      const lobe = 1 + 0.14 * Math.sin(theta * 3 + center.x * 5) * Math.sin(phi);
      const shell = 0.58 + Math.pow(rand(), 0.5) * 0.44;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      const dx = sinPhi * Math.cos(theta) * radiusXZ * lobe * shell;
      // Slightly domed top, flatter sculpted underside like real tree canopy layers
      const dyRaw = cosPhi * radiusY * shell;
      const dy = dyRaw < 0 ? dyRaw * 0.62 : dyRaw * 1.08;
      const dz = sinPhi * Math.sin(theta) * radiusXZ * lobe * shell;

      // Natural botanical shading: bright champagne/ivory highlights on top, warm gold mid, deep bronze underneath
      const heightShade = (cosPhi + 1) * 0.5; // 0 = bottom, 1 = top
      const roll = rand();
      let tone: Particle3D['tone'];
      if (heightShade > 0.72) {
        tone = roll < 0.45 ? 'champagne' : roll < 0.78 ? 'gold' : 'ivory';
      } else if (heightShade > 0.36) {
        tone = roll < 0.55 ? 'gold' : roll < 0.85 ? 'amber' : 'champagne';
      } else {
        tone = roll < 0.6 ? 'bronze' : 'amber';
      }

      particles.push({
        x: center.x + dx,
        y: center.y + dy,
        z: center.z + dz,
        size: 1.65 + rand() * 1.45,
        tone,
        alphaBase: (0.64 + heightShade * 0.32) * (0.88 + richness * 0.12),
        glow: heightShade > 0.86 && roll > 0.84
      });
    }
  };

  // 1. Sculpted Organic Trunk (subtle natural S-curve + flared root collar)
  const trunkBase: Vec3 = { x: 0, y: -0.58 * scale, z: 0 };
  const trunkMid: Vec3 = { x: 0.055 * scale, y: -0.14 * scale, z: -0.025 * scale };
  const trunkCrownSplit: Vec3 = { x: -0.02 * scale, y: 0.24 * scale, z: 0.02 * scale };

  addCurvedLimb(
    trunkBase,
    trunkMid,
    trunkCrownSplit,
    0.072 * scale,
    0.036 * scale,
    Math.round(250 + g * 180),
    8,
    'trunk',
    'ivory',
    'champagne'
  );

  // Upper Crown Central Leader continuing gracefully into the canopy peak
  const crownPeak: Vec3 = { x: 0.015 * scale, y: 0.58 * scale, z: 0 };
  addCurvedLimb(
    trunkCrownSplit,
    { x: -0.04 * scale, y: 0.41 * scale, z: 0.03 * scale },
    crownPeak,
    0.034 * scale,
    0.012 * scale,
    Math.round(90 + g * 65),
    5,
    'branch',
    'ivory',
    'champagne'
  );

  // Sculpted Crown Summit Foliage Dome (layered twin pad for rich natural Yggdrasil crest)
  addFoliageCloud(
    { x: crownPeak.x, y: crownPeak.y + 0.04 * scale, z: crownPeak.z },
    (0.24 + g * 0.08) * scale,
    (0.13 + g * 0.04) * scale,
    Math.round(165 + g * 110),
    1
  );

  // 2. Sweeping Organic Subterranean Roots (arching outward and down from flared base)
  for (let r = 0; r < stage.rootCount; r += 1) {
    const angle = (r / stage.rootCount) * Math.PI * 2 + 0.22;
    const reach = (0.34 + (r % 2) * 0.1 + g * 0.1) * scale;
    const ctrl: Vec3 = {
      x: Math.cos(angle) * reach * 0.52,
      y: trunkBase.y - 0.03 * scale,
      z: Math.sin(angle) * reach * 0.52
    };
    const tip: Vec3 = {
      x: Math.cos(angle + 0.22) * reach,
      y: trunkBase.y - (0.19 + (r % 3) * 0.035) * scale,
      z: Math.sin(angle + 0.22) * reach
    };
    addCurvedLimb(
      { x: Math.cos(angle) * 0.03 * scale, y: trunkBase.y + 0.04 * scale, z: Math.sin(angle) * 0.03 * scale },
      ctrl,
      tip,
      0.032 * scale,
      0.008 * scale,
      Math.round(42 + g * 24),
      5,
      'root',
      'ivory',
      'bronze'
    );

    // Subtle secondary root tendril for grounded World-Tree silhouette
    if (stage.stageIndex >= 2 && r % 2 === 0) {
      const forkStart = evalQuadBezier(trunkBase, ctrl, tip, 0.52);
      const forkAngle = angle - 0.48;
      const forkTip: Vec3 = {
        x: forkStart.x + Math.cos(forkAngle) * reach * 0.44,
        y: forkStart.y - 0.12 * scale,
        z: forkStart.z + Math.sin(forkAngle) * reach * 0.44
      };
      addCurvedLimb(
        forkStart,
        {
          x: (forkStart.x + forkTip.x) * 0.5,
          y: forkStart.y - 0.04 * scale,
          z: (forkStart.z + forkTip.z) * 0.5
        },
        forkTip,
        0.015 * scale,
        0.006 * scale,
        Math.round(18 + g * 12),
        3,
        'root',
        'champagne',
        'bronze'
      );
    }
  }

  // 3. Gracefully Arching Curved Primary Boughs, Secondary Forks & Layered Canopy Clouds
  const bCount = stage.branchCount;
  for (let i = 0; i < bCount; i += 1) {
    const frac = (i + 0.5) / bCount; // 0 = wide lower boughs, 1 = higher crown boughs
    // Anchor along upper two-thirds of the curved trunk
    const trunkT = 0.45 + frac * 0.55;
    const anchor = evalQuadBezier(trunkBase, trunkMid, trunkCrownSplit, Math.min(1, trunkT));
    const anchorY = anchor.y + (frac > 0.65 ? (frac - 0.65) * 0.45 * scale : 0);
    const origin: Vec3 = { x: anchor.x, y: anchorY, z: anchor.z };

    const angle = i * GOLDEN_ANGLE + 0.4;
    // Wide sweeping lower-mid boughs tapering gracefully toward the dome summit
    const canopyEnvelope = Math.sin((0.18 + frac * 0.72) * Math.PI);
    const reach = (0.34 + canopyEnvelope * 0.34) * scale;
    const rise = (0.14 + frac * 0.24) * scale;

    // Sweeping upward-arching Bezier control point
    const ctrl: Vec3 = {
      x: origin.x + Math.cos(angle) * reach * 0.56,
      y: origin.y + rise * 0.28,
      z: origin.z + Math.sin(angle) * reach * 0.56
    };
    const tip: Vec3 = {
      x: origin.x + Math.cos(angle + 0.14) * reach,
      y: origin.y + rise,
      z: origin.z + Math.sin(angle + 0.14) * reach
    };

    addCurvedLimb(
      origin,
      ctrl,
      tip,
      (0.032 - frac * 0.01) * scale,
      0.011 * scale,
      Math.round(52 + g * 28),
      5,
      'branch',
      'ivory',
      'champagne'
    );

    // Layered botanical canopy cloud resting organically on the bough tip
    const cloudXZ = (0.15 + canopyEnvelope * 0.08 + g * 0.03) * scale;
    const cloudY = (0.085 + canopyEnvelope * 0.035) * scale;
    addFoliageCloud(
      { x: tip.x, y: tip.y + 0.035 * scale, z: tip.z },
      cloudXZ,
      cloudY,
      Math.round((95 + canopyEnvelope * 45) * (0.8 + g * 0.35)),
      0.85
    );

    // Natural Secondary Curved Fork + Supporting Foliage Pad (gives authentic tree complexity without clutter)
    const forkOrigin = evalQuadBezier(origin, ctrl, tip, 0.56);
    const forkSide = i % 2 === 0 ? 1 : -1;
    const forkAngle = angle + forkSide * 0.58;
    const forkReach = reach * 0.45;
    const forkTip: Vec3 = {
      x: forkOrigin.x + Math.cos(forkAngle) * forkReach,
      y: forkOrigin.y + (0.14 + frac * 0.08) * scale,
      z: forkOrigin.z + Math.sin(forkAngle) * forkReach
    };
    const forkCtrl: Vec3 = {
      x: forkOrigin.x + Math.cos(forkAngle) * forkReach * 0.5,
      y: forkOrigin.y + 0.05 * scale,
      z: forkOrigin.z + Math.sin(forkAngle) * forkReach * 0.5
    };

    addCurvedLimb(
      forkOrigin,
      forkCtrl,
      forkTip,
      0.018 * scale,
      0.007 * scale,
      Math.round(28 + g * 16),
      3,
      'branch',
      'champagne',
      'ivory'
    );

    addFoliageCloud(
      { x: forkTip.x, y: forkTip.y + 0.025 * scale, z: forkTip.z },
      cloudXZ * 0.72,
      cloudY * 0.74,
      Math.round(56 + g * 34),
      0.72
    );
  }

  // 4. Subtle 3D Tilted Celestial Astrolabe Ring orbiting directly in 3D space around the World-Tree
  const add3DOrbitRing = (radius: number, tiltX: number, tiltZ: number, steps: number): void => {
    const cosX = Math.cos(tiltX);
    const sinX = Math.sin(tiltX);
    const cosZ = Math.cos(tiltZ);
    const sinZ = Math.sin(tiltZ);

    const pt = (theta: number): Vec3 => {
      const rx = Math.cos(theta) * radius;
      const rz = Math.sin(theta) * radius;
      const y1 = -rz * sinX;
      const z1 = rz * cosX;
      return {
        x: rx * cosZ - y1 * sinZ,
        y: rx * sinZ + y1 * cosZ + 0.02,
        z: z1
      };
    };

    let prev = pt(0);
    for (let s = 1; s <= steps; s += 1) {
      const next = pt((s / steps) * Math.PI * 2);
      veins.push({ a: prev, b: next, width: 0.7, kind: 'orbit' });
      prev = next;
    }
  };

  add3DOrbitRing(0.84 * scale + 0.14, 0.42, 0.24, 56);
  if (stage.stageIndex >= 3) {
    add3DOrbitRing(0.76 * scale + 0.12, -0.64, -0.44, 48);
  }

  // 5. Luminous Floating Golden Embers / Motes Rising Around the Roots & Canopy
  const moteCount = Math.round(48 + g * 48);
  for (let m = 0; m < moteCount; m += 1) {
    const theta = rand() * Math.PI * 2;
    const rad = (0.34 + rand() * 0.64) * scale;
    const y = (-0.78 + rand() * 1.56) * scale;
    particles.push({
      x: Math.cos(theta) * rad,
      y,
      z: Math.sin(theta) * rad,
      size: 1.3 + rand() * 1.25,
      tone: rand() < 0.55 ? 'champagne' : rand() < 0.85 ? 'gold' : 'ivory',
      alphaBase: 0.36 + rand() * 0.42,
      glow: rand() > 0.72
    });
  }

  return { particles, veins };
}

function rotatePoint3D(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number
): Vec3 {
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const y1 = y;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;
  const x2 = x1;

  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const x3 = x2 * cz - y2 * sz;
  const y3 = x2 * sz + y2 * cz;

  return { x: x3, y: y3, z: z2 };
}

const TONE_RGB: Readonly<Record<Particle3D['tone'], readonly [number, number, number]>> = {
  ivory: [244, 240, 232],
  champagne: [232, 212, 168],
  gold: [204, 164, 102],
  amber: [186, 138, 82],
  bronze: [148, 104, 66]
};

export function YggdrasilTree3D({
  level,
  totalXp = 0,
  progressPercent,
  totalCompletedActivities = 0,
  maxSize = 420,
  className = ''
}: YggdrasilTree3DProps): React.JSX.Element {
  const { effectiveReducedMotion } = useShellPreferences();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderedSize, setRenderedSize] = useState<number>(Math.min(maxSize, 360));

  const stage = useMemo(
    () => computeTreeGrowthStage(level, totalXp, progressPercent, totalCompletedActivities),
    [level, totalXp, progressPercent, totalCompletedActivities]
  );

  const sculpture = useMemo(() => buildSculptedYggdrasil(stage), [stage]);

  // Responsive square container sizing (large hero centerpiece on desktop, zero overflow on 360px phones)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = (): void => {
      const width = el.clientWidth;
      if (width > 0) {
        setRenderedSize(Math.max(240, Math.min(maxSize, Math.floor(width))));
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxSize]);

  // Interactive multi-axis orbit drag + momentum inertia
  const dragRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    userRotX: 0,
    userRotY: 0,
    velX: 0,
    velY: 0
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = effectiveReducedMotion;
    const size = renderedSize;

    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    const startTime = performance.now();

    const drawFrame = (now: number): void => {
      const elapsed = (now - startTime) * 0.001;
      const drag = dragRef.current;

      if (!drag.dragging) {
        drag.userRotY += drag.velY;
        drag.userRotX += drag.velX;
        drag.velX *= 0.94;
        drag.velY *= 0.94;
      }

      // Continuous all-direction 3D orbital tumble (smooth Y spin + X pitch + subtle Z roll)
      const autoY = reduced ? 0.36 : elapsed * 0.42;
      const autoX = reduced ? 0.14 : Math.sin(elapsed * 0.35) * 0.44 + Math.cos(elapsed * 0.18) * 0.12;
      const autoZ = reduced ? -0.04 : Math.sin(elapsed * 0.24 + 0.9) * 0.22;

      const rx = autoX + drag.userRotX;
      const ry = autoY + drag.userRotY;
      const rz = autoZ;

      ctx.clearRect(0, 0, size, size);

      const cx = size * 0.5;
      const cy = size * 0.53;
      const scalePx = size * 0.39;
      const fov = 3.2;

      // 1. Subtle Observatory Halo & Precision Perimeter Compass Ring
      const outerR = size * 0.448;
      const innerR = size * 0.392;

      const aura = ctx.createRadialGradient(cx, cy, size * 0.03, cx, cy, innerR);
      aura.addColorStop(0, `rgba(204, 164, 102, ${(0.09 + stage.growthRatio * 0.06).toFixed(3)})`);
      aura.addColorStop(0.6, 'rgba(194, 162, 104, 0.025)');
      aura.addColorStop(1, 'rgba(194, 162, 104, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
      ctx.fill();

      // Restrained 72-degree alchemical compass ticks (subtle, never stealing focus from the tree)
      const tickCount = 72;
      ctx.lineCap = 'butt';
      for (let t = 0; t < tickCount; t += 1) {
        const angle = (t / tickCount) * Math.PI * 2 - Math.PI / 2;
        const isCardinal = t % 18 === 0;
        const isMajor = t % 9 === 0;
        const len = isCardinal ? size * 0.028 : isMajor ? size * 0.019 : size * 0.011;
        ctx.strokeStyle = isCardinal
          ? 'rgba(204, 164, 102, 0.78)'
          : isMajor
            ? 'rgba(204, 164, 102, 0.38)'
            : 'rgba(244, 242, 238, 0.16)';
        ctx.lineWidth = isCardinal ? 1.4 : 0.85;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * (outerR - len), cy + Math.sin(angle) * (outerR - len));
        ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
        ctx.stroke();
      }

      // Fine hairline orbital ring + live progress arc
      ctx.strokeStyle = 'rgba(244, 242, 238, 0.11)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
      ctx.stroke();

      const dialDrift = reduced ? 0 : elapsed * 0.1;
      const progArc = Math.max(0.28, (progressPercent / 100) * Math.PI * 1.15);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(232, 212, 168, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, innerR, -Math.PI * 0.38 + dialDrift, -Math.PI * 0.38 + dialDrift + progArc);
      ctx.stroke();

      // 2. Render Subtle Inner Structural Veins & 3D Astrolabe Orbit Rings (gives organic clarity)
      const projectedVeins = sculpture.veins.map((v) => {
        const ra = rotatePoint3D(v.a.x, v.a.y, v.a.z, rx, ry, rz);
        const rb = rotatePoint3D(v.b.x, v.b.y, v.b.z, rx, ry, rz);
        const pa = fov / (fov - ra.z);
        const pb = fov / (fov - rb.z);
        return {
          v,
          ax: cx + ra.x * scalePx * pa,
          ay: cy - ra.y * scalePx * pa,
          bx: cx + rb.x * scalePx * pb,
          by: cy - rb.y * scalePx * pb,
          zMid: (ra.z + rb.z) * 0.5,
          avgScale: (pa + pb) * 0.5
        };
      });
      projectedVeins.sort((a, b) => a.zMid - b.zMid);

      const sizeFactor = size / 380;
      ctx.lineCap = 'round';
      for (let i = 0; i < projectedVeins.length; i += 1) {
        const item = projectedVeins[i]!;
        const depthNorm = Math.max(0, Math.min(1, (item.zMid + 1.1) / 2.2));
        if (item.v.kind === 'orbit') {
          ctx.strokeStyle = `rgba(204, 164, 102, ${(0.08 + depthNorm * 0.24).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.55, item.v.width * item.avgScale * sizeFactor);
        } else if (item.v.kind === 'root') {
          ctx.strokeStyle = `rgba(186, 152, 108, ${(0.18 + depthNorm * 0.26).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, item.v.width * item.avgScale * sizeFactor * 0.65);
        } else {
          ctx.strokeStyle = `rgba(232, 218, 194, ${(0.22 + depthNorm * 0.34).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, item.v.width * item.avgScale * sizeFactor * 0.72);
        }
        ctx.beginPath();
        ctx.moveTo(item.ax, item.ay);
        ctx.lineTo(item.bx, item.by);
        ctx.stroke();
      }

      // 3. Project & Depth-Sort All 3D Micro-Square Voxel Particles Back-to-Front
      const projected = new Array<{
        x: number;
        y: number;
        z: number;
        pxSize: number;
        tone: Particle3D['tone'];
        alpha: number;
        glow: boolean;
      }>(sculpture.particles.length);

      for (let i = 0; i < sculpture.particles.length; i += 1) {
        const p = sculpture.particles[i]!;
        const r = rotatePoint3D(p.x, p.y, p.z, rx, ry, rz);
        const persp = fov / (fov - r.z);
        const depthNorm = Math.max(0, Math.min(1, (r.z + 1.1) / 2.2));
        projected[i] = {
          x: cx + r.x * scalePx * persp,
          y: cy - r.y * scalePx * persp,
          z: r.z,
          pxSize: Math.max(1.3, p.size * persp * sizeFactor * (0.74 + depthNorm * 0.42)),
          tone: p.tone,
          alpha: Math.min(1, p.alphaBase * (0.3 + depthNorm * 0.72)),
          glow: Boolean(p.glow && depthNorm > 0.52)
        };
      }

      projected.sort((a, b) => a.z - b.z);

      for (let i = 0; i < projected.length; i += 1) {
        const item = projected[i]!;
        const rgb = TONE_RGB[item.tone];
        if (item.glow) {
          const gr = item.pxSize * 3.2;
          const halo = ctx.createRadialGradient(item.x, item.y, 0, item.x, item.y, gr);
          halo.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(item.alpha * 0.48).toFixed(3)})`);
          halo.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(item.x, item.y, gr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${item.alpha.toFixed(3)})`;
        const half = item.pxSize * 0.5;
        ctx.fillRect(item.x - half, item.y - half, item.pxSize, item.pxSize);
      }

      if (!reduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    if (reduced) {
      drawFrame(startTime);
    } else {
      rafId = window.requestAnimationFrame(drawFrame);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [sculpture, stage.growthRatio, progressPercent, effectiveReducedMotion, renderedSize]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current.dragging = true;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    dragRef.current.velX = 0;
    dragRef.current.velY = 0;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    dragRef.current.userRotY += dx * 0.011;
    dragRef.current.userRotX += dy * 0.011;
    dragRef.current.velY = dx * 0.008;
    dragRef.current.velX = dy * 0.008;
  };

  const handlePointerUp = (): void => {
    dragRef.current.dragging = false;
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full flex flex-col items-center justify-center ${className}`}
      style={{ maxWidth: `${maxSize}px` }}
    >
      <canvas
        ref={canvasRef}
        width={renderedSize}
        height={renderedSize}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        aria-label={`Interactive 3D organic point-cloud Yggdrasil tree — Stage ${stage.roman} (${stage.name}), ${stage.canopyScalePercent}% canopy growth, Level ${level}`}
        role="img"
        style={{ width: `${renderedSize}px`, height: `${renderedSize}px` }}
        className="block select-none touch-none cursor-grab active:cursor-grabbing"
      />
      <div
        className="pointer-events-none -mt-[28px] z-10 inline-flex items-center gap-[6px] rounded-[var(--radius-sm)] border border-[rgba(244,242,238,0.12)] bg-[rgba(12,12,14,0.78)] backdrop-blur-md px-[11px] py-[4px] font-mono-telemetry text-[11px] tracking-[0.04em] text-[var(--ink-parchment)]"
        aria-hidden="true"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-[var(--gold-antique)]"
        >
          <path d="M1.5 6h9M3.5 4L1.5 6l2 2M8.5 4l2 2-2 2" />
        </svg>
        <span>Drag to orbit</span>
      </div>
    </div>
  );
}
