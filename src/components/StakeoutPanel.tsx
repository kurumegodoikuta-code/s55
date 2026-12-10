import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  History,
  ListChecks,
  Menu,
  Navigation,
  Play,
  Route,
  Ruler,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import {
  AlignmentRoute,
  BackgroundMapType,
  MapOverlayConfig,
  PrismPreset,
  RawObservation,
  S5Telemetry,
  SoundSettings,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  calcPointFromPolar,
  calcStakeoutGuidance,
  formatDMS,
  normalizeRad,
} from '../utils/surveyMath';
import {triggerStakeGuideFeedback} from '../utils/soundEngine';
import {TargetBadgeButton} from './FieldPocketChrome';
import {SurveyPlanMap} from './SurveyPlanMap';
import {StakeoutRadarView} from './StakeoutRadarView';

interface StakeoutPanelProps {
  points: SurveyPoint[];
  lines: SurveyLine[];
  selectedTargetId: string | null;
  station: StationSetup;
  telemetry: S5Telemetry;
  simPrism: {x: number; y: number; z: number};
  scaleFactor: number;
  selectedPrism: PrismPreset;
  ht: number;
  toleranceMm: number;
  voiceEnabled: boolean;
  soundSettings: SoundSettings;
  isSimulator: boolean;
  zone?: number;
  curvatureRefraction?: boolean;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  alignmentRoute?: AlignmentRoute | null;
  onUpdateAlignmentRoute?: (route: AlignmentRoute | null) => void;
  onSelectTarget: (id: string) => void;
  onUpdateToleranceMm: (mm: number) => void;
  onUpdateHt: (ht: number) => void;
  onToggleVoice: () => void;
  onOpenStationSetup: () => void;
  onOpenTargetConfig?: () => void;
  onOpenCogo: () => void;
  onOpenExchange: () => void;
  onOpenInspection?: () => void;
  onOpenTieDistance?: () => void;
  onMeasureSingle?: () => Promise<S5Telemetry>;
  onAddLine: (line: Omit<SurveyLine, 'id'>) => void;
  onTurnToTarget: (haRad: number, vaRad: number) => void;
  onTurnToPoint?: (pt: SurveyPoint) => void;
  observations?: RawObservation[];
  onMoveSimPrism: (x: number, y: number, z?: number) => void;
  onMoveSimPrismNearTarget: (target: SurveyPoint) => void;
  onCompleteStakeout: (target: SurveyPoint, radialErrorMm: number) => Promise<void>;
}

interface GeneratedStationPoint extends SurveyPoint {
  chainageM: number;
}

const BACKGROUND_MAP_OPTIONS: Array<{id: BackgroundMapType; label: string}> = [
  {id: 'grid', label: '白紙(グリッド)'},
  {id: 'gsi_pale', label: '地理院 淡色'},
  {id: 'gsi_std', label: '地理院 標準'},
  {id: 'gsi_photo', label: '地理院 航空写真'},
  {id: 'gsi_blank', label: '地理院 白地図'},
  {id: 'osm', label: 'OSM地図'},
];

