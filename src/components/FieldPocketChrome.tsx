import React, {useRef, useState} from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  BatteryCharging,
  Bluetooth,
  Cpu,
  Home,
  Lightbulb,
  MoreVertical,
  RefreshCw,
  Settings,
  SquarePen,
  Wrench,
  X,
} from 'lucide-react';
import {
  ConnectionMode,
  ConnectionState,
  EdmMode,
  PrismPreset,
  S5Telemetry,
  TrackingMode,
} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {calcPPM, degToRad, formatDMS, normalizeRad, PRISM_PRESETS} from '../utils/surveyMath';
import {isTiltExceeded, MiniElectronicLevelButton} from './ElectronicLevelModal';
import {
  DockIconNonPrism,
  DockIconPrism,
  DockIconSheet,
  HwIconAutoLock,
  HwIconInstrument,
  HwIconRemoteDial,
  HwIconTargetPole,
} from './SokurimoIcons';

export function formatTargetShortLabel(prism: PrismPreset): {
  kindLabel: string;
  constLabel: string;
} {
  const constLabel = `${prism.constantMm > 0 ? '+' : ''}${prism.constantMm}mm`;
  let kindLabel = 'プリズム';
  if (prism.kind === 'nonprism') kindLabel = 'ノンプリ';
  else if (prism.kind === 'sheet') kindLabel = 'シート';
  else if (prism.id === 'trimble_360') kindLabel = '360°';
  else if (prism.id === 'mt1000') kindLabel = 'MT1000';
  else if (prism.id === 'mini_30') kindLabel = '小型';
  else if (prism.id === 'zero_prism') kindLabel = '標準';
  return {kindLabel, constLabel};
}

interface TargetBadgeButtonProps {
  selectedPrism: PrismPreset;
  onClick?: () => void;
  variant?: 'light' | 'dark';
  showFullName?: boolean;
}

