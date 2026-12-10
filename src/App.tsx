import {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlignmentRoute,
  AppSettings,
  AppTab,
  CadMemo,
  CadStructure,
  CadStructureKind,
  CommLogEntry,
  ConnectionMode,
  ConnectionState,
  CrossSectionRecord,
  CrossSectionSample,
  EdmMode,
  GisLayer,
  JobPhoto,
  LineStyleType,
  MapOverlayConfig,
  PointType,
  PrismPreset,
  RawObservation,
  RoundObservationRecord,
  S5Telemetry,
  StationSetup,
  SurveyJob,
  SurveyLine,
  SurveyPoint,
  TieDistanceRecord,
  TrackingMode,
  TraverseRecord,
} from './types/survey';
import {
  deletePmtilesBlobFromIdb,
  gisFeatureToSurveyPoint,
  loadJobGisLayersFromIdb,
  reprojectGisLayersToZone,
  saveJobGisLayersToIdb,
  unregisterPmtilesLayer,
} from './utils/gisExchange';
import {
  AndroidBluetoothDevice,
  SimPrismState,
  TrimbleS5Driver,
} from './services/trimbleS5Driver';
import {AndroidBtConnectOptions, AndroidBtModal} from './components/AndroidBtModal';
import {createEmptyJob, createInitialJob} from './utils/simaExchange';
import {
  calcAzimuthAndDist,
  calcPointFromPolar,
  degToRad,
  formatTiltDMS,
  normalizeRad,
  PRISM_PRESETS,
  radToArcSec,
  signedAngleDiffRad,
} from './utils/surveyMath';
import {
  playErrorBeep,
  playMeasuringBeep,
  playOriginBeep,
  playSuccessBeep,
  playUiBeep,
  triggerConnectionFeedback,
  triggerObserveFeedback,
  triggerOriginTieFeedback,
} from './utils/soundEngine';
import {
  matchRemoteBinding,
  normalizeShutterConfig,
} from './utils/remoteShutter';

import {
  FieldPocketTopBar,
  FieldPocketHardwareBar,
  TargetBadgeButton,
  TargetPrismModal,
} from './components/FieldPocketChrome';
import {HomeTileMenu} from './components/HomeTileMenu';
import {JobsManagerPanel} from './components/JobsManagerPanel';
import {MeasureTopoPanel} from './components/MeasureTopoPanel';
import {ElectronicFieldbookPanel} from './components/ElectronicFieldbookPanel';
import {CrossSectionPanel} from './components/CrossSectionPanel';
import {StakeoutPanel} from './components/StakeoutPanel';
import {CogoIntersectionPanel} from './components/CogoIntersectionPanel';
import {PointsManagerPanel} from './components/PointsManagerPanel';
import {TraversePanel} from './components/TraversePanel';
import {DataExchangePanel} from './components/DataExchangePanel';
import {SettingsScreen, SettingsSection} from './components/SettingsScreen';
import {SurveyPlanMap} from './components/SurveyPlanMap';
import {SiteCameraPanel} from './components/SiteCameraPanel';
import {TieDistancePanel} from './components/TieDistancePanel';
import {StationSetupPanel} from './components/StationSetupPanel';
import {InspectionPanel} from './components/InspectionPanel';
import {StructureSectionModal} from './components/StructureSectionModal';
import {AlertTriangle} from 'lucide-react';
import {
  ElectronicLevelModal,
  isTiltExceeded,
  MiniElectronicLevelButton,
} from './components/ElectronicLevelModal';

const JOBS_STORAGE_KEY = 's5_sokurimo_jobs_v1';
const ACTIVE_JOB_KEY = 's5_sokurimo_active_job_v1';
const SETTINGS_STORAGE_KEY = 's5_sokurimo_settings_v1';
const LAST_TAB_KEY = 's5_sokurimo_last_tab_v1';

const TAB_TITLES: Record<AppTab, string> = {
  home: 'ホーム',
  jobs: '現場管理',
  observe: '現況観測',
  fieldbook: '電子野帳',
  cross_section: '縦横断観測',
  stakeout: '測設',
  cogo: '座標計算',
  browse: 'データ管理',
  traverse: 'トラバース計算',
  exchange: 'データ入出力',
  settings: '設定・接続',
  map: '図面・現場マップ',
  camera: '写真・メモリンク',
  tie: '辺長観測 (対辺)',
  setup: '器械設置',
  inspect: '検測 (辺長比較)',
};

const HARDWARE_BAR_TABS = new Set<AppTab>([
  'observe',
  'fieldbook',
  'cross_section',
  'stakeout',
  'setup',
  'inspect',
  'tie',
  'map',
]);

const DEFAULT_SETTINGS: AppSettings = {
  checksumEnabled: false,
  defaultTwoFace: false,
  stakeToleranceMm: 10,
  inspectToleranceMm: 10,
  backsightToleranceMm: 15,
  twoFaceToleranceSec: 20,
  tiltToleranceSec: 30,
  tempC: 20.0,
  pressureHpa: 1013.2,
  curvatureRefraction: true,
  coordDecimals: 3,
  beepOnMeasure: true,
  voiceGuidance: true,
  sokurimoStyle: 'blue',
  backgroundMap: 'gsi_pale',
  showConfirmOnRecord: false,
  obsResultAutoClose1s: false,
  continuousIntervalMs: 2500,
  sound: {
    uiTap: 'beep',
    measuringTone: 'beep',
    measureSuccess: 'beep',
    errorAlert: 'beep',
    originComplete: 'beep',
    voiceGender: 'female',
    stakeDistanceGuide: 'voice',
    observeRecordGuide: 'voice',
    originTieGuide: 'voice',
    connectionGuide: 'voice',
  },
  shutter: normalizeShutterConfig({
    enabled: true,
    triggerKey: 'AudioVolumeUp',
    triggerLabel: 'VOL_UP (音量＋)',
    debounceMs: 600,
  }),
  importSettings: {
    coordOrder: 'XY',
    skipHeader: false,
    scaleFactor: 1.0,
    defaultPointType: 'stakeout',
    replaceExisting: false,
  },
};

function loadInitialJobs(): SurveyJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SurveyJob[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((j) => ({
          ...j,
          station:
            j.station && j.station.isOriented && j.station.setupConfirmed === undefined
              ? {...j.station, setupConfirmed: true}
              : j.station,
          photos: j.photos ?? [],
          traverseHistory: j.traverseHistory ?? [],
          tieHistory: j.tieHistory ?? [],
          mapOverlay: j.mapOverlay ?? null,
          memos: j.memos ?? [],
          structures: j.structures ?? [],
          rounds: j.rounds ?? [],
          crossSections: j.crossSections ?? [],
          alignmentRoute: j.alignmentRoute ?? null,
        }));
      }
    }
  } catch {
    // fallback
  }
  return [
    createInitialJob('FIELD_サンプル現場', 'job_demo_sokurimo'),
    createInitialJob('令和8年度 道路改良B工区', 'job_road_b'),
  ];
}

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        sound: {...DEFAULT_SETTINGS.sound, ...(parsed.sound ?? {})},
        shutter: normalizeShutterConfig(parsed.shutter),
        importSettings: {...DEFAULT_SETTINGS.importSettings, ...(parsed.importSettings ?? {})},
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function stepPointName(current: string, delta: 1 | -1): string {
  const m = current.match(/^(.*?)(\d+)$/);
  if (!m) return delta > 0 ? `${current}1` : current;
  const prefix = m[1];
  const width = m[2].length;
  const nextNum = Math.max(1, parseInt(m[2], 10) + delta);
  return `${prefix}${String(nextNum).padStart(width, '0')}`;
}

