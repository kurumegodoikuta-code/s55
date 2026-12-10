import {PrismPreset, ResectionInput, StakeoutGuidance, SurveyPoint} from '../types/survey';

export const PRISM_PRESETS: PrismPreset[] = [
  {id: 'zero_prism', name: '標準プリズム (0mm)', kind: 'prism', constantMm: 0.0, defaultHt: 1.5},
  {id: 'trimble_360', name: 'Trimble 360° (+2mm)', kind: 'prism', constantMm: 2.0, defaultHt: 1.6},
  {id: 'mt1000', name: 'Trimble MT1000 (+10mm)', kind: 'prism', constantMm: 10.0, defaultHt: 1.8},
  {id: 'mini_30', name: '小型プリズム (-30mm)', kind: 'prism', constantMm: -30.0, defaultHt: 1.5},
  {id: 'dr_nonprism', name: 'ノンプリ DR (0mm)', kind: 'nonprism', constantMm: 0.0, defaultHt: 0.0, isNonPrism: true},
  {id: 'sheet_0', name: '反射シート (0mm)', kind: 'sheet', constantMm: 0.0, defaultHt: 1.5},
];

export const FEATURE_CODES = [
  '境界',
  '道路端',
  '中心線',
  '基準点',
  '構造物',
  '法肩',
  '法尻',
  'マンホール',
  '電柱',
  '側溝',
  '現況',
];

export const JAPAN_JGD_ZONES = Array.from({length: 19}, (_, idx) => ({
  zone: idx + 1,
  label: `第${idx + 1}系`,
}));

export function normalizeRad(rad: number): number {
  const twoPi = Math.PI * 2;
  let r = rad % twoPi;
  if (r < 0) r += twoPi;
  return r;
}