export const TargetBadgeButton: React.FC<TargetBadgeButtonProps> = ({
  selectedPrism,
  onClick,
  variant = 'light',
  showFullName = false,
}) => {
  const {kindLabel, constLabel} = formatTargetShortLabel(selectedPrism);
  const IconComp =
    selectedPrism.kind === 'nonprism'
      ? DockIconNonPrism
      : selectedPrism.kind === 'sheet'
      ? DockIconSheet
      : DockIconPrism;

  const toneClass =
    variant === 'dark'
      ? selectedPrism.kind === 'nonprism'
        ? 'bg-red-950/90 hover:bg-red-900 border-red-500/70 text-red-100'
        : selectedPrism.kind === 'sheet'
        ? 'bg-amber-950/90 hover:bg-amber-900 border-amber-500/70 text-amber-100'
        : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-amber-200'
      : selectedPrism.kind === 'nonprism'
      ? 'bg-red-50 hover:bg-red-100 border-red-400 text-red-900'
      : selectedPrism.kind === 'sheet'
      ? 'bg-amber-100 hover:bg-amber-200 border-amber-500 text-slate-950'
      : 'bg-amber-50 hover:bg-amber-100 border-amber-400 text-slate-950';

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${selectedPrism.name} (タップしてターゲット種別・プリズム定数を変更)`}
      className={`min-h-[30px] px-2 py-0.5 rounded-md border text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors active:scale-[0.98] ${toneClass}`}
    >
      <IconComp className="w-3.5 h-3.5 shrink-0" />
      <span>{showFullName ? selectedPrism.name : kindLabel}</span>
      {!showFullName && (
        <span className="font-mono font-extrabold tabular-nums">{constLabel}</span>
      )}
    </button>
  );
};

interface TargetPrismModalProps {
  selectedPrism: PrismPreset;
  ht: number;
  onSelectPrism: (preset: PrismPreset) => void;
  onApplyCustom: (
    constantMm: number,
    newHt: number,
    kind?: PrismPreset['kind']
  ) => void;
  onClose: () => void;
}

export const TargetPrismModal: React.FC<TargetPrismModalProps> = ({
  selectedPrism,
  ht,
  onSelectPrism,
  onApplyCustom,
  onClose,
}) => {
  const [kind, setKind] = useState<PrismPreset['kind']>(selectedPrism.kind);
  const [constInput, setConstInput] = useState<string>(String(selectedPrism.constantMm));
  const [htInput, setHtInput] = useState<string>(ht.toFixed(3));

  const parsedConst = Number.isFinite(parseFloat(constInput))
    ? parseFloat(constInput)
    : 0;
  const parsedHt = Math.max(0, parseFloat(htInput) || 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe max-h-[90dvh] flex flex-col"
      >
        <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-4 py-3 flex items-center justify-between shrink-0">
          <div>
            <div className="text-sm font-extrabold text-slate-950 tracking-tight">
              ターゲット種別・プリズム定数
            </div>
            <div className="text-xs font-semibold text-slate-800">
              現在: {selectedPrism.name} / HT {ht.toFixed(3)}m
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-200 hover:text-slate-950 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          {/* Preset Picker */}
          <div>
            <div className="text-slate-900 font-extrabold mb-1.5">ターゲットプリセット</div>
            <div className="grid grid-cols-2 gap-1.5">
              {PRISM_PRESETS.map((p) => {
                const isActive =
                  selectedPrism.id === p.id && parsedConst === p.constantMm && kind === p.kind;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectPrism(p);
                      setKind(p.kind);
                      setConstInput(String(p.constantMm));
                      setHtInput(p.defaultHt.toFixed(3));
                    }}
                    className={`min-h-[44px] px-2.5 py-1.5 rounded-lg text-left font-bold border flex items-center gap-1.5 ${
                      isActive
                        ? p.kind === 'nonprism'
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'bg-[#FDE047] border-2 border-[#B45309] text-slate-950'
                        : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-900'
                    }`}
                  >
                    {p.kind === 'nonprism' ? (
                      <DockIconNonPrism className="w-4 h-4 shrink-0" />
                    ) : p.kind === 'sheet' ? (
                      <DockIconSheet className="w-4 h-4 shrink-0" />
                    ) : (
                      <DockIconPrism className="w-4 h-4 shrink-0" />
                    )}
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-xs font-extrabold">{p.name}</div>
                      <div
                        className={`text-[10.5px] font-mono font-bold ${
                          isActive
                            ? p.kind === 'nonprism'
                              ? 'text-white'
                              : 'text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        HT {p.defaultHt.toFixed(1)}m
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Kind Override */}
          <div>
            <div className="text-slate-600 font-bold mb-1">ターゲット種別</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  {id: 'prism', label: 'プリズム'},
                  {id: 'nonprism', label: 'ノンプリ(DR)'},
                  {id: 'sheet', label: '反射シート'},
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setKind(item.id);
                    if (item.id === 'nonprism') {
                      setConstInput('0');
                      setHtInput('0.000');
                    }
                  }}
                  className={`min-h-[36px] rounded-lg font-bold border ${
                    kind === item.id
                      ? item.id === 'nonprism'
                        ? 'bg-red-600 border-red-600 text-white'
                        : 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Prism Constant + HT */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-600 font-bold mb-1">プリズム定数 (mm)</label>
              <input
                type="number"
                step="0.5"
                value={constInput}
                onChange={(e) => setConstInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 font-mono text-sm font-bold text-slate-900 text-right"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">目標高 HT (m)</label>
              <input
                type="number"
                step="0.01"
                value={htInput}
                onChange={(e) => setHtInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 font-mono text-sm font-bold text-slate-900 text-right"
              />
            </div>
          </div>

          {/* Quick Constant Chips */}
          <div>
            <div className="text-[10px] text-slate-500 font-bold mb-1">
              よく使うプリズム定数 (mm)
            </div>
            <div className="grid grid-cols-6 gap-1">
              {[-30, -17.5, 0, 2, 10, 34.4].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setConstInput(String(val))}
                  className={`min-h-[30px] rounded-lg border font-mono text-[10.5px] font-bold ${
                    parsedConst === val
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  {val > 0 ? `+${val}` : val}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyCustom(parsedConst, parsedHt, kind);
                onClose();
              }}
              className="min-h-[42px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
            >
              適用して閉じる
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface FieldPocketTopBarProps {
  title: string;
  leftIcon?: 'home' | 'back';
  onLeftClick: () => void;
  rightBadge?: React.ReactNode;
  onMenuClick?: () => void;
  subHeader?: {
    label: string;
    value: string;
    onEdit?: () => void;
    extraRight?: React.ReactNode;
  };
}

