import React, {useEffect, useRef, useState} from 'react';
import {
  Bluetooth,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Map as MapIcon,
  Palette,
  Plus,
  Radio,
  RotateCcw,
  Sliders,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  AppSettings,
  BackgroundMapType,
  CommLogEntry,
  ConnectionMode,
  ConnectionState,
  CsvCoordMode,
  EdmMode,
  GisLayer,
  RemoteButtonBinding,
  RemoteShutterAction,
  S5Telemetry,
  SokurimoStyle,
  SoundSettings,
  TrackingMode,
  VoiceGender,
  VoiceSoundMode,
} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {
  loadPmtilesFromFile,
  loadPmtilesFromUrl,
  parseCsvToGisLayer,
  parseGeoJsonToGisLayer,
  pickNextGisColor,
} from '../utils/gisExchange';
import {readSurveyTextFile} from '../utils/simaExchange';
import {
  cloneDefaultRemoteBindings,
  formatRemoteKeyDisplay,
  matchRemoteBinding,
  normalizeShutterConfig,
  REMOTE_SHUTTER_ACTIONS,
} from '../utils/remoteShutter';
import {calcPPM, formatDMS, formatTiltDMS, normalizeRad} from '../utils/surveyMath';
import {playMeasuringBeep, playSuccessBeep, playUiBeep, speakJa} from '../utils/soundEngine';
import {AndroidSourceViewer} from './AndroidSourceViewer';
import {ElectronicLevelInlineCard} from './ElectronicLevelModal';
import {ProtocolAnalyzerTab} from './ProtocolAnalyzerTab';
import {BACKGROUND_MAP_OPTIONS} from './SurveyPlanMap';

export type SettingsSection =
  | 'sound'
  | 'style'
  | 'shutter'
  | 'ts'
  | 'gis'
  | 'analyzer'
  | 'kotlin';

