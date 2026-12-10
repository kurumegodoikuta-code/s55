import React, {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  GitCommitHorizontal,
  Layers,
  Map as MapIcon,
  Menu,
  Minus,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackgroundMapType,
  BluetoothShutterConfig,
  CadMemo,
  CadStructure,
  CadStructureKind,
  EdmMode,
  JobPhoto,
  LineStyleType,
  MapOverlayConfig,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  FEATURE_CODES,
  formatDMS,
  formatTiltDMS,
  normalizeRad,
} from '../utils/surveyMath';
import {TargetBadgeButton} from './FieldPocketChrome';
import {StructureSectionModal} from './StructureSectionModal';
import {BACKGROUND_MAP_OPTIONS, SurveyPlanMap} from './SurveyPlanMap';
import {getActionShortLabel, normalizeShutterConfig} from '../utils/remoteShutter';

const POINT_PREFIX_PRESETS = [
  'P',
  'K',
  'T',
  'ST',
  'BM',
  'BP',
  'EP',
  'NO.',
  'H',
  'S',
  'G',
  'M',
  'A',
  'B',
  '',
];

export interface PreviewMeasureResult {
  pointName: string;
  haRad: number;
  vaRad: number;
  sd: number;
  hd: number;
  twoFaceCheck?: RawObservation['twoFaceCheck'];
  meas1: S5Telemetry;
  meas2?: S5Telemetry;
}

interface MeasureTopoPanelProps {
  jobName: string;
  points: SurveyPoint[];
  lines: SurveyLine[];
  memos?: CadMemo[];
  telemetry: S5Telemetry;
  simPrism: {x: number; y: number; z: number};
  station: StationSetup;
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  nextPointName: string;
  recentPoints: SurveyPoint[];
  observations: RawObservation[];
  coordDecimals: 3 | 4;
  defaultTwoFace: boolean;
  twoFaceToleranceSec?: number;
  tiltToleranceSec?: number;
  showElectronicLevel?: boolean;
  obsResultAutoClose1s: boolean;
  onChangeObsResultAutoClose1s: (val: boolean) => void;
  shutterConfig: BluetoothShutterConfig;
  isSimulator: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  onChangeHt: (ht: number) => void;
  onChangeNextPointName: (name: string) => void;
  onSetEdmMode: (mode: EdmMode) => void;
  onHSetZero: (targetHaDeg?: number) => void;
  onOpenStationSetup: () => void;
  onOpenTargetConfig?: () => void;
  onMoveStation: () => void;
  onMoveStationToPoint: (pt: SurveyPoint) => void;
  onMoveSimPrism: (x: number, y: number) => void;
  onAddLine: (line: Omit<SurveyLine, 'id'>) => void;
  onDeleteLine?: (lineId: string) => void;
  onAddMemo?: (memo: Omit<CadMemo, 'id' | 'createdAt'>) => void;
  onDeleteMemo?: (id: string) => void;
  onAddPointFromMap?: (pt: {x: number; y: number}) => void;
  onAddCadPolyline?: (
    coords: Array<{x: number; y: number}>,
    name: string,
    style: LineStyleType,
    closed?: boolean
  ) => void;
  onUpsertLine?: (line: SurveyLine) => void;
  onSyncParallelLines?: (payload: {
    baseLine?: {id: string; name: string; style: LineStyleType; pointIds: string[]};
    offsetLines: Array<{
      lineId: string;
      name: string;
      style: LineStyleType;
      points: Array<{id: string; name: string; x: number; y: number; z: number; code: string}>;
    }>;
  }) => void;
  onCompleteThreePointRect?: (params: {
    p1Id: string;
    p2Id: string;
    p3Id: string;
    p4: {name: string; x: number; y: number; z: number; code: string};
  }) => void;
  photos?: JobPhoto[];
  onOpenCamera?: () => void;
  onOpenCameraForPoint?: (pt: SurveyPoint) => void;
  onUnlinkPointPhotos?: (pt: SurveyPoint) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  onPreviewMeasure: (params: {
    pointName: string;
    code: string;
    twoFace: boolean;
    dimension: '2D' | '3D';
    obsMode?: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
  }) => Promise<PreviewMeasureResult>;
  onMeasureAndStore: (params: {
    pointName: string;
    code: string;
    twoFace: boolean;
    decrementName: boolean;
    dimension: '2D' | '3D';
    pattern: string;
    obsMode: 'HV' | 'HD' | 'SD';
    offsetOut?: number;
    offsetRight?: number;
    offsetZ?: number;
    preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
    preComputedCoord?: {x: number; y: number; z: number};
  }) => Promise<RawObservation | undefined>;
  onDeletePoint: (id: string) => void;
  structures?: CadStructure[];
  onAddStructure?: (params: {
    kind: CadStructureKind;
    x: number;
    y: number;
    topZ: number;
    pointId?: string;
    pointName?: string;
  }) => CadStructure;
  onUpdateStructure?: (updated: CadStructure) => void;
  onDeleteStructure?: (id: string) => void;
}

function computeOffsetPolylineCoords(
  coords: Array<{x: number; y: number; z: number}>,
  signedOffsetRight: number
): Array<{x: number; y: number; z: number}> {
  if (coords.length < 2) return [];
  const segNormals: Array<{nx: number; ny: number}> = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const dx = coords[i + 1].x - coords[i].x;
    const dy = coords[i + 1].y - coords[i].y;
    const len = Math.hypot(dx, dy) || 1;
    // Rightward unit normal along forward azimuth (dx=N, dy=E): (-dy/len, dx/len)
    segNormals.push({nx: -dy / len, ny: dx / len});
  }
  return coords.map((pt, i) => {
    let nx = 0;
    let ny = 0;
    let scale = 1;
    if (i === 0) {
      nx = segNormals[0].nx;
      ny = segNormals[0].ny;
    } else if (i === coords.length - 1) {
      nx = segNormals[segNormals.length - 1].nx;
      ny = segNormals[segNormals.length - 1].ny;
    } else {
      const n1 = segNormals[i - 1];
      const n2 = segNormals[i];
      const bx = n1.nx + n2.nx;
      const by = n1.ny + n2.ny;
      const bLen = Math.hypot(bx, by);
      if (bLen > 1e-4) {
        nx = bx / bLen;
        ny = by / bLen;
        const dot = nx * n1.nx + ny * n1.ny;
        scale = Math.min(2.5, Math.max(0.5, 1 / Math.max(0.35, dot)));
      } else {
        nx = n1.nx;
        ny = n1.ny;
      }
    }
    return {
      x: Number((pt.x + nx * signedOffsetRight * scale).toFixed(4)),
      y: Number((pt.y + ny * signedOffsetRight * scale).toFixed(4)),
      z: pt.z,
    };
  });
}

function stepNamePreview(current: string, delta: 1 | -1): string {
  const m = current.match(/^(.*?)(\d+)$/);
  if (!m) return delta > 0 ? `${current}1` : current;
  const prefix = m[1];
  const width = m[2].length;
  const nextNum = Math.max(1, parseInt(m[2], 10) + delta);
  return `${prefix}${String(nextNum).padStart(width, '0')}`;
}

function splitPointName(name: string): {prefix: string; numStr: string} {
  const m = name.match(/^(.*?)(\d+)$/);
  if (m) return {prefix: m[1], numStr: m[2]};
  return {prefix: name, numStr: ''};
}