export function signedAngleDiffRad(target: number, current: number): number {
  let diff = normalizeRad(target) - normalizeRad(current);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToArcSec(rad: number): number {
  return (rad * 180 * 3600) / Math.PI;
}

export function formatDMS(rad: number, showSign = false): string {
  const isNeg = rad < 0;
  const totalSec = Math.round(Math.abs(radToDeg(rad)) * 3600);
  const deg = Math.floor(totalSec / 3600) % 360;
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  const sign = showSign ? (isNeg ? '-' : '+') : '';
  return `${sign}${String(deg).padStart(3, '0')}°${String(min).padStart(2, '0')}′${String(sec).padStart(2, '0')}″`;
}

export function formatAngleShort(rad: number): string {
  const totalSec = Math.round(radToDeg(normalizeRad(rad)) * 3600);
  const deg = Math.floor(totalSec / 3600) % 360;
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  return `${deg}°${String(min).padStart(2, '0')}′${String(sec).padStart(2, '0')}″`;
}

export function formatTiltDMS(arcSec: number, showSign = true): string {
  const safe = Number.isFinite(arcSec) ? arcSec : 0;
  const totalSec = Math.round(Math.abs(safe));
  const deg = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  const sign = !showSign || totalSec === 0 ? '' : safe < 0 ? '-' : '+';
  return `${sign}${deg}°${String(min).padStart(2, '0')}′${String(sec).padStart(2, '0')}″`;
}

export function calcPPM(tempC: number, pressureHpa: number): number {
  // Trimble S-Series standard refractive index correction
  const ppm = 279.66 - (106.01 * pressureHpa) / (273.15 + tempC);
  return Math.round(ppm * 10) / 10;
}

export function calcAzimuthAndDist(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number
): {azimuthRad: number; hd: number; sd: number; vd: number} {
  const dx = x2 - x1; // North
  const dy = y2 - y1; // East
  const dz = z2 - z1;
  const hd = Math.hypot(dx, dy);
  const sd = Math.hypot(hd, dz);
  const azimuthRad = normalizeRad(Math.atan2(dy, dx));
  return {azimuthRad, hd, sd, vd: dz};
}

export function calcPointFromPolar(params: {
  stationX: number;
  stationY: number;
  stationZ: number;
  hi: number;
  ht: number;
  haRad: number;
  vaRad: number;
  sd: number;
  zeroOffsetRad: number;
  scaleFactor?: number;
  prismConstMm?: number;
  ppm?: number;
  face?: 1 | 2;
  offsetOut?: number; // + 奥へ / - 手前へ
  offsetRight?: number; // + 右へ / - 左へ
  curvatureRefraction?: boolean;
}): {x: number; y: number; z: number; hd: number; vd: number; azimuthRad: number} {
  const {
    stationX,
    stationY,
    stationZ,
    hi,
    ht,
    haRad,
    vaRad,
    sd,
    zeroOffsetRad,
    scaleFactor = 1.0,
    prismConstMm = 0,
    ppm = 0,
    face = 1,
    offsetOut = 0,
    offsetRight = 0,
    curvatureRefraction = true,
  } = params;

  // Normalize Face 2 observation back to Face 1 equivalent
  const effHa = face === 2 ? normalizeRad(haRad - Math.PI) : normalizeRad(haRad);
  const effVa = face === 2 ? normalizeRad(Math.PI * 2 - vaRad) : normalizeRad(vaRad);

  const sdCorr = sd * (1 + ppm * 1e-6) + prismConstMm / 1000;
  const hdRaw = Math.abs(sdCorr * Math.sin(effVa));
  const hd = hdRaw * scaleFactor;
  // Standard Japan surveying Earth curvature & atmospheric refraction correction (k = 0.13, R = 6,371,000m)
  const crCorr = curvatureRefraction ? ((1 - 0.13) * hdRaw * hdRaw) / (2 * 6371000) : 0;
  const vd = sdCorr * Math.cos(effVa) + crCorr;
  const azimuthRad = normalizeRad(effHa + zeroOffsetRad);

  const ux = Math.cos(azimuthRad);
  const uy = Math.sin(azimuthRad);
  const rx = -Math.sin(azimuthRad);
  const ry = Math.cos(azimuthRad);

  const x = stationX + hd * ux + offsetOut * ux + offsetRight * rx;
  const y = stationY + hd * uy + offsetOut * uy + offsetRight * ry;
  const z = stationZ + hi + vd - ht;

  return {x, y, z, hd, vd, azimuthRad};
}

export function calcStakeoutGuidance(params: {
  stationX: number;
  stationY: number;
  stationZ: number;
  hi: number;
  ht: number;
  zeroOffsetRad: number;
  currentHaRad: number;
  currentHd: number;
  currentZ: number;
  target: SurveyPoint;
  scaleFactor?: number;
}): StakeoutGuidance {
  const {
    stationX,
    stationY,
    stationZ,
    hi,
    ht,
    zeroOffsetRad,
    currentHaRad,
    currentHd,
    currentZ,
    target,
    scaleFactor = 1.0,
  } = params;

  const {azimuthRad: targetAzimuthRad, hd: targetHdRaw} = calcAzimuthAndDist(
    stationX,
    stationY,
    stationZ,
    target.x,
    target.y,
    target.z
  );
  const targetHd = targetHdRaw * scaleFactor;
  const targetHaRad = normalizeRad(targetAzimuthRad - zeroOffsetRad);

  // Required Zenith VA to hit target elevation with current HI & HT
  const reqVd = target.z + ht - (stationZ + hi);
  const targetVaRad = normalizeRad(Math.atan2(targetHdRaw, reqVd));

  const dHaRad = signedAngleDiffRad(targetHaRad, currentHaRad);

  // Current prism position relative to target in station line-of-sight frame
  const currentAz = normalizeRad(currentHaRad + zeroOffsetRad);
  const curX = stationX + currentHd * Math.cos(currentAz);
  const curY = stationY + currentHd * Math.sin(currentAz);

  const dxToTarget = target.x - curX;
  const dyToTarget = target.y - curY;

  // Radial unit vector along station->target direction
  const ux = Math.cos(targetAzimuthRad);
  const uy = Math.sin(targetAzimuthRad);
  // Rightward perpendicular unit vector (clockwise 90 deg from Azimuth)
  const rx = -Math.sin(targetAzimuthRad);
  const ry = Math.cos(targetAzimuthRad);

  // From prism operator looking toward station:
  // inOut > 0 means target is farther from station than current prism ("奥へ" / Out)
  const inOut = dxToTarget * ux + dyToTarget * uy;
  // leftRight > 0 means target is to the right of current prism along station->target ray
  const leftRight = dxToTarget * rx + dyToTarget * ry;
  const cutFill = target.z - currentZ;
  const radialError = Math.hypot(dxToTarget, dyToTarget);

  return {
    targetPoint: target,
    targetAzimuthRad,
    targetHaRad,
    targetVaRad,
    targetHd,
    dHaRad,
    inOut,
    leftRight,
    cutFill,
    radialError,
  };
}

export function solveResection(
  observations: ResectionInput[],
  hi: number,
  scaleFactor = 1.0
): {
  stationX: number;
  stationY: number;
  stationZ: number;
  zeroOffsetRad: number;
  rmsXY: number;
  rmsZ: number;
  pointResiduals: Array<{pointName: string; dX: number; dY: number; dZ: number}>;
} | null {
  if (observations.length < 2) return null;

  // Compute local polar coords for each observed control point
  const obsData = observations.map((o) => {
    const hd = Math.abs(o.sd * Math.sin(o.vaRad)) * scaleFactor;
    const vd = o.sd * Math.cos(o.vaRad);
    return {
      ...o,
      hd,
      vd,
      lx: hd * Math.cos(o.haRad),
      ly: hd * Math.sin(o.haRad),
    };
  });

  // Centroids of control points and local observed vectors
  const n = obsData.length;
  const meanGX = obsData.reduce((s, p) => s + p.x, 0) / n;
  const meanGY = obsData.reduce((s, p) => s + p.y, 0) / n;
  const meanLX = obsData.reduce((s, p) => s + p.lx, 0) / n;
  const meanLY = obsData.reduce((s, p) => s + p.ly, 0) / n;

  // Solve 2D rigid rotation (Helmert without scale change) for zeroOffsetRad
  let num = 0;
  let den = 0;
  for (const p of obsData) {
    const dgx = p.x - meanGX;
    const dgy = p.y - meanGY;
    const dlx = p.lx - meanLX;
    const dly = p.ly - meanLY;
    num += dlx * dgy - dly * dgx;
    den += dlx * dgx + dly * dgy;
  }

  const zeroOffsetRad = normalizeRad(Math.atan2(num, den));
  const cosO = Math.cos(zeroOffsetRad);
  const sinO = Math.sin(zeroOffsetRad);

  // Station X, Y
  const stationX = meanGX - (meanLX * cosO - meanLY * sinO);
  const stationY = meanGY - (meanLX * sinO + meanLY * cosO);

  // Station Z average: Z0 = Z_pt - HI - VD + HT
  const zEstimates = obsData.map((p) => p.z - hi - p.vd + p.ht);
  const stationZ = zEstimates.reduce((s, z) => s + z, 0) / n;

  const pointResiduals = obsData.map((p) => {
    const calcX = stationX + (p.lx * cosO - p.ly * sinO);
    const calcY = stationY + (p.lx * sinO + p.ly * cosO);
    const calcZ = stationZ + hi + p.vd - p.ht;
    return {
      pointName: p.pointName,
      dX: calcX - p.x,
      dY: calcY - p.y,
      dZ: calcZ - p.z,
    };
  });

  const rmsXY = Math.sqrt(
    pointResiduals.reduce((s, r) => s + r.dX * r.dX + r.dY * r.dY, 0) / n
  );
  const rmsZ = Math.sqrt(pointResiduals.reduce((s, r) => s + r.dZ * r.dZ, 0) / n);

  return {
    stationX,
    stationY,
    stationZ,
    zeroOffsetRad,
    rmsXY,
    rmsZ,
    pointResiduals,
  };
}

export function calcPolygonArea(points: SurveyPoint[]): {areaM2: number; tsubo: number; perimeter: number} {
  if (points.length < 3) return {areaM2: 0, tsubo: 0, perimeter: 0};
  let sum = 0;
  let perimeter = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    sum += p1.x * p2.y - p2.x * p1.y;
    perimeter += Math.hypot(p2.x - p1.x, p2.y - p1.y);
  }
  const areaM2 = Math.abs(sum) / 2;
  return {
    areaM2,
    tsubo: areaM2 * 0.3025,
    perimeter,
  };
}