export const StakeoutPanel: React.FC<StakeoutPanelProps> = ({
  points,
  lines,
  selectedTargetId,
  station,
  telemetry,
  simPrism,
  scaleFactor,
  selectedPrism,
  ht,
  toleranceMm,
  voiceEnabled,
  soundSettings,
  isSimulator,
  zone = 2,
  curvatureRefraction = true,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay,
  alignmentRoute = null,
  onUpdateAlignmentRoute,
  onSelectTarget,
  onUpdateToleranceMm,
  onUpdateHt,
  onToggleVoice,
  onOpenStationSetup,
  onOpenTargetConfig,
  onOpenCogo,
  onOpenExchange,
  onOpenInspection,
  onOpenTieDistance,
  onMeasureSingle,
  onAddLine,
  onTurnToTarget,
  onTurnToPoint,
  observations = [],
  onMoveSimPrism,
  onMoveSimPrismNearTarget,
  onCompleteStakeout,
}) => {
  const [stakeSection, setStakeSection] = useState<'coord' | 'route'>('coord');
  const [viewTab, setViewTab] = useState<'list' | 'radar' | 'map' | 'numeric'>('radar');
  const [guideTab, setGuideTab] = useState<'lr' | 'angle'>('lr');
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [pickerMode, setPickerMode] = useState<'all' | 'history' | null>(null);
  const [showConditionModal, setShowConditionModal] = useState(false);
  const [showRecordConfirm, setShowRecordConfirm] = useState(false);
  const [recordNote, setRecordNote] = useState('');
  const [onlyUnstaked, setOnlyUnstaked] = useState(false);
  const [rangeRadiusM, setRangeRadiusM] = useState<number | null>(null);
  const [isContinuous, setIsContinuous] = useState(false);
  const [slewNotice, setSlewNotice] = useState<string | null>(null);
  const [lastStakeObs, setLastStakeObs] = useState<{
    targetName: string;
    haRad: number;
    vaRad: number;
    sd: number;
    hd: number;
    radialMm: number;
    inOut: number;
    leftRight: number;
    cutFill: number;
    timestamp: string;
  } | null>(null);
  const [showStakeObsCard, setShowStakeObsCard] = useState(false);
  const wasInToleranceRef = useRef(false);

  // Route (路線 / 路線(測点)) state
  const [localRouteIds, setLocalRouteIds] = useState<string[]>(() =>
    alignmentRoute?.pointIds ?? points.slice(0, 2).map((p) => p.id)
  );
  const [routeIntervalM, setRouteIntervalM] = useState<number>(alignmentRoute?.intervalM ?? 10);
  const [selectedStationIdx, setSelectedStationIdx] = useState<number>(0);

  const activeRouteIds = alignmentRoute?.pointIds ?? localRouteIds;
  const isStationReady = station.isOriented && station.setupConfirmed !== false;

  const stakeTargets = useMemo(() => {
    const so = points.filter((p) => p.type === 'stakeout');
    const base = so.length > 0 ? so : points.filter((p) => p.name !== station.stationName);
    return onlyUnstaked ? base.filter((p) => !p.staked) : base;
  }, [points, station.stationName, onlyUnstaked]);

  const filteredListTargets = useMemo(() => {
    if (rangeRadiusM == null) return stakeTargets;
    return stakeTargets.filter(
      (p) => Math.hypot(p.x - station.stationX, p.y - station.stationY) <= rangeRadiusM
    );
  }, [stakeTargets, rangeRadiusM, station.stationX, station.stationY]);

  const historyTargets = useMemo(() => points.filter((p) => p.staked), [points]);

  // Generate Alignment Station points along route
  const routeStations: GeneratedStationPoint[] = useMemo(() => {
    const verts = activeRouteIds
      .map((id) => points.find((p) => p.id === id))
      .filter((p): p is SurveyPoint => !!p);
    if (verts.length < 2) return [];
    const interval = Math.max(1, routeIntervalM);
    const out: GeneratedStationPoint[] = [];

    const segLengths: number[] = [];
    for (let i = 0; i < verts.length - 1; i++) {
      segLengths.push(Math.hypot(verts[i + 1].x - verts[i].x, verts[i + 1].y - verts[i].y));
    }
    const totalLen = segLengths.reduce((s, v) => s + v, 0);
    if (totalLen < 0.01) return [];

    const sampleAt = (d: number, label: string): GeneratedStationPoint => {
      let rem = Math.max(0, Math.min(totalLen, d));
      for (let i = 0; i < segLengths.length; i++) {
        const len = segLengths[i];
        if (rem <= len + 1e-6 || i === segLengths.length - 1) {
          const t = len > 1e-6 ? Math.min(1, rem / len) : 0;
          const a = verts[i];
          const b = verts[i + 1];
          return {
            id: `rt_st_${d.toFixed(2)}`,
            name: label,
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            z: a.z + (b.z - a.z) * t,
            code: '路線測点',
            type: 'stakeout',
            createdAt: '',
            chainageM: d,
          };
        }
        rem -= len;
      }
      const last = verts[verts.length - 1];
      return {...last, id: 'rt_ep', name: 'EP', chainageM: totalLen};
    };

    out.push(sampleAt(0, 'BP (0+00)'));
    for (let d = interval; d < totalLen - 0.1; d += interval) {
      const no = Math.floor(d / 20);
      const plus = d - no * 20;
      out.push(sampleAt(d, `NO.${no}+${plus.toFixed(0)}`));
    }
    out.push(sampleAt(totalLen, `EP (${totalLen.toFixed(1)}m)`));
    return out;
  }, [activeRouteIds, points, routeIntervalM]);

  const coordTarget =
    points.find((p) => p.id === selectedTargetId) ??
    stakeTargets[0] ??
    points[0] ??
    null;

  const routeTarget = routeStations[selectedStationIdx] ?? routeStations[0] ?? null;
  const target = stakeSection === 'route' && routeTarget ? routeTarget : coordTarget;

  const currentPos = calcPointFromPolar({
    stationX: station.stationX,
    stationY: station.stationY,
    stationZ: station.stationZ,
    hi: station.hi,
    ht,
    haRad: telemetry.haRad,
    vaRad: telemetry.vaRad,
    sd: telemetry.sd,
    zeroOffsetRad: station.backsightZeroOffsetRad,
    scaleFactor,
    prismConstMm: selectedPrism.constantMm,
    ppm: telemetry.ppm,
    face: telemetry.face,
    curvatureRefraction,
  });

  const guidance = target
    ? calcStakeoutGuidance({
        stationX: station.stationX,
        stationY: station.stationY,
        stationZ: station.stationZ,
        hi: station.hi,
        ht,
        zeroOffsetRad: station.backsightZeroOffsetRad,
        currentHaRad: currentPos.azimuthRad - station.backsightZeroOffsetRad,
        currentHd: currentPos.hd,
        currentZ: currentPos.z,
        target,
        scaleFactor,
      })
    : null;

  const radialMm = guidance ? Math.round(guidance.radialError * 1000) : 9999;
  const isWithinTolerance = radialMm <= toleranceMm;

  useEffect(() => {
    if ((viewTab === 'radar' || viewTab === 'map') && isWithinTolerance && !wasInToleranceRef.current) {
      triggerStakeGuideFeedback(soundSettings, '許容範囲内です。打設位置です。');
    }
    wasInToleranceRef.current = isWithinTolerance;
  }, [viewTab, isWithinTolerance, soundSettings]);

  const recordStakeSnapshot = (meas: S5Telemetry) => {
    if (!target) return;
    const pos = calcPointFromPolar({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hi,
      ht,
      haRad: meas.haRad,
      vaRad: meas.vaRad,
      sd: meas.sd,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      scaleFactor,
      prismConstMm: selectedPrism.constantMm,
      ppm: meas.ppm,
      face: meas.face,
      curvatureRefraction,
    });
    const gd = calcStakeoutGuidance({
      stationX: station.stationX,
      stationY: station.stationY,
      stationZ: station.stationZ,
      hi: station.hi,
      ht,
      zeroOffsetRad: station.backsightZeroOffsetRad,
      currentHaRad: pos.azimuthRad - station.backsightZeroOffsetRad,
      currentHd: pos.hd,
      currentZ: pos.z,
      target,
      scaleFactor,
    });
    setLastStakeObs({
      targetName: target.name,
      haRad: normalizeRad(meas.haRad),
      vaRad: normalizeRad(meas.vaRad),
      sd: meas.sd,
      hd: pos.hd,
      radialMm: Math.round(gd.radialError * 1000),
      inOut: gd.inOut,
      leftRight: gd.leftRight,
      cutFill: gd.cutFill,
      timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
    });
    setShowStakeObsCard(true);
  };

  // Continuous live measurement loop
  useEffect(() => {
    if (!isContinuous || !onMeasureSingle) return;
    const id = window.setInterval(async () => {
      if (!telemetry.isMeasuring) {
        const meas = await onMeasureSingle();
        recordStakeSnapshot(meas);
      }
    }, 1200);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isContinuous, onMeasureSingle, telemetry.isMeasuring, target?.id]);

  const cycleTarget = (dir: -1 | 1) => {
    if (stakeSection === 'route') {
      if (routeStations.length === 0) return;
      setSelectedStationIdx((i) => (i + dir + routeStations.length) % routeStations.length);
      return;
    }
    if (stakeTargets.length === 0 || !target) return;
    const idx = stakeTargets.findIndex((p) => p.id === target.id);
    const nextIdx =
      idx === -1 ? 0 : (idx + dir + stakeTargets.length) % stakeTargets.length;
    onSelectTarget(stakeTargets[nextIdx].id);
  };

  if (!target || !guidance) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center bg-[#F8FAFC] text-slate-900 space-y-3">
        <div className="text-sm font-bold text-slate-700">測設可能な座標点がありません</div>
        <div className="flex items-center justify-center gap-2">
          {onlyUnstaked && (
            <button
              type="button"
              onClick={() => setOnlyUnstaked(false)}
              className="min-h-[44px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold"
            >
              すべて表示
            </button>
          )}
          <button
            type="button"
            onClick={onOpenExchange}
            className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold shadow-2xs"
          >
            データ管理・入出力へ
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col justify-between bg-[#F8FAFC] text-slate-900 relative">
      {/* Unified Sub-Header: [≡] | [<] Target [>] | TargetBadge */}
      <div className="bg-white border-b border-slate-200 px-2 py-1.5 flex items-center justify-between gap-1.5 shrink-0 relative z-20">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setShowHeaderMenu((v) => !v)}
            aria-label="測設メニュー"
            className={`w-11 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
              showHeaderMenu
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
            }`}
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => cycleTarget(-1)}
            aria-label="前の測設点"
            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 flex items-center justify-center shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setPickerMode('all')}
            className="min-h-[40px] flex-1 min-w-0 px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-300 text-left"
          >
            <div className="text-[10px] font-bold leading-none flex items-center gap-1 text-slate-500">
              <span>{stakeSection === 'route' ? '路線測点' : '目標点'}</span>
              {stakeSection === 'route' && (
                <span className="px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-extrabold">
                  路線
                </span>
              )}
            </div>
            <div className="font-mono text-sm font-extrabold text-slate-900 truncate">
              {target.name}
            </div>
          </button>

          <button
            type="button"
            onClick={() => cycleTarget(1)}
            aria-label="次の測設点"
            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 flex items-center justify-center shrink-0"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="shrink-0">
          <TargetBadgeButton
            selectedPrism={selectedPrism}
            onClick={onOpenTargetConfig}
          />
        </div>

        {/* [≡] Menu Drawer */}
        {showHeaderMenu && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setShowHeaderMenu(false)}
            />
            <div className="absolute left-2 top-12 z-40 w-[264px] rounded-xl bg-white border border-slate-300 shadow-2xl p-2.5 space-y-2 text-xs">
              {/* 測設モード切替: 座標 / 路線 */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStakeSection('coord');
                    setShowHeaderMenu(false);
                  }}
                  className={`min-h-[42px] px-2 rounded-xl border font-bold flex items-center justify-center gap-1 ${
                    stakeSection === 'coord'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <Crosshair className="w-4 h-4" />
                  <span>座標測設</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStakeSection('route');
                    setViewTab('list');
                    setShowHeaderMenu(false);
                  }}
                  className={`min-h-[42px] px-2 rounded-xl border font-bold flex items-center justify-center gap-1 ${
                    stakeSection === 'route'
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-50'
                  }`}
                >
                  <Route className="w-4 h-4" />
                  <span>路線測設</span>
                </button>
              </div>

              {/* Single Station Action: 器械設置 (未設置時) / 器械点移動・再設置 (設置後) */}
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  onOpenStationSetup();
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                  isStationReady
                    ? 'bg-[#FEF9C3] hover:bg-[#FEF08A] border-[#CA8A04] text-[#92400E]'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] border-[#CA8A04] text-slate-950'
                }`}
              >
                {isStationReady ? (
                  <>
                    <ArrowLeftRight className="w-4 h-4" />
                    <span>器械点移動・再設置 ({station.stationName})</span>
                  </>
                ) : (
                  <>
                    <Compass className="w-4 h-4" />
                    <span>器械設置</span>
                  </>
                )}
              </button>

              {/* 精度管理 (検測 / 辺長観測) & 条件 */}
              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200">
                {onOpenInspection && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenInspection();
                    }}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 text-slate-800 font-bold flex items-center justify-center gap-1"
                  >
                    <Ruler className="w-3.5 h-3.5 text-emerald-600" />
                    <span>検測</span>
                  </button>
                )}
                {onOpenTieDistance && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenTieDistance();
                    }}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 text-slate-800 font-bold flex items-center justify-center gap-1"
                  >
                    <Ruler className="w-3.5 h-3.5 text-[#B45309]" />
                    <span>辺長観測</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    setShowConditionModal(true);
                  }}
                  className="col-span-2 min-h-[40px] px-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold flex items-center justify-center gap-1.5"
                >
                  <SlidersHorizontal className="w-4 h-4 text-slate-600" />
                  <span>条件設定 (許容 ±{toleranceMm}mm · HT {ht.toFixed(2)}m)</span>
                </button>
              </div>

              {/* 背景地図 */}
              {onChangeBackgroundMap && (
                <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-600 shrink-0">背景地図</span>
                  <select
                    aria-label="背景地図を選択"
                    value={backgroundMap}
                    onChange={(e) => {
                      onChangeBackgroundMap(e.target.value as BackgroundMapType);
                      setShowHeaderMenu(false);
                    }}
                    className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 appearance-none"
                  >
                    {BACKGROUND_MAP_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Unified 4-Tab View Switcher: [点一覧 | 誘導 | 平面 | 数値] */}
      <div className="bg-slate-50 border-b border-slate-200 px-2 py-1.5 shrink-0">
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white border border-slate-300">
          {(
            [
              {id: 'list', label: stakeSection === 'route' ? '路線測点' : '点一覧'},
              {id: 'radar', label: '誘導'},
              {id: 'map', label: '平面'},
              {id: 'numeric', label: '数値'},
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setViewTab(t.id)}
              className={`min-h-[38px] px-1 rounded-lg text-xs font-extrabold whitespace-nowrap transition-colors ${
                viewTab === t.id
                  ? 'bg-[#F59E0B] text-slate-950 shadow-sm'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {slewNotice && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-xs font-mono font-bold text-[#92400E] flex items-center justify-between shrink-0">
          <span>{slewNotice}</span>
          <button
            type="button"
            onClick={() => setSlewNotice(null)}
            className="w-7 h-7 rounded-lg bg-white border border-amber-200 text-[#B45309] font-bold flex items-center justify-center"
          >
            ×
          </button>
        </div>
      )}

      {/* Main Active Content Area */}
      {viewTab === 'list' ? (
        stakeSection === 'route' ? (
          /* 路線・路線測点 Builder & Picker */
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5 text-xs shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#92400E]">路線構成点</span>
                <div className="flex items-center gap-1">
                  <span className="text-slate-500 mr-0.5">ピッチ:</span>
                  {[5, 10, 20].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setRouteIntervalM(m);
                        onUpdateAlignmentRoute?.({
                          name: '路線1',
                          pointIds: activeRouteIds,
                          intervalM: m,
                        });
                      }}
                      className={`min-h-[34px] px-2.5 rounded-lg font-mono font-bold ${
                        routeIntervalM === m
                          ? 'bg-[#FACC15] border border-[#CA8A04] text-slate-950 font-extrabold'
                          : 'bg-slate-100 border border-slate-300 text-slate-700'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">始点 (BP)</label>
                  <select
                    value={activeRouteIds[0] ?? ''}
                    onChange={(e) => {
                      const next = [e.target.value, activeRouteIds[1] ?? points[1]?.id ?? ''];
                      setLocalRouteIds(next);
                      onUpdateAlignmentRoute?.({name: '路線1', pointIds: next, intervalM: routeIntervalM});
                    }}
                    className="w-full h-11 px-2.5 rounded-xl bg-slate-50 border border-slate-300 font-bold text-sm text-slate-900 appearance-none"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-500 font-bold mb-1">終点 (EP)</label>
                  <select
                    value={activeRouteIds[1] ?? ''}
                    onChange={(e) => {
                      const next = [activeRouteIds[0] ?? points[0]?.id ?? '', e.target.value];
                      setLocalRouteIds(next);
                      onUpdateAlignmentRoute?.({name: '路線1', pointIds: next, intervalM: routeIntervalM});
                    }}
                    className="w-full h-11 px-2.5 rounded-xl bg-slate-50 border border-slate-300 font-bold text-sm text-slate-900 appearance-none"
                  >
                    {points.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-2xs">
              {routeStations.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  異なる2点を選択すると測点が生成されます
                </div>
              ) : (
                routeStations.map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setSelectedStationIdx(idx);
                      setViewTab('radar');
                    }}
                    className={`w-full min-h-[54px] px-3 py-2.5 flex items-center justify-between text-left text-xs ${
                      idx === selectedStationIdx ? 'bg-amber-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-mono font-bold text-sm text-slate-900">{st.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        X {st.x.toFixed(3)} · Y {st.y.toFixed(3)} · Z {st.z.toFixed(3)}
                      </div>
                    </div>
                    <span className="min-h-[34px] px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center">
                      誘導
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          /* 座標 Point List + Integrated Distance Range Filter */
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setOnlyUnstaked((v) => !v)}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border ${
                  onlyUnstaked
                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                    : 'bg-white border-slate-300 text-slate-800'
                }`}
              >
                {onlyUnstaked ? '✓ 未打設のみ' : '全座標表示'}
              </button>
              <button
                type="button"
                onClick={() => setPickerMode('history')}
                className="min-h-[40px] px-3 rounded-xl bg-white border border-slate-300 text-xs font-bold text-[#92400E] flex items-center gap-1.5"
              >
                <History className="w-4 h-4" />
                <span>打設済 ({historyTargets.length})</span>
              </button>
            </div>

            {/* Integrated Range Filter Pills */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <span className="text-[11px] font-bold text-slate-500 shrink-0 pr-1">範囲:</span>
              {([null, 10, 30, 50, 100] as const).map((r) => (
                <button
                  key={r ?? 'all'}
                  type="button"
                  onClick={() => setRangeRadiusM(r)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-mono font-bold border shrink-0 ${
                    rangeRadiusM === r
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  {r == null ? '全て' : `${r}m`}
                </button>
              ))}
            </div>

            <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200 overflow-hidden shadow-2xs">
              {filteredListTargets.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  該当する測設点はありません
                </div>
              ) : (
                filteredListTargets.map((pt) => {
                  const selected = pt.id === target.id;
                  const distFromSt = Math.hypot(pt.x - station.stationX, pt.y - station.stationY);
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      onClick={() => {
                        onSelectTarget(pt.id);
                        setViewTab('radar');
                      }}
                      className={`w-full min-h-[56px] px-3 py-2.5 flex items-center justify-between gap-2 text-left ${
                        selected ? 'bg-amber-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-mono font-bold text-slate-900">
                          <span>{pt.name}</span>
                          <span className="font-sans text-[11px] font-normal text-slate-500">
                            {pt.code}
                          </span>
                          <span className="text-[10.5px] font-mono text-slate-400">
                            ({distFromSt.toFixed(1)}m)
                          </span>
                          {pt.staked && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-sans">
                              済 {pt.stakedDeltaMm ?? 0}mm
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
                          X {pt.x.toFixed(3)} · Y {pt.y.toFixed(3)} · Z {pt.z.toFixed(3)}
                        </div>
                      </div>
                      <span className="min-h-[34px] px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center shrink-0">
                        誘導
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )
      ) : viewTab === 'map' ? (
        /* 平面 (Unified Clean Map View) */
        <div className="flex-1 min-h-0 flex flex-col bg-white">
          <div className="flex-1 min-h-0 bg-white">
            <SurveyPlanMap
              points={points}
              lines={lines}
              observations={observations}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={target.id}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              showLineDrawTool={false}
              hideTopToolbar={true}
              hideFloatingCadButton={true}
              onSelectPoint={(pt) => onSelectTarget(pt.id)}
              onTurnToPoint={onTurnToPoint}
              onMoveSimPrism={onMoveSimPrism}
              onAddLine={onAddLine}
              className="h-full border-0 rounded-none"
            />
          </div>

          {lastStakeObs && showStakeObsCard ? (
            <div className="bg-white border-t border-slate-200 px-2.5 py-2 text-slate-900 shrink-0 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-extrabold shrink-0">
                    観測データ
                  </span>
                  <span className="font-mono font-extrabold text-slate-900 truncate">
                    {lastStakeObs.targetName}
                  </span>
                  <span
                    className={`text-[10.5px] font-mono font-bold shrink-0 ${
                      lastStakeObs.radialMm <= toleranceMm ? 'text-emerald-600' : 'text-amber-700'
                    }`}
                  >
                    残 {lastStakeObs.radialMm}mm
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                    {lastStakeObs.timestamp}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStakeObsCard(false)}
                  aria-label="観測データ表示を閉じる"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums bg-slate-50 rounded-lg border border-slate-200 px-2 py-1.5">
                <div className="truncate">
                  <span className="text-slate-500">HA </span>
                  <strong className="text-slate-900">{formatDMS(lastStakeObs.haRad)}</strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">VA </span>
                  <strong className="text-slate-900">{formatDMS(lastStakeObs.vaRad)}</strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">SD </span>
                  <strong className="text-[#B45309]">{lastStakeObs.sd.toFixed(3)}m</strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">HD </span>
                  <strong className="text-[#92400E]">{lastStakeObs.hd.toFixed(3)}m</strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">
                    {lastStakeObs.leftRight >= 0 ? '右 ' : '左 '}
                  </span>
                  <strong className="text-slate-900">
                    {Math.abs(lastStakeObs.leftRight).toFixed(3)}m
                  </strong>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">
                    {lastStakeObs.inOut >= 0 ? '奥 ' : '手前 '}
                  </span>
                  <strong className="text-slate-900">
                    {Math.abs(lastStakeObs.inOut).toFixed(3)}m
                  </strong>
                </div>
                <div className="truncate col-span-2 sm:col-span-2">
                  <span className="text-slate-500">高低 </span>
                  <strong
                    className={lastStakeObs.cutFill >= 0 ? 'text-emerald-700' : 'text-red-600'}
                  >
                    {lastStakeObs.cutFill >= 0 ? '盛 +' : '切 '}
                    {Math.abs(lastStakeObs.cutFill).toFixed(3)}m
                  </strong>
                </div>
              </div>
            </div>
          ) : (
            lastStakeObs && (
              <div className="bg-slate-50 border-t border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs shrink-0">
                <span className="font-mono text-slate-600 truncate tabular-nums">
                  観測 <strong className="text-slate-900">{lastStakeObs.targetName}</strong> · SD{' '}
                  {lastStakeObs.sd.toFixed(3)}m · 残 {lastStakeObs.radialMm}mm
                </span>
                <button
                  type="button"
                  onClick={() => setShowStakeObsCard(true)}
                  className="min-h-[30px] px-2.5 rounded-lg bg-white border border-slate-300 text-[#92400E] font-bold shrink-0"
                >
                  観測詳細
                </button>
              </div>
            )
          )}

          {isSimulator && (
            <div className="px-2.5 py-1.5 bg-white border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => onMoveSimPrismNearTarget(target)}
                className="w-full min-h-[40px] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Navigation className="w-4 h-4" />
                <span>DEMOプリズムを目標点付近へ移動</span>
              </button>
            </div>
          )}
        </div>
      ) : viewTab === 'radar' ? (
        /* 誘導 (White Sunlight-Readable Radar) */
        <div className="flex-1 min-h-0 flex flex-col">
          <StakeoutRadarView
            target={target}
            stationName={station.stationName}
            stationX={station.stationX}
            stationY={station.stationY}
            guidance={guidance}
            currentPos={currentPos}
            toleranceMm={toleranceMm}
            isSimulator={isSimulator}
            onMoveSimPrism={onMoveSimPrism}
          />
          {isSimulator && (
            <div className="px-2.5 py-1.5 bg-white border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => onMoveSimPrismNearTarget(target)}
                className="w-full min-h-[40px] rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Navigation className="w-4 h-4" />
                <span>DEMOプリズムを目標点付近へ移動</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* 数値 Detail Page */
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          <div className="rounded-xl bg-white border border-slate-200 px-3 py-2.5 flex items-center justify-between text-xs shadow-2xs">
            <span className="font-bold text-slate-900">
              点名: <span className="font-mono text-[#92400E] text-sm">{target.name}</span>
            </span>
            <span
              className={`font-bold font-mono tabular-nums flex items-center gap-1 ${
                isWithinTolerance ? 'text-emerald-600' : 'text-amber-700'
              }`}
            >
              {isWithinTolerance && <CheckCircle2 className="w-4 h-4" />}
              <span>水平誤差 {radialMm} mm (許容 ±{toleranceMm}mm)</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white border border-slate-200">
            <button
              type="button"
              onClick={() => setGuideTab('lr')}
              className={`min-h-[42px] rounded-lg text-xs font-bold ${
                guideTab === 'lr' ? 'bg-[#FACC15] text-slate-950 font-extrabold' : 'text-slate-600'
              }`}
            >
              左右・前後
            </button>
            <button
              type="button"
              onClick={() => setGuideTab('angle')}
              className={`min-h-[42px] rounded-lg text-xs font-bold ${
                guideTab === 'angle' ? 'bg-[#FACC15] text-slate-950 font-extrabold' : 'text-slate-600'
              }`}
            >
              角度・水平距離
            </button>
          </div>

          {guideTab === 'lr' ? (
            <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-2.5 shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <div className="flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                  {guidance.leftRight >= 0 ? (
                    <ArrowRight className="w-5 h-5 text-[#B45309]" />
                  ) : (
                    <ArrowLeft className="w-5 h-5 text-amber-600" />
                  )}
                  <span>{guidance.leftRight >= 0 ? '右へ' : '左へ'}</span>
                </div>
                <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                  {Math.abs(guidance.leftRight).toFixed(3)} m
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <div className="flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                  {guidance.inOut >= 0 ? (
                    <ArrowUp className="w-5 h-5 text-[#B45309]" />
                  ) : (
                    <ArrowDown className="w-5 h-5 text-amber-600" />
                  )}
                  <span>{guidance.inOut >= 0 ? '奥へ' : '手前へ'}</span>
                </div>
                <span className="font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                  {Math.abs(guidance.inOut).toFixed(3)} m
                </span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-0.5">
                <span className="font-sans font-bold text-slate-500">高低差 (HT {ht.toFixed(2)}m)</span>
                <span
                  className={`font-extrabold text-sm ${
                    guidance.cutFill >= 0 ? 'text-emerald-600' : 'text-red-600'
                  }`}
                >
                  {guidance.cutFill >= 0 ? '盛 +' : '切 '}
                  {guidance.cutFill.toFixed(3)} m
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-2.5 font-mono tabular-nums shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <span className="font-sans text-xs font-bold text-slate-500">
                  水平角差 ({guidance.dHaRad >= 0 ? '右' : '左'})
                </span>
                <span className="text-xl font-extrabold text-slate-900">
                  {formatDMS(Math.abs(guidance.dHaRad))}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <span className="font-sans text-xs font-bold text-slate-500">
                  距離差 ({guidance.inOut >= 0 ? '奥' : '手前'})
                </span>
                <span className="text-xl font-extrabold text-[#B45309]">
                  {Math.abs(guidance.inOut).toFixed(3)} m
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-500">
                <span>目標角 {formatDMS(guidance.targetHaRad)}</span>
                <span>目標HD {guidance.targetHd.toFixed(3)} m</span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCogo}
            className="w-full min-h-[44px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800 shadow-2xs"
          >
            座標計算を開く
          </button>
        </div>
      )}

      {/* Bottom 4-Button Stakeout Action Bar: 連続 | 観測 | 偏角 | 打設 */}
      <div className="bg-white border-t border-slate-200 px-2 py-2 grid grid-cols-4 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setIsContinuous((v) => !v)}
          className={`min-h-[52px] rounded-xl font-bold text-xs flex items-center justify-center gap-1 border ${
            isContinuous
              ? 'bg-red-600 border-red-600 text-white'
              : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
          }`}
        >
          {isContinuous ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4 text-[#B45309]" />}
          <span>{isContinuous ? '停止' : '連続'}</span>
        </button>

        <button
          type="button"
          onClick={async () => {
            if (onMeasureSingle) {
              const meas = await onMeasureSingle();
              recordStakeSnapshot(meas);
            }
          }}
          disabled={telemetry.isMeasuring}
          className="min-h-[52px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] disabled:opacity-55 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-1 shadow-sm"
        >
          <Crosshair className="w-4 h-4" />
          <span>{telemetry.isMeasuring ? '測距中' : '観 測'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onTurnToTarget(guidance.targetHaRad, guidance.targetVaRad);
            setSlewNotice(
              `目標角 ${formatDMS(guidance.targetHaRad)} · 目標HD ${guidance.targetHd.toFixed(3)}m`
            );
          }}
          className="min-h-[52px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold text-xs flex items-center justify-center gap-1"
        >
          <Compass className="w-4 h-4 text-[#B45309]" />
          <span>偏角</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setRecordNote(`誤差 ${radialMm}mm`);
            setShowRecordConfirm(true);
          }}
          disabled={telemetry.isMeasuring}
          className={`min-h-[52px] rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1 shadow-sm ${
            isWithinTolerance
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
              : 'bg-[#EA580C] hover:bg-[#C2410C] text-white'
          }`}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>打設</span>
        </button>
      </div>

      {/* Modal: 打設記録確認 */}
      {showRecordConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setShowRecordConfirm(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 font-bold text-sm text-slate-900">
              打設記録 — {target.name}
            </div>
            <div className="p-4 space-y-2 text-xs font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500 font-bold">計画座標</span>
                <span className="text-slate-900">
                  X {target.x.toFixed(3)} / Y {target.y.toFixed(3)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500 font-bold">水平誤差</span>
                <span className={isWithinTolerance ? 'text-emerald-600 font-bold' : 'text-amber-700 font-bold'}>
                  {radialMm} mm (許容 ±{toleranceMm}mm)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500 font-bold">高低差</span>
                <span className="text-slate-900">
                  {guidance.cutFill >= 0 ? '盛 +' : '切 '}
                  {Math.abs(guidance.cutFill).toFixed(3)} m
                </span>
              </div>
              <div className="font-sans">
                <label className="block text-slate-600 font-bold mb-1">備考</label>
                <input
                  type="text"
                  value={recordNote}
                  onChange={(e) => setRecordNote(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 font-sans">
                <button
                  type="button"
                  onClick={() => setShowRecordConfirm(false)}
                  className="min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setShowRecordConfirm(false);
                    await onCompleteStakeout(target, radialMm);
                  }}
                  className="min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                >
                  OK (記録)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Point / History Picker Modal */}
      {pickerMode && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden max-h-[82dvh] flex flex-col pb-safe"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between shrink-0">
              <span className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ListChecks className="w-4 h-4 text-[#B45309]" />
                <span>{pickerMode === 'all' ? '測設点を選択' : '打設履歴から選択'}</span>
              </span>
              <button
                type="button"
                onClick={() => setPickerMode(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-slate-200">
              {(pickerMode === 'all' ? stakeTargets : historyTargets).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  対象の座標点がありません
                </div>
              ) : (
                (pickerMode === 'all' ? stakeTargets : historyTargets).map((pt) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => {
                      onSelectTarget(pt.id);
                      setPickerMode(null);
                    }}
                    className="w-full min-h-[56px] px-4 py-3 text-left hover:bg-amber-50 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-mono font-bold text-slate-900">
                        {pt.name}{' '}
                        <span className="font-sans text-xs font-normal text-slate-500">
                          {pt.code}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
                        X {pt.x.toFixed(3)} · Y {pt.y.toFixed(3)} · Z {pt.z.toFixed(3)}
                      </div>
                    </div>
                    {pt.staked && (
                      <span className="text-[11px] font-bold text-emerald-600 shrink-0">
                        済 {pt.stakedDeltaMm ?? 0}mm
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 条件設定 Modal */}
      {showConditionModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowConditionModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xs rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">測設 条件設定</span>
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1">水平許容誤差 (mm)</label>
                <input
                  type="number"
                  min={1}
                  value={toleranceMm}
                  onChange={(e) =>
                    onUpdateToleranceMm(Math.max(1, parseInt(e.target.value, 10) || 10))
                  }
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 font-mono font-bold text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">目標プリズム高 HT (m)</label>
                <input
                  type="number"
                  step="0.01"
                  value={ht}
                  onChange={(e) => onUpdateHt(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 font-mono font-bold text-sm text-slate-900"
                />
              </div>
              <label className="flex items-center justify-between min-h-[44px] font-bold text-slate-800 cursor-pointer">
                <span>音声距離案内・到達ビープ</span>
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  onChange={onToggleVoice}
                  className="w-5 h-5 accent-[#CA8A04]"
                />
              </label>
              <button
                type="button"
                onClick={() => setShowConditionModal(false)}
                className="w-full min-h-[46px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