export const MeasureTopoPanel: React.FC<MeasureTopoPanelProps> = ({
  jobName,
  points,
  lines,
  memos = [],
  telemetry,
  simPrism,
  station,
  scaleFactor,
  selectedPrism,
  ht,
  nextPointName,
  recentPoints,
  observations,
  coordDecimals,
  defaultTwoFace,
  twoFaceToleranceSec = 20,
  tiltToleranceSec = 30,
  showElectronicLevel = true,
  obsResultAutoClose1s,
  onChangeObsResultAutoClose1s,
  shutterConfig,
  isSimulator,
  zone = 2,
  curvatureRefraction = true,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  onChangeHt,
  onChangeNextPointName,
  onSetEdmMode,
  onHSetZero,
  onOpenStationSetup,
  onOpenTargetConfig,
  onMoveStation,
  onMoveStationToPoint,
  onMoveSimPrism,
  onAddLine,
  onDeleteLine,
  onAddMemo,
  onDeleteMemo,
  onAddPointFromMap,
  onAddCadPolyline,
  onUpsertLine,
  onSyncParallelLines,
  onCompleteThreePointRect,
  photos = [],
  onOpenCamera,
  onOpenCameraForPoint,
  onUnlinkPointPhotos,
  onTurnToPoint,
  onPreviewMeasure,
  onMeasureAndStore,
  onDeletePoint,
  structures = [],
  onAddStructure,
  onUpdateStructure,
  onDeleteStructure,
}) => {
  const [viewMode, setViewMode] = useState<'plot' | 'numeric'>('plot');
  const [showPointLabels, setShowPointLabels] = useState<boolean>(true);
  const [activeStructureId, setActiveStructureId] = useState<string | null>(null);
  const [mapModeReq, setMapModeReq] = useState<{
    mode:
      | 'pan'
      | 'turn_ts'
      | 'move_prism'
      | 'draw_line'
      | 'add_point'
      | 'draw_rect'
      | 'parallel_line'
      | 'delete_item'
      | 'add_memo'
      | 'link_photo'
      | 'place_structure';
    seq: number;
  } | null>(null);
  const [mapInteractionMode, setMapInteractionMode] = useState<string>('pan');
  const [dimension, setDimension] = useState<'2D' | '3D'>('3D');
  const [pattern, setPattern] = useState<'パターン1' | 'パターン2'>('パターン1');
  const [twoFace, setTwoFace] = useState<boolean>(defaultTwoFace);
  const [obsMode, setObsMode] = useState<'HV' | 'HD' | 'SD'>('SD');
  const [code, setCode] = useState<string>('境界');
  const [decrementName, setDecrementName] = useState<boolean>(false);

  // Header [⋮] menu & Condition modal & Result display mode (基本操作-80, 94〜95)
  const [showHeaderMenu, setShowHeaderMenu] = useState<boolean>(false);
  const [showConditionModal, setShowConditionModal] = useState<boolean>(false);
  const [obsResultDisplay, setObsResultDisplay] = useState<
    'show' | 'auto1s' | 'none' | 'on_exceed'
  >(obsResultAutoClose1s ? 'auto1s' : 'show');

  // Point-name edit modal (基本操作-92)
  const [showNameModal, setShowNameModal] = useState<boolean>(false);
  const [nameDraft, setNameDraft] = useState<string>(nextPointName);

  // CAD observation modes (線 / 点 / 平行線 / 矩形)
  const [obsCadMode, setObsCadMode] = useState<'point' | 'line' | 'parallel' | 'rect' | null>(null);
  const [activeLineSession, setActiveLineSession] = useState<{
    lineId: string;
    name: string;
    style: LineStyleType;
    pointIds: string[];
  } | null>(null);
  const [rectObsPoints, setRectObsPoints] = useState<
    Array<{id: string; name: string; x: number; y: number; z: number}>
  >([]);
  const [parallelPickTrigger, setParallelPickTrigger] = useState<number>(0);
  const [showParallelSetupModal, setShowParallelSetupModal] = useState<boolean>(false);
  const [parallelConfig, setParallelConfig] = useState<{
    drawBase: boolean;
    drawLine1: boolean;
    dist1Str: string;
    dir1: 'right' | 'left';
    drawLine2: boolean;
    dist2Str: string;
    dir2: 'right' | 'left';
  }>({
    drawBase: true,
    drawLine1: true,
    dist1Str: '0.70',
    dir1: 'right',
    drawLine2: false,
    dist2Str: '1.40',
    dir2: 'left',
  });
  const [parallelSession, setParallelSession] = useState<{
    baseLineId: string;
    line1Id: string;
    line2Id: string;
    basePoints: Array<{id: string; name: string; x: number; y: number; z: number}>;
  } | null>(null);

  // Special Observation (特殊観測: オフセット / 2点オフセット / 距離方向個別 / ポール)
  const [showSpecialDrawer, setShowSpecialDrawer] = useState(false);
  const [specialTab, setSpecialTab] = useState<'offset' | 'two_pt_offset' | 'pole' | 'split'>(
    'offset'
  );
  const [offsetDir, setOffsetDir] = useState<'out' | 'in' | 'left' | 'right'>('out');
  const [offsetDistStr, setOffsetDistStr] = useState<string>('0');
  const [offsetOut, setOffsetOut] = useState<number>(0);
  const [offsetRight, setOffsetRight] = useState<number>(0);
  const [poleVertOffset, setPoleVertOffset] = useState<number>(0);
  const [poleHorizOffset, setPoleHorizOffset] = useState<number>(0);

  // Two-Point Offset (2点オフセット / 隠蔽点・延長・オフセット)
  const [twoPtA, setTwoPtA] = useState<{x: number; y: number; z: number; sd: number} | null>(null);
  const [twoPtB, setTwoPtB] = useState<{x: number; y: number; z: number; sd: number} | null>(null);
  const [twoPtOriginMode, setTwoPtOriginMode] = useState<'from_p2' | 'from_p1'>('from_p2');
  const [twoPtDistStr, setTwoPtDistStr] = useState<string>('0.500');
  const [twoPtSideStr, setTwoPtSideStr] = useState<string>('0.000');
  const [twoPtHeightMode, setTwoPtHeightMode] = useState<'3d_line' | 'p2_z'>('3d_line');

  const applyOffsetSelection = (dir: 'out' | 'in' | 'left' | 'right', distStr: string) => {
    setOffsetDir(dir);
    setOffsetDistStr(distStr);
    const val = Math.max(0, parseFloat(distStr) || 0);
    if (dir === 'out') {
      setOffsetOut(val);
      setOffsetRight(0);
    } else if (dir === 'in') {
      setOffsetOut(-val);
      setOffsetRight(0);
    } else if (dir === 'right') {
      setOffsetOut(0);
      setOffsetRight(val);
    } else {
      setOffsetOut(0);
      setOffsetRight(-val);
    }
  };

  // Split angle/distance observation (基本操作-97 距離方向個別)
  const [splitDir, setSplitDir] = useState<{haRad: number; vaRad: number; face: 1 | 2} | null>(
    null
  );
  const [splitDist, setSplitDist] = useState<{
    sd: number;
    ppm: number;
    edmMode: EdmMode;
  } | null>(null);

  // Continuous Measurement (連続観測)
  const [isContinuous, setIsContinuous] = useState(false);
  const [continuousIntervalMs, setContinuousIntervalMs] = useState(2500);
  const continuousBusyRef = useRef(false);

  // Observation Result Confirmation Modal (HA / VA / SD / HD only)
  const [obsResultModal, setObsResultModal] = useState<{
    pointName: string;
    haRad: number;
    vaRad: number;
    sd: number;
    hd: number;
    twoFaceCheck?: RawObservation['twoFaceCheck'];
    mode: 'confirm' | 'auto1s';
    preview?: PreviewMeasureResult;
    measureParams?: {
      pointName: string;
      code: string;
      twoFace: boolean;
      decrementName: boolean;
      dimension: '2D' | '3D';
      pattern: string;
      obsMode: 'HV' | 'HD' | 'SD';
      offsetOut?: number;
      offsetRight?: number;
      offsetZ?: number;
      preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
      preComputedCoord?: {x: number; y: number; z: number};
    };
  } | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);

  const [lastNotice, setLastNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  const clearAutoCloseTimer = () => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  };

  const {prefix: currentPrefix, numStr: currentNumStr} = splitPointName(nextPointName);
  const prefixChoices = POINT_PREFIX_PRESETS.includes(currentPrefix)
    ? POINT_PREFIX_PRESETS
    : [currentPrefix, ...POINT_PREFIX_PRESETS];

  const handlePrefixSelect = (newPrefix: string) => {
    const baseNum = currentNumStr || '1';
    onChangeNextPointName(`${newPrefix}${baseNum}`);
  };

  const totalOffsetRight =
    (specialTab === 'offset' ? offsetRight : 0) +
    (specialTab === 'pole' ? poleHorizOffset : 0);
  const totalOffsetOut = specialTab === 'offset' ? offsetOut : 0;
  const totalOffsetZ = specialTab === 'pole' ? poleVertOffset : 0;
  const hasActiveOffset =
    Math.abs(totalOffsetRight) > 1e-4 ||
    Math.abs(totalOffsetOut) > 1e-4 ||
    Math.abs(totalOffsetZ) > 1e-4;

  const effectiveHaRad = specialTab === 'split' && splitDir ? splitDir.haRad : telemetry.haRad;
  const effectiveVaRad = specialTab === 'split' && splitDir ? splitDir.vaRad : telemetry.vaRad;
  const effectiveSd =
    obsMode === 'HV'
      ? 0
      : specialTab === 'split' && splitDist
      ? splitDist.sd
      : telemetry.sd;
  const effectiveFace = specialTab === 'split' && splitDir ? splitDir.face : telemetry.face;
  const twoPtSpanHd =
    twoPtA && twoPtB ? Math.hypot(twoPtB.x - twoPtA.x, twoPtB.y - twoPtA.y) : 0;
  const twoPtSpanSd =
    twoPtA && twoPtB
      ? Math.hypot(twoPtB.x - twoPtA.x, twoPtB.y - twoPtA.y, twoPtB.z - twoPtA.z)
      : 0;
  const twoPtResult = (() => {
    if (!twoPtA || !twoPtB || twoPtSpanSd < 0.005) return null;
    const dx = twoPtB.x - twoPtA.x;
    const dy = twoPtB.y - twoPtA.y;
    const dz = twoPtB.z - twoPtA.z;
    const dist = parseFloat(twoPtDistStr);
    const longDist = Number.isFinite(dist) ? dist : 0;
    const side = parseFloat(twoPtSideStr);
    const latDist = Number.isFinite(side) ? side : 0;
    const origin = twoPtOriginMode === 'from_p2' ? twoPtB : twoPtA;
    const ux2 = twoPtSpanHd >= 0.002 ? dx / twoPtSpanHd : 0;
    const uy2 = twoPtSpanHd >= 0.002 ? dy / twoPtSpanHd : 0;
    const rx = -uy2;
    const ry = ux2;
    let baseX: number;
    let baseY: number;
    let baseZ: number;
    if (twoPtHeightMode === '3d_line') {
      const ux3 = dx / twoPtSpanSd;
      const uy3 = dy / twoPtSpanSd;
      const uz3 = dz / twoPtSpanSd;
      baseX = origin.x + ux3 * longDist;
      baseY = origin.y + uy3 * longDist;
      baseZ = origin.z + uz3 * longDist;
    } else {
      baseX = origin.x + ux2 * longDist;
      baseY = origin.y + uy2 * longDist;
      baseZ = twoPtB.z;
    }
    return {
      x: Number((baseX + rx * latDist).toFixed(4)),
      y: Number((baseY + ry * latDist).toFixed(4)),
      z: Number((dimension === '2D' ? station.stationZ : baseZ).toFixed(4)),
    };
  })();

  const hasSplitCapture = specialTab === 'split' && (splitDir !== null || splitDist !== null);
  const hasTwoPtCapture =
    specialTab === 'two_pt_offset' && (twoPtA !== null || twoPtB !== null);
  const hasAnySpecialActive = hasActiveOffset || hasSplitCapture || hasTwoPtCapture;

  const previewCoord = calcPointFromPolar({
    stationX: station.stationX,
    stationY: station.stationY,
    stationZ: station.stationZ,
    hi: station.hi,
    ht,
    haRad: effectiveHaRad,
    vaRad: effectiveVaRad,
    sd: effectiveSd,
    zeroOffsetRad: station.backsightZeroOffsetRad,
    scaleFactor,
    prismConstMm: selectedPrism.constantMm,
    ppm: splitDist?.ppm ?? telemetry.ppm,
    face: effectiveFace,
    offsetOut: totalOffsetOut,
    offsetRight: totalOffsetRight,
    curvatureRefraction,
  });
  const previewZ = previewCoord.z + totalOffsetZ;

  const appendPointToCadMode = (
    pt: {id: string; name: string; x: number; y: number; z: number},
    advanceNextNameAfterRect: boolean
  ) => {
    if (obsCadMode === 'line') {
      const lineId = activeLineSession?.lineId ?? `ln_obs_${Date.now()}`;
      const lineName = activeLineSession?.name ?? `路線(${pt.name})`;
      const lineStyle: LineStyleType = activeLineSession?.style ?? 'boundary';
      const prevIds = activeLineSession?.pointIds ?? [];
      if (prevIds[prevIds.length - 1] === pt.id) return;
      const nextIds = [...prevIds, pt.id];
      setActiveLineSession({lineId, name: lineName, style: lineStyle, pointIds: nextIds});
      if (nextIds.length >= 2) {
        onUpsertLine?.({
          id: lineId,
          name: lineName,
          style: lineStyle,
          pointIds: nextIds,
        });
      }
      return;
    }

    if (obsCadMode === 'parallel' && parallelSession) {
      const prevBase = parallelSession.basePoints;
      if (prevBase[prevBase.length - 1]?.id === pt.id) return;
      const nextBasePts = [...prevBase, pt];
      setParallelSession({...parallelSession, basePoints: nextBasePts});
      if (nextBasePts.length >= 2) {
        const offsetLines: Array<{
          lineId: string;
          name: string;
          style: LineStyleType;
          points: Array<{id: string; name: string; x: number; y: number; z: number; code: string}>;
        }> = [];
        if (parallelConfig.drawLine1) {
          const d1 = Math.abs(parseFloat(parallelConfig.dist1Str) || 0.7);
          const signed1 = parallelConfig.dir1 === 'right' ? d1 : -d1;
          const off1 = computeOffsetPolylineCoords(nextBasePts, signed1);
          offsetLines.push({
            lineId: parallelSession.line1Id,
            name: `平行線1 (${d1.toFixed(2)}m${parallelConfig.dir1 === 'right' ? '右' : '左'})`,
            style: 'center',
            points: off1.map((c, idx) => ({
              id: `${parallelSession.line1Id}_p_${idx}`,
              name: `${nextBasePts[idx].name}_1`,
              x: c.x,
              y: c.y,
              z: c.z,
              code: '平行線',
            })),
          });
        }
        if (parallelConfig.drawLine2) {
          const d2 = Math.abs(parseFloat(parallelConfig.dist2Str) || 1.4);
          const signed2 = parallelConfig.dir2 === 'right' ? d2 : -d2;
          const off2 = computeOffsetPolylineCoords(nextBasePts, signed2);
          offsetLines.push({
            lineId: parallelSession.line2Id,
            name: `平行線2 (${d2.toFixed(2)}m${parallelConfig.dir2 === 'right' ? '右' : '左'})`,
            style: 'structure',
            points: off2.map((c, idx) => ({
              id: `${parallelSession.line2Id}_p_${idx}`,
              name: `${nextBasePts[idx].name}_2`,
              x: c.x,
              y: c.y,
              z: c.z,
              code: '平行線',
            })),
          });
        }
        onSyncParallelLines?.({
          baseLine: parallelConfig.drawBase
            ? {
                id: parallelSession.baseLineId,
                name: `基準線(${nextBasePts[0].name})`,
                style: 'road',
                pointIds: nextBasePts.map((p) => p.id),
              }
            : undefined,
          offsetLines,
        });
      }
      return;
    }

    if (obsCadMode === 'rect') {
      if (rectObsPoints.some((rp) => rp.id === pt.id)) return;
      const nextRect = [...rectObsPoints, pt];
      if (nextRect.length < 3) {
        setRectObsPoints(nextRect);
      } else {
        const [p1, p2, p3] = nextRect;
        const p4x = Number((p1.x + (p3.x - p2.x)).toFixed(4));
        const p4y = Number((p1.y + (p3.y - p2.y)).toFixed(4));
        const p4z = Number(((p1.z + p3.z) / 2).toFixed(4));
        const p4Name = advanceNextNameAfterRect
          ? stepNamePreview(pt.name, decrementName ? -1 : 1)
          : nextPointName;
        onCompleteThreePointRect?.({
          p1Id: p1.id,
          p2Id: p2.id,
          p3Id: p3.id,
          p4: {name: p4Name, x: p4x, y: p4y, z: p4z, code},
        });
        onChangeNextPointName(stepNamePreview(p4Name, decrementName ? -1 : 1));
        setRectObsPoints([]);
        setLastNotice(`矩形(${p1.name}〜${p4Name})を自動作成しました`);
        window.setTimeout(() => setLastNotice(null), 2600);
      }
    }
  };

  const applyPostObsCadAction = (stored: RawObservation | undefined) => {
    if (!stored || !stored.pointId || obsMode === 'HV') return;
    appendPointToCadMode(
      {
        id: stored.pointId,
        name: stored.targetName,
        x: stored.x,
        y: stored.y,
        z: stored.z,
      },
      true
    );
  };

  const handleTapPointInCadMode = (pt: SurveyPoint) => {
    appendPointToCadMode(
      {
        id: pt.id,
        name: pt.name,
        x: pt.x,
        y: pt.y,
        z: pt.z,
      },
      false
    );
  };

  const buildCurrentMeasureParams = () => {
    const ptName =
      nextPointName.trim() || `P${String(recentPoints.length + 1).padStart(3, '0')}`;
    const combinedSplitMeas: S5Telemetry | undefined =
      specialTab === 'split' && (splitDir !== null || splitDist !== null)
        ? {
            ...telemetry,
            haRad: splitDir ? splitDir.haRad : telemetry.haRad,
            vaRad: splitDir ? splitDir.vaRad : telemetry.vaRad,
            face: splitDir ? splitDir.face : telemetry.face,
            sd: splitDist ? splitDist.sd : telemetry.sd,
            ppm: splitDist ? splitDist.ppm : telemetry.ppm,
            edmMode: splitDist ? splitDist.edmMode : telemetry.edmMode,
          }
        : undefined;
    return {
      pointName: ptName,
      code,
      twoFace,
      decrementName,
      dimension,
      pattern,
      obsMode,
      offsetOut: totalOffsetOut,
      offsetRight: totalOffsetRight,
      offsetZ: totalOffsetZ,
      preMeasured: combinedSplitMeas ? {meas1: combinedSplitMeas} : undefined,
    };
  };

  const executeMeasureAndOpenAutoModal = async (show1sModal: boolean) => {
    const params = buildCurrentMeasureParams();
    const stored = await onMeasureAndStore(params);
    applyPostObsCadAction(stored);
    if (specialTab === 'split' && (splitDir || splitDist)) {
      setSplitDir(null);
      setSplitDist(null);
    }
    if (show1sModal && stored) {
      clearAutoCloseTimer();
      setObsResultModal({
        pointName: stored.targetName,
        haRad: stored.haRad,
        vaRad: stored.vaRad,
        sd: stored.sd,
        hd: stored.hd,
        twoFaceCheck: stored.twoFaceCheck,
        mode: 'auto1s',
      });
      autoCloseTimerRef.current = window.setTimeout(() => {
        setObsResultModal(null);
        autoCloseTimerRef.current = null;
      }, 1000);
    }
    setLastNotice(
      obsMode === 'HV'
        ? `${params.pointName} の角度を記録しました`
        : hasActiveOffset
        ? `${params.pointName} をオフセット補正付きで記録`
        : `${params.pointName} を記録しました`
    );
    window.setTimeout(() => setLastNotice(null), 2200);
  };

  const handleTwoPtRecordDirect = async () => {
    clearAutoCloseTimer();
    if (!twoPtResult) {
      setLastNotice('第1点(P1)・第2点(P2)を観測してください (2点間5mm以上)');
      window.setTimeout(() => setLastNotice(null), 2600);
      return;
    }
    const ptName =
      nextPointName.trim() || `P${String(recentPoints.length + 1).padStart(3, '0')}`;
    const twoPtParams = {
      pointName: ptName,
      code,
      twoFace: false,
      decrementName,
      dimension,
      pattern,
      obsMode: 'SD' as const,
      preComputedCoord: twoPtResult,
    };

    if (obsResultDisplay === 'show') {
      const inv = calcAzimuthAndDist(
        station.stationX,
        station.stationY,
        station.stationZ,
        twoPtResult.x,
        twoPtResult.y,
        twoPtResult.z
      );
      const vdInv = twoPtResult.z + ht - (station.stationZ + station.hi);
      const hdInv = inv.hd;
      const sdInv = Math.hypot(hdInv, vdInv);
      const haInv = normalizeRad(inv.azimuthRad - station.backsightZeroOffsetRad);
      const vaInv = normalizeRad(Math.atan2(hdInv, vdInv));
      setObsResultModal({
        pointName: ptName,
        haRad: haInv,
        vaRad: vaInv,
        sd: sdInv,
        hd: hdInv,
        mode: 'confirm',
        measureParams: twoPtParams,
      });
      return;
    }

    const stored = await onMeasureAndStore(twoPtParams);
    applyPostObsCadAction(stored);
    setTwoPtA(null);
    setTwoPtB(null);
    if (obsResultDisplay === 'auto1s' && stored) {
      clearAutoCloseTimer();
      setObsResultModal({
        pointName: stored.targetName,
        haRad: stored.haRad,
        vaRad: stored.vaRad,
        sd: stored.sd,
        hd: stored.hd,
        twoFaceCheck: stored.twoFaceCheck,
        mode: 'auto1s',
      });
      autoCloseTimerRef.current = window.setTimeout(() => {
        setObsResultModal(null);
        autoCloseTimerRef.current = null;
      }, 1000);
    }
    setLastNotice(`${ptName} を2点オフセットで記録しました`);
    window.setTimeout(() => setLastNotice(null), 2400);
  };

  const handleMeasureClick = async () => {
    clearAutoCloseTimer();
    if (specialTab === 'two_pt_offset' && (showSpecialDrawer || twoPtA || twoPtB)) {
      await handleTwoPtRecordDirect();
      return;
    }
    const isSplitReady = specialTab === 'split' && (splitDir !== null || splitDist !== null);

    if (isContinuous || obsResultDisplay === 'none') {
      await executeMeasureAndOpenAutoModal(false);
      return;
    }

    if (obsResultDisplay === 'auto1s') {
      await executeMeasureAndOpenAutoModal(!isContinuous);
      return;
    }

    const params = buildCurrentMeasureParams();
    let preview: PreviewMeasureResult;
    if (isSplitReady && params.preMeasured) {
      const m1 = params.preMeasured.meas1;
      const c1 = calcPointFromPolar({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: station.hi,
        ht,
        haRad: m1.haRad,
        vaRad: m1.vaRad,
        sd: m1.sd,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: m1.ppm,
        face: m1.face,
        curvatureRefraction,
      });
      preview = {
        pointName: params.pointName,
        haRad: m1.haRad,
        vaRad: m1.vaRad,
        sd: m1.sd,
        hd: c1.hd,
        meas1: m1,
      };
    } else {
      preview = await onPreviewMeasure(params);
    }

    if (obsResultDisplay === 'on_exceed' && (!preview.twoFaceCheck || !preview.twoFaceCheck.exceeded)) {
      const stored = await onMeasureAndStore({
        ...params,
        preMeasured: {meas1: preview.meas1, meas2: preview.meas2},
      });
      applyPostObsCadAction(stored);
      if (isSplitReady) {
        setSplitDir(null);
        setSplitDist(null);
      }
      setLastNotice(`${params.pointName} を記録しました`);
      window.setTimeout(() => setLastNotice(null), 2200);
      return;
    }

    setObsResultModal({
      pointName: preview.pointName,
      haRad: preview.haRad,
      vaRad: preview.vaRad,
      sd: preview.sd,
      hd: preview.hd,
      twoFaceCheck: preview.twoFaceCheck,
      mode: 'confirm',
      preview,
      measureParams: params,
    });
  };

  const handleConfirmObsResult = async () => {
    if (!obsResultModal?.measureParams) return;
    const {measureParams, preview} = obsResultModal;
    setObsResultModal(null);
    const stored = await onMeasureAndStore(
      measureParams.preComputedCoord
        ? measureParams
        : preview
        ? {
            ...measureParams,
            preMeasured: {
              meas1: preview.meas1,
              meas2: preview.meas2,
            },
          }
        : measureParams
    );
    applyPostObsCadAction(stored);
    if (specialTab === 'split' && (splitDir || splitDist)) {
      setSplitDir(null);
      setSplitDist(null);
    }
    if (measureParams.preComputedCoord) {
      setTwoPtA(null);
      setTwoPtB(null);
    }
    setLastNotice(
      measureParams.obsMode === 'HV'
        ? `${measureParams.pointName} の角度を記録しました`
        : measureParams.preComputedCoord
        ? `${measureParams.pointName} を2点オフセットで記録しました`
        : `${measureParams.pointName} を記録しました`
    );
    window.setTimeout(() => setLastNotice(null), 2200);
  };

  const handleRemeasure = async () => {
    setObsResultModal(null);
    await handleMeasureClick();
  };

  const handleCaptureSplitDirection = () => {
    setSplitDir({
      haRad: telemetry.haRad,
      vaRad: telemetry.vaRad,
      face: telemetry.face,
    });
    setLastNotice('角度(方向)を保持しました');
    window.setTimeout(() => setLastNotice(null), 1800);
  };

  const handleCaptureSplitDistance = async () => {
    const res = await onPreviewMeasure({
      pointName: nextPointName,
      code,
      twoFace: false,
      dimension,
      obsMode: 'SD',
    });
    setSplitDist({
      sd: res.meas1.sd,
      ppm: res.meas1.ppm,
      edmMode: res.meas1.edmMode,
    });
    setLastNotice(`距離 (${res.meas1.sd.toFixed(coordDecimals)}m) を保持しました`);
    window.setTimeout(() => setLastNotice(null), 1800);
  };

  const handleCaptureTwoPtPoint = async (slot: 1 | 2) => {
    const res = await onPreviewMeasure({
      pointName: slot === 1 ? 'OFF_P1' : 'OFF_P2',
      code,
      twoFace: false,
      dimension,
      obsMode: 'SD',
    });
    const m = res.meas1;
    const c = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hi,
      ht,
      haRad: m.haRad,
      vaRad: m.vaRad,
      sd: m.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: m.ppm,
      face: m.face,
      curvatureRefraction,
    });
    const pt = {
      x: Number(c.x.toFixed(4)),
      y: Number(c.y.toFixed(4)),
      z: Number((dimension === '2D' ? station.stationZ : c.z).toFixed(4)),
      sd: m.sd,
    };
    if (slot === 1) {
      setTwoPtA(pt);
    } else {
      setTwoPtB(pt);
    }
    setLastNotice(
      `第${slot}点(P${slot})を取得しました (SD ${m.sd.toFixed(coordDecimals)}m)`
    );
    window.setTimeout(() => setLastNotice(null), 2000);
  };

  const handleSelectCadObsMode = (mode: 'point' | 'line' | 'parallel' | 'rect') => {
    if (mode === 'parallel') {
      setShowParallelSetupModal(true);
      return;
    }
    if (obsCadMode === mode) {
      setObsCadMode(null);
      setActiveLineSession(null);
      setRectObsPoints([]);
      return;
    }
    setObsCadMode(mode);
    setParallelSession(null);
    setRectObsPoints([]);
    if (mode === 'line') {
      setActiveLineSession({
        lineId: `ln_obs_${Date.now()}`,
        name: `路線(${nextPointName})`,
        style: 'boundary',
        pointIds: [],
      });
    } else {
      setActiveLineSession(null);
    }
  };

  const handleChangeCadLineStyle = (style: LineStyleType) => {
    if (!activeLineSession) return;
    const updated = {...activeLineSession, style};
    setActiveLineSession(updated);
    if (updated.pointIds.length >= 2) {
      onUpsertLine?.({
        id: updated.lineId,
        name: updated.name,
        style: updated.style,
        pointIds: updated.pointIds,
      });
    }
  };

  const handleUndoCadLineVertex = () => {
    if (!activeLineSession || activeLineSession.pointIds.length === 0) return;
    const nextIds = activeLineSession.pointIds.slice(0, -1);
    setActiveLineSession({...activeLineSession, pointIds: nextIds});
    if (nextIds.length >= 2) {
      onUpsertLine?.({
        id: activeLineSession.lineId,
        name: activeLineSession.name,
        style: activeLineSession.style,
        pointIds: nextIds,
      });
    } else {
      onDeleteLine?.(activeLineSession.lineId);
    }
  };

  const handleCloseCadLinePolygon = () => {
    if (!activeLineSession || activeLineSession.pointIds.length < 3) return;
    const closedIds = [...activeLineSession.pointIds, activeLineSession.pointIds[0]];
    onUpsertLine?.({
      id: activeLineSession.lineId,
      name: `${activeLineSession.name}(閉合)`,
      style: activeLineSession.style,
      pointIds: closedIds,
    });
    setActiveLineSession({
      lineId: `ln_obs_${Date.now()}`,
      name: `路線(${nextPointName})`,
      style: activeLineSession.style,
      pointIds: [],
    });
    setLastNotice('閉合結線を作成しました');
    window.setTimeout(() => setLastNotice(null), 2200);
  };

  const handleStartLineFromPoint = (pt: SurveyPoint) => {
    setObsCadMode('line');
    setParallelSession(null);
    setRectObsPoints([]);
    setActiveLineSession({
      lineId: `ln_obs_${Date.now()}`,
      name: `路線(${pt.name})`,
      style: 'boundary',
      pointIds: [pt.id],
    });
    setLastNotice(`「${pt.name}」から結線を開始 — 次の点をタップまたは観測`);
    window.setTimeout(() => setLastNotice(null), 2400);
  };

  const handleClearCadObsMode = () => {
    setObsCadMode(null);
    setActiveLineSession(null);
    setParallelSession(null);
    setRectObsPoints([]);
  };

  const getCadObsModeLabel = (): string | undefined => {
    if (!obsCadMode) return undefined;
    if (obsCadMode === 'point') return '点観測';
    if (obsCadMode === 'line') {
      const cnt = activeLineSession?.pointIds.length ?? 0;
      return `線 (${cnt}点)`;
    }
    if (obsCadMode === 'parallel') {
      const cnt = parallelSession?.basePoints.length ?? 0;
      return `平行 (${cnt}点)`;
    }
    if (obsCadMode === 'rect') {
      return `矩形 (${rectObsPoints.length}/3)`;
    }
    return undefined;
  };

  // Continuous timer loop
  useEffect(() => {
    if (!isContinuous) return;
    const id = window.setInterval(async () => {
      if (continuousBusyRef.current || telemetry.isMeasuring) return;
      continuousBusyRef.current = true;
      try {
        await executeMeasureAndOpenAutoModal(false);
      } finally {
        continuousBusyRef.current = false;
      }
    }, Math.max(1200, continuousIntervalMs));
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isContinuous, continuousIntervalMs, nextPointName, code, twoFace, dimension, obsMode]);

  const isFineMode = telemetry.edmMode !== 'TRK';
  const lastObs = observations[0];
  const tiltAlert =
    Boolean(telemetry.tiltOutOfRange) ||
    (showElectronicLevel &&
      Math.hypot(telemetry.tiltXSec, telemetry.tiltYSec) > Math.max(1, tiltToleranceSec));
  const isStationReady = station.isOriented && station.setupConfirmed !== false;

  const triggerMapMode = (
    mode:
      | 'pan'
      | 'turn_ts'
      | 'move_prism'
      | 'draw_line'
      | 'add_point'
      | 'draw_rect'
      | 'parallel_line'
      | 'delete_item'
      | 'add_memo'
      | 'link_photo'
      | 'place_structure'
  ) => {
    setViewMode('plot');
    setMapModeReq((prev) => ({mode, seq: (prev?.seq ?? 0) + 1}));
  };

  return (
    <div className="h-full flex flex-col justify-between bg-[#F8FAFC] text-slate-900">
      {/* Sub-Header Bar: Large Prefix / Number / Code (no dropdown carets) + Unified [≡] Menu */}
      <div className="bg-white border-b border-slate-200 px-2 py-1.5 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {/* Prefix Selector (no dropdown arrow) */}
          <select
            aria-label="点名接頭語"
            value={currentPrefix}
            onChange={(e) => handlePrefixSelect(e.target.value)}
            className="appearance-none h-10 min-w-[44px] px-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 font-mono text-sm font-extrabold text-slate-900 text-center shrink-0 cursor-pointer"
          >
            {prefixChoices.map((p) => (
              <option key={p || '__none__'} value={p}>
                {p === '' ? '(無)' : p}
              </option>
            ))}
          </select>

          {/* Enlarged Point Number Stepper (Tap Digits to Edit Directly) */}
          <div className="flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => onChangeNextPointName(stepNamePreview(nextPointName, -1))}
              aria-label="番号を1減らす"
              className="w-9 h-10 bg-slate-100 hover:bg-slate-200 border-r border-slate-300 flex items-center justify-center text-slate-700"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setNameDraft(nextPointName);
                setShowNameModal(true);
              }}
              aria-label="点名を入力"
              title="クリックして点名・番号を入力"
              className="min-w-[50px] sm:min-w-[58px] h-10 px-2.5 bg-white hover:bg-amber-50 font-mono text-sm font-extrabold text-[#92400E] text-center"
            >
              {currentNumStr || nextPointName}
            </button>
            <button
              type="button"
              onClick={() => onChangeNextPointName(stepNamePreview(nextPointName, 1))}
              aria-label="番号を1増やす"
              className="w-9 h-10 bg-slate-100 hover:bg-slate-200 border-l border-slate-300 flex items-center justify-center text-slate-700"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Inline Feature Code Selector (no dropdown arrow) */}
          <select
            aria-label="点コード"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="appearance-none h-10 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs sm:text-sm font-bold text-[#92400E] text-center min-w-[56px] flex-1 max-w-[110px] truncate cursor-pointer"
          >
            {FEATURE_CODES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* Moved [≡] Unified CAD & Observation Menu Button */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowHeaderMenu((v) => !v)}
            aria-label="メニュー"
            aria-expanded={showHeaderMenu}
            className={`w-11 h-10 rounded-xl border flex items-center justify-center transition-colors shadow-2xs ${
              showHeaderMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
            }`}
          >
            {showHeaderMenu ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          {showHeaderMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowHeaderMenu(false)}
              />
              <div className="absolute right-0 top-11 z-40 w-[264px] rounded-2xl bg-white border border-slate-300 shadow-2xl p-2.5 space-y-2.5 text-xs text-slate-900">
                {/* 3x3 CAD Tools Grid */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setViewMode('plot');
                      if (mapInteractionMode !== 'pan') triggerMapMode('pan');
                      handleSelectCadObsMode('line');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                      obsCadMode === 'line'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <GitCommitHorizontal
                      className={`w-4 h-4 ${
                        obsCadMode === 'line' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>線</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setViewMode('plot');
                      if (mapInteractionMode !== 'pan') triggerMapMode('pan');
                      handleSelectCadObsMode('point');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                      obsCadMode === 'point'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Crosshair
                      className={`w-4 h-4 ${
                        obsCadMode === 'point' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>点</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setViewMode('plot');
                      if (mapInteractionMode !== 'pan') triggerMapMode('pan');
                      handleSelectCadObsMode('rect');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                      obsCadMode === 'rect'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Square
                      className={`w-4 h-4 ${
                        obsCadMode === 'rect' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>矩形</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      setViewMode('plot');
                      if (mapInteractionMode !== 'pan') triggerMapMode('pan');
                      handleSelectCadObsMode('parallel');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                      obsCadMode === 'parallel'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Copy
                      className={`w-4 h-4 ${
                        obsCadMode === 'parallel' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>平行</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      triggerMapMode('delete_item');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors ${
                      mapInteractionMode === 'delete_item'
                        ? 'bg-red-600 border-red-600 text-white'
                        : 'bg-slate-50 border-slate-200 hover:bg-red-50 text-slate-800'
                    }`}
                  >
                    <Trash2
                      className={`w-4 h-4 ${
                        mapInteractionMode === 'delete_item' ? 'text-white' : 'text-red-500'
                      }`}
                    />
                    <span>削除</span>
                  </button>

                  <button
                    type="button"
                    disabled={!onAddMemo}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (mapInteractionMode === 'add_memo') {
                        triggerMapMode('pan');
                      } else {
                        if (obsCadMode) handleClearCadObsMode();
                        triggerMapMode('add_memo');
                      }
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'add_memo'
                        ? 'bg-amber-600 border-amber-600 text-white'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Pencil
                      className={`w-4 h-4 ${
                        mapInteractionMode === 'add_memo' ? 'text-white' : 'text-amber-600'
                      }`}
                    />
                    <span>メモ</span>
                  </button>

                  <button
                    type="button"
                    disabled={!onOpenCameraForPoint && !onOpenCamera}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (onOpenCameraForPoint) {
                        triggerMapMode('link_photo');
                      } else {
                        onOpenCamera?.();
                      }
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'link_photo'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-slate-50 border-slate-200 hover:bg-emerald-50 text-slate-800'
                    }`}
                  >
                    <Camera
                      className={`w-4 h-4 ${
                        mapInteractionMode === 'link_photo' ? 'text-white' : 'text-emerald-600'
                      }`}
                    />
                    <span>リンク</span>
                  </button>

                  <button
                    type="button"
                    disabled={!onTurnToPoint}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      triggerMapMode('turn_ts');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'turn_ts'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Compass
                      className={`w-4 h-4 ${
                        mapInteractionMode === 'turn_ts' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>TS旋回</span>
                  </button>

                  <button
                    type="button"
                    disabled={!onAddStructure}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (obsCadMode) handleClearCadObsMode();
                      triggerMapMode('place_structure');
                    }}
                    className={`min-h-[54px] p-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                      mapInteractionMode === 'place_structure'
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 border-slate-200 hover:bg-amber-50 text-slate-800'
                    }`}
                  >
                    <Layers
                      className={`w-4 h-4 ${
                        mapInteractionMode === 'place_structure' ? 'text-slate-950' : 'text-[#B45309]'
                      }`}
                    />
                    <span>構造物</span>
                  </button>
                </div>

                {/* Single Station Action: 器械設置 (未設置時) / 器械点移動 (設置後) */}
                <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (isStationReady) {
                        onMoveStation();
                      } else {
                        onOpenStationSetup();
                      }
                    }}
                    className={`w-full min-h-[42px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                      isStationReady
                        ? 'bg-amber-50 hover:bg-amber-100 border-[#CA8A04] text-[#92400E]'
                        : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                    }`}
                  >
                    {isStationReady ? (
                      <>
                        <ArrowLeftRight className="w-4 h-4" />
                        <span>器械点移動</span>
                      </>
                    ) : (
                      <>
                        <Compass className="w-4 h-4" />
                        <span>器械設置</span>
                      </>
                    )}
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        setIsContinuous((v) => !v);
                      }}
                      className={`min-h-[40px] px-2 rounded-xl border font-bold text-[11px] flex items-center justify-center gap-1 ${
                        isContinuous
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
                      }`}
                    >
                      {isContinuous ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 text-[#B45309]" />}
                      <span>{isContinuous ? '連続停止' : '連続観測'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        setShowConditionModal(true);
                      }}
                      className="min-h-[40px] px-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-[11px] flex items-center justify-center gap-1"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-600" />
                      <span>条件</span>
                    </button>
                  </div>
                </div>

                {/* Background Map & Plot Label Visibility */}
                <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                  {onChangeBackgroundMap && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600 shrink-0">
                        背景地図
                      </span>
                      <select
                        aria-label="背景地図を選択"
                        value={backgroundMap}
                        onChange={(e) =>
                          onChangeBackgroundMap(e.target.value as BackgroundMapType)
                        }
                        className="flex-1 min-w-0 h-9 px-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800"
                      >
                        {BACKGROUND_MAP_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPointLabels((v) => !v)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center justify-between"
                  >
                    <span>プロット点名</span>
                    <span className="flex items-center gap-1 text-[#92400E]">
                      {showPointLabels ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>表示</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500">非表示</span>
                        </>
                      )}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Single CAD平面 <-> 数値詳細 Toggle Button & Live Telemetry Bar */}
      <div className="bg-slate-50 border-b border-slate-200 px-2 py-1 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setViewMode((v) => (v === 'plot' ? 'numeric' : 'plot'))}
          title="クリックでCAD平面 / 数値詳細を切替"
          className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shadow-2xs transition-colors shrink-0 ${
            viewMode === 'plot'
              ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
              : 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
          }`}
        >
          {viewMode === 'plot' ? (
            <MapIcon className="w-4 h-4" />
          ) : (
            <SlidersHorizontal className="w-4 h-4" />
          )}
          <span>{viewMode === 'plot' ? 'CAD平面' : '数値詳細'}</span>
          <ArrowLeftRight className="w-3.5 h-3.5 opacity-75" />
        </button>

        {/* Live H/V/D Compact Ticker */}
        <div className="flex items-center gap-1.5 font-mono text-[10.5px] sm:text-[11px] tabular-nums truncate">
          <span className="text-slate-600 truncate">
            H <strong className="text-slate-900">{formatDMS(normalizeRad(telemetry.haRad))}</strong>
          </span>
          <span className="hidden sm:inline text-slate-600 shrink-0">
            V <strong className="text-slate-900">{formatDMS(normalizeRad(telemetry.vaRad))}</strong>
          </span>
          <span className="text-[#92400E] font-extrabold shrink-0">
            {obsMode === 'HV'
              ? '角度'
              : `${obsMode === 'HD' ? 'HD' : 'SD'} ${(obsMode === 'HD' ? previewCoord.hd : telemetry.sd).toFixed(coordDecimals)}m`}
          </span>
        </div>
      </div>

      {!station.isOriented && (
        <div className="bg-amber-50 border-b border-amber-300 px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] text-amber-900 shrink-0">
          <div className="flex items-center gap-1 font-bold min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">器械移動中 ({station.stationName}): 後視方位未確定</span>
          </div>
          <button
            type="button"
            onClick={onOpenStationSetup}
            className="min-h-[26px] px-2 rounded bg-amber-600 text-white text-[10px] font-bold shrink-0"
          >
            後視設定へ
          </button>
        </div>
      )}

      {/* Body */}
      {viewMode === 'plot' ? (
        <div className="flex-1 min-h-0 flex flex-col bg-white">
          <div className="flex-1 min-h-0 bg-white">
            <SurveyPlanMap
              points={points}
              lines={lines}
              memos={memos}
              observations={observations}
              photos={photos}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              hideTopToolbar={true}
              hideFloatingCadButton={true}
              externalModeReq={mapModeReq}
              onInteractionModeChange={setMapInteractionMode}
              showPointLabels={showPointLabels}
              onTogglePointLabels={() => setShowPointLabels((v) => !v)}
              structures={structures}
              onPlaceStructure={(params) => {
                if (!onAddStructure) return;
                const created = onAddStructure(params);
                setActiveStructureId(created.id);
              }}
              onOpenStructure={(st) => setActiveStructureId(st.id)}
              onDeleteStructure={onDeleteStructure}
              cadPalette={true}
              cadObsMode={obsCadMode}
              cadObsModeLabel={getCadObsModeLabel()}
              cadActivePointIds={
                obsCadMode === 'line'
                  ? activeLineSession?.pointIds ?? []
                  : obsCadMode === 'rect'
                  ? rectObsPoints.map((p) => p.id)
                  : obsCadMode === 'parallel'
                  ? parallelSession?.basePoints.map((p) => p.id) ?? []
                  : []
              }
              cadLineStyle={activeLineSession?.style ?? 'boundary'}
              onChangeCadLineStyle={handleChangeCadLineStyle}
              onUndoCadLineVertex={handleUndoCadLineVertex}
              onCloseCadLinePolygon={handleCloseCadLinePolygon}
              onCadTapPoint={
                obsCadMode === 'line' || obsCadMode === 'rect' || obsCadMode === 'parallel'
                  ? handleTapPointInCadMode
                  : undefined
              }
              onStartLineFromPoint={handleStartLineFromPoint}
              lastObservedName={observations[0]?.targetName}
              parallelPickTrigger={parallelPickTrigger}
              onSelectCadObsMode={handleSelectCadObsMode}
              onClearCadObsMode={handleClearCadObsMode}
              onAddMemo={onAddMemo}
              onDeleteMemo={onDeleteMemo}
              onAddPointFromMap={onAddPointFromMap}
              onAddCadPolyline={onAddCadPolyline}
              onOpenCamera={onOpenCamera}
              onOpenCameraForPoint={onOpenCameraForPoint}
              onUnlinkPointPhotos={onUnlinkPointPhotos}
              onSelectPoint={() => {}}
              onTurnToPoint={onTurnToPoint}
              onMoveStation={onMoveStation}
              onMoveSimPrism={onMoveSimPrism}
              onAddLine={onAddLine}
              onDeleteLine={onDeleteLine}
              onMoveStationToPoint={onMoveStationToPoint}
              className="h-full border-0 rounded-none"
            />
          </div>

          {lastNotice && !obsResultModal && (
            <div className="bg-emerald-50 border-t border-emerald-300 px-3 py-1.5 flex items-center gap-1.5 text-xs font-extrabold text-emerald-900 shrink-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="truncate">{lastNotice}</span>
            </div>
          )}
        </div>
      ) : (
        /* Scrollable Numeric Detail View (White Base) */
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-[#F8FAFC]">
          <div className="rounded-xl bg-white border border-slate-200 px-3 py-2 flex items-center justify-between text-[11px] shadow-2xs">
            <span className="truncate text-slate-700 font-bold">現場: {jobName}</span>
            {showElectronicLevel ? (
              <span className={`font-mono ${tiltAlert ? 'text-red-600 font-bold' : 'text-slate-500'}`}>
                チルト {formatTiltDMS(telemetry.tiltXSec)} / {formatTiltDMS(telemetry.tiltYSec)} · F{telemetry.face}
              </span>
            ) : (
              <span className={`font-mono ${tiltAlert ? 'text-red-600 font-bold' : 'text-slate-500'}`}>
                {tiltAlert ? '要整準エラー · ' : ''}F{telemetry.face}
              </span>
            )}
          </div>

          {/* 4-column Pattern Strip */}
          <div className="grid grid-cols-4 gap-1.5 text-xs font-bold">
            <div className="min-h-[36px] rounded-lg bg-[#FEF9C3] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center">
              現況観測
            </div>
            <button
              type="button"
              onClick={() => setDimension((d) => (d === '3D' ? '2D' : '3D'))}
              className="min-h-[36px] rounded-lg border border-slate-300 bg-white text-slate-800"
            >
              {dimension}
            </button>
            <button
              type="button"
              onClick={() => setPattern((p) => (p === 'パターン1' ? 'パターン2' : 'パターン1'))}
              className="min-h-[36px] rounded-lg border border-slate-300 bg-white text-slate-800"
            >
              {pattern}
            </button>
            <button
              type="button"
              onClick={() => setTwoFace((v) => !v)}
              className={`min-h-[36px] rounded-lg border ${
                twoFace
                  ? 'bg-amber-500 border-amber-500 text-slate-950'
                  : 'bg-white border-slate-300 text-slate-800'
              }`}
            >
              {twoFace ? '対回' : '単回'}
            </button>
          </div>

          {/* Point Name + Prefix + Code Quick Bar */}
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5 shadow-2xs">
            <div className="flex items-center gap-1.5">
              <select
                value={currentPrefix}
                onChange={(e) => handlePrefixSelect(e.target.value)}
                className="appearance-none h-11 min-w-[46px] px-2.5 rounded-xl border border-slate-300 bg-slate-50 font-mono text-sm font-bold text-slate-900 text-center cursor-pointer"
              >
                {prefixChoices.map((p) => (
                  <option key={p || '__none__'} value={p}>
                    {p === '' ? '(無)' : p}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onChangeNextPointName(stepNamePreview(nextPointName, -1))}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 flex items-center justify-center"
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={nextPointName}
                onChange={(e) => onChangeNextPointName(e.target.value)}
                className="flex-1 min-w-0 h-11 px-2 rounded-xl border border-slate-300 bg-slate-50 font-mono text-base font-bold text-slate-900 text-center"
              />
              <button
                type="button"
                onClick={() => onChangeNextPointName(stepNamePreview(nextPointName, 1))}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="appearance-none h-11 px-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-sm font-bold text-center cursor-pointer"
              >
                {FEATURE_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-2">
                <span className="text-[11px] font-bold text-slate-500">HT</span>
                <input
                  type="number"
                  step="0.01"
                  value={ht}
                  onChange={(e) => onChangeHt(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full h-9 bg-transparent font-mono text-sm font-bold text-slate-900 text-right focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-xs">
              <span className="text-[11px] font-bold text-slate-500 shrink-0">
                ターゲット・定数
              </span>
              <TargetBadgeButton
                selectedPrism={selectedPrism}
                onClick={onOpenTargetConfig}
                showFullName={true}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-xs">
              <div className="flex items-center gap-3 text-slate-700">
                <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                  <input
                    type="radio"
                    name="edmFineTrkLight"
                    checked={isFineMode}
                    onChange={() => onSetEdmMode('STD')}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                  <span>ファイン</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer font-bold">
                  <input
                    type="radio"
                    name="edmFineTrkLight"
                    checked={!isFineMode}
                    onChange={() => onSetEdmMode('TRK')}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                  <span>トラッキング</span>
                </label>
              </div>
              <button
                type="button"
                onClick={() => onHSetZero(0)}
                className="min-h-[34px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#B45309]" />
                <span>Hセット</span>
              </button>
            </div>
          </div>

          {/* Large H/V/D Readout Box */}
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-1.5 font-mono tabular-nums shadow-2xs">
            <div className="flex items-baseline justify-between border-b border-slate-200 pb-1">
              <span className="font-sans text-xs font-bold text-slate-500">水平角 (HA)</span>
              <span className="text-2xl font-extrabold text-slate-900">
                {formatDMS(normalizeRad(telemetry.haRad))}
              </span>
            </div>
            <div className="flex items-baseline justify-between border-b border-slate-200 pb-1">
              <span className="font-sans text-xs font-bold text-slate-500">鉛直角 (VA)</span>
              <span className="text-2xl font-extrabold text-slate-900">
                {formatDMS(normalizeRad(telemetry.vaRad))}
              </span>
            </div>
            <div className="flex items-baseline justify-between border-b border-slate-200 pb-1">
              <span className="font-sans text-xs font-bold text-slate-500">
                {obsMode === 'SD' ? '斜距離 (SD)' : obsMode === 'HD' ? '水平距離 (HD)' : '角度のみ'}
              </span>
              <span className="text-2xl font-extrabold text-[#92400E]">
                {obsMode === 'SD'
                  ? `${telemetry.sd.toFixed(coordDecimals)} m`
                  : obsMode === 'HD'
                  ? `${previewCoord.hd.toFixed(coordDecimals)} m`
                  : 'HV'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              計算: X {previewCoord.x.toFixed(coordDecimals)} · Y {previewCoord.y.toFixed(coordDecimals)} · Z {previewZ.toFixed(coordDecimals)}
            </div>
          </div>

          {lastObs?.twoFaceCheck && (
            <div
              className={`px-3 py-2 rounded-xl text-xs font-mono font-bold border ${
                lastObs.twoFaceCheck.exceeded
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-700'
              }`}
            >
              正反較差({lastObs.targetName}): H {lastObs.twoFaceCheck.dHzSec}″ / V{' '}
              {lastObs.twoFaceCheck.dVaSec}″ / 距離差 {lastObs.twoFaceCheck.dHdMm}mm (
              {lastObs.twoFaceCheck.exceeded ? `⚠ 許容${twoFaceToleranceSec}″超過` : '✓ 許容内'})
            </div>
          )}

          {/* Recent Points List */}
          {recentPoints.length > 0 && (
            <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-2xs">
              {recentPoints.slice(0, 4).map((pt) => (
                <div key={pt.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-900">
                      {pt.name} <span className="font-sans text-[11px] text-slate-500">{pt.code}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate tabular-nums">
                      X {pt.x.toFixed(3)} · Y {pt.y.toFixed(3)} · Z {pt.z.toFixed(3)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onMoveStationToPoint(pt)}
                      className="min-h-[32px] px-2 rounded bg-amber-50 border border-[#CA8A04] text-[11px] font-bold text-[#92400E]"
                    >
                      器械点移動
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePoint(pt.id)}
                      aria-label={`${pt.name}を削除`}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Special Observation Drawer (基本操作-96〜98: オフセット / 2点オフセット / 距離方向個別 / ポール) */}
      {showSpecialDrawer && (
        <div className="bg-slate-50 border-t border-slate-200 px-2.5 py-2 space-y-2 text-xs shrink-0 max-h-[46vh] overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
              <button
                type="button"
                onClick={() => setSpecialTab('offset')}
                className={`px-2 py-1 rounded-md font-bold whitespace-nowrap text-[11px] ${
                  specialTab === 'offset'
                    ? 'bg-[#FACC15] text-slate-950 font-extrabold shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                オフセット
              </button>
              <button
                type="button"
                onClick={() => setSpecialTab('two_pt_offset')}
                className={`px-2 py-1 rounded-md font-bold whitespace-nowrap text-[11px] ${
                  specialTab === 'two_pt_offset'
                    ? 'bg-[#FACC15] text-slate-950 font-extrabold shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                2点オフセット
              </button>
              <button
                type="button"
                onClick={() => setSpecialTab('split')}
                className={`px-2 py-1 rounded-md font-bold whitespace-nowrap text-[11px] ${
                  specialTab === 'split'
                    ? 'bg-[#FACC15] text-slate-950 font-extrabold shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                距離方向個別
              </button>
              <button
                type="button"
                onClick={() => setSpecialTab('pole')}
                className={`px-2 py-1 rounded-md font-bold whitespace-nowrap text-[11px] ${
                  specialTab === 'pole'
                    ? 'bg-[#FACC15] text-slate-950 font-extrabold shadow-2xs'
                    : 'text-slate-600'
                }`}
              >
                ポール
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setOffsetDir('out');
                setOffsetDistStr('0');
                setOffsetOut(0);
                setOffsetRight(0);
                setPoleVertOffset(0);
                setPoleHorizOffset(0);
                setSplitDir(null);
                setSplitDist(null);
                setTwoPtA(null);
                setTwoPtB(null);
              }}
              className="px-2 py-1 rounded bg-white border border-slate-300 text-[11px] font-bold text-[#92400E]"
            >
              クリア
            </button>
          </div>

          {specialTab === 'offset' ? (
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    {id: 'out', label: '奥'},
                    {id: 'in', label: '手前'},
                    {id: 'left', label: '左'},
                    {id: 'right', label: '右'},
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => applyOffsetSelection(item.id, offsetDistStr)}
                    className={`min-h-[34px] rounded-lg border font-bold text-xs flex items-center justify-center gap-1 ${
                      offsetDir === item.id
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-600 font-bold shrink-0">
                  オフセット距離 (m)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.05"
                  value={offsetDistStr}
                  onChange={(e) => applyOffsetSelection(offsetDir, e.target.value)}
                  className="flex-1 h-9 px-2.5 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right"
                />
              </div>
            </div>
          ) : specialTab === 'two_pt_offset' ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={telemetry.isMeasuring}
                  onClick={() => handleCaptureTwoPtPoint(1)}
                  className={`min-h-[42px] px-2.5 py-1 rounded-lg border font-bold text-left disabled:opacity-50 ${
                    twoPtA
                      ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <div className="text-[10px] text-[#92400E] font-extrabold">
                    ① 第1点 (P1) を観測
                  </div>
                  <div className="font-mono text-[10.5px] font-bold truncate">
                    {twoPtA
                      ? `X ${twoPtA.x.toFixed(coordDecimals)} · Y ${twoPtA.y.toFixed(coordDecimals)}`
                      : 'クリックで測距取得'}
                  </div>
                </button>
                <button
                  type="button"
                  disabled={telemetry.isMeasuring}
                  onClick={() => handleCaptureTwoPtPoint(2)}
                  className={`min-h-[42px] px-2.5 py-1 rounded-lg border font-bold text-left disabled:opacity-50 ${
                    twoPtB
                      ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <div className="text-[10px] text-[#92400E] font-extrabold">
                    ② 第2点 (P2) を観測
                  </div>
                  <div className="font-mono text-[10.5px] font-bold truncate">
                    {twoPtB
                      ? `X ${twoPtB.x.toFixed(coordDecimals)} · Y ${twoPtB.y.toFixed(coordDecimals)}`
                      : 'クリックで測距取得'}
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                  <button
                    type="button"
                    onClick={() => setTwoPtOriginMode('from_p2')}
                    className={`flex-1 py-1 rounded text-[10.5px] font-bold ${
                      twoPtOriginMode === 'from_p2'
                        ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                        : 'text-slate-600'
                    }`}
                  >
                    P2から延長
                  </button>
                  <button
                    type="button"
                    onClick={() => setTwoPtOriginMode('from_p1')}
                    className={`flex-1 py-1 rounded text-[10.5px] font-bold ${
                      twoPtOriginMode === 'from_p1'
                        ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                        : 'text-slate-600'
                    }`}
                  >
                    P1から距離
                  </button>
                </div>
                <div className="flex gap-1 bg-slate-200 p-0.5 rounded-lg border border-slate-300">
                  <button
                    type="button"
                    onClick={() => setTwoPtHeightMode('3d_line')}
                    className={`flex-1 py-1 rounded text-[10.5px] font-bold ${
                      twoPtHeightMode === '3d_line'
                        ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                        : 'text-slate-600'
                    }`}
                  >
                    3D直線(ポール)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTwoPtHeightMode('p2_z')}
                    className={`flex-1 py-1 rounded text-[10.5px] font-bold ${
                      twoPtHeightMode === 'p2_z'
                        ? 'bg-[#FACC15] text-slate-950 font-extrabold'
                        : 'text-slate-600'
                    }`}
                  >
                    P2標高維持
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[10px] text-slate-600 font-bold mb-0.5">
                    P1→P2方向距離 (m)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={twoPtDistStr}
                    onChange={(e) => setTwoPtDistStr(e.target.value)}
                    className="w-full h-8 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-600 font-bold mb-0.5">
                    横オフセット (+右/-左 m)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={twoPtSideStr}
                    onChange={(e) => setTwoPtSideStr(e.target.value)}
                    className="w-full h-8 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-white border border-amber-300 px-2.5 py-1.5 flex items-center justify-between gap-2">
                <div className="min-w-0 font-mono text-[10.5px] text-slate-700 space-y-0.5">
                  <div>
                    P1-P2距離:{' '}
                    <strong className="text-slate-950">
                      {twoPtA && twoPtB
                        ? `${twoPtSpanSd.toFixed(coordDecimals)}m (水平 ${twoPtSpanHd.toFixed(coordDecimals)}m)`
                        : '---'}
                    </strong>
                  </div>
                  <div className="truncate text-[#92400E] font-bold">
                    {twoPtResult
                      ? `算出: X ${twoPtResult.x.toFixed(coordDecimals)} · Y ${twoPtResult.y.toFixed(coordDecimals)} · Z ${twoPtResult.z.toFixed(coordDecimals)}`
                      : twoPtA && twoPtB
                      ? '2点間が近すぎます (5mm以上)'
                      : 'P1とP2を観測すると算出されます'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!twoPtResult || telemetry.isMeasuring}
                  onClick={handleTwoPtRecordDirect}
                  className="min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-40 border border-[#CA8A04] text-slate-950 font-extrabold text-[11px] shrink-0 whitespace-nowrap"
                >
                  算出点で記録
                </button>
              </div>
            </div>
          ) : specialTab === 'pole' ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-600 font-bold mb-0.5">
                  縦方向 上(+) / 下(-) m
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={poleVertOffset}
                  onChange={(e) => setPoleVertOffset(parseFloat(e.target.value) || 0)}
                  className="w-full h-9 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-600 font-bold mb-0.5">
                  横方向 右(+) / 左(-) m
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={poleHorizOffset}
                  onChange={(e) => setPoleHorizOffset(parseFloat(e.target.value) || 0)}
                  className="w-full h-9 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-slate-900 text-right"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCaptureSplitDirection}
                  className={`min-h-[42px] px-2 rounded-lg border font-bold text-left ${
                    splitDir
                      ? 'bg-[#FEF9C3] border-[#CA8A04] text-[#92400E]'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-[10px] text-slate-500">① 方向取得</div>
                  <div className="font-mono text-[11px] font-extrabold truncate">
                    {splitDir ? `H ${formatDMS(normalizeRad(splitDir.haRad))}` : '角度を保持'}
                  </div>
                </button>
                <button
                  type="button"
                  disabled={telemetry.isMeasuring}
                  onClick={handleCaptureSplitDistance}
                  className={`min-h-[42px] px-2 rounded-lg border font-bold text-left disabled:opacity-50 ${
                    splitDist
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-[10px] text-slate-500">② 距離取得</div>
                  <div className="font-mono text-[11px] font-extrabold truncate">
                    {splitDist ? `SD ${splitDist.sd.toFixed(coordDecimals)} m` : '測距して保持'}
                  </div>
                </button>
              </div>
              <div className="text-[10.5px] text-slate-600 flex items-center justify-between font-mono">
                <span>
                  合成予定: X {previewCoord.x.toFixed(coordDecimals)} · Y {previewCoord.y.toFixed(coordDecimals)}
                </span>
                <span className="font-sans font-bold text-[#92400E]">
                  保持後「観測」で記録
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom 3-Button Action Bar: 連続 | 観測 | 特殊観測 */}
      <div className="bg-white border-t border-slate-200 px-2 py-1.5 shrink-0 space-y-1">
        {shutterConfig.enabled && viewMode === 'numeric' && (
          <div className="text-[10px] text-center text-slate-500 truncate px-1">
            BTリモコン:{' '}
            {normalizeShutterConfig(shutterConfig)
              .bindings.filter((b) => b.action !== 'none')
              .slice(0, 4)
              .map((b) => `${b.name.split(' ')[0]}:${getActionShortLabel(b.action)}`)
              .join(' / ')}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setIsContinuous((v) => !v)}
            className={`min-h-[50px] rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 border ${
              isContinuous
                ? 'bg-red-600 border-red-600 text-white'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
            }`}
          >
            {isContinuous ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4 text-[#B45309]" />}
            <span>{isContinuous ? '連続停止' : '連続開始'}</span>
          </button>

          <button
            type="button"
            onClick={handleMeasureClick}
            disabled={telemetry.isMeasuring}
            className="min-h-[50px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] border border-[#CA8A04] disabled:opacity-55 text-slate-950 font-extrabold text-[15px] flex items-center justify-center gap-1.5 shadow-sm"
          >
            <Crosshair className="w-4 h-4" />
            <span>
              {telemetry.isMeasuring
                ? '測距中'
                : specialTab === 'two_pt_offset' && (showSpecialDrawer || twoPtA || twoPtB)
                ? '2点記録'
                : '観 測'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowSpecialDrawer((v) => !v)}
            className={`min-h-[50px] rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 border ${
              hasAnySpecialActive || showSpecialDrawer
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
            }`}
          >
            <span>
              {showSpecialDrawer ? '戻る' : hasAnySpecialActive ? '特殊(有)' : '特殊観測'}
            </span>
          </button>
        </div>
      </div>

      {/* Modal: [⋮] -> 条件 (基本操作-80, 94〜95) */}
      {showConditionModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowConditionModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe max-h-[88vh] flex flex-col"
          >
            {/* Header matching Field-Pocket 条件 screen: [← 条件 OK] */}
            <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-2 py-2 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowConditionModal(false)}
                  aria-label="戻る"
                  className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-amber-200/70 flex items-center justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-extrabold">条件</span>
              </div>
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="min-h-[34px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold"
              >
                OK
              </button>
            </div>

            <div className="p-3.5 space-y-3.5 text-xs overflow-y-auto">
              {/* 1. 平面描画設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  平面描画設定
                </div>
                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer">
                  <span>背景地図を表示する</span>
                  <input
                    type="checkbox"
                    checked={backgroundMap !== 'grid'}
                    onChange={(e) =>
                      onChangeBackgroundMap?.(e.target.checked ? 'gsi_pale' : 'grid')
                    }
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
                {backgroundMap !== 'grid' && onChangeBackgroundMap && (
                  <select
                    aria-label="背景地図種別"
                    value={backgroundMap}
                    onChange={(e) => onChangeBackgroundMap(e.target.value as BackgroundMapType)}
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800"
                  >
                    <option value="gsi_pale">地理院 淡色地図</option>
                    <option value="gsi_std">地理院 標準地図</option>
                    <option value="gsi_photo">地理院 航空写真</option>
                    <option value="gsi_blank">地理院 白地図</option>
                    <option value="osm">OpenStreetMap</option>
                  </select>
                )}
                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer pt-1">
                  <span>プロット点名を表示する</span>
                  <input
                    type="checkbox"
                    checked={showPointLabels}
                    onChange={(e) => setShowPointLabels(e.target.checked)}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
              </div>

              {/* 2. 観測設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  観測設定
                </div>

                <div>
                  <div className="text-slate-600 font-bold mb-1.5">観測回数</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      className={`min-h-[38px] px-2.5 rounded-lg font-bold border flex items-center gap-2 cursor-pointer ${
                        !twoFace
                          ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="obsCountMode"
                        checked={!twoFace}
                        onChange={() => {
                          setTwoFace(false);
                          if (obsResultDisplay === 'on_exceed') {
                            setObsResultDisplay('show');
                          }
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>1回 (単回)</span>
                    </label>
                    <label
                      className={`min-h-[38px] px-2.5 rounded-lg font-bold border flex items-center gap-2 cursor-pointer ${
                        twoFace
                          ? 'bg-amber-50 border-[#CA8A04] text-[#92400E]'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="obsCountMode"
                        checked={twoFace}
                        onChange={() => {
                          setTwoFace(true);
                          if (obsResultDisplay === 'auto1s') {
                            setObsResultDisplay('on_exceed');
                            onChangeObsResultAutoClose1s(false);
                          }
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>2回 (対回)</span>
                    </label>
                  </div>
                </div>

                {twoFace && (
                  <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-2 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-600">許容範囲 (正反較差)</span>
                    <span className="font-mono font-bold text-[#92400E]">
                      角度 {twoFaceToleranceSec}″ / 距離 10mm
                    </span>
                  </div>
                )}

                <div>
                  <div className="text-slate-600 font-bold mb-1">測距対象 (HV/HD/SD)</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['SD', 'HD', 'HV'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setObsMode(m)}
                        className={`min-h-[34px] rounded-lg font-bold border ${
                          obsMode === m
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <label className="text-slate-700 font-bold">連続観測間隔 (秒)</label>
                  <input
                    type="number"
                    min={1.2}
                    step={0.5}
                    value={(continuousIntervalMs / 1000).toFixed(1)}
                    onChange={(e) =>
                      setContinuousIntervalMs(
                        Math.max(1200, Math.round((parseFloat(e.target.value) || 2.5) * 1000))
                      )
                    }
                    className="w-24 h-9 px-2.5 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 text-right font-bold"
                  />
                </div>

                <label className="flex items-center justify-between font-bold text-slate-800 cursor-pointer pt-0.5">
                  <span>点名デクリメント (降順採番)</span>
                  <input
                    type="checkbox"
                    checked={decrementName}
                    onChange={(e) => setDecrementName(e.target.checked)}
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
              </div>

              {/* 3. 結果表示設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="text-[11px] font-extrabold text-[#92400E] border-b border-slate-200 pb-1">
                  結果表示設定
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                    <input
                      type="radio"
                      name="obsResultDisplayMode"
                      checked={obsResultDisplay === 'none'}
                      onChange={() => {
                        setObsResultDisplay('none');
                        onChangeObsResultAutoClose1s(false);
                      }}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>表示しない</span>
                  </label>
                  <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                    <input
                      type="radio"
                      name="obsResultDisplayMode"
                      checked={obsResultDisplay === 'show'}
                      onChange={() => {
                        setObsResultDisplay('show');
                        onChangeObsResultAutoClose1s(false);
                      }}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>表示する</span>
                  </label>
                  {!twoFace ? (
                    <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="obsResultDisplayMode"
                        checked={obsResultDisplay === 'auto1s'}
                        onChange={() => {
                          setObsResultDisplay('auto1s');
                          onChangeObsResultAutoClose1s(true);
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>1秒自動消去</span>
                    </label>
                  ) : (
                    <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer py-0.5">
                      <input
                        type="radio"
                        name="obsResultDisplayMode"
                        checked={obsResultDisplay === 'on_exceed'}
                        onChange={() => {
                          setObsResultDisplay('on_exceed');
                          onChangeObsResultAutoClose1s(false);
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>許容範囲を超えた時に表示する</span>
                    </label>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 観測結果確認 (HA / VA / SD / HD only, optional 1s auto-dismiss) */}
      {obsResultModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => {
            if (obsResultModal.mode === 'auto1s') {
              clearAutoCloseTimer();
              setObsResultModal(null);
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">観測結果確認</span>
              <span className="font-mono font-extrabold text-sm text-[#92400E]">
                {obsResultModal.pointName}
              </span>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div className="rounded-lg bg-slate-50 border border-slate-200 divide-y divide-slate-200 font-mono tabular-nums">
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">水平角 (HA)</span>
                  <span className="text-base font-extrabold text-slate-900">
                    {formatDMS(normalizeRad(obsResultModal.haRad))}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">鉛直角 (VA)</span>
                  <span className="text-base font-extrabold text-slate-900">
                    {formatDMS(normalizeRad(obsResultModal.vaRad))}
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">斜距離 (SD)</span>
                  <span className="text-base font-extrabold text-[#B45309]">
                    {obsResultModal.sd.toFixed(coordDecimals)} m
                  </span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-sans font-bold text-slate-600">水平距離 (HD)</span>
                  <span className="text-base font-extrabold text-[#92400E]">
                    {obsResultModal.hd.toFixed(coordDecimals)} m
                  </span>
                </div>
              </div>

              {obsResultModal.twoFaceCheck && (
                <div
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border ${
                    obsResultModal.twoFaceCheck.exceeded
                      ? 'bg-red-50 border-red-300 text-red-700'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-700'
                  }`}
                >
                  正反較差: H {obsResultModal.twoFaceCheck.dHzSec}″ / V{' '}
                  {obsResultModal.twoFaceCheck.dVaSec}″ / {obsResultModal.twoFaceCheck.dHdMm}mm
                </div>
              )}

              {obsResultModal.mode === 'confirm' && (
                <div className="grid grid-cols-2 gap-2 pt-1 font-sans">
                  <button
                    type="button"
                    onClick={handleRemeasure}
                    disabled={telemetry.isMeasuring}
                    className="min-h-[42px] rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
                  >
                    再観測
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmObsResult}
                    className="min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    OK (記録)
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: 点名直接編集 (基本操作-92) */}
      {showNameModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setShowNameModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">点名設定</span>
              <button
                type="button"
                onClick={() => setShowNameModal(false)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (nameDraft.trim()) {
                  onChangeNextPointName(nameDraft.trim());
                }
                setShowNameModal(false);
              }}
              className="p-4 space-y-3 text-xs"
            >
              <div>
                <label className="block text-slate-600 font-bold mb-1">
                  観測点名 (例: G530, NO.1)
                </label>
                <input
                  type="text"
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-slate-50 border border-slate-300 font-mono text-base font-extrabold text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShowNameModal(false)}
                  className="min-h-[42px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  OK
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: 平行線観測設定 (基本操作-102〜107) */}
      {showParallelSetupModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowParallelSetupModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">平行線観測 設定</span>
              <button
                type="button"
                onClick={() => setShowParallelSetupModal(false)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <label className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-bold cursor-pointer">
                <span>基準線 (観測点を結線)</span>
                <input
                  type="checkbox"
                  checked={parallelConfig.drawBase}
                  onChange={(e) =>
                    setParallelConfig((prev) => ({...prev, drawBase: e.target.checked}))
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
              </label>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <label className="flex items-center justify-between font-bold cursor-pointer">
                  <span>線 1 (平行オフセット)</span>
                  <input
                    type="checkbox"
                    checked={parallelConfig.drawLine1}
                    onChange={(e) =>
                      setParallelConfig((prev) => ({...prev, drawLine1: e.target.checked}))
                    }
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
                {parallelConfig.drawLine1 && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500 font-bold">離れ (m)</span>
                      <input
                        type="number"
                        step="0.05"
                        value={parallelConfig.dist1Str}
                        onChange={(e) =>
                          setParallelConfig((prev) => ({...prev, dist1Str: e.target.value}))
                        }
                        className="w-full h-9 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-right"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 font-bold">離れ方向</span>
                      <div className="grid grid-cols-2 gap-1 mt-0.5">
                        {(['left', 'right'] as const).map((dir) => (
                          <button
                            key={dir}
                            type="button"
                            onClick={() =>
                              setParallelConfig((prev) => ({...prev, dir1: dir}))
                            }
                            className={`h-9 rounded font-bold border ${
                              parallelConfig.dir1 === dir
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            {dir === 'left' ? '左' : '右'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <label className="flex items-center justify-between font-bold cursor-pointer">
                  <span>線 2 (追加オフセット)</span>
                  <input
                    type="checkbox"
                    checked={parallelConfig.drawLine2}
                    onChange={(e) =>
                      setParallelConfig((prev) => ({...prev, drawLine2: e.target.checked}))
                    }
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                </label>
                {parallelConfig.drawLine2 && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500 font-bold">離れ (m)</span>
                      <input
                        type="number"
                        step="0.05"
                        value={parallelConfig.dist2Str}
                        onChange={(e) =>
                          setParallelConfig((prev) => ({...prev, dist2Str: e.target.value}))
                        }
                        className="w-full h-9 px-2 rounded bg-white border border-slate-300 font-mono font-bold text-right"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 font-bold">離れ方向</span>
                      <div className="grid grid-cols-2 gap-1 mt-0.5">
                        {(['left', 'right'] as const).map((dir) => (
                          <button
                            key={dir}
                            type="button"
                            onClick={() =>
                              setParallelConfig((prev) => ({...prev, dir2: dir}))
                            }
                            className={`h-9 rounded font-bold border ${
                              parallelConfig.dir2 === dir
                                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            {dir === 'left' ? '左' : '右'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-1">
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowParallelSetupModal(false);
                      handleClearCadObsMode();
                      setParallelPickTrigger((v) => v + 1);
                    }}
                    className="w-full min-h-[38px] rounded-lg bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E] font-bold"
                  >
                    図面上の既存線を選択して平行線を作成
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowParallelSetupModal(false)}
                    className="min-h-[42px] rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-bold"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const now = Date.now();
                      setObsCadMode('parallel');
                      setActiveLineSession(null);
                      setRectObsPoints([]);
                      setParallelSession({
                        baseLineId: `ln_par_base_${now}`,
                        line1Id: `ln_par_1_${now}`,
                        line2Id: `ln_par_2_${now}`,
                        basePoints: [],
                      });
                      setShowParallelSetupModal(false);
                      setLastNotice('平行線モードを開始（点をタップまたは観測して作図）');
                      window.setTimeout(() => setLastNotice(null), 2400);
                    }}
                    className="min-h-[42px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    OK
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 側溝・溜桝・人孔 断面図・数値・メモ編集 */}
      {(() => {
        const activeSt = activeStructureId
          ? structures.find((s) => s.id === activeStructureId) ?? null
          : null;
        if (!activeSt) return null;
        return (
          <StructureSectionModal
            structure={activeSt}
            coordDecimals={coordDecimals}
            onSave={(updated) => {
              onUpdateStructure?.(updated);
              setActiveStructureId(null);
              setLastNotice(`${updated.label} の断面データを保存しました`);
              window.setTimeout(() => setLastNotice(null), 2200);
            }}
            onDelete={(id) => {
              onDeleteStructure?.(id);
              setActiveStructureId(null);
            }}
            onClose={() => setActiveStructureId(null)}
          />
        );
      })()}
    </div>
  );
};