/**
 * 4点交点計算 (直線 P1-P2 と 直線 P3-P4 の交点)
 */
export function calcFourPointIntersection(
  p1: SurveyPoint,
  p2: SurveyPoint,
  p3: SurveyPoint,
  p4: SurveyPoint
): {x: number; y: number; z: number} | null {
  const a1 = p2.x - p1.x;
  const b1 = p2.y - p1.y;
  const a2 = p4.x - p3.x;
  const b2 = p4.y - p3.y;

  const det = a1 * b2 - b1 * a2;
  if (Math.abs(det) < 1e-9) return null; // 平行

  const dx = p3.x - p1.x;
  const dy = p3.y - p1.y;
  const t = (dx * b2 - dy * a2) / det;

  return {
    x: p1.x + t * a1,
    y: p1.y + t * b1,
    z: p1.z + t * (p2.z - p1.z),
  };
}

/**
 * 3点垂直計算 (P3 から 直線 P1-P2 への垂線の足と離れ距離)
 */
export function calcPerpendicularPoint(
  p1: SurveyPoint,
  p2: SurveyPoint,
  p3: SurveyPoint
): {x: number; y: number; z: number; distFromP1: number; offsetRight: number} | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return null;

  const len = Math.sqrt(lenSq);
  const ux = dx / len;
  const uy = dy / len;
  const rx = -uy;
  const ry = ux;

  const vx = p3.x - p1.x;
  const vy = p3.y - p1.y;

  const distFromP1 = vx * ux + vy * uy;
  const offsetRight = vx * rx + vy * ry;

  return {
    x: p1.x + distFromP1 * ux,
    y: p1.y + distFromP1 * uy,
    z: p1.z + (distFromP1 / len) * (p2.z - p1.z),
    distFromP1,
    offsetRight,
  };
}

/**
 * 延長点・オフセット点計算 (P1→P2 方向へ延長距離と左右オフセットから座標算出)
 */
export function calcExtensionOffset(
  p1: SurveyPoint,
  p2: SurveyPoint,
  distFromP1: number,
  offsetRight: number
): {x: number; y: number; z: number} | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;

  const ux = dx / len;
  const uy = dy / len;
  const rx = -uy;
  const ry = ux;

  return {
    x: p1.x + distFromP1 * ux + offsetRight * rx,
    y: p1.y + distFromP1 * uy + offsetRight * ry,
    z: p1.z + (distFromP1 / len) * (p2.z - p1.z),
  };
}