export const FieldPocketTopBar: React.FC<FieldPocketTopBarProps> = ({
  title,
  leftIcon = 'back',
  onLeftClick,
  rightBadge,
  onMenuClick,
  subHeader,
}) => {
  return (
    <header className="bg-white text-slate-950 border-b-[3px] border-[#EAB308] shrink-0 select-none">
      <div className="min-h-[46px] px-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onLeftClick}
          aria-label={leftIcon === 'home' ? 'ホームへ戻る' : '戻る'}
          className="min-w-[40px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-100 hover:text-slate-950 active:bg-amber-200 shrink-0 transition-colors"
        >
          {leftIcon === 'home' ? <Home className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
        </button>

        <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-950 text-center truncate flex-1 min-w-0">
          {title}
        </h1>

        <div className="min-w-[40px] flex items-center justify-end gap-1 shrink-0">
          {rightBadge}
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="条件・メニュー"
              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-100 hover:text-slate-950 transition-colors"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {subHeader && (
        <div className="px-3 py-1 bg-[#FEF9C3] border-t border-amber-300 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0 font-bold">
            <span className="text-slate-800 shrink-0">{subHeader.label}</span>
            <span className="font-mono font-extrabold text-slate-950 truncate">{subHeader.value}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {subHeader.extraRight}
            {subHeader.onEdit && (
              <button
                type="button"
                onClick={subHeader.onEdit}
                aria-label={`${subHeader.label}を編集`}
                className="min-w-[32px] min-h-[30px] rounded border border-amber-500 bg-white hover:bg-amber-100 flex items-center justify-center text-slate-900"
              >
                <SquarePen className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

interface FieldPocketHardwareBarProps {
  telemetry: S5Telemetry;
  connectionMode: ConnectionMode;
  connectionState: ConnectionState;
  connectionError: string | null;
  selectedPrism: PrismPreset;
  ht: number;
  onConnectSimulator: () => void;
  onConnectWebBle: () => void;
  onSetEdmMode: (mode: EdmMode) => void;
  onSetTrackingMode: (mode: TrackingMode) => void;
  onSelectPrism: (preset: PrismPreset) => void;
  onUpdateCustomPrismConst: (constantMm: number, newHt: number) => void;
  onToggleLaserPointer: () => void;
  onToggleTracklight: () => void;
  onSearchPrism: () => void;
  onChangeFace: () => void;
  onJogServo: (dHaDeg: number, dVaDeg: number) => void;
  onStartJog?: (haDegPerSec: number, vaDegPerSec: number) => void;
  onStopServo?: () => void;
  onTurnToAngles: (haRad: number, vaRad: number) => void;
  onOpenElectronicLevel?: () => void;
  showElectronicLevel?: boolean;
  tiltToleranceSec?: number;
  tempC?: number;
  pressureHpa?: number;
  onSetAtmosphere?: (tempC: number, pressureHpa: number) => void;
  onUiClick?: () => void;
}

export const FieldPocketHardwareBar: React.FC<FieldPocketHardwareBarProps> = ({
  telemetry,
  connectionMode,
  connectionState,
  connectionError,
  selectedPrism,
  ht,
  onConnectSimulator,
  onConnectWebBle,
  onSetEdmMode,
  onSetTrackingMode,
  onSelectPrism,
  onUpdateCustomPrismConst,
  onToggleLaserPointer,
  onToggleTracklight,
  onSearchPrism,
  onChangeFace,
  onJogServo,
  onStartJog,
  onStopServo,
  onTurnToAngles,
  onOpenElectronicLevel,
  showElectronicLevel = true,
  tiltToleranceSec = 30,
  tempC,
  pressureHpa,
  onSetAtmosphere,
  onUiClick,
}) => {
  const [modal, setModal] = useState<'remote' | 'obs_cfg' | 'connect' | 'ht' | null>(null);
  const [htInput, setHtInput] = useState(ht.toFixed(3));
  const [constInput, setConstInput] = useState(String(selectedPrism.constantMm));
  const [tempInput, setTempInput] = useState(String((tempC ?? telemetry.tempC).toFixed(1)));
  const [pressInput, setPressInput] = useState(String((pressureHpa ?? telemetry.pressureHpa).toFixed(1)));
  const [slewDeg, setSlewDeg] = useState('0');
  const [invertVa, setInvertVa] = useState<boolean>(() => {
    try {
      return localStorage.getItem('s5_slew_invert_va_v1') === '1';
    } catch {
      return false;
    }
  });
  const [activeJogStage, setActiveJogStage] = useState<'fast' | 'mid' | 'slow' | null>(null);
  const [activeWedgeKey, setActiveWedgeKey] = useState<string | null>(null);
  const holdRef = useRef<{startedAt: number} | null>(null);
  const tapReleaseTimerRef = useRef<number | null>(null);

  const isConnected = connectionState === 'connected';
  const isRealConnected = isConnected && connectionMode !== 'simulator';
  const isAutoLock = telemetry.trackingMode !== 'MANUAL';
  const isLocked = telemetry.prismLocked && isAutoLock;

  const toggleInvertVa = () => {
    setInvertVa((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('s5_slew_invert_va_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const annularWedgePath = (
    cx: number,
    cy: number,
    rIn: number,
    rOut: number,
    startDeg: number,
    endDeg: number
  ) => {
    const s = (startDeg * Math.PI) / 180;
    const e = (endDeg * Math.PI) / 180;
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    const x1 = cx + rOut * Math.cos(s);
    const y1 = cy + rOut * Math.sin(s);
    const x2 = cx + rOut * Math.cos(e);
    const y2 = cy + rOut * Math.sin(e);
    const x3 = cx + rIn * Math.cos(e);
    const y3 = cy + rIn * Math.sin(e);
    const x4 = cx + rIn * Math.cos(s);
    const y4 = cy + rIn * Math.sin(s);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
  };

  const startWedgeHold = (
    wedgeKey: string,
    stage: 'fast' | 'mid' | 'slow',
    haRate: number,
    vaRate: number,
    fallbackStepHa: number,
    fallbackStepVa: number
  ) => {
    onUiClick?.();
    setActiveJogStage(stage);
    setActiveWedgeKey(wedgeKey);
    const effVaRate = invertVa ? -vaRate : vaRate;
    const effFallbackVa = invertVa ? -fallbackStepVa : fallbackStepVa;
    if (onStartJog) {
      if (tapReleaseTimerRef.current !== null) {
        window.clearTimeout(tapReleaseTimerRef.current);
        tapReleaseTimerRef.current = null;
      }
      holdRef.current = {startedAt: Date.now()};
      onStartJog(haRate, effVaRate);
    } else {
      onJogServo(fallbackStepHa, effFallbackVa);
    }
  };

  const endWedgeHold = () => {
    setActiveJogStage(null);
    setActiveWedgeKey(null);
    if (!holdRef.current) return;
    const elapsed = Date.now() - holdRef.current.startedAt;
    holdRef.current = null;
    if (!onStopServo) return;
    if (elapsed < 170) {
      tapReleaseTimerRef.current = window.setTimeout(() => {
        tapReleaseTimerRef.current = null;
        onStopServo();
      }, 170 - elapsed);
    } else {
      onStopServo();
    }
  };

  const openModal = (m: 'remote' | 'obs_cfg' | 'connect' | 'ht') => {
    onUiClick?.();
    if (m === 'ht' || m === 'obs_cfg') {
      setHtInput(ht.toFixed(3));
      setConstInput(String(selectedPrism.constantMm));
      setTempInput((tempC ?? telemetry.tempC).toFixed(1));
      setPressInput((pressureHpa ?? telemetry.pressureHpa).toFixed(1));
    }
    setModal(m);
  };

  return (
    <>
      {/* Trimble Yellow Instrument 6-Icon Hardware Bottom Bar */}
      <div
        aria-label="TS機器コントロールバー"
        className="bg-white text-slate-950 border-t-[3px] border-[#EAB308] px-1.5 py-1 grid grid-cols-6 gap-1 items-center shrink-0 select-none pb-safe"
      >
        {/* 1. 観測設定 */}
        <button
          type="button"
          onClick={() => openModal('obs_cfg')}
          className="min-h-[50px] rounded-lg flex flex-col items-center justify-center gap-1 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <Settings className="w-5 h-5 text-[#92400E]" />
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            観測設定
          </span>
        </button>

        {/* 2. 接続 */}
        <button
          type="button"
          onClick={() => openModal('connect')}
          className="min-h-[50px] rounded-lg flex flex-col items-center justify-center gap-1 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <div className="relative">
            <HwIconInstrument className="w-5 h-5 text-[#92400E]" />
            <span
              className={`absolute -right-1.5 -bottom-0.5 w-3.5 h-3.5 rounded text-[9px] font-black flex items-center justify-center border border-white ${
                isRealConnected
                  ? 'bg-emerald-600 text-white'
                  : connectionMode === 'simulator' && isConnected
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-red-600 text-white'
              }`}
            >
              {isRealConnected ? '○' : connectionMode === 'simulator' && isConnected ? 'D' : '×'}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            {isRealConnected ? '実機接続' : connectionMode === 'simulator' && isConnected ? 'DEMO' : '未接続'}
          </span>
        </button>

        {/* 3. 自動追尾 */}
        <button
          type="button"
          onClick={() => {
            onUiClick?.();
            if (!isAutoLock) {
              onSetTrackingMode('AUTOLOCK');
              onSearchPrism();
            } else {
              onSearchPrism();
            }
          }}
          className="min-h-[50px] rounded-lg flex flex-col items-center justify-center gap-1 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <div className="relative">
            <HwIconAutoLock className={`w-5 h-5 ${isAutoLock ? 'text-[#B45309]' : 'text-slate-600'}`} />
            <span
              className={`absolute -right-1.5 -bottom-0.5 w-3.5 h-3.5 rounded text-[9px] font-black flex items-center justify-center border border-white ${
                isLocked ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
              }`}
            >
              {isLocked ? '○' : '×'}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            {isAutoLock ? '自動追尾' : '手動視準'}
          </span>
        </button>

        {/* 4. リモコン */}
        <button
          type="button"
          onClick={() => openModal('remote')}
          className="min-h-[50px] rounded-lg flex flex-col items-center justify-center gap-1 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <HwIconRemoteDial className="w-5 h-5 text-[#92400E]" />
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            リモコン
          </span>
        </button>

        {/* 5. 目標高 HT */}
        <button
          type="button"
          onClick={() => openModal('ht')}
          className="min-h-[50px] rounded-lg flex flex-col items-center justify-center gap-1 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <HwIconTargetPole className="w-5 h-5 text-[#92400E]" />
          <span className="text-[11px] font-mono font-extrabold text-slate-950 leading-none tabular-nums whitespace-nowrap">
            {ht.toFixed(3)}m
          </span>
        </button>

        {/* 6. Battery % */}
        <div className="min-h-[50px] flex flex-col items-center justify-center gap-1 text-slate-950">
          <BatteryCharging
            className={`w-5 h-5 ${
              telemetry.batteryPct <= 20
                ? 'text-red-700'
                : telemetry.batteryPct <= 40
                ? 'text-amber-700'
                : 'text-emerald-700'
            }`}
          />
          <span
            className={`text-[11px] font-mono font-extrabold leading-none tabular-nums ${
              telemetry.batteryPct <= 20 ? 'text-red-700' : 'text-slate-950'
            }`}
          >
            {telemetry.batteryPct}%
          </span>
        </div>
      </div>

      {/* Modal 1: Trimble Yellow Servo Remote Control (リモコン) */}
      {modal === 'remote' && (
        <div
          className="fixed inset-0 z-50 bg-[#F6F5F0] text-slate-950 flex flex-col justify-between"
          role="dialog"
          aria-label="リモコン"
        >
          {/* Remote Header */}
          <div className="bg-white text-slate-950 border-b-[3px] border-[#EAB308] px-3 py-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                endWedgeHold();
                setModal(null);
              }}
              className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-extrabold text-slate-950"
            >
              閉じる
            </button>
            <span className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight">
              サーボリモコン
            </span>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onChangeFace();
              }}
              className="min-h-[36px] px-2.5 rounded-lg bg-[#FEF08A] hover:bg-[#FDE047] border border-[#B45309] text-xs font-mono font-extrabold text-slate-950 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>F{telemetry.face}</span>
            </button>
          </div>

          {/* Center Machined Encoder D-Pad */}
          <div className="flex-1 flex flex-col items-center justify-center px-4 py-3 gap-3 overflow-y-auto">
            {/* Live BT / S5 verification status readout */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-bold">
              {connectionMode === 'simulator' ? (
                <button
                  type="button"
                  onClick={() => setModal('connect')}
                  className="px-2.5 py-1 rounded-md bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100"
                >
                  DEMOモード中 (タップしてBluetooth接続へ)
                </button>
              ) : isRealConnected ? (
                <span
                  className={`px-2.5 py-1 rounded-md border ${
                    telemetry.s5Verified
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300'
                  }`}
                >
                  {telemetry.s5Verified
                    ? `実機接続: ${telemetry.instrumentModel || 'Trimble S5'}`
                    : 'Bluetooth接続済 · S5応答待機中'}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setModal('connect')}
                  className="px-2.5 py-1 rounded-md bg-red-50 text-red-800 border border-red-300"
                >
                  未接続 (タップして接続)
                </button>
              )}
              {isTiltExceeded(telemetry, tiltToleranceSec, connectionMode) && (
                <span className="px-2.5 py-1 rounded-md bg-red-50 text-red-800 border border-red-300">
                  要整準 (チルト範囲超過)
                </span>
              )}
              {showElectronicLevel &&
                connectionMode !== 'android_ftconnect' &&
                onOpenElectronicLevel && (
                  <MiniElectronicLevelButton
                    telemetry={telemetry}
                    tiltToleranceSec={tiltToleranceSec}
                    onClick={() => {
                      onUiClick?.();
                      setModal(null);
                      onOpenElectronicLevel();
                    }}
                  />
                )}
              <button
                type="button"
                onClick={toggleInvertVa}
                className={`min-h-[28px] px-2 py-0.5 rounded-md border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap ${
                  invertVa
                    ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                    : 'bg-white border-amber-200 text-slate-700 hover:bg-amber-50'
                }`}
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>上下反転 {invertVa ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            <div className="relative w-[276px] h-[276px] sm:w-[300px] sm:h-[300px] select-none shrink-0 touch-none">
              <svg
                viewBox="0 0 260 260"
                className="w-full h-full drop-shadow-md touch-none"
                onPointerUp={endWedgeHold}
                onPointerCancel={endWedgeHold}
                onPointerLeave={endWedgeHold}
              >
                <defs>
                  <linearGradient id="dialOuterGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FDE047" />
                    <stop offset="100%" stopColor="#FACC15" />
                  </linearGradient>
                  <linearGradient id="dialMidGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FEF9C3" />
                    <stop offset="100%" stopColor="#FEF08A" />
                  </linearGradient>
                  <linearGradient id="dialInnerGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FFFFFF" />
                    <stop offset="100%" stopColor="#FFFBEB" />
                  </linearGradient>
                </defs>

                {/* Bright Trimble Yellow Outer Bezel with Compass Tick Marks */}
                <circle cx="130" cy="130" r="127" fill="#FFFFFF" stroke="#CA8A04" strokeWidth="2.5" />
                {Array.from({length: 24}).map((_, idx) => {
                  const ang = (idx * 15 * Math.PI) / 180;
                  const r1 = idx % 6 === 0 ? 119.5 : 121.5;
                  const r2 = 125;
                  return (
                    <line
                      key={idx}
                      x1={130 + Math.cos(ang) * r1}
                      y1={130 + Math.sin(ang) * r1}
                      x2={130 + Math.cos(ang) * r2}
                      y2={130 + Math.sin(ang) * r2}
                      stroke={idx % 6 === 0 ? '#78350F' : '#94A3B8'}
                      strokeWidth={idx % 6 === 0 ? '2' : '1.1'}
                    />
                  );
                })}

                {/* 3-Stage Concentric Annular Wedges: Outer(高速 92..119), Middle(中速 65..92), Inner(微動 38..65) */}
                {(
                  [
                    {
                      dir: 'up',
                      startDeg: 225,
                      endDeg: 315,
                      fast: {ha: 0, va: -20.95, sHa: 0, sVa: -3},
                      mid: {ha: 0, va: -6.0, sHa: 0, sVa: -1},
                      slow: {ha: 0, va: -1.2, sHa: 0, sVa: -0.1},
                    },
                    {
                      dir: 'right',
                      startDeg: -45,
                      endDeg: 45,
                      fast: {ha: 12.57, va: 0, sHa: 5, sVa: 0},
                      mid: {ha: 4.5, va: 0, sHa: 1, sVa: 0},
                      slow: {ha: 1.2, va: 0, sHa: 0.1, sVa: 0},
                    },
                    {
                      dir: 'down',
                      startDeg: 45,
                      endDeg: 135,
                      fast: {ha: 0, va: 20.95, sHa: 0, sVa: 3},
                      mid: {ha: 0, va: 6.0, sHa: 0, sVa: 1},
                      slow: {ha: 0, va: 1.2, sHa: 0, sVa: 0.1},
                    },
                    {
                      dir: 'left',
                      startDeg: 135,
                      endDeg: 225,
                      fast: {ha: -12.57, va: 0, sHa: -5, sVa: 0},
                      mid: {ha: -4.5, va: 0, sHa: -1, sVa: 0},
                      slow: {ha: -1.2, va: 0, sHa: -0.1, sVa: 0},
                    },
                  ] as const
                ).map((sector) => {
                  const fastKey = `${sector.dir}-fast`;
                  const midKey = `${sector.dir}-mid`;
                  const slowKey = `${sector.dir}-slow`;
                  return (
                    <g key={sector.dir}>
                      {/* Stage 3: Outer Ring (高速) */}
                      <path
                        d={annularWedgePath(130, 130, 92, 119, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === fastKey ? '#F59E0B' : 'url(#dialOuterGrad)'}
                        stroke="#92400E"
                        strokeWidth="2"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            fastKey,
                            'fast',
                            sector.fast.ha,
                            sector.fast.va,
                            sector.fast.sHa,
                            sector.fast.sVa
                          );
                        }}
                      />
                      {/* Stage 2: Middle Ring (中速) */}
                      <path
                        d={annularWedgePath(130, 130, 65, 92, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === midKey ? '#FDE047' : 'url(#dialMidGrad)'}
                        stroke="#B45309"
                        strokeWidth="1.8"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            midKey,
                            'mid',
                            sector.mid.ha,
                            sector.mid.va,
                            sector.mid.sHa,
                            sector.mid.sVa
                          );
                        }}
                      />
                      {/* Stage 1: Inner Ring (微動) */}
                      <path
                        d={annularWedgePath(130, 130, 38, 65, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === slowKey ? '#FEF08A' : 'url(#dialInnerGrad)'}
                        stroke="#CA8A04"
                        strokeWidth="1.8"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            slowKey,
                            'slow',
                            sector.slow.ha,
                            sector.slow.va,
                            sector.slow.sHa,
                            sector.slow.sVa
                          );
                        }}
                      />
                    </g>
                  );
                })}

                {/* High-Contrast 3-Stage Chevrons: Outer(3) · Middle(2) · Inner(1) */}
                <g
                  fill="none"
                  stroke="#0F172A"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pointer-events-none"
                >
                  {/* Up: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="122,21 130,16 138,21" />
                  <polyline points="122,28 130,23 138,28" />
                  <polyline points="122,35 130,30 138,35" />
                  <polyline points="123,51 130,45 137,51" />
                  <polyline points="123,59 130,53 137,59" />
                  <polyline points="124,81 130,75 136,81" />

                  {/* Down: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="122,239 130,244 138,239" />
                  <polyline points="122,232 130,237 138,232" />
                  <polyline points="122,225 130,230 138,225" />
                  <polyline points="123,209 130,215 137,209" />
                  <polyline points="123,201 130,207 137,201" />
                  <polyline points="124,179 130,185 136,179" />

                  {/* Left: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="21,122 16,130 21,138" />
                  <polyline points="28,122 23,130 28,138" />
                  <polyline points="35,122 30,130 35,138" />
                  <polyline points="51,123 45,130 51,137" />
                  <polyline points="59,123 53,130 59,137" />
                  <polyline points="81,124 75,130 81,136" />

                  {/* Right: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="239,122 244,130 239,138" />
                  <polyline points="232,122 237,130 232,138" />
                  <polyline points="225,122 230,130 225,138" />
                  <polyline points="209,123 215,130 209,137" />
                  <polyline points="201,123 207,130 201,137" />
                  <polyline points="179,124 185,130 179,136" />
                </g>

                {/* Center Circle: サーチ */}
                <circle
                  cx="130"
                  cy="130"
                  r="36"
                  fill={telemetry.isSearching ? '#FEF08A' : '#FFFFFF'}
                  stroke="#B45309"
                  strokeWidth="2.8"
                  className="cursor-pointer hover:fill-[#FFFBEB] active:fill-[#FEF08A]"
                  onClick={() => {
                    onUiClick?.();
                    onSearchPrism();
                  }}
                />
                <circle
                  cx="130"
                  cy="130"
                  r="30"
                  fill="none"
                  stroke="#CA8A04"
                  strokeOpacity="0.45"
                  strokeWidth="1.2"
                  className="pointer-events-none"
                />
                <text
                  x="130"
                  y="135"
                  textAnchor="middle"
                  fontSize="14.5"
                  fontWeight="900"
                  fill="#0F172A"
                  className="pointer-events-none"
                >
                  {telemetry.isSearching ? '探索中' : 'サーチ'}
                </text>
              </svg>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              {activeJogStage ? (
                <span className="px-2.5 py-1 rounded-md bg-[#FACC15] border border-[#B45309] text-xs font-extrabold text-slate-950">
                  {activeJogStage === 'fast'
                    ? '高速旋回中 (>>>)'
                    : activeJogStage === 'mid'
                    ? '中速旋回中 (>>)'
                    : '微動旋回中 (>)'}
                </span>
              ) : (
                <span className="text-xs font-bold text-slate-900 text-center">
                  3段階旋回: 外=高速(&gt;&gt;&gt;) · 中=中速(&gt;&gt;) · 内=微動(&gt;)
                </span>
              )}
              {onStopServo && (
                <button
                  type="button"
                  onClick={() => {
                    onUiClick?.();
                    endWedgeHold();
                    onStopServo();
                  }}
                  className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shrink-0"
                >
                  旋回停止 (0x5B)
                </button>
              )}
            </div>

            {/* Tabular Angle + Status Box */}
            <div className="w-full max-w-xs rounded-xl border border-slate-300 bg-white overflow-hidden font-mono tabular-nums shadow-xs">
              <div className="px-3 py-2 flex items-center justify-between border-b border-slate-200">
                <span className="font-sans text-xs font-bold text-slate-600">水平角</span>
                <span className="text-lg font-extrabold text-slate-900">
                  {formatDMS(normalizeRad(telemetry.haRad))}
                </span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between border-b border-slate-200">
                <span className="font-sans text-xs font-bold text-slate-600">鉛直角</span>
                <span className="text-lg font-extrabold text-slate-900">
                  {formatDMS(normalizeRad(telemetry.vaRad))}
                </span>
              </div>
              <div className="px-3 py-2 bg-slate-50 text-center text-sm font-sans font-bold">
                {telemetry.isSearching ? (
                  <span className="text-[#B45309]">プリズム探索中...</span>
                ) : telemetry.prismLocked ? (
                  <span className="text-emerald-700">サーチ完了（自動追尾ロック中）</span>
                ) : (
                  <span className="text-amber-700">
                    {telemetry.trackingMode === 'MANUAL' ? '手動視準モード' : 'プリズム未ロック'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Bottom 3-Button Remote Bar */}
          <div className="bg-white border-t-[3px] border-[#EAB308] px-3 py-2 grid grid-cols-3 gap-2 pb-safe">
            <button
              type="button"
              onClick={() => setModal('obs_cfg')}
              className="min-h-[50px] rounded-xl bg-white hover:bg-amber-50 border border-slate-300 text-slate-950 flex flex-col items-center justify-center gap-1"
            >
              <Wrench className="w-4.5 h-4.5 text-[#92400E]" />
              <span className="text-xs font-extrabold text-slate-950">設定</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onToggleTracklight();
              }}
              className={`min-h-[50px] rounded-xl flex flex-col items-center justify-center gap-1 border ${
                telemetry.tracklight
                  ? 'bg-emerald-100 border-emerald-600 text-emerald-950'
                  : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-950'
              }`}
            >
              <Lightbulb className="w-4.5 h-4.5" />
              <span className="text-xs font-extrabold">
                ガイドライト {telemetry.tracklight ? 'ON' : 'OFF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onToggleLaserPointer();
              }}
              className={`min-h-[50px] rounded-xl flex flex-col items-center justify-center gap-1 border ${
                telemetry.laserPointer
                  ? 'bg-red-100 border-red-600 text-red-950'
                  : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-950'
              }`}
            >
              <div
                className={`w-3 h-3 rounded-full ${
                  telemetry.laserPointer ? 'bg-red-600 shadow-[0_0_8px_#ef4444]' : 'bg-slate-400'
                }`}
              />
              <span className="text-xs font-extrabold">
                レーザー {telemetry.laserPointer ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Modal 2: 観測設定 (EDM / 追尾方式 / プリズム定数 / 旋回) */}
      {modal === 'obs_cfg' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-950 border border-slate-300 shadow-2xl overflow-hidden pb-safe max-h-[90dvh] flex flex-col"
          >
            <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-slate-950 tracking-tight">観測設定 (TS条件)</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-200 hover:text-slate-950 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs overflow-y-auto">
              <div>
                <div className="text-slate-900 font-extrabold mb-1.5">測距モード (EDM)</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['STD', 'FSTD', 'TRK', 'DR'] as EdmMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onSetEdmMode(m)}
                      className={`min-h-[40px] rounded-lg font-bold border ${
                        telemetry.edmMode === m
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      {m === 'DR' ? 'ノンプリ' : m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-slate-600 font-bold mb-1.5">視準・追尾方式</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSetTrackingMode('AUTOLOCK')}
                    className={`min-h-[40px] rounded-lg font-bold border ${
                      isAutoLock
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    自動追尾 (AUTOLOCK)
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetTrackingMode('MANUAL')}
                    className={`min-h-[40px] rounded-lg font-bold border ${
                      !isAutoLock
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    手動視準 (MANUAL)
                  </button>
                </div>
              </div>

              <div>
                <div className="text-slate-600 font-bold mb-1.5">ターゲット種別・プリズム定数</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {PRISM_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectPrism(p);
                        setConstInput(String(p.constantMm));
                        setHtInput(p.defaultHt.toFixed(3));
                      }}
                      className={`min-h-[40px] px-2 rounded-lg text-left font-bold border ${
                        selectedPrism.id === p.id
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-600 font-bold mb-1">プリズム定数 (mm)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={constInput}
                    onChange={(e) => setConstInput(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900 font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-bold mb-1">目標高 HT (m)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={htInput}
                    onChange={(e) => setHtInput(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900 font-bold text-right"
                  />
                </div>
              </div>

              <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-extrabold">気象・大気補正 (PPM)</span>
                  <span className="font-mono font-extrabold text-[#92400E]">
                    PPM:{' '}
                    {(() => {
                      const p = calcPPM(
                        Number.isFinite(parseFloat(tempInput)) ? parseFloat(tempInput) : 20,
                        Number.isFinite(parseFloat(pressInput)) ? parseFloat(pressInput) : 1013.2
                      );
                      return p >= 0 ? `+${p.toFixed(1)}` : p.toFixed(1);
                    })()}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-600 font-bold mb-1">気温 (°C)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={tempInput}
                      onChange={(e) => setTempInput(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 font-bold text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-bold mb-1">気圧 (hPa)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={pressInput}
                      onChange={(e) => setPressInput(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 font-bold text-right"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">水平角指定旋回 (°)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.1"
                    value={slewDeg}
                    onChange={(e) => setSlewDeg(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onTurnToAngles(degToRad(parseFloat(slewDeg) || 0), degToRad(90));
                    }}
                    className="px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-bold whitespace-nowrap"
                  >
                    旋回
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onUpdateCustomPrismConst(
                    parseFloat(constInput) || 0,
                    Math.max(0, parseFloat(htInput) || 0)
                  );
                  const nextT = parseFloat(tempInput);
                  const nextP = parseFloat(pressInput);
                  if (onSetAtmosphere && Number.isFinite(nextT) && Number.isFinite(nextP)) {
                    onSetAtmosphere(nextT, nextP);
                  }
                  setModal(null);
                }}
                className="w-full min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: 接続 (DEMO / Bluetooth) */}
      {modal === 'connect' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white text-slate-900 border-b-2 border-[#EAB308] px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-slate-900 tracking-tight">TS接続 (Trimble S5)</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-600 hover:bg-amber-100 hover:text-slate-900 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  onConnectSimulator();
                  setModal(null);
                }}
                className={`w-full min-h-[52px] px-3 rounded-lg border text-left flex items-center gap-3 ${
                  connectionMode === 'simulator'
                    ? 'bg-amber-50 border-amber-400 text-amber-900 font-bold'
                    : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}
              >
                <Cpu className="w-5 h-5 text-amber-600 shrink-0" />
                <div>
                  <div className="font-bold">DEMO・練習専用シミュレータ</div>
                  <div className="text-[11px] text-slate-500">仮想Trimble S5で全機能を練習</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onConnectWebBle();
                  setModal(null);
                }}
                className={`w-full min-h-[52px] px-3 rounded-lg border text-left flex items-center gap-3 ${
                  (connectionMode === 'web_ble' ||
                    connectionMode === 'android_bt' ||
                    connectionMode === 'android_ftconnect') &&
                  isConnected
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-bold'
                    : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}
              >
                <Bluetooth className="w-5 h-5 text-[#B45309] shrink-0" />
                <div>
                  <div className="font-bold">
                    {connectionMode === 'android_ftconnect'
                      ? 'Bluetooth (FTConnect 連携中)'
                      : TrimbleS5Driver.isAndroidNative()
                      ? 'Bluetooth 接続 (SPP / BLE / FTConnect)'
                      : 'Bluetooth / BLE ブリッジ'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {TrimbleS5Driver.isAndroidNative()
                      ? TrimbleS5Driver.isFtConnectAvailable()
                        ? 'FTConnectサービス経由または直接SPP/BLEを選択'
                        : 'ペアリング済 / スキャンからS5を選択'
                      : TrimbleS5Driver.isWebBluetoothSupported()
                      ? '無線シリアルアダプタ接続'
                      : 'Bluetooth非対応ブラウザ'}
                  </div>
                </div>
              </button>

              {connectionError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-red-700 text-[11px]">
                  {connectionError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: 目標高 HT クイック設定 */}
      {modal === 'ht' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xs rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white text-slate-900 border-b-2 border-[#EAB308] px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-slate-900 tracking-tight">目標高 (HT) 変更</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-600 hover:bg-amber-100 hover:text-slate-900 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 font-bold mb-1">目標高 HT (m)</label>
                <input
                  type="number"
                  step="0.01"
                  value={htInput}
                  onChange={(e) => setHtInput(e.target.value)}
                  className="w-full h-12 px-3 rounded-lg bg-slate-50 border border-slate-300 font-mono text-lg font-bold text-slate-900 text-right"
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0.0, 1.4, 1.6, 2.0].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setHtInput(v.toFixed(3))}
                    className="min-h-[36px] rounded-lg bg-slate-100 border border-slate-300 font-mono font-bold text-slate-800 hover:bg-amber-50"
                  >
                    {v.toFixed(1)}m
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onUpdateCustomPrismConst(
                    selectedPrism.constantMm,
                    Math.max(0, parseFloat(htInput) || 0)
                  );
                  setModal(null);
                }}
                className="w-full min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