export default function App() {
  const [jobs, setJobs] = useState<SurveyJob[]>(loadInitialJobs);
  const [activeJobId, setActiveJobId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_JOB_KEY);
    const list = loadInitialJobs();
    if (saved && list.some((j) => j.id === saved)) return saved;
    return list[0].id;
  });
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);

  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [lastActiveTab, setLastActiveTab] = useState<AppTab>(() => {
    const saved = localStorage.getItem(LAST_TAB_KEY) as AppTab | null;
    return saved && saved !== 'home' ? saved : 'observe';
  });

  const job = jobs.find((j) => j.id === activeJobId) ?? jobs[0];

  const [selectedPrism, setSelectedPrism] = useState<PrismPreset>(PRISM_PRESETS[0]);
  const [ht, setHt] = useState<number>(PRISM_PRESETS[0].defaultHt);
  const [nextPointName, setNextPointName] = useState<string>('P103');
  const [stakeoutTargetId, setStakeoutTargetId] = useState<string | null>(
    job.points.find((p) => p.type === 'stakeout')?.id ?? null
  );
  const [mapFocusSeq, setMapFocusSeq] = useState<number>(0);
  const [prevStationName, setPrevStationName] = useState<string | null>(null);
  const [setupReturnTab, setSetupReturnTab] = useState<AppTab>('observe');
  const [crossSectionScreen, setCrossSectionScreen] = useState<'hub' | 'work'>('hub');
  const [crossSectionMode, setCrossSectionMode] = useState<CrossSectionRecord['mode']>('cross');
  const [crossSectionSamples, setCrossSectionSamples] = useState<CrossSectionSample[]>([]);
  const [showTargetModal, setShowTargetModal] = useState<boolean>(false);
  const [showElectronicLevelModal, setShowElectronicLevelModal] = useState<boolean>(false);
  const [cameraTargetPoint, setCameraTargetPoint] = useState<SurveyPoint | null>(null);
  const [cameraAutoCapture, setCameraAutoCapture] = useState<boolean>(false);
  const [cameraReturnTab, setCameraReturnTab] = useState<AppTab>('map');
  const [mapStructureModalId, setMapStructureModalId] = useState<string | null>(null);
  const [settingsRequest, setSettingsRequest] = useState<
    {section: SettingsSection; seq: number} | undefined
  >(undefined);
  const [gisLayersByJob, setGisLayersByJob] = useState<Record<string, GisLayer[]>>({});
  const loadedGisJobsRef = useRef<Set<string>>(new Set());
  const prevJobZoneRef = useRef<{jobId: string; zone: number}>({
    jobId: job.id,
    zone: job.zone,
  });

  const handleOpenSettingsSection = (section: SettingsSection) => {
    setSettingsRequest((prev) => ({section, seq: (prev?.seq ?? 0) + 1}));
    setActiveTab('settings');
  };

  const driverRef = useRef<TrimbleS5Driver | null>(null);
  if (!driverRef.current) {
    driverRef.current = new TrimbleS5Driver(job.station);
  }

  const [telemetry, setTelemetry] = useState<S5Telemetry>(() => driverRef.current!.getTelemetry());
  const [simPrism, setSimPrism] = useState<SimPrismState>(() => driverRef.current!.getSimPrism());
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('simulator');
  const [connectionState, setConnectionState] = useState<ConnectionState>('connected');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [androidBtModalOpen, setAndroidBtModalOpen] = useState<boolean>(false);
  const [androidBtConnectingAddr, setAndroidBtConnectingAddr] = useState<string | null>(null);
  const [androidBtError, setAndroidBtError] = useState<string | null>(null);
  const [commLogs, setCommLogs] = useState<CommLogEntry[]>([]);
  const lastShutterAtRef = useRef<number>(0);
  const settingsRef = useRef<AppSettings>(settings);
  const connectionModeRef = useRef<ConnectionMode>(connectionMode);
  const prevTelFlagsRef = useRef<{
    s5Verified: boolean;
    isSearching: boolean;
    tiltError: boolean;
    lastTiltWarnAt: number;
  }>({
    s5Verified: false,
    isSearching: false,
    tiltError: false,
    lastTiltWarnAt: 0,
  });

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    connectionModeRef.current = connectionMode;
  }, [connectionMode]);

  // Persist state
  useEffect(() => {
    try {
      localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(jobs));
      localStorage.setItem(ACTIVE_JOB_KEY, activeJobId);
    } catch {
      // ignore quota limits
    }
  }, [jobs, activeJobId]);

  // Load GIS layers from IndexedDB when switching jobs
  useEffect(() => {
    const jid = job.id;
    const jZone = job.zone;
    if (loadedGisJobsRef.current.has(jid)) return;
    loadedGisJobsRef.current.add(jid);
    loadJobGisLayersFromIdb(jid).then((layers) => {
      if (layers.length === 0) return;
      const reprojected = reprojectGisLayersToZone(layers, jZone);
      setGisLayersByJob((prev) => {
        const existing = prev[jid] ?? [];
        if (existing.length > 0) return prev;
        return {...prev, [jid]: reprojected};
      });
    });
  }, [job.id, job.zone]);

  // Reproject GIS layers automatically if the job's JGD2011 zone changes
  useEffect(() => {
    const prev = prevJobZoneRef.current;
    if (prev.jobId === job.id && prev.zone !== job.zone) {
      setGisLayersByJob((curr) => {
        const list = curr[job.id];
        if (!list || list.length === 0) return curr;
        const nextList = reprojectGisLayersToZone(list, job.zone);
        saveJobGisLayersToIdb(job.id, nextList);
        return {...curr, [job.id]: nextList};
      });
    }
    prevJobZoneRef.current = {jobId: job.id, zone: job.zone};
  }, [job.id, job.zone]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    if (activeTab !== 'home' && activeTab !== 'setup') {
      setLastActiveTab(activeTab);
      localStorage.setItem(LAST_TAB_KEY, activeTab);
    }
  }, [activeTab]);

  // Connect simulator on boot
  useEffect(() => {
    const driver = driverRef.current!;
    const unsubTel = driver.subscribeTelemetry((t, p) => {
      setTelemetry(t);
      setSimPrism(p);

      const prev = prevTelFlagsRef.current;
      const curSound = settingsRef.current.sound;
      const isReal = connectionModeRef.current !== 'simulator';

      if (isReal && !prev.s5Verified && t.s5Verified) {
        triggerConnectionFeedback(
          curSound,
          'verified',
          `${t.instrumentModel || 'トリンブルS5'}の応答を確認しました`
        );
      }

      if (prev.isSearching && !t.isSearching) {
        if (t.prismLocked) {
          triggerConnectionFeedback(curSound, 'info', 'プリズムをロックしました');
        } else {
          triggerConnectionFeedback(curSound, 'info', 'プリズムが見つかりませんでした');
        }
      }

      const now = Date.now();
      const tolSec = settingsRef.current.tiltToleranceSec ?? 30;
      const tiltOver = isTiltExceeded(t, tolSec, connectionModeRef.current);
      if (tiltOver && (!prev.tiltError || now - prev.lastTiltWarnAt > 15000)) {
        prev.lastTiltWarnAt = now;
        triggerConnectionFeedback(
          curSound,
          'error',
          connectionModeRef.current === 'android_ftconnect'
            ? 'チルトが範囲外です。整準を確認してください'
            : `チルトが設定範囲プラスマイナス${tolSec}秒を超えています`
        );
      }

      prev.s5Verified = !!t.s5Verified;
      prev.isSearching = !!t.isSearching;
      prev.tiltError = tiltOver;
    });
    const unsubLog = driver.subscribeLog((entry) => {
      setCommLogs((prev) => [entry, ...prev].slice(0, 120));
    });
    const unsubLost = driver.subscribeConnectionLost((reason) => {
      setConnectionState('error');
      setConnectionError(reason);
      triggerConnectionFeedback(settingsRef.current.sound, 'disconnected', 'TSとの接続が切れました');
    });

    driver.connectSimulator().then(() => {
      setConnectionMode('simulator');
      setConnectionState('connected');
      driver.setAtmosphere(
        settingsRef.current.tempC ?? 20.0,
        settingsRef.current.pressureHpa ?? 1013.2
      );
    });

    return () => {
      unsubTel();
      unsubLog();
      unsubLost();
      driver.disconnect();
    };
  }, []);

  // Periodic ranging beep while EDM measurement is active
  useEffect(() => {
    if (!telemetry.isMeasuring) return;
    if ((settings.sound.measuringTone ?? 'beep') === 'none') return;
    playMeasuringBeep(settings.sound);
    const id = window.setInterval(() => {
      playMeasuringBeep(settingsRef.current.sound);
    }, 320);
    return () => window.clearInterval(id);
  }, [telemetry.isMeasuring, settings.sound]);

  useEffect(() => {
    driverRef.current?.updateContext(job.station, selectedPrism.constantMm, ht);
  }, [job.station, selectedPrism.constantMm, ht]);

  // Keep stakeout target synced when switching jobs or modifying/importing points
  useEffect(() => {
    if (stakeoutTargetId && job.points.some((p) => p.id === stakeoutTargetId)) return;
    const fallback =
      job.points.find((p) => p.type === 'stakeout') ?? job.points[0] ?? null;
    setStakeoutTargetId(fallback?.id ?? null);
  }, [job.id, job.points, stakeoutTargetId]);

  useEffect(() => {
    if (connectionMode === 'android_ftconnect') {
      setShowElectronicLevelModal(false);
    }
  }, [connectionMode]);

  useEffect(() => {
    if (
      showElectronicLevelModal &&
      connectionMode !== 'simulator' &&
      connectionMode !== 'android_ftconnect'
    ) {
      driverRef.current?.refreshTiltStream().catch(() => {});
    }
  }, [showElectronicLevelModal, connectionMode]);

  const updateActiveJob = useCallback(
    (updater: (prev: SurveyJob) => SurveyJob) => {
      setJobs((prevList) =>
        prevList.map((j) => (j.id === activeJobId ? updater(j) : j))
      );
    },
    [activeJobId]
  );

  // Connection handlers
  const handleConnectSimulator = async () => {
    setConnectionError(null);
    setConnectionState('connecting');
    await driverRef.current!.connectSimulator();
    setConnectionMode('simulator');
    setConnectionState('connected');
    triggerConnectionFeedback(settings.sound, 'connected', 'デモモードに接続しました');
  };

  const handleConnectWebBle = async () => {
    setConnectionError(null);
    if (TrimbleS5Driver.isAndroidNative()) {
      setAndroidBtError(null);
      setAndroidBtModalOpen(true);
      return;
    }
    setConnectionState('connecting');
    try {
      await driverRef.current!.connectWebBluetooth();
      driverRef.current!.setAtmosphere(
        settingsRef.current.tempC ?? 20.0,
        settingsRef.current.pressureHpa ?? 1013.2
      );
      setConnectionMode('web_ble');
      setConnectionState('connected');
      triggerConnectionFeedback(settings.sound, 'connected', 'ブルートゥースで接続しました');
    } catch (err) {
      setConnectionError((err as Error).message);
      setConnectionState('error');
      triggerConnectionFeedback(settings.sound, 'error', 'ブルートゥース接続に失敗しました');
    }
  };

  const handleSelectAndroidBtDevice = async (
    device: AndroidBluetoothDevice,
    options?: AndroidBtConnectOptions
  ) => {
    setAndroidBtError(null);
    setConnectionError(null);
    setAndroidBtConnectingAddr(device.address);
    setConnectionState('connecting');
    try {
      if (options?.viaFtConnect) {
        await driverRef.current!.connectAndroidFtConnect(device.address, options.deviceType ?? 2);
        setConnectionMode('android_ftconnect');
      } else {
        await driverRef.current!.connectAndroidBluetooth(device.address);
        setConnectionMode('android_bt');
      }
      driverRef.current!.setAtmosphere(
        settingsRef.current.tempC ?? 20.0,
        settingsRef.current.pressureHpa ?? 1013.2
      );
      setConnectionState('connected');
      setAndroidBtConnectingAddr(null);
      setAndroidBtModalOpen(false);
      triggerConnectionFeedback(
        settings.sound,
        'connected',
        `${device.name ? `${device.name} に` : 'ブルートゥースで'}${
          options?.viaFtConnect ? ' (FTConnect経由)' : ''
        }接続しました`
      );
    } catch (err) {
      const msg = (err as Error).message;
      setAndroidBtError(msg);
      setConnectionError(msg);
      setConnectionState('error');
      setAndroidBtConnectingAddr(null);
      triggerConnectionFeedback(settings.sound, 'error', 'ブルートゥース接続に失敗しました');
    }
  };

  const handleSelectPrism = (preset: PrismPreset) => {
    setSelectedPrism(preset);
    setHt(preset.defaultHt);
    if (preset.isNonPrism) {
      driverRef.current?.setEdmMode('DR');
    } else if (telemetry.edmMode === 'DR') {
      driverRef.current?.setEdmMode('STD');
    }
  };

  const handleUpdateCustomPrismConst = (
    constantMm: number,
    newHt: number,
    nextKind?: PrismPreset['kind']
  ) => {
    const resolvedKind = nextKind ?? selectedPrism.kind;
    if (resolvedKind === 'nonprism') {
      driverRef.current?.setEdmMode('DR');
    } else if (telemetry.edmMode === 'DR') {
      driverRef.current?.setEdmMode('STD');
    }
    setSelectedPrism((prev) => {
      const targetKind = nextKind ?? prev.kind;
      const matchedPreset = PRISM_PRESETS.find(
        (p) => p.kind === targetKind && p.constantMm === constantMm && p.id === prev.id
      );
      if (matchedPreset) return matchedPreset;
      if (prev.kind === targetKind && prev.constantMm === constantMm) return prev;
      const signStr = constantMm > 0 ? `+${constantMm}` : `${constantMm}`;
      const kindLabel =
        targetKind === 'nonprism'
          ? 'ノンプリ'
          : targetKind === 'sheet'
          ? 'シート'
          : 'プリズム';
      return {
        ...prev,
        id: `custom_${targetKind}_${constantMm}`,
        kind: targetKind,
        isNonPrism: targetKind === 'nonprism',
        name: `${kindLabel} (${signStr}mm)`,
        constantMm,
      };
    });
    setHt(newHt);
  };

  const handleHSetZero = (targetHaDeg = 0) => {
    const f1Ha =
      telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
    const currentAz = normalizeRad(f1Ha + job.station.backsightZeroOffsetRad);
    const newTargetHa = degToRad(targetHaDeg);
    const newZeroOffset = normalizeRad(currentAz - newTargetHa);
    driverRef.current?.shiftHorizontalTo(f1Ha, newTargetHa);
    updateActiveJob((prev) => ({
      ...prev,
      station: {
        ...prev.station,
        backsightZeroOffsetRad: newZeroOffset,
      },
    }));
    triggerOriginTieFeedback(
      settings.sound,
      targetHaDeg === 0 ? '水平角をゼロにセットしました' : `水平角を${targetHaDeg}度にセットしました`
    );
  };

  const handleSetTrackingMode = useCallback(
    (m: TrackingMode) => {
      driverRef.current?.setTrackingMode(m);
      triggerConnectionFeedback(
        settings.sound,
        'info',
        m === 'MANUAL'
          ? '手動視準に切り替えました'
          : m === 'FINELOCK'
          ? 'ファインロックに切り替えました'
          : '自動追尾に切り替えました'
      );
    },
    [settings.sound]
  );

  const handlePreviewMeasure = useCallback(
    async (params: {
      pointName: string;
      code: string;
      twoFace: boolean;
      dimension: '2D' | '3D';
      obsMode?: 'HV' | 'HD' | 'SD';
      offsetOut?: number;
      offsetRight?: number;
      offsetZ?: number;
    }) => {
      const driver = driverRef.current!;
      const mode = params.obsMode ?? 'SD';
      const offOut = params.offsetOut ?? 0;
      const offRight = params.offsetRight ?? 0;

      if (mode === 'HV') {
        const curTel = driver.getTelemetry();
        return {
          pointName: params.pointName,
          haRad: curTel.haRad,
          vaRad: curTel.vaRad,
          sd: 0,
          hd: 0,
          meas1: curTel,
        };
      }

      const meas1 = await driver.measureSingle();
      const coord1 = calcPointFromPolar({
        stationX: job.station.stationX,
        stationY: job.station.stationY,
        stationZ: job.station.stationZ,
        hi: job.station.hi,
        ht,
        haRad: meas1.haRad,
        vaRad: meas1.vaRad,
        sd: meas1.sd,
        zeroOffsetRad: job.station.backsightZeroOffsetRad,
        scaleFactor: job.scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas1.ppm,
        face: meas1.face,
        offsetOut: offOut,
        offsetRight: offRight,
        curvatureRefraction: settings.curvatureRefraction ?? true,
      });

      let meas2: S5Telemetry | undefined;
      let meanHaRad = meas1.haRad;
      let meanVaRad = meas1.vaRad;
      let meanSd = meas1.sd;
      let finalHd = coord1.hd;
      let twoFaceCheck: RawObservation['twoFaceCheck'] = undefined;

      if (params.twoFace) {
        await driver.changeFace();
        await new Promise((r) => setTimeout(r, 950));
        meas2 = await driver.measureSingle();
        const coord2 = calcPointFromPolar({
          stationX: job.station.stationX,
          stationY: job.station.stationY,
          stationZ: job.station.stationZ,
          hi: job.station.hi,
          ht,
          haRad: meas2.haRad,
          vaRad: meas2.vaRad,
          sd: meas2.sd,
          zeroOffsetRad: job.station.backsightZeroOffsetRad,
          scaleFactor: job.scaleFactor,
          prismConstMm: selectedPrism.constantMm,
          ppm: meas2.ppm,
          face: meas2.face,
          offsetOut: offOut,
          offsetRight: offRight,
          curvatureRefraction: settings.curvatureRefraction ?? true,
        });
        finalHd = (coord1.hd + coord2.hd) / 2;
        meanSd = (meas1.sd + meas2.sd) / 2;

        const effHa1 =
          meas1.face === 2 ? normalizeRad(meas1.haRad - Math.PI) : normalizeRad(meas1.haRad);
        const effHa2 =
          meas2.face === 2 ? normalizeRad(meas2.haRad - Math.PI) : normalizeRad(meas2.haRad);
        const effVa1 =
          meas1.face === 2 ? normalizeRad(Math.PI * 2 - meas1.vaRad) : normalizeRad(meas1.vaRad);
        const effVa2 =
          meas2.face === 2 ? normalizeRad(Math.PI * 2 - meas2.vaRad) : normalizeRad(meas2.vaRad);
        meanHaRad = normalizeRad(effHa1 + signedAngleDiffRad(effHa2, effHa1) / 2);
        meanVaRad = normalizeRad((effVa1 + effVa2) / 2);

        const dHzSec =
          Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effHa1, effHa2))) * 10) / 10;
        const dVaSec =
          Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effVa1, effVa2))) * 10) / 10;
        const dHdMm = Math.round(Math.abs(coord1.hd - coord2.hd) * 1000 * 10) / 10;
        const exceeded =
          dHzSec > settings.twoFaceToleranceSec ||
          dVaSec > settings.twoFaceToleranceSec ||
          dHdMm > 5;
        twoFaceCheck = {dHzSec, dVaSec, dHdMm, exceeded};

        await driver.changeFace();
      }

      return {
        pointName: params.pointName,
        haRad: meanHaRad,
        vaRad: meanVaRad,
        sd: meanSd,
        hd: finalHd,
        twoFaceCheck,
        meas1,
        meas2,
      };
    },
    [
      job.station,
      job.scaleFactor,
      ht,
      selectedPrism.constantMm,
      settings.twoFaceToleranceSec,
      settings.curvatureRefraction,
    ]
  );

  // Single / Two-Face Observation Measure & Record (with optional preMeasured or Offset/Pole offsets)
  const handleMeasureAndStore = useCallback(
    async (params: {
      pointName: string;
      code: string;
      twoFace: boolean;
      decrementName: boolean;
      dimension: '2D' | '3D';
      pattern: string;
      obsMode?: 'HV' | 'HD' | 'SD';
      offsetOut?: number;
      offsetRight?: number;
      offsetZ?: number;
      preMeasured?: {meas1: S5Telemetry; meas2?: S5Telemetry};
      preComputedCoord?: {x: number; y: number; z: number};
    }): Promise<RawObservation | undefined> => {
      const driver = driverRef.current!;
      const mode = params.obsMode ?? 'SD';
      const offOut = params.offsetOut ?? 0;
      const offRight = params.offsetRight ?? 0;
      const offZ = params.offsetZ ?? 0;

      if (params.preComputedCoord) {
        const curTel = driver.getTelemetry();
        const fx = Number(params.preComputedCoord.x.toFixed(4));
        const fy = Number(params.preComputedCoord.y.toFixed(4));
        const fz = Number(
          (params.dimension === '2D'
            ? job.station.stationZ
            : params.preComputedCoord.z
          ).toFixed(4)
        );
        const inv = calcAzimuthAndDist(
          job.station.stationX,
          job.station.stationY,
          job.station.stationZ,
          fx,
          fy,
          fz
        );
        const fVd = fz + ht - (job.station.stationZ + job.station.hi);
        const fHd = inv.hd;
        const fSd = Math.hypot(fHd, fVd);
        const fHa = normalizeRad(inv.azimuthRad - job.station.backsightZeroOffsetRad);
        const fVa = normalizeRad(Math.atan2(fHd, fVd));
        const newPoint: SurveyPoint = {
          id: `pt_${Date.now()}`,
          name: params.pointName,
          x: fx,
          y: fy,
          z: fz,
          code: params.code,
          type: 'measured',
          createdAt: new Date().toISOString(),
        };
        const newObs: RawObservation = {
          id: `obs_${Date.now()}`,
          pointId: newPoint.id,
          targetName: params.pointName,
          code: params.code,
          face: curTel.face,
          haRad: fHa,
          vaRad: fVa,
          sd: fSd,
          hd: fHd,
          vd: fVd,
          ht,
          x: fx,
          y: fy,
          z: fz,
          edmMode: curTel.edmMode,
          prismConstMm: selectedPrism.constantMm,
          pattern: params.pattern,
          timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
        };
        updateActiveJob((prev) => ({
          ...prev,
          points: [...prev.points, newPoint],
          observations: [newObs, ...prev.observations],
        }));
        setNextPointName(stepPointName(params.pointName, params.decrementName ? -1 : 1));
        triggerObserveFeedback(settings.sound, params.pointName);
        return newObs;
      }

      if (mode === 'HV') {
        const curTel = params.preMeasured?.meas1 ?? driver.getTelemetry();
        const newObs: RawObservation = {
          id: `obs_${Date.now()}`,
          targetName: params.pointName,
          code: `${params.code} (角度のみ)`,
          face: curTel.face,
          haRad: curTel.haRad,
          vaRad: curTel.vaRad,
          sd: 0,
          hd: 0,
          vd: 0,
          ht,
          x: job.station.stationX,
          y: job.station.stationY,
          z: job.station.stationZ,
          edmMode: curTel.edmMode,
          prismConstMm: selectedPrism.constantMm,
          pattern: params.pattern,
          timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
        };
        updateActiveJob((prev) => ({
          ...prev,
          observations: [newObs, ...prev.observations],
        }));
        setNextPointName(stepPointName(params.pointName, params.decrementName ? -1 : 1));
        triggerObserveFeedback(settings.sound, `${params.pointName} 角度記録`);
        return newObs;
      }

      const meas1 = params.preMeasured?.meas1 ?? (await driver.measureSingle());
      const coord1 = calcPointFromPolar({
        stationX: job.station.stationX,
        stationY: job.station.stationY,
        stationZ: job.station.stationZ,
        hi: job.station.hi,
        ht,
        haRad: meas1.haRad,
        vaRad: meas1.vaRad,
        sd: meas1.sd,
        zeroOffsetRad: job.station.backsightZeroOffsetRad,
        scaleFactor: job.scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas1.ppm,
        face: meas1.face,
        offsetOut: offOut,
        offsetRight: offRight,
        curvatureRefraction: settings.curvatureRefraction ?? true,
      });

      let finalX = coord1.x;
      let finalY = coord1.y;
      let finalZ = params.dimension === '2D' ? job.station.stationZ : coord1.z + offZ;
      let finalHd = coord1.hd;
      let finalVd = coord1.vd;
      let finalHaRad = meas1.haRad;
      let finalVaRad = meas1.vaRad;
      let finalSd = meas1.sd;
      let twoFaceCheck: RawObservation['twoFaceCheck'] = undefined;

      if (params.twoFace) {
        let meas2 = params.preMeasured?.meas2;
        if (!meas2) {
          await driver.changeFace();
          await new Promise((r) => setTimeout(r, 950));
          meas2 = await driver.measureSingle();
          await driver.changeFace();
        }
        const coord2 = calcPointFromPolar({
          stationX: job.station.stationX,
          stationY: job.station.stationY,
          stationZ: job.station.stationZ,
          hi: job.station.hi,
          ht,
          haRad: meas2.haRad,
          vaRad: meas2.vaRad,
          sd: meas2.sd,
          zeroOffsetRad: job.station.backsightZeroOffsetRad,
          scaleFactor: job.scaleFactor,
          prismConstMm: selectedPrism.constantMm,
          ppm: meas2.ppm,
          face: meas2.face,
          offsetOut: offOut,
          offsetRight: offRight,
          curvatureRefraction: settings.curvatureRefraction ?? true,
        });
        finalX = (coord1.x + coord2.x) / 2;
        finalY = (coord1.y + coord2.y) / 2;
        finalZ =
          params.dimension === '2D'
            ? job.station.stationZ
            : (coord1.z + coord2.z) / 2 + offZ;
        finalHd = (coord1.hd + coord2.hd) / 2;
        finalVd = (coord1.vd + coord2.vd) / 2;
        finalSd = (meas1.sd + meas2.sd) / 2;

        const effHa1 =
          meas1.face === 2 ? normalizeRad(meas1.haRad - Math.PI) : normalizeRad(meas1.haRad);
        const effHa2 =
          meas2.face === 2 ? normalizeRad(meas2.haRad - Math.PI) : normalizeRad(meas2.haRad);
        const effVa1 =
          meas1.face === 2 ? normalizeRad(Math.PI * 2 - meas1.vaRad) : normalizeRad(meas1.vaRad);
        const effVa2 =
          meas2.face === 2 ? normalizeRad(Math.PI * 2 - meas2.vaRad) : normalizeRad(meas2.vaRad);
        finalHaRad = normalizeRad(effHa1 + signedAngleDiffRad(effHa2, effHa1) / 2);
        finalVaRad = normalizeRad((effVa1 + effVa2) / 2);

        const dHzSec =
          Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effHa1, effHa2))) * 10) / 10;
        const dVaSec =
          Math.round(Math.abs(radToArcSec(signedAngleDiffRad(effVa1, effVa2))) * 10) / 10;
        const dHdMm = Math.round(Math.abs(coord1.hd - coord2.hd) * 1000 * 10) / 10;
        const exceeded =
          dHzSec > settings.twoFaceToleranceSec ||
          dVaSec > settings.twoFaceToleranceSec ||
          dHdMm > 5;
        twoFaceCheck = {dHzSec, dVaSec, dHdMm, exceeded};
      }

      const newPoint: SurveyPoint = {
        id: `pt_${Date.now()}`,
        name: params.pointName,
        x: Number(finalX.toFixed(4)),
        y: Number(finalY.toFixed(4)),
        z: Number(finalZ.toFixed(4)),
        code: params.code,
        type: 'measured',
        createdAt: new Date().toISOString(),
      };

      const newObs: RawObservation = {
        id: `obs_${Date.now()}`,
        pointId: newPoint.id,
        targetName: params.pointName,
        code: params.code,
        face: meas1.face,
        haRad: finalHaRad,
        vaRad: finalVaRad,
        sd: finalSd,
        hd: finalHd,
        vd: finalVd,
        ht,
        x: newPoint.x,
        y: newPoint.y,
        z: newPoint.z,
        edmMode: meas1.edmMode,
        prismConstMm: selectedPrism.constantMm,
        pattern: params.pattern,
        timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
        twoFaceCheck,
      };

      updateActiveJob((prev) => ({
        ...prev,
        points: [...prev.points, newPoint],
        observations: [newObs, ...prev.observations],
      }));

      setNextPointName(stepPointName(params.pointName, params.decrementName ? -1 : 1));
      if (twoFaceCheck?.exceeded) {
        playErrorBeep(settings.sound);
      } else {
        triggerObserveFeedback(settings.sound, params.pointName);
      }
      return newObs;
    },
    [
      job.station,
      job.scaleFactor,
      ht,
      selectedPrism.constantMm,
      settings.sound,
      settings.twoFaceToleranceSec,
      settings.curvatureRefraction,
      updateActiveJob,
    ]
  );

  // Stakeout record
  const handleCompleteStakeout = useCallback(
    async (target: SurveyPoint, radialErrorMm: number) => {
      const meas = await driverRef.current!.measureSingle();
      const pos = calcPointFromPolar({
        stationX: job.station.stationX,
        stationY: job.station.stationY,
        stationZ: job.station.stationZ,
        hi: job.station.hi,
        ht,
        haRad: meas.haRad,
        vaRad: meas.vaRad,
        sd: meas.sd,
        zeroOffsetRad: job.station.backsightZeroOffsetRad,
        scaleFactor: job.scaleFactor,
        prismConstMm: selectedPrism.constantMm,
        ppm: meas.ppm,
        face: meas.face,
        curvatureRefraction: settings.curvatureRefraction ?? true,
      });

      const asBuiltPt: SurveyPoint = {
        id: `so_${Date.now()}`,
        name: `${target.name}_SO`,
        x: Number(pos.x.toFixed(4)),
        y: Number(pos.y.toFixed(4)),
        z: Number(pos.z.toFixed(4)),
        code: '測設確認',
        type: 'measured',
        createdAt: new Date().toISOString(),
        note: `公差差 ${radialErrorMm}mm`,
      };

      const stakeoutObs: RawObservation = {
        id: `obs_so_${Date.now()}`,
        pointId: asBuiltPt.id,
        targetName: asBuiltPt.name,
        code: '測設確認',
        face: meas.face,
        haRad: meas.haRad,
        vaRad: meas.vaRad,
        sd: meas.sd,
        hd: pos.hd,
        vd: pos.vd,
        ht,
        x: asBuiltPt.x,
        y: asBuiltPt.y,
        z: asBuiltPt.z,
        edmMode: meas.edmMode,
        prismConstMm: selectedPrism.constantMm,
        pattern: '測設',
        timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
      };

      updateActiveJob((prev) => ({
        ...prev,
        points: [
          ...prev.points.map((p) =>
            p.id === target.id ? {...p, staked: true, stakedDeltaMm: radialErrorMm} : p
          ),
          asBuiltPt,
        ],
        observations: [stakeoutObs, ...prev.observations],
      }));
      triggerObserveFeedback(settings.sound, `${target.name} 測設完了`);
    },
    [
      job.station,
      job.scaleFactor,
      ht,
      selectedPrism.constantMm,
      settings.sound,
      settings.curvatureRefraction,
      updateActiveJob,
    ]
  );

  // CAD Map Handlers (Memo, Tap-Point, Rect/Parallel Polyline)
  const handleAddMemo = useCallback(
    (memo: Omit<CadMemo, 'id' | 'createdAt'>) => {
      updateActiveJob((prev) => ({
        ...prev,
        memos: [
          ...(prev.memos ?? []),
          {
            ...memo,
            id: `memo_${Date.now()}`,
            createdAt: new Date().toISOString(),
          },
        ],
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleDeleteMemo = useCallback(
    (id: string) => {
      updateActiveJob((prev) => ({
        ...prev,
        memos: (prev.memos ?? []).filter((m) => m.id !== id),
      }));
    },
    [updateActiveJob]
  );

  const handleAddStructure = useCallback(
    (params: {
      kind: CadStructureKind;
      x: number;
      y: number;
      topZ: number;
      pointId?: string;
      pointName?: string;
    }): CadStructure => {
      const existing = job.structures ?? [];
      const prefix =
        params.kind === 'gutter_u'
          ? 'U側溝'
          : params.kind === 'gutter_l'
          ? 'L側溝'
          : params.kind === 'catch_basin'
          ? '溜桝'
          : params.kind === 'cb'
          ? 'CB'
          : '人孔';
      const count = existing.filter((s) => s.kind === params.kind).length + 1;
      const isGutter = params.kind === 'gutter_u' || params.kind === 'gutter_l';
      const isCb = params.kind === 'cb';
      const defaultDepthMm = isGutter ? 300 : 600;
      const created: CadStructure = {
        id: `str_${Date.now()}`,
        kind: params.kind,
        label: params.pointName ? `${prefix}(${params.pointName})` : `${prefix}${count}`,
        pointId: params.pointId,
        pointName: params.pointName,
        x: params.x,
        y: params.y,
        topZ: Number(params.topZ.toFixed(4)),
        widthMm: isCb ? 120 : isGutter ? 300 : 400,
        depthMm: defaultDepthMm,
        thicknessMm: isCb ? 120 : isGutter ? 50 : undefined,
        tiers: isCb ? 3 : undefined,
        heightOrDiaMm: isCb ? 120 : isGutter ? 50 : 400,
        sumpMm: isGutter || isCb ? undefined : 150,
        pipeDiaMm: isGutter || isCb ? undefined : 150,
        invertZ: Number((params.topZ - (isGutter ? 0.3 : isCb ? 0.6 : 0.45)).toFixed(4)),
        memo: '',
        sketchStrokes: [],
        createdAt: new Date().toISOString(),
      };
      updateActiveJob((prev) => ({
        ...prev,
        structures: [...(prev.structures ?? []), created],
      }));
      playUiBeep(settings.sound);
      return created;
    },
    [job.structures, settings.sound, updateActiveJob]
  );

  const handleUpdateStructure = useCallback(
    (updated: CadStructure) => {
      updateActiveJob((prev) => ({
        ...prev,
        structures: (prev.structures ?? []).map((s) => (s.id === updated.id ? updated : s)),
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const handleDeleteStructure = useCallback(
    (id: string) => {
      updateActiveJob((prev) => ({
        ...prev,
        structures: (prev.structures ?? []).filter((s) => s.id !== id),
      }));
    },
    [updateActiveJob]
  );

  const handleAddPointFromMap = useCallback(
    (pt: {x: number; y: number}) => {
      const name = nextPointName.trim() || `P${job.points.length + 1}`;
      const newPt: SurveyPoint = {
        id: `cadpt_${Date.now()}`,
        name,
        x: pt.x,
        y: pt.y,
        z: job.station.stationZ,
        code: '図上作成',
        type: 'measured',
        createdAt: new Date().toISOString(),
      };
      updateActiveJob((prev) => ({
        ...prev,
        points: [...prev.points, newPt],
      }));
      setNextPointName(stepPointName(name, 1));
      playUiBeep(settings.sound);
    },
    [job.points.length, job.station.stationZ, nextPointName, settings.sound, updateActiveJob]
  );

  const handleAddCadPolyline = useCallback(
    (
      coords: Array<{x: number; y: number}>,
      lineName: string,
      style: LineStyleType,
      closed = false
    ) => {
      if (coords.length < 2) return;
      const now = Date.now();
      const createdPts: SurveyPoint[] = coords.map((c, idx) => ({
        id: `cad_${now}_${idx}`,
        name: `CAD${job.points.length + idx + 1}`,
        x: Number(c.x.toFixed(4)),
        y: Number(c.y.toFixed(4)),
        z: job.station.stationZ,
        code: 'CAD作図',
        type: 'measured',
        createdAt: new Date().toISOString(),
      }));
      const ids = createdPts.map((p) => p.id);
      if (closed) ids.push(ids[0]);
      const newLine: SurveyLine = {
        id: `ln_${now}`,
        name: lineName,
        style,
        pointIds: ids,
      };
      updateActiveJob((prev) => ({
        ...prev,
        points: [...prev.points, ...createdPts],
        lines: [...prev.lines, newLine],
      }));
      playUiBeep(settings.sound);
    },
    [job.points.length, job.station.stationZ, settings.sound, updateActiveJob]
  );

  // Sync Android hardware remote key interception with shutter setting
  useEffect(() => {
    TrimbleS5Driver.getAndroidBridge()?.setRemoteShutterIntercept?.(
      settings.shutter.enabled,
      false
    );
  }, [settings.shutter.enabled]);

  // Global Bluetooth Shutter Key Listener (multi-button arbitrary assignment)
  useEffect(() => {
    if (!settings.shutter.enabled) return;
    const normalized = normalizeShutterConfig(settings.shutter);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((window as unknown as {__remoteShutterCapturing?: boolean}).__remoteShutterCapturing) {
        return;
      }
      const binding = matchRemoteBinding(normalized.bindings, e.key);
      if (!binding || binding.action === 'none') return;

      const el = document.activeElement;
      const isTextControl =
        el &&
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
      if (isTextControl && (e.key === 'Enter' || e.key === ' ')) {
        return;
      }

      const now = Date.now();
      if (now - lastShutterAtRef.current < normalized.debounceMs) return;
      lastShutterAtRef.current = now;
      e.preventDefault();

      switch (binding.action) {
        case 'measure_store': {
          if (activeTab === 'observe' && !telemetry.isMeasuring) {
            handleMeasureAndStore({
              pointName: nextPointName,
              code: '境界',
              twoFace: settings.defaultTwoFace,
              decrementName: false,
              dimension: '3D',
              pattern: 'パターン1',
              obsMode: 'SD',
            });
          } else if (activeTab === 'stakeout' && !telemetry.isMeasuring) {
            const target = job.points.find((p) => p.id === stakeoutTargetId);
            if (target) {
              const curPos = calcPointFromPolar({
                stationX: job.station.stationX,
                stationY: job.station.stationY,
                stationZ: job.station.stationZ,
                hi: job.station.hi,
                ht,
                haRad: telemetry.haRad,
                vaRad: telemetry.vaRad,
                sd: telemetry.sd,
                zeroOffsetRad: job.station.backsightZeroOffsetRad,
                scaleFactor: job.scaleFactor,
                prismConstMm: selectedPrism.constantMm,
                ppm: telemetry.ppm,
                face: telemetry.face,
                curvatureRefraction: settings.curvatureRefraction ?? true,
              });
              const radialMm = Math.round(
                Math.hypot(target.x - curPos.x, target.y - curPos.y) * 1000
              );
              handleCompleteStakeout(target, radialMm);
            } else {
              driverRef.current?.measureSingle();
            }
          } else if (!telemetry.isMeasuring) {
            driverRef.current?.measureSingle();
          }
          break;
        }
        case 'measure_only': {
          if (!telemetry.isMeasuring) {
            playUiBeep(settings.sound);
            driverRef.current?.measureSingle();
          }
          break;
        }
        case 'search_prism': {
          triggerConnectionFeedback(settings.sound, 'info', 'プリズムをサーチします');
          driverRef.current?.searchPrism();
          break;
        }
        case 'toggle_tracking': {
          const nextMode: TrackingMode =
            telemetry.trackingMode === 'AUTOLOCK'
              ? 'FINELOCK'
              : telemetry.trackingMode === 'FINELOCK'
              ? 'MANUAL'
              : 'AUTOLOCK';
          handleSetTrackingMode(nextMode);
          break;
        }
        case 'change_face': {
          const nextFace = telemetry.face === 1 ? 2 : 1;
          triggerConnectionFeedback(settings.sound, 'info', `反転、F${nextFace}`);
          driverRef.current?.changeFace();
          break;
        }
        case 'next_target':
        case 'prev_target': {
          const delta = binding.action === 'next_target' ? 1 : -1;
          playUiBeep(settings.sound);
          if (activeTab === 'stakeout') {
            const stakeList = job.points.filter((p) => p.type === 'stakeout');
            const pool = stakeList.length > 0 ? stakeList : job.points;
            if (pool.length > 0) {
              const idx = pool.findIndex((p) => p.id === stakeoutTargetId);
              const nextIdx =
                idx < 0 ? 0 : (idx + delta + pool.length) % pool.length;
              setStakeoutTargetId(pool[nextIdx].id);
            }
          } else {
            setNextPointName((prev) => stepPointName(prev, delta));
          }
          break;
        }
        case 'toggle_tracklight': {
          playUiBeep(settings.sound);
          driverRef.current?.toggleTracklight();
          break;
        }
        case 'toggle_laser': {
          playUiBeep(settings.sound);
          driverRef.current?.toggleLaserPointer();
          break;
        }
        case 'toggle_level': {
          if (connectionMode === 'android_ftconnect') break;
          playUiBeep(settings.sound);
          setShowElectronicLevelModal((v) => !v);
          break;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    connectionMode,
    settings.shutter,
    settings.defaultTwoFace,
    settings.sound,
    settings.curvatureRefraction,
    activeTab,
    telemetry,
    nextPointName,
    job.points,
    job.station,
    job.scaleFactor,
    ht,
    selectedPrism.constantMm,
    stakeoutTargetId,
    handleMeasureAndStore,
    handleCompleteStakeout,
    handleSetTrackingMode,
  ]);

  const isDemo = connectionMode === 'simulator';
  const isFtConnect = connectionMode === 'android_ftconnect';
  const showElectronicLevel = !isFtConnect;
  const tiltToleranceSec = settings.tiltToleranceSec ?? 30;
  const tiltErrorActive = isTiltExceeded(telemetry, tiltToleranceSec, connectionMode);
  const tiltMagSec = Math.hypot(telemetry.tiltXSec, telemetry.tiltYSec);
  const recentMeasured = job.points.filter((p) => p.type === 'measured').slice(-6).reverse();

  const handleMoveStationToPoint = useCallback(
    (pt: SurveyPoint) => {
      const curName = job.station.stationName;
      if (curName && curName !== pt.name) {
        setPrevStationName(curName);
      }
      const prevStPt = job.points.find((p) => p.name === curName);
      const fallbackBs =
        prevStPt && prevStPt.id !== pt.id
          ? prevStPt
          : job.points.find((p) => p.id !== pt.id && p.type !== 'measured') ??
            job.points.find((p) => p.id !== pt.id);

      updateActiveJob((prev) => ({
        ...prev,
        station: {
          ...prev.station,
          isOriented: false,
          method: 'known_backsight',
          stationName: pt.name,
          stationX: pt.x,
          stationY: pt.y,
          stationZ: pt.z,
          backsightName: fallbackBs?.name ?? prev.station.backsightName,
          backsightX: fallbackBs?.x ?? prev.station.backsightX,
          backsightY: fallbackBs?.y ?? prev.station.backsightY,
          backsightZ: fallbackBs?.z ?? prev.station.backsightZ,
        },
      }));
      playUiBeep(settings.sound);
      setSetupReturnTab(activeTab === 'setup' || activeTab === 'home' ? 'observe' : activeTab);
      setActiveTab('setup');
    },
    [activeTab, job.points, job.station.stationName, settings.sound, updateActiveJob]
  );

  const handleTurnToPoint = useCallback(
    (pt: SurveyPoint) => {
      const {azimuthRad, hd} = calcAzimuthAndDist(
        job.station.stationX,
        job.station.stationY,
        job.station.stationZ,
        pt.x,
        pt.y,
        pt.z
      );
      if (hd < 0.001) {
        playErrorBeep(settings.sound);
        return;
      }
      const targetHaRad = normalizeRad(azimuthRad - job.station.backsightZeroOffsetRad);
      const reqVd = pt.z + ht - (job.station.stationZ + job.station.hi);
      const targetVaRad = normalizeRad(Math.atan2(hd, reqVd));
      driverRef.current?.turnToAngles(targetHaRad, targetVaRad);
      playUiBeep(settings.sound);
    },
    [
      job.station.stationX,
      job.station.stationY,
      job.station.stationZ,
      job.station.hi,
      job.station.backsightZeroOffsetRad,
      ht,
      settings.sound,
    ]
  );

  const handleOpenCameraForPoint = useCallback(
    (pt: SurveyPoint, returnTo?: AppTab) => {
      playUiBeep(settings.sound);
      setCameraTargetPoint(pt);
      setCameraAutoCapture(true);
      setCameraReturnTab(
        returnTo ?? (activeTab === 'camera' || activeTab === 'home' ? 'map' : activeTab)
      );
      setActiveTab('camera');
    },
    [activeTab, settings.sound]
  );

  const handleUnlinkPointPhotos = useCallback(
    (pt: SurveyPoint) => {
      updateActiveJob((prev) => ({
        ...prev,
        photos: prev.photos.map((ph) =>
          ph.pointId === pt.id || ph.pointName === pt.name
            ? {...ph, pointId: undefined, pointName: undefined}
            : ph
        ),
      }));
      playUiBeep(settings.sound);
    },
    [settings.sound, updateActiveJob]
  );

  const gisLayers = gisLayersByJob[job.id] ?? [];

  const handleAddGisLayer = useCallback(
    (layer: GisLayer) => {
      loadedGisJobsRef.current.add(job.id);
      setGisLayersByJob((prev) => {
        const nextList = [...(prev[job.id] ?? []), layer];
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
      playSuccessBeep(settings.sound);
    },
    [job.id, settings.sound]
  );

  const handleUpdateGisLayer = useCallback(
    (layerId: string, patch: Partial<GisLayer>) => {
      setGisLayersByJob((prev) => {
        const list = prev[job.id] ?? [];
        const nextList = list.map((l) => (l.id === layerId ? {...l, ...patch} : l));
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
    },
    [job.id]
  );

  const handleDeleteGisLayer = useCallback(
    (layerId: string) => {
      unregisterPmtilesLayer(layerId);
      deletePmtilesBlobFromIdb(layerId);
      setGisLayersByJob((prev) => {
        const list = prev[job.id] ?? [];
        const nextList = list.filter((l) => l.id !== layerId);
        saveJobGisLayersToIdb(job.id, nextList);
        return {...prev, [job.id]: nextList};
      });
      playUiBeep(settings.sound);
    },
    [job.id, settings.sound]
  );

  const handleImportGisKnownPoints = useCallback(
    (layer: GisLayer): number => {
      const pointFeats = layer.features.filter((f) => f.geometryType === 'Point');
      const sourceFeats = pointFeats.length > 0 ? pointFeats : layer.features;
      const nowIso = new Date().toISOString();
      const baseTs = Date.now();
      const candidates = sourceFeats.map((f, idx) => {
        const base = gisFeatureToSurveyPoint(f, {pointType: 'control'});
        return {
          ...base,
          id: `gis_pt_${baseTs}_${idx}`,
          createdAt: nowIso,
        } satisfies SurveyPoint;
      });

      const existing = job.points;
      const toAdd: SurveyPoint[] = [];
      for (const c of candidates) {
        const dup =
          existing.some(
            (p) =>
              p.name === c.name && Math.hypot(p.x - c.x, p.y - c.y) < 0.005
          ) ||
          toAdd.some(
            (p) =>
              p.name === c.name && Math.hypot(p.x - c.x, p.y - c.y) < 0.005
          );
        if (!dup) toAdd.push(c);
      }

      if (toAdd.length > 0) {
        updateActiveJob((prev) => ({
          ...prev,
          points: [...prev.points, ...toAdd],
        }));
        playSuccessBeep(settings.sound);
      }
      return toAdd.length;
    },
    [job.points, settings.sound, updateActiveJob]
  );

  const handlePromoteGisPoint = useCallback(
    (
      ptData: Omit<SurveyPoint, 'id' | 'createdAt'>,
      action: 'register' | 'station' | 'backsight'
    ): SurveyPoint => {
      const existing = job.points.find(
        (p) =>
          p.name === ptData.name &&
          Math.hypot(p.x - ptData.x, p.y - ptData.y) < 0.005
      );
      const saved: SurveyPoint =
        existing ?? {
          ...ptData,
          id: `gis_pt_${Date.now()}`,
          createdAt: new Date().toISOString(),
        };

      if (action === 'station') {
        const curName = job.station.stationName;
        if (curName && curName !== saved.name) {
          setPrevStationName(curName);
        }
        const prevStPt = job.points.find((p) => p.name === curName);
        const fallbackBs =
          prevStPt && prevStPt.id !== saved.id
            ? prevStPt
            : job.points.find((p) => p.id !== saved.id && p.type !== 'measured') ??
              job.points.find((p) => p.id !== saved.id);

        updateActiveJob((prev) => ({
          ...prev,
          points: existing ? prev.points : [...prev.points, saved],
          station: {
            ...prev.station,
            isOriented: false,
            method: 'known_backsight',
            stationName: saved.name,
            stationX: saved.x,
            stationY: saved.y,
            stationZ: saved.z,
            backsightName: fallbackBs?.name ?? prev.station.backsightName,
            backsightX: fallbackBs?.x ?? prev.station.backsightX,
            backsightY: fallbackBs?.y ?? prev.station.backsightY,
            backsightZ: fallbackBs?.z ?? prev.station.backsightZ,
          },
        }));
        playUiBeep(settings.sound);
        if (activeTab !== 'setup') {
          setSetupReturnTab(activeTab === 'home' ? 'map' : activeTab);
          setActiveTab('setup');
        }
      } else if (action === 'backsight') {
        updateActiveJob((prev) => ({
          ...prev,
          points: existing ? prev.points : [...prev.points, saved],
          station: {
            ...prev.station,
            backsightName: saved.name,
            backsightX: saved.x,
            backsightY: saved.y,
            backsightZ: saved.z,
          },
        }));
        playUiBeep(settings.sound);
        if (activeTab !== 'setup') {
          setSetupReturnTab(activeTab === 'home' ? 'map' : activeTab);
          setActiveTab('setup');
        }
      } else {
        if (!existing) {
          updateActiveJob((prev) => ({
            ...prev,
            points: [...prev.points, saved],
          }));
        }
        playSuccessBeep(settings.sound);
      }

      return saved;
    },
    [activeTab, job.points, job.station.stationName, settings.sound, updateActiveJob]
  );

  const showHardwareBar = HARDWARE_BAR_TABS.has(activeTab);

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#F6F5F0] text-slate-950">
      {/* Persistent FIELD-POCKET TopBar on all sub-screens */}
      {activeTab !== 'home' && (
        <FieldPocketTopBar
          title={TAB_TITLES[activeTab]}
          leftIcon="home"
          onLeftClick={() => {
            playUiBeep(settings.sound);
            setActiveTab('home');
          }}
          rightBadge={
            <div className="flex items-center gap-1.5 shrink-0">
              {showElectronicLevel && (
                <MiniElectronicLevelButton
                  telemetry={telemetry}
                  tiltToleranceSec={tiltToleranceSec}
                  onClick={() => {
                    playUiBeep(settings.sound);
                    setShowElectronicLevelModal(true);
                  }}
                />
              )}
              {showHardwareBar && (
                <TargetBadgeButton
                  selectedPrism={selectedPrism}
                  onClick={() => {
                    playUiBeep(settings.sound);
                    setShowTargetModal(true);
                  }}
                />
              )}
              <span
                className={`px-2 py-0.5 rounded-md border text-[11px] font-extrabold font-mono tracking-wide ${
                  isDemo
                    ? 'bg-amber-200 border-amber-500 text-slate-950'
                    : connectionState === 'connected'
                    ? 'bg-emerald-100 border-emerald-500 text-emerald-950'
                    : 'bg-red-100 border-red-500 text-red-950'
                }`}
              >
                {isDemo
                  ? 'DEMO'
                  : connectionMode === 'android_ftconnect'
                  ? 'FTC'
                  : connectionMode === 'android_bt'
                  ? 'BT'
                  : 'BLE'}
              </span>
            </div>
          }
        />
      )}

      {/* Global Tilt / Level Error Alert Banner (both FTConnect & Direct SLIP) */}
      {tiltErrorActive && (
        <div
          role="alert"
          className="bg-red-600 text-white px-3 py-2 border-b border-red-800 flex items-center justify-between gap-2 text-xs font-extrabold shrink-0 shadow-sm"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-200" />
            <span className="truncate">
              {isFtConnect
                ? `チルトエラー: ${telemetry.lastWarning || '設定範囲外を検出しました — 本体を整準してください'}`
                : `チルトエラー: 傾斜 ${formatTiltDMS(tiltMagSec, false)} (許容 ±${formatTiltDMS(tiltToleranceSec, false)} 超過${
                    telemetry.tiltOutOfRange ? ' · 補償範囲外' : ''
                  })`}
            </span>
          </div>
          {isFtConnect ? (
            <button
              type="button"
              onClick={() => {
                playUiBeep(settings.sound);
                driverRef.current?.clearTiltAlert();
              }}
              className="px-2.5 py-1 rounded-md bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold shrink-0 whitespace-nowrap"
            >
              確認・解除
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                playUiBeep(settings.sound);
                setShowElectronicLevelModal(true);
              }}
              className="px-2.5 py-1 rounded-md bg-white text-red-700 hover:bg-red-50 text-[11px] font-extrabold shrink-0 whitespace-nowrap"
            >
              気泡管を開く
            </button>
          )}
        </div>
      )}

      {/* Main Content View */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'home' && (
          <HomeTileMenu
            jobName={job.name}
            station={job.station}
            telemetry={telemetry}
            connectionMode={connectionMode}
            showElectronicLevel={showElectronicLevel}
            tiltToleranceSec={tiltToleranceSec}
            pointCount={job.points.length}
            obsCount={job.observations.length}
            styleVariant={settings.sokurimoStyle}
            lastActiveTab={lastActiveTab}
            onOpenElectronicLevel={
              showElectronicLevel
                ? () => {
                    playUiBeep(settings.sound);
                    setShowElectronicLevelModal(true);
                  }
                : undefined
            }
            onSelectTab={(tab) => {
              playUiBeep(settings.sound);
              if (tab === 'camera') {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('map');
              }
              setActiveTab(tab);
            }}
          />
        )}

        {activeTab === 'jobs' && (
          <JobsManagerPanel
            jobs={jobs}
            activeJobId={job.id}
            onSelectJob={(id) => {
              setActiveJobId(id);
              setActiveTab('home');
            }}
            onCreateJob={(name, zone) => {
              const newId = `job_${Date.now()}`;
              const created = createEmptyJob(name, newId, zone);
              setJobs((prev) => [created, ...prev]);
              setActiveJobId(newId);
              setStakeoutTargetId(null);
              setNextPointName('P101');
              setActiveTab('home');
            }}
            onDeleteJob={(id) => {
              if (jobs.length <= 1) return;
              setJobs((prev) => {
                const filtered = prev.filter((j) => j.id !== id);
                if (activeJobId === id && filtered[0]) {
                  setActiveJobId(filtered[0].id);
                }
                return filtered;
              });
            }}
            onUpdateActiveJobMeta={(patch) =>
              updateActiveJob((prev) => ({...prev, ...patch}))
            }
            onOpenStationSetup={() => {
              setSetupReturnTab('jobs');
              setActiveTab('setup');
            }}
          />
        )}

        {activeTab === 'observe' && (
          <MeasureTopoPanel
            jobName={job.name}
            points={job.points}
            lines={job.lines}
            memos={job.memos ?? []}
            structures={job.structures ?? []}
            telemetry={telemetry}
            simPrism={simPrism}
            station={job.station}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            nextPointName={nextPointName}
            recentPoints={recentMeasured}
            observations={job.observations}
            coordDecimals={settings.coordDecimals}
            defaultTwoFace={settings.defaultTwoFace}
            twoFaceToleranceSec={settings.twoFaceToleranceSec}
            tiltToleranceSec={tiltToleranceSec}
            showElectronicLevel={showElectronicLevel}
            shutterConfig={settings.shutter}
            isSimulator={isDemo}
            zone={job.zone}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onChangeHt={setHt}
            onChangeNextPointName={setNextPointName}
            onSetEdmMode={(m: EdmMode) => driverRef.current?.setEdmMode(m)}
            onHSetZero={handleHSetZero}
            onOpenStationSetup={() => {
              setSetupReturnTab('observe');
              setActiveTab('setup');
            }}
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onMoveStation={() => {
              setPrevStationName(job.station.stationName);
              playUiBeep(settings.sound);
              setSetupReturnTab('observe');
              setActiveTab('setup');
            }}
            onMoveStationToPoint={handleMoveStationToPoint}
            onMoveSimPrism={(x, y) => driverRef.current?.moveSimPrism(x, y)}
            onAddLine={(line: Omit<SurveyLine, 'id'>) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
              }))
            }
            onDeleteLine={(lineId: string) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.filter((l) => l.id !== lineId),
              }))
            }
            onAddMemo={handleAddMemo}
            onDeleteMemo={handleDeleteMemo}
            onAddStructure={handleAddStructure}
            onUpdateStructure={handleUpdateStructure}
            onDeleteStructure={handleDeleteStructure}
            onAddPointFromMap={handleAddPointFromMap}
            onAddCadPolyline={handleAddCadPolyline}
            onUpsertLine={(line: SurveyLine) =>
              updateActiveJob((prev) => {
                const exists = prev.lines.some((l) => l.id === line.id);
                return {
                  ...prev,
                  lines: exists
                    ? prev.lines.map((l) => (l.id === line.id ? line : l))
                    : [...prev.lines, line],
                };
              })
            }
            onSyncParallelLines={({baseLine, offsetLines}) =>
              updateActiveJob((prev) => {
                const incomingPts = new Map<string, SurveyPoint>();
                const nowIso = new Date().toISOString();
                for (const ol of offsetLines) {
                  for (const p of ol.points) {
                    incomingPts.set(p.id, {
                      id: p.id,
                      name: p.name,
                      x: p.x,
                      y: p.y,
                      z: p.z,
                      code: p.code,
                      type: 'measured',
                      createdAt: nowIso,
                    });
                  }
                }
                const updatedExisting = prev.points.map((p) => incomingPts.get(p.id) ?? p);
                const existingIds = new Set(prev.points.map((p) => p.id));
                const addedPts = Array.from(incomingPts.values()).filter((p) => !existingIds.has(p.id));

                const nextLinesMap = new Map<string, SurveyLine>();
                if (baseLine) {
                  nextLinesMap.set(baseLine.id, baseLine);
                }
                for (const ol of offsetLines) {
                  nextLinesMap.set(ol.lineId, {
                    id: ol.lineId,
                    name: ol.name,
                    style: ol.style,
                    pointIds: ol.points.map((p) => p.id),
                  });
                }
                const updatedLines = prev.lines.map((l) => nextLinesMap.get(l.id) ?? l);
                const existingLineIds = new Set(prev.lines.map((l) => l.id));
                const addedLines = Array.from(nextLinesMap.values()).filter(
                  (l) => !existingLineIds.has(l.id)
                );

                return {
                  ...prev,
                  points: [...updatedExisting, ...addedPts],
                  lines: [...updatedLines, ...addedLines],
                };
              })
            }
            onCompleteThreePointRect={({p1Id, p2Id, p3Id, p4}) =>
              updateActiveJob((prev) => {
                const now = Date.now();
                const p4Pt: SurveyPoint = {
                  id: `rect_p4_${now}`,
                  name: p4.name,
                  x: p4.x,
                  y: p4.y,
                  z: p4.z,
                  code: p4.code,
                  type: 'measured',
                  createdAt: new Date().toISOString(),
                };
                const rectLine: SurveyLine = {
                  id: `ln_rect_${now}`,
                  name: '矩形',
                  style: 'structure',
                  pointIds: [p1Id, p2Id, p3Id, p4Pt.id, p1Id],
                };
                return {
                  ...prev,
                  points: [...prev.points, p4Pt],
                  lines: [...prev.lines, rectLine],
                };
              })
            }
            photos={job.photos}
            onOpenCamera={() => {
              setCameraTargetPoint(null);
              setCameraAutoCapture(false);
              setCameraReturnTab('observe');
              setActiveTab('camera');
            }}
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'observe')}
            onUnlinkPointPhotos={handleUnlinkPointPhotos}
            onTurnToPoint={handleTurnToPoint}
            obsResultAutoClose1s={!!settings.obsResultAutoClose1s}
            onChangeObsResultAutoClose1s={(val) =>
              setSettings((prev) => ({...prev, obsResultAutoClose1s: val}))
            }
            onPreviewMeasure={handlePreviewMeasure}
            onMeasureAndStore={handleMeasureAndStore}
            onDeletePoint={(id) =>
              updateActiveJob((prev) => {
                const target = prev.points.find((p) => p.id === id);
                return {
                  ...prev,
                  points: prev.points.filter((p) => p.id !== id),
                  observations: target
                    ? prev.observations.filter((o) => o.targetName !== target.name)
                    : prev.observations,
                };
              })
            }
          />
        )}

        {activeTab === 'fieldbook' && (
          <ElectronicFieldbookPanel
            points={job.points}
            lines={job.lines}
            station={job.station}
            telemetry={telemetry}
            simPrism={simPrism}
            rounds={job.rounds ?? []}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            twoFaceToleranceSec={settings.twoFaceToleranceSec}
            obsResultAutoClose1s={!!settings.obsResultAutoClose1s}
            isSimulator={isDemo}
            zone={job.zone}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            onChangeFace={() => driverRef.current!.changeFace()}
            onOpenStationSetup={() => {
              setSetupReturnTab('fieldbook');
              setActiveTab('setup');
            }}
            onSaveRoundRecord={(rec: RoundObservationRecord) => {
              updateActiveJob((prev) => ({
                ...prev,
                rounds: [rec, ...(prev.rounds ?? [])],
              }));
              playSuccessBeep(settings.sound);
            }}
            onPreviewSinglePoint={handlePreviewMeasure}
            onStoreSinglePoint={handleMeasureAndStore}
            onMoveSimPrism={(x, y) => driverRef.current?.moveSimPrism(x, y)}
            observations={job.observations}
            onTurnToPoint={handleTurnToPoint}
          />
        )}

        {activeTab === 'cross_section' && (
          <CrossSectionPanel
            jobName={job.name}
            points={job.points}
            lines={job.lines}
            observations={job.observations}
            station={job.station}
            telemetry={telemetry}
            simPrism={simPrism}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            records={job.crossSections ?? []}
            isSimulator={isDemo}
            zone={job.zone}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onTurnToPoint={handleTurnToPoint}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            backsightToleranceMm={settings.backsightToleranceMm}
            onOpenStationSetup={() => {
              setSetupReturnTab('cross_section');
              setActiveTab('setup');
            }}
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onApplyStation={(setup: StationSetup) => {
              if (job.station.stationName && job.station.stationName !== setup.stationName) {
                setPrevStationName(job.station.stationName);
              }
              updateActiveJob((prev) => ({
                ...prev,
                station: {
                  ...setup,
                  setupConfirmed: setup.isOriented ? true : false,
                },
              }));
              playOriginBeep(settings.sound);
            }}
            persistedScreen={crossSectionScreen}
            onChangePersistedScreen={setCrossSectionScreen}
            persistedMode={crossSectionMode}
            onChangePersistedMode={setCrossSectionMode}
            persistedSamples={crossSectionSamples}
            onChangePersistedSamples={setCrossSectionSamples}
            onSaveRecord={(rec: CrossSectionRecord) => {
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: [rec, ...(prev.crossSections ?? [])],
              }));
              playSuccessBeep(settings.sound);
            }}
            onDeleteRecord={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: (prev.crossSections ?? []).filter((r) => r.id !== id),
              }))
            }
          />
        )}

        {activeTab === 'stakeout' && (
          <StakeoutPanel
            points={job.points}
            lines={job.lines}
            selectedTargetId={stakeoutTargetId}
            station={job.station}
            telemetry={telemetry}
            simPrism={simPrism}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            toleranceMm={settings.stakeToleranceMm}
            voiceEnabled={settings.voiceGuidance}
            soundSettings={settings.sound}
            isSimulator={isDemo}
            zone={job.zone}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) => setSettings((prev) => ({...prev, backgroundMap: bg}))}
            mapOverlay={job.mapOverlay}
            alignmentRoute={job.alignmentRoute ?? null}
            onUpdateAlignmentRoute={(route: AlignmentRoute | null) =>
              updateActiveJob((prev) => ({...prev, alignmentRoute: route}))
            }
            onSelectTarget={(id) => setStakeoutTargetId(id)}
            onUpdateToleranceMm={(mm) =>
              setSettings((prev) => ({...prev, stakeToleranceMm: mm}))
            }
            onUpdateHt={setHt}
            onToggleVoice={() =>
              setSettings((prev) => ({...prev, voiceGuidance: !prev.voiceGuidance}))
            }
            onOpenStationSetup={() => {
              setSetupReturnTab('stakeout');
              setActiveTab('setup');
            }}
            onOpenTargetConfig={() => {
              playUiBeep(settings.sound);
              setShowTargetModal(true);
            }}
            onOpenCogo={() => setActiveTab('cogo')}
            onOpenExchange={() => setActiveTab('exchange')}
            onOpenInspection={() => setActiveTab('inspect')}
            onOpenTieDistance={() => setActiveTab('tie')}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            onAddLine={(line: Omit<SurveyLine, 'id'>) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
              }))
            }
            onTurnToTarget={(ha, va) => driverRef.current?.turnToAngles(ha, va)}
            onTurnToPoint={handleTurnToPoint}
            observations={job.observations}
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onMoveSimPrismNearTarget={(t) =>
              driverRef.current?.moveSimPrism(
                t.x + (Math.random() - 0.5) * 0.08,
                t.y + (Math.random() - 0.5) * 0.08,
                t.z
              )
            }
            onCompleteStakeout={handleCompleteStakeout}
          />
        )}

        {activeTab === 'inspect' && (
          <InspectionPanel
            points={job.points}
            inspections={job.inspections}
            station={job.station}
            telemetry={telemetry}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            onOpenStationSetup={() => {
              setSetupReturnTab('inspect');
              setActiveTab('setup');
            }}
            onSaveInspection={(rec) => {
              updateActiveJob((prev) => ({
                ...prev,
                inspections: [
                  {
                    ...rec,
                    id: `insp_${Date.now()}`,
                    timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
                  },
                  ...prev.inspections,
                ],
              }));
              playSuccessBeep(settings.sound);
            }}
            onDeleteInspection={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                inspections: prev.inspections.filter((r) => r.id !== id),
              }))
            }
          />
        )}

        {activeTab === 'cogo' && (
          <div className="h-full overflow-y-auto p-3 bg-[#F8FAFC] text-slate-900">
            <CogoIntersectionPanel
              points={job.points}
              onSaveCalculatedPoint={(pt) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  points: [
                    ...prev.points,
                    {
                      ...pt,
                      id: `calc_${Date.now()}`,
                      createdAt: new Date().toISOString(),
                    },
                  ],
                }))
              }
              onCreateLine={(line) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
                }))
              }
            />
          </div>
        )}

        {activeTab === 'browse' && (
          <PointsManagerPanel
            job={job}
            coordDecimals={settings.coordDecimals}
            zone={job.zone}
            tempC={settings.tempC ?? 20}
            pressureHpa={settings.pressureHpa ?? 1013.2}
            importSettings={settings.importSettings}
            onUpdateImportSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                importSettings: {...prev.importSettings, ...patch},
              }))
            }
            onAddPoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {
                    ...pt,
                    id: `pt_${Date.now()}`,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }))
            }
            onUpdatePoint={(
              id: string,
              patch: {name: string; x: number; y: number; z: number; code: string; type: PointType}
            ) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.map((p) => (p.id === id ? {...p, ...patch} : p)),
              }))
            }
            onDeletePoint={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => p.id !== id),
              }))
            }
            onBulkDeletePoints={(ids) => {
              const idSet = new Set(ids);
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.filter((p) => !idSet.has(p.id)),
              }));
              playUiBeep(settings.sound);
            }}
            onBulkChangePointType={(ids, nextType) => {
              const idSet = new Set(ids);
              updateActiveJob((prev) => ({
                ...prev,
                points: prev.points.map((p) => (idSet.has(p.id) ? {...p, type: nextType} : p)),
              }));
              playUiBeep(settings.sound);
            }}
            onDuplicatePoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {
                    ...pt,
                    id: `pt_${Date.now()}`,
                    name: `${pt.name}_copy`,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }))
            }
            onDeleteObservation={(obsId) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.filter((o) => o.id !== obsId),
              }))
            }
            onUpdateObservation={(obsId, patch) =>
              updateActiveJob((prev) => ({
                ...prev,
                observations: prev.observations.map((o) => (o.id === obsId ? {...o, ...patch} : o)),
              }))
            }
            onSetAsStation={(pt) => {
              handleMoveStationToPoint(pt);
            }}
            onSetAsBacksight={(pt) => {
              updateActiveJob((prev) => ({
                ...prev,
                station: {
                  ...prev.station,
                  backsightName: pt.name,
                  backsightX: pt.x,
                  backsightY: pt.y,
                  backsightZ: pt.z,
                },
              }));
              playUiBeep(settings.sound);
            }}
            onSendToStakeout={(id) => {
              setStakeoutTargetId(id);
              setActiveTab('stakeout');
            }}
            onOpenStationSetup={() => {
              setSetupReturnTab('browse');
              setActiveTab('setup');
            }}
            onOpenMap={() => setActiveTab('map')}
            onOpenExchange={() => setActiveTab('exchange')}
            onOpenCamera={() => {
              setCameraTargetPoint(null);
              setCameraAutoCapture(false);
              setCameraReturnTab('browse');
              setActiveTab('camera');
            }}
            onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'browse')}
            onImportData={({points: importedPts, lines: importedLines, observations: importedObs, replaceExisting}) => {
              updateActiveJob((prev) => ({
                ...prev,
                points: replaceExisting ? importedPts : [...prev.points, ...importedPts],
                lines: replaceExisting ? importedLines : [...prev.lines, ...importedLines],
                observations:
                  importedObs && importedObs.length > 0
                    ? replaceExisting
                      ? importedObs
                      : [...prev.observations, ...importedObs]
                    : replaceExisting
                    ? []
                    : prev.observations,
              }));
              if (importedPts[0]) {
                setStakeoutTargetId(importedPts[0].id);
              }
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onRestoreJobBackup={(restoredJob) => {
              const uid = `${restoredJob.id}_restored_${Date.now()}`;
              const copy: SurveyJob = {
                ...restoredJob,
                id: uid,
                memos: restoredJob.memos ?? [],
                structures: restoredJob.structures ?? [],
                rounds: restoredJob.rounds ?? [],
                crossSections: restoredJob.crossSections ?? [],
                alignmentRoute: restoredJob.alignmentRoute ?? null,
              };
              setJobs((prev) => [copy, ...prev]);
              setActiveJobId(uid);
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
            onAddLine={(line) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
              }))
            }
            onUpdateLine={(lineId, patch) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.map((l) => (l.id === lineId ? {...l, ...patch} : l)),
              }))
            }
            onDeleteLine={(lineId) =>
              updateActiveJob((prev) => ({
                ...prev,
                lines: prev.lines.filter((l) => l.id !== lineId),
              }))
            }
            onDeleteRound={(roundId) =>
              updateActiveJob((prev) => ({
                ...prev,
                rounds: (prev.rounds ?? []).filter((r) => r.id !== roundId),
              }))
            }
            onDeleteCrossSection={(secId) =>
              updateActiveJob((prev) => ({
                ...prev,
                crossSections: (prev.crossSections ?? []).filter((c) => c.id !== secId),
              }))
            }
            onDeleteInspection={(inspId) =>
              updateActiveJob((prev) => ({
                ...prev,
                inspections: prev.inspections.filter((i) => i.id !== inspId),
              }))
            }
            onDeleteTie={(tieId) =>
              updateActiveJob((prev) => ({
                ...prev,
                tieHistory: prev.tieHistory.filter((t) => t.id !== tieId),
              }))
            }
            onDeleteStructure={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                structures: (prev.structures ?? []).filter((s) => s.id !== id),
              }))
            }
            onDeleteMemo={(id) =>
              updateActiveJob((prev) => ({
                ...prev,
                memos: (prev.memos ?? []).filter((m) => m.id !== id),
              }))
            }
            onDeletePhoto={(photoId) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.filter((ph) => ph.id !== photoId),
              }))
            }
          />
        )}

        {activeTab === 'traverse' && (
          <TraversePanel
            points={job.points}
            observations={job.observations}
            history={job.traverseHistory}
            scaleFactor={job.scaleFactor}
            onRegisterCalculatedPoints={(pts, record: TraverseRecord) => {
              const now = new Date().toISOString();
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  ...pts.map((p, i) => ({
                    ...p,
                    id: `tr_${Date.now()}_${i}`,
                    createdAt: now,
                  })),
                ],
                traverseHistory: [record, ...prev.traverseHistory],
              }));
              playOriginBeep(settings.sound);
            }}
          />
        )}

        {activeTab === 'exchange' && (
          <DataExchangePanel
            job={job}
            importSettings={settings.importSettings}
            onUpdateImportSettings={(patch) =>
              setSettings((prev) => ({
                ...prev,
                importSettings: {...prev.importSettings, ...patch},
              }))
            }
            onAddPoint={(pt) =>
              updateActiveJob((prev) => ({
                ...prev,
                points: [
                  ...prev.points,
                  {...pt, id: `pt_${Date.now()}`, createdAt: new Date().toISOString()},
                ],
              }))
            }
            onImportData={({points: importedPts, lines: importedLines, observations: importedObs, replaceExisting}) => {
              updateActiveJob((prev) => ({
                ...prev,
                points: replaceExisting ? importedPts : [...prev.points, ...importedPts],
                lines: replaceExisting ? importedLines : [...prev.lines, ...importedLines],
                observations:
                  importedObs && importedObs.length > 0
                    ? replaceExisting
                      ? importedObs
                      : [...prev.observations, ...importedObs]
                    : replaceExisting
                    ? []
                    : prev.observations,
              }));
              if (importedPts[0]) {
                setStakeoutTargetId(importedPts[0].id);
              }
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onRestoreJobBackup={(restoredJob) => {
              const uid = `${restoredJob.id}_restored_${Date.now()}`;
              const copy: SurveyJob = {
                ...restoredJob,
                id: uid,
                memos: restoredJob.memos ?? [],
                structures: restoredJob.structures ?? [],
                rounds: restoredJob.rounds ?? [],
                crossSections: restoredJob.crossSections ?? [],
                alignmentRoute: restoredJob.alignmentRoute ?? null,
              };
              setJobs((prev) => [copy, ...prev]);
              setActiveJobId(uid);
              setMapFocusSeq((s) => s + 1);
              playSuccessBeep(settings.sound);
            }}
            onOpenSettingsGis={() => handleOpenSettingsSection('gis')}
            onOpenBrowse={() => setActiveTab('browse')}
            onOpenMap={() => setActiveTab('map')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            settings={settings}
            onUpdateSettings={(patch) =>
              setSettings((prev) => ({...prev, ...patch}))
            }
            telemetry={telemetry}
            connectionMode={connectionMode}
            connectionState={connectionState}
            connectionError={connectionError}
            commLogs={commLogs}
            onConnectSimulator={handleConnectSimulator}
            onConnectWebBle={handleConnectWebBle}
            onSetEdmMode={(m: EdmMode) => driverRef.current?.setEdmMode(m)}
            onSetTrackingMode={handleSetTrackingMode}
            onSetAtmosphere={(t, p) => {
              setSettings((prev) => ({...prev, tempC: t, pressureHpa: p}));
              driverRef.current?.setAtmosphere(t, p);
            }}
            onRunS5Handshake={() => driverRef.current?.runS5Handshake()}
            onJogServo={(dHa, dVa) => driverRef.current?.jogServo(dHa, dVa)}
            onStartJog={(ha, va) => driverRef.current?.startJog(ha, va)}
            onStopServo={() => driverRef.current?.stopJog()}
            onOpenElectronicLevel={
              showElectronicLevel
                ? () => {
                    playUiBeep(settings.sound);
                    setShowElectronicLevelModal(true);
                  }
                : undefined
            }
            initialSection={settingsRequest}
            zone={job.zone}
            gisLayers={gisLayers}
            onAddGisLayer={handleAddGisLayer}
            onUpdateGisLayer={handleUpdateGisLayer}
            onDeleteGisLayer={handleDeleteGisLayer}
            onImportGisKnownPoints={handleImportGisKnownPoints}
            onOpenMap={() => setActiveTab('map')}
          />
        )}

        {activeTab === 'map' && (
          <div className="h-full flex flex-col bg-white text-slate-900">
            <SurveyPlanMap
              points={job.points}
              lines={job.lines}
              memos={job.memos ?? []}
              structures={job.structures ?? []}
              observations={job.observations}
              station={job.station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={stakeoutTargetId}
              isSimulator={isDemo}
              zone={job.zone}
              backgroundMap={settings.backgroundMap}
              onChangeBackgroundMap={(bg) =>
                setSettings((prev) => ({...prev, backgroundMap: bg}))
              }
              focusSeq={mapFocusSeq}
              showLayerTools={true}
              cadPalette={true}
              mapOverlay={job.mapOverlay}
              onUpdateMapOverlay={(overlay: MapOverlayConfig | null) =>
                updateActiveJob((prev) => ({...prev, mapOverlay: overlay}))
              }
              photos={job.photos}
              onAddMemo={handleAddMemo}
              onDeleteMemo={handleDeleteMemo}
              onPlaceStructure={(params) => {
                const created = handleAddStructure(params);
                setMapStructureModalId(created.id);
              }}
              onOpenStructure={(st) => setMapStructureModalId(st.id)}
              onDeleteStructure={handleDeleteStructure}
              onAddPointFromMap={handleAddPointFromMap}
              onAddCadPolyline={handleAddCadPolyline}
              onOpenCamera={() => {
                setCameraTargetPoint(null);
                setCameraAutoCapture(false);
                setCameraReturnTab('map');
                setActiveTab('camera');
              }}
              onOpenCameraForPoint={(pt) => handleOpenCameraForPoint(pt, 'map')}
              onUnlinkPointPhotos={handleUnlinkPointPhotos}
              onSelectPoint={(pt) => {
                if (pt.type === 'stakeout') setStakeoutTargetId(pt.id);
              }}
              onTurnToPoint={handleTurnToPoint}
              onMoveStation={() => {
                setPrevStationName(job.station.stationName);
                playUiBeep(settings.sound);
                setSetupReturnTab('map');
                setActiveTab('setup');
              }}
              onMoveSimPrism={(x, y) => driverRef.current?.moveSimPrism(x, y)}
              onAddLine={(line: Omit<SurveyLine, 'id'>) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  lines: [...prev.lines, {...line, id: `ln_${Date.now()}`}],
                }))
              }
              onDeleteLine={(lineId: string) =>
                updateActiveJob((prev) => ({
                  ...prev,
                  lines: prev.lines.filter((l) => l.id !== lineId),
                }))
              }
              onSetAsStationPoint={(pt) => {
                handleMoveStationToPoint(pt);
              }}
              onSetAsBacksightPoint={(pt) => {
                updateActiveJob((prev) => ({
                  ...prev,
                  station: {
                    ...prev.station,
                    backsightName: pt.name,
                    backsightX: pt.x,
                    backsightY: pt.y,
                    backsightZ: pt.z,
                  },
                }));
                playUiBeep(settings.sound);
                setSetupReturnTab('map');
                setActiveTab('setup');
              }}
              gisLayers={gisLayers}
              onAddGisLayer={handleAddGisLayer}
              onUpdateGisLayer={handleUpdateGisLayer}
              onDeleteGisLayer={handleDeleteGisLayer}
              onImportGisKnownPoints={handleImportGisKnownPoints}
              onPromoteGisFeature={handlePromoteGisPoint}
              onRegisterGpsPoint={(ptData, action) => handlePromoteGisPoint(ptData, action)}
              className="h-full border-0 rounded-none"
            />
            {mapStructureModalId && (() => {
              const st = (job.structures ?? []).find((s) => s.id === mapStructureModalId);
              if (!st) return null;
              return (
                <StructureSectionModal
                  structure={st}
                  coordDecimals={settings.coordDecimals}
                  onSave={(updated) => {
                    handleUpdateStructure(updated);
                    setMapStructureModalId(null);
                  }}
                  onDelete={(id) => {
                    handleDeleteStructure(id);
                    setMapStructureModalId(null);
                  }}
                  onClose={() => setMapStructureModalId(null)}
                />
              );
            })()}
          </div>
        )}

        {activeTab === 'camera' && (
          <SiteCameraPanel
            activeJob={job}
            allJobs={jobs}
            preselectedPoint={cameraTargetPoint}
            autoOpenCapture={cameraAutoCapture}
            backLabel={
              cameraReturnTab === 'observe'
                ? '観測へ'
                : cameraReturnTab === 'browse'
                ? '点管理へ'
                : 'マップ'
            }
            onAddPhoto={(photo: JobPhoto) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: [photo, ...prev.photos],
              }))
            }
            onUpdatePhoto={(updated: JobPhoto) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.map((p) => (p.id === updated.id ? updated : p)),
              }))
            }
            onDeletePhotos={(ids) =>
              updateActiveJob((prev) => ({
                ...prev,
                photos: prev.photos.filter((p) => !ids.includes(p.id)),
              }))
            }
            onMovePhotosToJob={(ids, targetJobId) => {
              const moving = job.photos.filter((p) => ids.includes(p.id));
              if (moving.length === 0) return;
              setJobs((prevJobs) =>
                prevJobs.map((j) => {
                  if (j.id === job.id) {
                    return {...j, photos: j.photos.filter((p) => !ids.includes(p.id))};
                  }
                  if (j.id === targetJobId) {
                    return {...j, photos: [...moving, ...j.photos]};
                  }
                  return j;
                })
              );
            }}
            onBackToMap={() => {
              setCameraAutoCapture(false);
              setActiveTab(cameraReturnTab);
            }}
          />
        )}

        {activeTab === 'tie' && (
          <TieDistancePanel
            station={job.station}
            telemetry={telemetry}
            scaleFactor={job.scaleFactor}
            selectedPrism={selectedPrism}
            ht={ht}
            tieHistory={job.tieHistory}
            soundSettings={settings.sound}
            curvatureRefraction={settings.curvatureRefraction ?? true}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            onSaveTieRecord={(rec: TieDistanceRecord) =>
              updateActiveJob((prev) => ({
                ...prev,
                tieHistory: [rec, ...prev.tieHistory],
              }))
            }
          />
        )}

        {activeTab === 'setup' && (
          <StationSetupPanel
            points={job.points}
            lines={job.lines}
            station={job.station}
            previousStationName={prevStationName}
            telemetry={telemetry}
            simPrism={simPrism}
            isSimulator={isDemo}
            zone={job.zone}
            backgroundMap={settings.backgroundMap}
            onChangeBackgroundMap={(bg) =>
              setSettings((prev) => ({...prev, backgroundMap: bg}))
            }
            mapOverlay={job.mapOverlay}
            scaleFactor={job.scaleFactor}
            ht={ht}
            backsightToleranceMm={settings.backsightToleranceMm}
            tiltToleranceSec={tiltToleranceSec}
            onMeasureSingle={() => driverRef.current!.measureSingle()}
            onApplyStation={(setup: StationSetup) => {
              if (job.station.stationName && job.station.stationName !== setup.stationName) {
                setPrevStationName(job.station.stationName);
              }
              updateActiveJob((prev) => ({
                ...prev,
                station: {
                  ...setup,
                  setupConfirmed: setup.isOriented ? true : false,
                },
              }));
              triggerOriginTieFeedback(
                settings.sound,
                setup.isOriented ? `${setup.stationName}、器械設置を確定しました` : '器械点情報を保存しました'
              );
            }}
            onApplyHorizontalZero={(currentDisplayedF1Ha: number) => {
              driverRef.current?.zeroHorizontalAt(currentDisplayedF1Ha);
            }}
            onReturnToObserve={() => {
              playUiBeep(settings.sound);
              setActiveTab(setupReturnTab);
            }}
            returnLabel={
              setupReturnTab === 'cross_section'
                ? crossSectionScreen === 'work'
                  ? crossSectionMode === 'longitudinal'
                    ? '縦断観測へ戻る'
                    : crossSectionMode === 'radial_cross'
                    ? '放射横断観測へ戻る'
                    : '横断観測へ戻る'
                  : '縦横断観測へ戻る'
                : setupReturnTab === 'fieldbook'
                ? '電子野帳へ戻る'
                : setupReturnTab === 'stakeout'
                ? '測設画面へ戻る'
                : setupReturnTab === 'inspect'
                ? '検測画面へ戻る'
                : setupReturnTab === 'map'
                ? '図面・マップへ戻る'
                : setupReturnTab === 'browse'
                ? 'データ管理へ戻る'
                : setupReturnTab === 'jobs'
                ? '現場管理へ戻る'
                : '観測画面へ戻る'
            }
            onMoveSimPrism={(x, y, z) => driverRef.current?.moveSimPrism(x, y, z)}
            onTurnToAngles={(ha, va) => driverRef.current?.turnToAngles(ha, va)}
            onTurnToPoint={handleTurnToPoint}
            gisLayers={gisLayers}
            onPromoteGisFeature={handlePromoteGisPoint}
            onOpenElectronicLevel={
              showElectronicLevel
                ? () => {
                    playUiBeep(settings.sound);
                    setShowElectronicLevelModal(true);
                  }
                : undefined
            }
          />
        )}
      </main>

      {/* Persistent FIELD-POCKET 5-Icon + Battery TS Hardware Control Bar */}
      {showHardwareBar && (
        <FieldPocketHardwareBar
          telemetry={telemetry}
          connectionMode={connectionMode}
          connectionState={connectionState}
          connectionError={connectionError}
          selectedPrism={selectedPrism}
          ht={ht}
          showElectronicLevel={showElectronicLevel}
          tiltToleranceSec={tiltToleranceSec}
          tempC={settings.tempC ?? telemetry.tempC}
          pressureHpa={settings.pressureHpa ?? telemetry.pressureHpa}
          onSetAtmosphere={(t, p) => {
            setSettings((prev) => ({...prev, tempC: t, pressureHpa: p}));
            driverRef.current?.setAtmosphere(t, p);
          }}
          onConnectSimulator={handleConnectSimulator}
          onConnectWebBle={handleConnectWebBle}
          onSetEdmMode={(m: EdmMode) => driverRef.current?.setEdmMode(m)}
          onSetTrackingMode={handleSetTrackingMode}
          onSelectPrism={handleSelectPrism}
          onUpdateCustomPrismConst={handleUpdateCustomPrismConst}
          onToggleLaserPointer={() => driverRef.current?.toggleLaserPointer()}
          onToggleTracklight={() => driverRef.current?.toggleTracklight()}
          onSearchPrism={() => {
            triggerConnectionFeedback(settings.sound, 'info', 'プリズムをサーチします');
            driverRef.current?.searchPrism();
          }}
          onChangeFace={() => {
            const nextFace = telemetry.face === 1 ? 2 : 1;
            triggerConnectionFeedback(settings.sound, 'info', `反転、F${nextFace}`);
            driverRef.current?.changeFace();
          }}
          onJogServo={(dHa, dVa) => driverRef.current?.jogServo(dHa, dVa)}
          onStartJog={(ha, va) => driverRef.current?.startJog(ha, va)}
          onStopServo={() => driverRef.current?.stopJog()}
          onTurnToAngles={(ha, va) => driverRef.current?.turnToAngles(ha, va)}
          onOpenElectronicLevel={
            showElectronicLevel
              ? () => {
                  playUiBeep(settings.sound);
                  setShowElectronicLevelModal(true);
                }
              : undefined
          }
          onUiClick={() => playUiBeep(settings.sound)}
        />
      )}

      {showTargetModal && (
        <TargetPrismModal
          selectedPrism={selectedPrism}
          ht={ht}
          onSelectPrism={(p) => {
            playUiBeep(settings.sound);
            handleSelectPrism(p);
          }}
          onApplyCustom={(constMm, newHt, nextKind) => {
            playUiBeep(settings.sound);
            handleUpdateCustomPrismConst(constMm, newHt, nextKind);
          }}
          onClose={() => setShowTargetModal(false)}
        />
      )}

      <ElectronicLevelModal
        isOpen={showElectronicLevel && showElectronicLevelModal}
        telemetry={telemetry}
        connectionMode={connectionMode}
        tiltToleranceSec={tiltToleranceSec}
        onClose={() => setShowElectronicLevelModal(false)}
        onToggleLaserPlummet={() => {
          playUiBeep(settings.sound);
          driverRef.current?.toggleLaserPlummet();
        }}
        onCalibrateZero={() => {
          playSuccessBeep(settings.sound);
          driverRef.current?.calibrateTiltZero();
        }}
        onResetCalibration={() => {
          playUiBeep(settings.sound);
          driverRef.current?.resetTiltCalibration();
        }}
        onRefreshTiltStream={() => {
          playUiBeep(settings.sound);
          driverRef.current?.refreshTiltStream();
        }}
        onSetSimTilt={(x, y) => driverRef.current?.setSimTilt(x, y)}
      />

      <AndroidBtModal
        isOpen={androidBtModalOpen}
        connectingAddress={androidBtConnectingAddr}
        errorMessage={androidBtError}
        onSelectDevice={handleSelectAndroidBtDevice}
        onCancelConnect={() => {
          driverRef.current?.cancelPendingAndroidConnect();
          setAndroidBtConnectingAddr(null);
          setConnectionState('disconnected');
        }}
        onClose={() => {
          if (androidBtConnectingAddr) {
            driverRef.current?.cancelPendingAndroidConnect();
            setAndroidBtConnectingAddr(null);
            setConnectionState('disconnected');
          }
          setAndroidBtModalOpen(false);
        }}
      />
    </div>
  );
}