interface SettingsScreenProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  telemetry: S5Telemetry;
  connectionMode: ConnectionMode;
  connectionState: ConnectionState;
  connectionError: string | null;
  commLogs: CommLogEntry[];
  onConnectSimulator: () => void;
  onConnectWebBle: () => void;
  onSetEdmMode: (mode: EdmMode) => void;
  onSetTrackingMode: (mode: TrackingMode) => void;
  onSetAtmosphere: (tempC: number, pressureHpa: number) => void;
  onRunS5Handshake?: () => void;
  onJogServo?: (dHaDeg: number, dVaDeg: number) => void;
  onStartJog?: (haDegPerSec: number, vaDegPerSec: number) => void;
  onStopServo?: () => void;
  onOpenElectronicLevel?: () => void;
  initialSection?: {section: SettingsSection; seq: number};
  zone?: number;
  gisLayers?: GisLayer[];
  onAddGisLayer?: (layer: GisLayer) => void;
  onUpdateGisLayer?: (layerId: string, patch: Partial<GisLayer>) => void;
  onDeleteGisLayer?: (layerId: string) => void;
  onImportGisKnownPoints?: (layer: GisLayer) => number;
  onOpenMap?: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  onUpdateSettings,
  telemetry,
  connectionMode,
  connectionState,
  connectionError,
  commLogs,
  onConnectSimulator,
  onConnectWebBle,
  onSetEdmMode,
  onSetTrackingMode,
  onSetAtmosphere,
  onRunS5Handshake,
  onJogServo,
  onStartJog,
  onStopServo,
  onOpenElectronicLevel,
  initialSection,
  zone = 2,
  gisLayers = [],
  onAddGisLayer,
  onUpdateGisLayer,
  onDeleteGisLayer,
  onImportGisKnownPoints,
  onOpenMap,
}) => {
  const [section, setSection] = useState<SettingsSection>(
    initialSection?.section ?? 'sound'
  );

  // Local draft for 音・音声設定 so 取消 / 登録 matches Page 7 exact UX
  const [soundDraft, setSoundDraft] = useState<SoundSettings>(settings.sound);
  const [soundSavedMsg, setSoundSavedMsg] = useState<string | null>(null);
  const [atmSavedMsg, setAtmSavedMsg] = useState<string | null>(null);
  const [tempInput, setTempInput] = useState((settings.tempC ?? telemetry.tempC).toFixed(1));
  const [pressInput, setPressInput] = useState((settings.pressureHpa ?? telemetry.pressureHpa).toFixed(1));
  const [capturingBindingId, setCapturingBindingId] = useState<string | null>(null);
  const [lastDetectedKey, setLastDetectedKey] = useState<{key: string; matchedName?: string} | null>(
    null
  );

  // GIS data management state
  const [gisKind, setGisKind] = useState<'geojson' | 'csv' | 'pmtiles'>('geojson');
  const [gisCsvMode, setGisCsvMode] = useState<CsvCoordMode>('auto');
  const [gisUrlInput, setGisUrlInput] = useState('');
  const [showGisUrlBox, setShowGisUrlBox] = useState(false);
  const [gisBusy, setGisBusy] = useState(false);
  const [gisNotice, setGisNotice] = useState<{
    text: string;
    kind: 'ok' | 'warn';
    showMapLink?: boolean;
  } | null>(null);
  const gisFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection.section);
    }
  }, [initialSection?.seq, initialSection]);

  useEffect(() => {
    setTempInput((settings.tempC ?? telemetry.tempC).toFixed(1));
    setPressInput((settings.pressureHpa ?? telemetry.pressureHpa).toFixed(1));
  }, [settings.tempC, settings.pressureHpa, telemetry.tempC, telemetry.pressureHpa]);

  const normalizedShutter = normalizeShutterConfig(settings.shutter);
  const bindings = normalizedShutter.bindings;

  const updateBindings = (nextBindings: RemoteButtonBinding[]) => {
    const primaryMeasure = nextBindings.find((b) => b.action === 'measure_store');
    onUpdateSettings({
      shutter: {
        ...normalizedShutter,
        triggerKey: primaryMeasure?.key ?? normalizedShutter.triggerKey,
        triggerLabel: primaryMeasure?.name ?? normalizedShutter.triggerLabel,
        bindings: nextBindings,
      },
    });
  };

  useEffect(() => {
    if (section !== 'shutter') {
      setCapturingBindingId(null);
      return;
    }
    const win = window as unknown as {__remoteShutterCapturing?: boolean};
    const isCapturing = capturingBindingId !== null;
    win.__remoteShutterCapturing = isCapturing;
    TrimbleS5Driver.getAndroidBridge()?.setRemoteShutterIntercept?.(
      settings.shutter.enabled,
      isCapturing
    );

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (capturingBindingId) {
        e.preventDefault();
        e.stopPropagation();
        const capturedKey = e.key;
        if (capturingBindingId === '__new__') {
          const newBinding: RemoteButtonBinding = {
            id: `custom_${Date.now()}`,
            name: `カスタム (${formatRemoteKeyDisplay(capturedKey)})`,
            key: capturedKey,
            action: 'measure_store',
          };
          updateBindings([...bindings, newBinding]);
        } else {
          updateBindings(
            bindings.map((b) =>
              b.id === capturingBindingId
                ? {
                    ...b,
                    key: capturedKey,
                    altKeys: b.altKeys?.filter((k) => k !== capturedKey),
                  }
                : b
            )
          );
        }
        setLastDetectedKey({key: capturedKey});
        setCapturingBindingId(null);
        return;
      }

      // Live key test feedback inside shutter tab
      const matched = matchRemoteBinding(bindings, e.key);
      if (
        matched ||
        e.key.startsWith('AudioVolume') ||
        e.key.startsWith('Media') ||
        e.key === 'Camera'
      ) {
        setLastDetectedKey({key: e.key, matchedName: matched?.name});
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => {
      win.__remoteShutterCapturing = false;
      TrimbleS5Driver.getAndroidBridge()?.setRemoteShutterIntercept?.(
        settings.shutter.enabled,
        false
      );
      window.removeEventListener('keydown', handleWindowKeyDown, true);
    };
  });

  const handleSaveSound = () => {
    onUpdateSettings({
      sound: soundDraft,
      beepOnMeasure: soundDraft.measureSuccess !== 'none',
      voiceGuidance: soundDraft.stakeDistanceGuide === 'voice',
    });
    playSuccessBeep(soundDraft);
    setSoundSavedMsg('音声・効果音設定を登録しました');
    window.setTimeout(() => setSoundSavedMsg(null), 2200);
  };

  const renderVoiceRow = (
    label: string,
    val: VoiceSoundMode,
    onChange: (v: VoiceSoundMode) => void
  ) => (
    <div className="py-2.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
      <span className="font-bold text-slate-800">{label}</span>
      <div className="flex items-center gap-3 shrink-0">
        {(
          [
            {id: 'none', label: '音なし'},
            {id: 'beep', label: '機械音'},
            {id: 'voice', label: '音声'},
          ] as const
        ).map((opt) => (
          <label key={opt.id} className="min-h-[36px] flex items-center gap-1.5 cursor-pointer px-1">
            <input
              type="radio"
              checked={val === opt.id}
              onChange={() => onChange(opt.id)}
              className="w-4 h-4 accent-[#CA8A04]"
            />
            <span className="whitespace-nowrap">{opt.label}</span>
          </label>
        ))}
      </div>
    </div>
  );

  const triggerGisImport = (kind: 'geojson' | 'csv' | 'pmtiles') => {
    setGisKind(kind);
    if (gisFileInputRef.current) {
      gisFileInputRef.current.accept =
        kind === 'pmtiles' ? '.pmtiles' : kind === 'geojson' ? '.geojson,.json' : '.csv,.txt';
      gisFileInputRef.current.click();
    }
  };

  const handleGisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onAddGisLayer) return;
    setGisBusy(true);
    try {
      const color = pickNextGisColor(gisLayers.length);
      if (gisKind === 'pmtiles' || file.name.toLowerCase().endsWith('.pmtiles')) {
        const created = await loadPmtilesFromFile(file, zone, color);
        onAddGisLayer(created);
        setGisNotice({
          text: `PMTiles「${created.name}」を読み込みました (${
            created.pmtilesMeta?.tileType === 'mvt' ? 'ベクタMVT' : 'ラスタ'
          }, Z${created.pmtilesMeta?.minZoom}-${created.pmtilesMeta?.maxZoom})`,
          kind: 'ok',
          showMapLink: true,
        });
      } else if (
        gisKind === 'geojson' ||
        file.name.toLowerCase().endsWith('.geojson') ||
        file.name.toLowerCase().endsWith('.json')
      ) {
        const text = await readSurveyTextFile(file);
        const created = parseGeoJsonToGisLayer(file.name, text, zone, color);
        onAddGisLayer(created);
        const trNote =
          created.transformedCount && created.transformedCount > 0
            ? `（変換後座標 ${created.transformedCount}点採用）`
            : '';
        setGisNotice({
          text: `GeoJSON「${created.name}」から ${created.features.length}地物を読み込みました${trNote}`,
          kind: 'ok',
          showMapLink: true,
        });
      } else {
        const text = await readSurveyTextFile(file);
        const res = parseCsvToGisLayer(file.name, text, zone, gisCsvMode, color);
        onAddGisLayer(res.layer);
        const trNote =
          res.transformedCount > 0 ? `（変換後座標 ${res.transformedCount}点採用）` : '';
        setGisNotice({
          text: `GIS-CSV「${res.layer.name}」から ${res.layer.features.length}点 (${
            res.detectedMode === 'wgs84' ? `緯度経度→第${zone}系` : '平面直角XY'
          }) を読み込みました${trNote}`,
          kind: 'ok',
          showMapLink: true,
        });
      }
      playSuccessBeep(settings.sound);
    } catch (err) {
      setGisNotice({
        text: `GIS読込エラー: ${(err as Error).message}`,
        kind: 'warn',
      });
    } finally {
      setGisBusy(false);
    }
  };

  const handleAddPmtilesUrl = async () => {
    if (!gisUrlInput.trim() || !onAddGisLayer) return;
    setGisBusy(true);
    try {
      const color = pickNextGisColor(gisLayers.length);
      const created = await loadPmtilesFromUrl(gisUrlInput, zone, color);
      onAddGisLayer(created);
      setGisUrlInput('');
      setShowGisUrlBox(false);
      setGisNotice({
        text: `PMTiles(URL)「${created.name}」を読み込みました`,
        kind: 'ok',
        showMapLink: true,
      });
      playSuccessBeep(settings.sound);
    } catch (err) {
      setGisNotice({
        text: `URL読込エラー: ${(err as Error).message}`,
        kind: 'warn',
      });
    } finally {
      setGisBusy(false);
    }
  };

  const parsedTemp = Number.isFinite(parseFloat(tempInput)) ? parseFloat(tempInput) : 20;
  const parsedPress = Number.isFinite(parseFloat(pressInput)) ? parseFloat(pressInput) : 1013.2;
  const previewPpm = calcPPM(parsedTemp, parsedPress);

  return (
    <div className="h-full flex flex-col bg-[#F6F5F0] text-slate-950">
      <div className="bg-white border-b border-slate-200 text-slate-900 px-3 py-2 flex items-center justify-between shrink-0 min-h-[44px]">
        <span className="text-base font-bold">設定・接続</span>
        <span className="text-[11px] text-slate-500 hidden sm:inline">
          音声・補正・BTシャッター・TS通信・GISデータ
        </span>
      </div>

      {/* Category Tabs */}
      <div className="bg-white border-b border-slate-300 px-2 py-1.5 grid grid-cols-4 sm:grid-cols-7 gap-1 shrink-0 text-[10.5px] sm:text-[11px] font-bold">
        {(
          [
            {id: 'sound', label: '音・音声'},
            {id: 'style', label: '許容・補正'},
            {id: 'shutter', label: 'BTシャッター'},
            {id: 'ts', label: 'TS通信(S5)'},
            {id: 'gis', label: gisLayers.length > 0 ? `GISデータ(${gisLayers.length})` : 'GISデータ'},
            {id: 'analyzer', label: 'ログ解析'},
            {id: 'kotlin', label: 'Kotlinソース'},
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`min-h-[40px] px-1 rounded-lg whitespace-nowrap transition-colors border ${
              section === t.id
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                : 'bg-slate-100 border-transparent text-slate-700 hover:bg-amber-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* 1. 音・音声設定 */}
        {section === 'sound' && (
          <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#92400E] pb-1 border-b border-slate-200">
              <Volume2 className="w-4 h-4 text-[#B45309]" />
              <span>音・音声設定</span>
            </div>

            {(
              [
                {key: 'uiTap', label: '通常操作音'},
                {key: 'measuringTone', label: '測距中の音 (測距ビープ)'},
                {key: 'measureSuccess', label: '測定・保存・接続完了'},
                {key: 'errorAlert', label: 'エラー・測距ミス・接続切れ'},
                {key: 'originComplete', label: '原点確定・観測終了'},
              ] as const
            ).map((row) => {
              const curVal =
                row.key === 'measuringTone'
                  ? soundDraft.measuringTone ?? 'beep'
                  : soundDraft[row.key];
              return (
                <div
                  key={row.key}
                  className="py-2.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <span className="font-bold text-slate-800">{row.label}</span>
                  <div className="flex items-center gap-4 shrink-0">
                    <label className="min-h-[36px] flex items-center gap-1.5 cursor-pointer px-1">
                      <input
                        type="radio"
                        checked={curVal === 'none'}
                        onChange={() => setSoundDraft({...soundDraft, [row.key]: 'none'})}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>音なし</span>
                    </label>
                    <label className="min-h-[36px] flex items-center gap-1.5 cursor-pointer px-1">
                      <input
                        type="radio"
                        checked={curVal === 'beep'}
                        onChange={() => {
                          setSoundDraft({...soundDraft, [row.key]: 'beep'});
                          if (row.key === 'measuringTone') {
                            playMeasuringBeep();
                          } else {
                            playUiBeep();
                          }
                        }}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>機械音</span>
                    </label>
                  </div>
                </div>
              );
            })}

            {/* 声の選択 */}
            <div className="py-2.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800">声の選択</span>
              <div className="flex flex-wrap items-center gap-3">
                {(
                  [
                    {id: 'female', label: '女性声'},
                    {id: 'male', label: '男性声'},
                  ] as const
                ).map((g) => (
                  <label key={g.id} className="min-h-[36px] flex items-center gap-1.5 cursor-pointer px-1">
                    <input
                      type="radio"
                      checked={soundDraft.voiceGender === g.id}
                      onChange={() =>
                        setSoundDraft({...soundDraft, voiceGender: g.id as VoiceGender})
                      }
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>{g.label}</span>
                  </label>
                ))}
                <button
                  type="button"
                  onClick={() => speakJa('記録しました', soundDraft.voiceGender)}
                  className="min-h-[36px] px-3 rounded-lg border border-[#CA8A04] bg-amber-50 hover:bg-amber-100 text-[#92400E] font-bold"
                >
                  音声テスト
                </button>
              </div>
            </div>

            {renderVoiceRow('測設距離案内', soundDraft.stakeDistanceGuide, (v) =>
              setSoundDraft({...soundDraft, stakeDistanceGuide: v})
            )}
            {renderVoiceRow('観測・記録', soundDraft.observeRecordGuide, (v) =>
              setSoundDraft({...soundDraft, observeRecordGuide: v})
            )}
            {renderVoiceRow('原点移動・対辺測定', soundDraft.originTieGuide, (v) =>
              setSoundDraft({...soundDraft, originTieGuide: v})
            )}
            {renderVoiceRow('接続・追尾・機器状態', soundDraft.connectionGuide ?? 'voice', (v) =>
              setSoundDraft({...soundDraft, connectionGuide: v})
            )}

            <div className="grid grid-cols-2 gap-2 pt-3">
              <button
                type="button"
                onClick={() => setSoundDraft(settings.sound)}
                className="min-h-[46px] rounded-lg border border-slate-300 bg-[#E5E7EB] font-bold text-sm"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveSound}
                className="min-h-[46px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold text-sm"
              >
                登録
              </button>
            </div>

            {soundSavedMsg && (
              <div className="flex items-center gap-1.5 text-emerald-700 font-bold text-xs pt-1">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{soundSavedMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* 2. 表示スタイル & 気象・補正・許容値 */}
        {section === 'style' && (
          <div className="space-y-3">
            {/* 気象・大気補正 & 球差気差補正 */}
            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#92400E]">気象・大気補正 (PPM) / 球差・気差補正</span>
                <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-300 font-mono font-extrabold text-[#92400E]">
                  {previewPpm >= 0 ? `+${previewPpm.toFixed(1)}` : previewPpm.toFixed(1)} ppm
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-600 mb-1">気温 (°C)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={tempInput}
                    onChange={(e) => setTempInput(e.target.value)}
                    className="w-full h-10 px-2.5 rounded border border-slate-300 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">気圧 (hPa)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={pressInput}
                    onChange={(e) => setPressInput(e.target.value)}
                    className="w-full h-10 px-2.5 rounded border border-slate-300 font-mono font-bold text-right"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSettings({tempC: parsedTemp, pressureHpa: parsedPress});
                      onSetAtmosphere(parsedTemp, parsedPress);
                      playSuccessBeep(settings.sound);
                      setAtmSavedMsg(`気象補正 (${parsedTemp.toFixed(1)}°C / ${parsedPress.toFixed(1)}hPa / PPM ${previewPpm.toFixed(1)}) を適用しました`);
                      window.setTimeout(() => setAtmSavedMsg(null), 2600);
                    }}
                    className="w-full min-h-[40px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    気象・PPMを適用
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.curvatureRefraction ?? true}
                    onChange={(e) =>
                      onUpdateSettings({curvatureRefraction: e.target.checked})
                    }
                    className="w-4 h-4 accent-[#CA8A04]"
                  />
                  <span>球差・気差補正を有効にする (k=0.13)</span>
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  適用中: {telemetry.tempC.toFixed(1)}°C / {telemetry.pressureHpa.toFixed(1)}hPa
                </span>
              </div>
              {atmSavedMsg && (
                <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{atmSavedMsg}</span>
                </div>
              )}
            </div>

            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-[#92400E]">
                <Palette className="w-4 h-4 text-[#B45309]" />
                <span>ホーム画面デザインスタイル切替</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs font-bold">
                {(
                  [
                    {id: 'blue', label: '標準イエロー', color: 'bg-[#FACC15] text-slate-950 border border-[#CA8A04]'},
                    {id: 'red', label: 'スタイル-赤', color: 'bg-white text-[#B91C1C] border-2 border-[#B91C1C]'},
                    {id: 'light', label: 'ライト', color: 'bg-[#FEF9C3] text-slate-950 border border-[#CA8A04]'},
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onUpdateSettings({sokurimoStyle: st.id as SokurimoStyle})}
                    className={`min-h-[54px] rounded-lg p-2 flex flex-col items-center justify-center gap-1 border-2 ${
                      settings.sokurimoStyle === st.id
                        ? 'border-[#CA8A04] bg-[#FEF9C3]/70'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <span className={`px-2 py-0.5 rounded text-[10px] ${st.color}`}>見本</span>
                    <span>{st.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-2.5 text-xs">
              <div className="text-sm font-bold text-[#92400E]">既定の背景地図（現場マップ・測設）</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-bold">
                {BACKGROUND_MAP_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({backgroundMap: opt.id as BackgroundMapType})}
                    className={`min-h-[42px] px-2 rounded-lg border text-center transition-colors ${
                      settings.backgroundMap === opt.id
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-[#92400E]">
                <Sliders className="w-4 h-4 text-[#B45309]" />
                <span>許容値・観測共通設定</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-600 mb-1">測設 水平許容差 (mm)</label>
                  <input
                    type="number"
                    value={settings.stakeToleranceMm}
                    onChange={(e) =>
                      onUpdateSettings({
                        stakeToleranceMm: Math.max(1, Number(e.target.value) || 10),
                      })
                    }
                    className="w-full h-10 px-2.5 rounded border border-slate-300 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">検測 公差 (mm)</label>
                  <input
                    type="number"
                    value={settings.inspectToleranceMm}
                    onChange={(e) =>
                      onUpdateSettings({
                        inspectToleranceMm: Math.max(1, Number(e.target.value) || 10),
                      })
                    }
                    className="w-full h-10 px-2.5 rounded border border-slate-300 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">座標表示小数桁</label>
                  <select
                    value={settings.coordDecimals}
                    onChange={(e) =>
                      onUpdateSettings({coordDecimals: Number(e.target.value) === 4 ? 4 : 3})
                    }
                    className="w-full h-10 px-2 rounded border border-slate-300 font-bold"
                  >
                    <option value={3}>小数 3桁 (0.001m)</option>
                    <option value={4}>小数 4桁 (0.0001m)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">
                    気泡管・チルト許容範囲 (±{formatTiltDMS(settings.tiltToleranceSec ?? 30, false)})
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={360}
                    value={settings.tiltToleranceSec ?? 30}
                    onChange={(e) =>
                      onUpdateSettings({
                        tiltToleranceSec: Math.min(
                          360,
                          Math.max(5, Number(e.target.value) || 30)
                        ),
                      })
                    }
                    className="w-full h-10 px-2.5 rounded border border-slate-300 font-mono font-bold"
                  />
                </div>
                <div className="flex items-end col-span-2">
                  <div className="flex flex-wrap gap-1 w-full">
                    {[15, 30, 60, 180, 360].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => onUpdateSettings({tiltToleranceSec: sec})}
                        className={`flex-1 min-w-[68px] h-10 px-1.5 rounded border font-mono font-bold text-[10.5px] ${
                          (settings.tiltToleranceSec ?? 30) === sec
                            ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        ±{formatTiltDMS(sec, false)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-end col-span-2">
                  <label className="flex items-center gap-2 h-10 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.defaultTwoFace}
                      onChange={(e) => onUpdateSettings({defaultTwoFace: e.target.checked})}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>対回観測デフォルト</span>
                  </label>
                </div>
              </div>
              <div className="text-[11px] text-slate-500">
                チルト（傾斜）が設定範囲（現在 ±{formatTiltDMS(settings.tiltToleranceSec ?? 30, false)}）または補償限界を超えるとエラー通知を出します。
              </div>

              <div className="pt-2.5 border-t border-slate-200 space-y-1.5">
                <div className="font-bold text-slate-700">観測結果確認画面の動作</div>
                <div className="grid grid-cols-2 gap-2 font-bold">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({obsResultAutoClose1s: false})}
                    className={`min-h-[42px] px-2 rounded-lg border text-center transition-colors ${
                      !settings.obsResultAutoClose1s
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    OK・再観測ボタンあり
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({obsResultAutoClose1s: true})}
                    className={`min-h-[42px] px-2 rounded-lg border text-center transition-colors ${
                      settings.obsResultAutoClose1s
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950 font-extrabold'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    1秒表示で自動消去
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3. Bluetooth シャッター設定 */}
        {section === 'shutter' && (
          <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-[#92400E]">
                <Bluetooth className="w-4 h-4 text-[#B45309]" />
                <span>Bluetooth リモコンシャッター割り当て</span>
              </div>
              <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.shutter.enabled}
                  onChange={(e) =>
                    onUpdateSettings({
                      shutter: {...normalizedShutter, enabled: e.target.checked},
                    })
                  }
                  className="w-4 h-4 accent-[#CA8A04]"
                />
                <span>有効</span>
              </label>
            </div>

            <p className="text-[11px] text-slate-600 leading-relaxed">
              Bluetoothメディアリモコン／自撮りシャッターの <b>VOL_UP</b>・<b>VOL_DOWN</b>・<b>曲戻り</b>・<b>曲送り</b>・<b>停止</b> 各ボタンに、任意の測量コマンドを自由に振り分けできます。機種のボタン信号が異なる場合は「キー学習」で実機キーを取り込めます。
            </p>

            {/* Debounce & Live Key Monitor */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-700">連続誤押下防止:</span>
                <select
                  value={settings.shutter.debounceMs}
                  onChange={(e) =>
                    onUpdateSettings({
                      shutter: {...normalizedShutter, debounceMs: Number(e.target.value)},
                    })
                  }
                  className="h-8 px-2 rounded border border-slate-300 bg-white font-mono font-bold text-slate-800"
                >
                  <option value={200}>200 ms</option>
                  <option value={400}>400 ms</option>
                  <option value={600}>600 ms</option>
                  <option value={1000}>1000 ms</option>
                </select>
              </div>
              <div className="text-[11px] font-mono text-slate-600">
                {lastDetectedKey ? (
                  <span className="px-2 py-0.5 rounded bg-[#FEF9C3] border border-[#CA8A04] text-[#92400E] font-bold">
                    検出: {lastDetectedKey.key}
                    {lastDetectedKey.matchedName ? ` (${lastDetectedKey.matchedName})` : ''}
                  </span>
                ) : (
                  <span>リモコンを押すとここにキー表示</span>
                )}
              </div>
            </div>

            {/* Per-button Assignment List */}
            <div className="space-y-2">
              {bindings.map((binding) => {
                const isCapturingThis = capturingBindingId === binding.id;
                const isCustom = binding.id.startsWith('custom_');
                return (
                  <div
                    key={binding.id}
                    className={`p-2.5 rounded-lg border transition-colors ${
                      isCapturingThis
                        ? 'bg-amber-50 border-amber-500'
                        : binding.action === 'none'
                        ? 'bg-slate-50/70 border-slate-200 opacity-80'
                        : 'bg-white border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-slate-900 text-xs">
                            {binding.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] text-slate-600">
                            {formatRemoteKeyDisplay(binding.key)}
                            {binding.altKeys && binding.altKeys.length > 0
                              ? ` 他${binding.altKeys.length}種`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          value={binding.action}
                          onChange={(e) => {
                            const nextAction = e.target.value as RemoteShutterAction;
                            updateBindings(
                              bindings.map((b) =>
                                b.id === binding.id ? {...b, action: nextAction} : b
                              )
                            );
                          }}
                          className="h-9 px-2 rounded-lg border border-slate-300 bg-white font-bold text-slate-900 text-xs max-w-[195px]"
                        >
                          {REMOTE_SHUTTER_ACTIONS.map((act) => (
                            <option key={act.id} value={act.id}>
                              {act.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            setCapturingBindingId(isCapturingThis ? null : binding.id)
                          }
                          className={`min-h-[36px] px-2.5 rounded-lg border font-bold text-[11px] whitespace-nowrap ${
                            isCapturingThis
                              ? 'bg-amber-500 border-amber-600 text-slate-950'
                              : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                          }`}
                        >
                          {isCapturingThis ? '待機中...' : 'キー学習'}
                        </button>

                        {isCustom && (
                          <button
                            type="button"
                            onClick={() =>
                              updateBindings(bindings.filter((b) => b.id !== binding.id))
                            }
                            aria-label="カスタムボタンを削除"
                            className="min-h-[36px] min-w-[36px] rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer Actions: Add Custom Button / Reset Defaults */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setCapturingBindingId(capturingBindingId === '__new__' ? null : '__new__')
                }
                className={`min-h-[38px] px-3 rounded-lg border font-bold flex items-center gap-1.5 ${
                  capturingBindingId === '__new__'
                    ? 'bg-amber-100 border-amber-500 text-amber-950'
                    : 'bg-amber-50 hover:bg-amber-100 border-[#CA8A04] text-[#92400E]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {capturingBindingId === '__new__'
                    ? '待機中... 追加したいリモコンボタンを押してください'
                    : '別のリモコンボタンを追加学習'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCapturingBindingId(null);
                  updateBindings(cloneDefaultRemoteBindings());
                }}
                className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>初期割り当てに戻す</span>
              </button>
            </div>
          </div>
        )}

        {/* 4. TS通信・機器設定 (Trimble S5) */}
        {section === 'ts' && (
          <div className="space-y-3">
            {connectionMode !== 'android_ftconnect' && onOpenElectronicLevel ? (
              <ElectronicLevelInlineCard
                telemetry={telemetry}
                tiltToleranceSec={settings.tiltToleranceSec}
                onOpenModal={onOpenElectronicLevel}
              />
            ) : connectionMode === 'android_ftconnect' ? (
              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700 font-bold">
                FTConnectサービス経由接続中: アプリ内の気泡管表示はオフ（設定範囲超過のエラーのみ通知します）
              </div>
            ) : null}
            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-[#92400E]">
                <Radio className="w-4 h-4 text-[#B45309]" />
                <span>Trimble S5 接続方式・測距条件</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onConnectSimulator}
                  className={`min-h-[48px] p-2.5 rounded border text-left flex items-center gap-2 ${
                    connectionMode === 'simulator'
                      ? 'bg-amber-50 border-amber-500 font-bold'
                      : 'bg-slate-50 border-slate-300'
                  }`}
                >
                  <Cpu className="w-5 h-5 text-amber-700 shrink-0" />
                  <div>
                    <div className="font-bold">DEMOシミュレータ</div>
                    <div className="text-[10px] text-slate-500">仮想Trimble S5</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={onConnectWebBle}
                  className={`min-h-[48px] p-2.5 rounded border text-left flex items-center gap-2 ${
                    (connectionMode === 'web_ble' ||
                      connectionMode === 'android_bt' ||
                      connectionMode === 'android_ftconnect') &&
                    connectionState === 'connected'
                      ? 'bg-emerald-50 border-emerald-600 font-bold'
                      : 'bg-slate-50 border-slate-300'
                  }`}
                >
                  <Bluetooth className="w-5 h-5 text-[#B45309] shrink-0" />
                  <div>
                    <div className="font-bold">
                      {connectionMode === 'android_ftconnect'
                        ? 'Bluetooth (FTConnect経由)'
                        : TrimbleS5Driver.isAndroidNative()
                        ? 'Bluetooth (SPP/BLE/FTC)'
                        : 'Bluetooth LE'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {TrimbleS5Driver.isAndroidNative()
                        ? TrimbleS5Driver.isFtConnectAvailable()
                          ? 'FTConnect連携・直接接続対応'
                          : '機器を選択して接続'
                        : TrimbleS5Driver.isWebBluetoothSupported()
                        ? '利用可能'
                        : '非対応'}
                    </div>
                  </div>
                </button>
              </div>

              {connectionError && (
                <div className="p-2 rounded bg-red-50 border border-red-200 text-red-700">
                  {connectionError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">追尾モード</label>
                  <select
                    value={telemetry.trackingMode}
                    onChange={(e) => onSetTrackingMode(e.target.value as TrackingMode)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 font-bold text-sm sm:text-xs"
                  >
                    <option value="AUTOLOCK">Autolock</option>
                    <option value="FINELOCK">FineLock</option>
                    <option value="MANUAL">手動視準</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">測距モード</label>
                  <select
                    value={telemetry.edmMode}
                    onChange={(e) => onSetEdmMode(e.target.value as EdmMode)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 font-bold text-sm sm:text-xs"
                  >
                    <option value="STD">精密 STD</option>
                    <option value="FSTD">高速 FSTD</option>
                    <option value="TRK">連続 TRK</option>
                    <option value="DR">ノンプリ DR</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">気温(°C)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={tempInput}
                    onChange={(e) => setTempInput(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 font-mono tabular-nums text-sm sm:text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">気圧(hPa)</label>
                  <input
                    type="number"
                    step="1"
                    value={pressInput}
                    onChange={(e) => setPressInput(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-lg border border-slate-300 font-mono tabular-nums text-sm sm:text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSettings({tempC: parsedTemp, pressureHpa: parsedPress});
                      onSetAtmosphere(parsedTemp, parsedPress);
                      playSuccessBeep(settings.sound);
                    }}
                    className="w-full min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
                  >
                    PPM適用 ({previewPpm.toFixed(1)})
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-300 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-700">通信電文モニタ (TX / RX · SLIP)</div>
                  <div className="text-[11px] font-mono text-slate-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>HA: {formatDMS(normalizeRad(telemetry.haRad))}</span>
                    <span>VA: {formatDMS(normalizeRad(telemetry.vaRad))}</span>
                    <span className={telemetry.s5Verified ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                      {connectionMode === 'simulator'
                        ? '状態: DEMO'
                        : telemetry.s5Verified
                        ? `S5応答OK (${telemetry.instrumentModel || 'Trimble S5'} ${telemetry.instrumentSerial ? `#${telemetry.instrumentSerial}` : ''})`
                        : '状態: S5応答待機中'}
                    </span>
                  </div>
                  {telemetry.lastWarning && (
                    <div className="text-[11px] font-bold text-red-700 mt-0.5">
                      {telemetry.lastWarning}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                  {onRunS5Handshake && (
                    <button
                      type="button"
                      onClick={onRunS5Handshake}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800"
                    >
                      S5初期化送信
                    </button>
                  )}
                  {(onStartJog || onJogServo) && (
                    <>
                      <button
                        type="button"
                        onClick={() => onJogServo?.(-5, 0)}
                        className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E]"
                      >
                        ← 左旋回
                      </button>
                      <button
                        type="button"
                        onClick={() => onJogServo?.(5, 0)}
                        className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E]"
                      >
                        右旋回 →
                      </button>
                      <button
                        type="button"
                        onClick={() => onJogServo?.(0, -3)}
                        className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E]"
                      >
                        ↑ 上旋回
                      </button>
                      <button
                        type="button"
                        onClick={() => onJogServo?.(0, 3)}
                        className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 border border-[#CA8A04] text-[#92400E]"
                      >
                        ↓ 下旋回
                      </button>
                    </>
                  )}
                  {onStopServo && (
                    <button
                      type="button"
                      onClick={onStopServo}
                      className="px-2 py-1 rounded bg-red-50 hover:bg-red-100 border border-red-300 text-red-700"
                    >
                      停止 0x5B
                    </button>
                  )}
                </div>
              </div>
              <div className="h-32 overflow-y-auto rounded bg-slate-950 text-slate-200 p-2 font-mono text-[11px] space-y-1">
                {commLogs.length === 0 ? (
                  <div className="text-slate-500">通信ログはまだありません</div>
                ) : (
                  commLogs.slice(0, 30).map((log) => (
                    <div key={log.id} className="flex gap-2">
                      <span className="text-slate-500 shrink-0">{log.timestamp}</span>
                      <span
                        className={
                          log.direction === 'TX'
                            ? 'text-sky-400 shrink-0'
                            : log.direction === 'RX'
                            ? 'text-emerald-400 shrink-0'
                            : 'text-amber-400 shrink-0'
                        }
                      >
                        [{log.direction}]
                      </span>
                      <span className="break-all">{log.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 5. GISデータ取込・レイヤ管理 */}
        {section === 'gis' && (
          <div className="space-y-3 text-xs">
            <input
              ref={gisFileInputRef}
              type="file"
              onChange={handleGisFileChange}
              className="hidden"
            />

            <div className="bg-white rounded-lg border border-slate-300 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
                <div className="flex items-center gap-2 text-sm font-bold text-[#92400E]">
                  <Globe className="w-4 h-4 text-[#B45309] shrink-0" />
                  <span>GISデータ取込・座標変換設定 (第{zone}系)</span>
                </div>
                <select
                  aria-label="GIS-CSV座標形式"
                  value={gisCsvMode}
                  onChange={(e) => setGisCsvMode(e.target.value as CsvCoordMode)}
                  className="h-8 px-2 rounded-lg border border-slate-300 bg-slate-50 text-[11px] font-bold text-slate-800"
                >
                  <option value="auto">CSV座標: 自動判定</option>
                  <option value="wgs84">CSV座標: 緯度経度(WGS84)</option>
                  <option value="plane_rect">CSV座標: 平面直角XY</option>
                </select>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                GeoJSON・GIS-CSV・PMTilesを読み込み、図面マップや器械設置（既知点・後視点選択）で利用できます。
                ファイル内に「変換後X/Y/Z」「変換後緯度/経度」列がある場合は、変換後座標を自動優先して読み込みます。
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  disabled={gisBusy || !onAddGisLayer}
                  onClick={() => triggerGisImport('geojson')}
                  className="min-h-[44px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>GeoJSON入力</span>
                </button>
                <button
                  type="button"
                  disabled={gisBusy || !onAddGisLayer}
                  onClick={() => triggerGisImport('csv')}
                  className="min-h-[44px] px-2.5 rounded-lg bg-[#FEF08A] hover:bg-[#FDE047] border border-[#CA8A04] text-amber-950 font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>GIS-CSV入力</span>
                </button>
                <button
                  type="button"
                  disabled={gisBusy || !onAddGisLayer}
                  onClick={() => triggerGisImport('pmtiles')}
                  className="min-h-[44px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>PMTiles入力</span>
                </button>
                <button
                  type="button"
                  disabled={!onAddGisLayer}
                  onClick={() => setShowGisUrlBox((v) => !v)}
                  className="min-h-[44px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Globe className="w-4 h-4 shrink-0 text-[#B45309]" />
                  <span>PMTiles URL</span>
                </button>
              </div>

              {showGisUrlBox && (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="url"
                    placeholder="https://example.com/map.pmtiles"
                    value={gisUrlInput}
                    onChange={(e) => setGisUrlInput(e.target.value)}
                    className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={gisBusy || !gisUrlInput.trim()}
                    onClick={handleAddPmtilesUrl}
                    className="h-9 px-3 rounded-lg bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-xs font-extrabold disabled:opacity-50"
                  >
                    読込
                  </button>
                </div>
              )}

              {gisNotice && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-bold ${
                    gisNotice.kind === 'warn'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="break-words">{gisNotice.text}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {gisNotice.showMapLink && onOpenMap && (
                      <button
                        type="button"
                        onClick={onOpenMap}
                        className="min-h-[30px] px-2.5 rounded bg-[#FACC15] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                      >
                        <MapIcon className="w-3 h-3" />
                        <span>図面マップで確認 →</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setGisNotice(null)}
                      aria-label="通知を閉じる"
                      className="p-0.5 text-slate-500 hover:text-slate-900"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Loaded GIS Layers List */}
            <div className="bg-white rounded-lg border border-slate-300 overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800">
                  登録済みGISレイヤ ({gisLayers.length}件)
                </span>
                {onOpenMap && (
                  <button
                    type="button"
                    onClick={onOpenMap}
                    className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold flex items-center gap-1"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>図面マップで確認</span>
                  </button>
                )}
              </div>

              {gisLayers.length === 0 ? (
                <div className="p-5 text-center text-slate-500 space-y-1">
                  <div className="font-bold text-slate-700">GISレイヤはまだ読み込まれていません</div>
                  <div className="text-[11px]">
                    上のボタンから GeoJSON / GIS-CSV / PMTiles を追加してください
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {gisLayers.map((gl) => (
                    <div key={gl.id} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15"
                            style={{backgroundColor: gl.color}}
                          />
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 text-[10px] font-mono font-bold uppercase text-slate-700 shrink-0">
                            {gl.kind}
                          </span>
                          <div className="min-w-0">
                            <div className="font-extrabold text-slate-900 truncate">{gl.name}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {gl.kind === 'pmtiles' && gl.pmtilesMeta
                                ? `${gl.pmtilesMeta.tileType === 'mvt' ? 'ベクタMVT' : 'ラスタ'} Z${gl.pmtilesMeta.minZoom}-${gl.pmtilesMeta.maxZoom}`
                                : `${gl.features.length}地物`}
                              {gl.transformedCount && gl.transformedCount > 0
                                ? ` · 変換後${gl.transformedCount}点採用`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {onUpdateGisLayer && (
                            <button
                              type="button"
                              onClick={() => onUpdateGisLayer(gl.id, {visible: !gl.visible})}
                              className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 ${
                                gl.visible
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                  : 'bg-slate-100 border-slate-300 text-slate-600'
                              }`}
                            >
                              {gl.visible ? (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>表示中</span>
                                </>
                              ) : (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" />
                                  <span>非表示</span>
                                </>
                              )}
                            </button>
                          )}

                          {gl.features.length > 0 && onImportGisKnownPoints && (
                            <button
                              type="button"
                              onClick={() => {
                                const cnt = onImportGisKnownPoints(gl);
                                setGisNotice({
                                  text:
                                    cnt > 0
                                      ? `GIS「${gl.name}」から ${cnt}点を基準点（既知点）に登録しました`
                                      : '新規登録できる点はありませんでした（既存座標と重複または点座標なし）',
                                  kind: cnt > 0 ? 'ok' : 'warn',
                                  showMapLink: cnt > 0,
                                });
                              }}
                              className="h-8 px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-[11px] font-extrabold"
                            >
                              既知点一括登録
                            </button>
                          )}

                          {onDeleteGisLayer && (
                            <button
                              type="button"
                              onClick={() => onDeleteGisLayer(gl.id)}
                              aria-label={`${gl.name}を削除`}
                              className="h-8 w-8 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-red-600 flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {onUpdateGisLayer && (
                        <div className="flex items-center gap-2.5 pl-1 text-[11px] text-slate-600">
                          <span className="font-bold shrink-0">透過度</span>
                          <input
                            type="range"
                            min={0.1}
                            max={1}
                            step={0.05}
                            value={gl.opacity ?? 0.85}
                            onChange={(e) =>
                              onUpdateGisLayer(gl.id, {opacity: parseFloat(e.target.value)})
                            }
                            className="flex-1 max-w-[200px] accent-[#CA8A04]"
                          />
                          <span className="font-mono font-bold w-9 text-right">
                            {Math.round((gl.opacity ?? 0.85) * 100)}%
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. btsnoop 解析 */}
        {section === 'analyzer' && (
          <div className="bg-white rounded-lg border border-slate-300 p-3">
            <ProtocolAnalyzerTab />
          </div>
        )}

        {/* 6. Android Kotlin ソース */}
        {section === 'kotlin' && (
          <div className="bg-white rounded-lg border border-slate-300 p-3">
            <AndroidSourceViewer />
          </div>
        )}
      </div>
    </div>
  );
};
