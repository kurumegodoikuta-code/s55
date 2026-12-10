import {
  CommLogEntry,
  ConnectionMode,
  EdmMode,
  S5Telemetry,
  StationSetup,
  TrackingMode,
} from '../types/survey';
import {
  bytesToHex,
  decodeTrimbleS5Packet,
  S5_TILT_COUNTS_PER_ARCSEC,
  S5_VEL_UNITS_PER_DEG_PER_SEC,
  slipEncode,
  SlipStreamDecoder,
} from '../utils/protocolAnalyzer';
import {
  calcAzimuthAndDist,
  calcPPM,
  degToRad,
  formatAngleShort,
  normalizeRad,
  signedAngleDiffRad,
} from '../utils/surveyMath';

// Minimal Web Bluetooth TypeScript declarations for browser APIs
interface BluetoothDeviceLike {
  name?: string;
  gatt?: {
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<{
          startNotifications: () => Promise<void>;
          addEventListener: (event: string, cb: (e: unknown) => void) => void;
          writeValue: (val: BufferSource) => Promise<void>;
        }>;
      }>;
    }>;
    disconnect: () => void;
  };
}

// Nordic UART Service UUIDs commonly used by Trimble / BLE Serial adapters
const NUS_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX_CHAR_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_CHAR_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

// Decoded from real Trimble S5 5 DR Plus (btsnoop_hci.log)
export const S5_KEEPALIVE_FRAME = new Uint8Array([0xff]);

export function buildS5StopFrame(): Uint8Array {
  return new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0x5b, 0x40]);
}

export function buildS5JogFrame(velHaUnits: number, velVaUnits: number): Uint8Array {
  const buf = new Uint8Array(19);
  const view = new DataView(buf.buffer);
  buf[0] = 0x13;
  view.setUint16(1, 19, true);
  buf[3] = 0x01;
  buf[4] = 0x02;
  buf[5] = 0x73;
  buf[6] = 0x40;
  view.setInt32(7, Math.round(velHaUnits), true);
  view.setInt32(11, Math.round(velVaUnits), true);
  buf[15] = 0x02;
  buf[16] = 0x08;
  buf[17] = 0x00;
  buf[18] = 0x00;
  return buf;
}

export function buildS5DateSyncFrame(date = new Date()): Uint8Array {
  const buf = new Uint8Array(11);
  const view = new DataView(buf.buffer);
  buf[0] = 0x13;
  view.setUint16(1, 11, true);
  buf[3] = 0x01;
  buf[4] = 0x02;
  buf[5] = 0xbf;
  buf[6] = 0x40;
  view.setUint16(7, date.getFullYear(), true);
  buf[9] = date.getMonth() + 1;
  buf[10] = date.getDate();
  return buf;
}

export function buildS5MeasureFrame(modeByte = 0x02): Uint8Array {
  return new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x69, 0x40, modeByte & 0xff]);
}

export function buildS5TurnToFrame(haRad: number, vaRad: number): Uint8Array {
  const twoPi = Math.PI * 2;
  const normHa = ((haRad % twoPi) + twoPi) % twoPi;
  const normVa = ((vaRad % twoPi) + twoPi) % twoPi;
  const haUnits = Math.round((normHa / twoPi) * 4_000_000) % 4_000_000;
  const vaUnits = Math.round((normVa / twoPi) * 4_000_000) % 4_000_000;
  const buf = new Uint8Array(20);
  const view = new DataView(buf.buffer);
  buf[0] = 0x13;
  view.setUint16(1, 20, true);
  buf[3] = 0x01;
  buf[4] = 0x02;
  buf[5] = 0x6e;
  buf[6] = 0x40;
  buf[7] = 0x03;
  view.setUint32(8, haUnits, true);
  view.setUint32(12, vaUnits, true);
  buf[16] = 0x64;
  buf[17] = 0x00;
  buf[18] = 0x00;
  buf[19] = 0x00;
  return buf;
}

export function buildS5TrackingModeFrame(modeA: number, modeB: number): Uint8Array {
  return new Uint8Array([0x13, 0x0b, 0x00, 0x01, 0x02, 0x99, 0x40, modeA & 0xff, 0x01, modeB & 0xff, 0x01]);
}

export function buildS5SearchInitFrame(): Uint8Array {
  return new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0x98, 0x40]);
}

export function buildS5SearchStartFrame(): Uint8Array {
  return new Uint8Array([0x13, 0x0a, 0x00, 0x01, 0x02, 0x6b, 0x40, 0x02, 0x02, 0x01]);
}

export function buildS5EdmConfigFrame(): Uint8Array {
  return new Uint8Array([0x13, 0x0f, 0x00, 0x01, 0x02, 0x78, 0x40, 0x01, 0x00, 0x00, 0x00, 0x7c, 0x15, 0x00, 0x00]);
}

export function buildS5AtmConfigFrame(): Uint8Array {
  return new Uint8Array([
    0x13, 0x18, 0x00, 0x01, 0x02, 0x6d, 0x40,
    0x40, 0x42, 0x0f, 0x00, 0x4b, 0xcd, 0x11, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0b, 0x8b, 0x02, 0x00, 0x00,
  ]);
}

export function buildS5PreSessionFrame(
  op: number,
  endpoint = 0x02,
  from = 0x00,
  to = 0x02
): Uint8Array {
  return new Uint8Array([
    0x0b,
    0x0c,
    0x00,
    from & 0xff,
    to & 0xff,
    op & 0xff,
    endpoint & 0xff,
    0x39,
    0x30,
    0x00,
    0x00,
    0x00,
  ]);
}

export function getS5PreSessionFrames(endpoint = 0x02): Uint8Array[] {
  return [
    buildS5PreSessionFrame(0x09, 0x00, 0x00, 0x00),
    buildS5PreSessionFrame(0x01, endpoint, 0x00, 0x02),
    buildS5PreSessionFrame(0x0b, endpoint, 0x00, 0x02),
  ];
}

const KNOWN_S5_AUTH_CHALLENGES: Record<string, [number, number, number, number]> = {
  '50AFA46B': [0xef, 0x3d, 0x76, 0x09],
  F9CECF37: [0xc1, 0x30, 0x53, 0x27],
  '04AC6A25': [0xe6, 0x39, 0xef, 0xf3],
  '2551D85D': [0x90, 0x7e, 0x58, 0x78],
  E44AE72E: [0x22, 0x16, 0x08, 0xb2],
};

export function computeS5AuthResponse(
  challenge: Uint8Array | number[]
): {response: Uint8Array; matchedKnown: boolean; challengeHex: string} {
  const bytes = Array.from(challenge.slice(0, 4));
  const challengeHex = bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const known = KNOWN_S5_AUTH_CHALLENGES[challengeHex];
  if (known) {
    return {response: new Uint8Array(known), matchedKnown: true, challengeHex};
  }
  return {
    response: new Uint8Array([0xef, 0x3d, 0x76, 0x09]),
    matchedKnown: false,
    challengeHex,
  };
}

export function buildS5AuthResponseFrame(responseBytes: Uint8Array | number[]): Uint8Array {
  const r = Array.from(responseBytes);
  return new Uint8Array([
    0x13,
    0x0b,
    0x00,
    0x01,
    0x02,
    0xa1,
    0x40,
    r[0] ?? 0,
    r[1] ?? 0,
    r[2] ?? 0,
    r[3] ?? 0,
  ]);
}

export function getS5SessionInitFrames(): Uint8Array[] {
  return [
    new Uint8Array([0x13, 0x09, 0x00, 0x01, 0x02, 0xa0, 0x40, 0x64, 0x00]),
    new Uint8Array([0x13, 0x0b, 0x00, 0x01, 0x02, 0xa1, 0x40, 0xef, 0x3d, 0x76, 0x09]),
    buildS5StopFrame(),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0xab, 0x40]),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0xa2, 0x40]),
    buildS5DateSyncFrame(),
    new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0xe4, 0x40, 0x02]),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0xad, 0x40]),
    new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x68, 0x40, 0x05]),
    buildS5TrackingModeFrame(0x01, 0x02),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0xae, 0x40]),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0x9f, 0x40]),
    new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0xbd, 0x40]),
    new Uint8Array([0x13, 0x09, 0x00, 0x01, 0x02, 0x87, 0x40, 0x00, 0x00]),
    buildS5TrackingModeFrame(0x02, 0x02),
    new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x97, 0x40, 0x04]),
    new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x97, 0x40, 0x01]),
    buildS5AtmConfigFrame(),
  ];
}

export function getS5HandshakeFrames(): Uint8Array[] {
  return [...getS5PreSessionFrames(), ...getS5SessionInitFrames()];
}

export interface SimPrismState {
  x: number;
  y: number;
  z: number;
}

export interface AndroidBluetoothDevice {
  name: string;
  address: string;
  deviceType: 'SPP' | 'BLE' | 'DUAL' | 'UNKNOWN';
  bonded: boolean;
  rssi?: number;
}

export interface AndroidBluetoothStatus {
  supported: boolean;
  enabled: boolean;
  hasPermission: boolean;
  devices: AndroidBluetoothDevice[];
}

export interface AndroidS5BridgeApi {
  isAndroidNative: () => boolean;
  getBluetoothStatusJson: () => string;
  requestBluetoothPermissions: () => void;
  openBluetoothSettings: () => void;
  startBluetoothScan: () => void;
  stopBluetoothScan: () => void;
  connectBluetooth: (address: string) => void;
  writeBase64: (base64: string) => void;
  disconnect: () => void;
  saveTextFile: (filename: string, content: string) => void;
  shareTextFile: (filename: string, content: string) => void;
  isFtConnectInstalled?: () => boolean;
  connectFtConnectBluetooth?: (address: string, deviceType: number) => void;
  ftConnectObserve?: (requestId: string, withDistance: boolean) => void;
  ftConnectSearch?: (requestId: string, hRangeDeg: number, vRangeDeg: number) => void;
  ftConnectTurnTo?: (requestId: string, haRad: number, vaRad: number) => void;
  ftConnectTurnBy?: (requestId: string, deltaHaRad: number, deltaVaRad: number) => void;
  ftConnectJoystick?: (direction: number, speed: number) => void;
  ftConnectStop?: () => void;
  ftConnectSetLockMode?: (lockMode: number) => void;
  ftConnectSetTarget?: (
    targetType: number,
    activeTargetId: number,
    useLaser: boolean,
    guideLight: boolean
  ) => void;
  ftConnectSetGuideLight?: (enabled: boolean) => void;
  ftConnectSetStatusLight?: (enabled: boolean) => void;
  setRemoteShutterIntercept?: (enabled: boolean, captureActive: boolean) => void;
}

function getAndroidBridge(): AndroidS5BridgeApi | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as {AndroidS5Bridge?: AndroidS5BridgeApi}).AndroidS5Bridge;
  return b && typeof b.isAndroidNative === 'function' && b.isAndroidNative() ? b : null;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

type TelemetryListener = (telemetry: S5Telemetry, simPrism: SimPrismState) => void;
type LogListener = (entry: CommLogEntry) => void;
type DisconnectListener = (reason: string) => void;

export class TrimbleS5Driver {
  private mode: ConnectionMode = 'simulator';
  private bleDevice: BluetoothDeviceLike | null = null;
  private bleWriteChar: {writeValue: (val: BufferSource) => Promise<void>} | null = null;

  private slipDecoder = new SlipStreamDecoder();
  private asciiBuffer = '';
  private keepaliveTimer: number | null = null;
  private simJogTimer: number | null = null;
  private discreteJogStopTimer: number | null = null;
  private jogWatchdogTimer: number | null = null;
  private streamRxCount = 0;
  private s5ResponseCount = 0;
  private slewLoopToken = 0;
  private slewLoopActive = false;
  private handshakeSeq = 0;
  private connectedBtAddress: string | null = null;
  private pendingAndroidConnectCancel: (() => void) | null = null;
  private slipFrameWaiters = new Set<{
    predicate: (frame: Uint8Array, info: ReturnType<typeof decodeTrimbleS5Packet>) => boolean;
    resolve: (frame: Uint8Array | null) => void;
    timer: number;
  }>();
  private ftConnectWaiters = new Map<
    string,
    {resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void; timer: number}
  >();
  private ftConnectReqSeq = 0;
  private ftConnectDeviceType = 2;

  private telemetryListeners = new Set<TelemetryListener>();
  private logListeners = new Set<LogListener>();
  private disconnectListeners = new Set<DisconnectListener>();
  private simTimer: number | null = null;
  private simManualTilt: {x: number; y: number} | null = null;
  private activeSessionEndpoint = 0x02;
  private activeCmdSrc = 0x01;
  private haCircleOffsetRad = 0;

  private station: StationSetup;
  private simPrism: SimPrismState;
  private prismConstantMm = 2.0;
  private currentHt = 1.6;

  private telemetry: S5Telemetry = {
    haRad: degToRad(34.5),
    vaRad: degToRad(89.1),
    sd: 24.512,
    hd: 24.509,
    vd: 0.385,
    tiltXSec: 1.4,
    tiltYSec: -0.9,
    batteryPct: 86,
    tempC: 21.5,
    pressureHpa: 1013.2,
    ppm: calcPPM(21.5, 1013.2),
    prismLocked: true,
    edmMode: 'STD',
    trackingMode: 'AUTOLOCK',
    face: 1,
    laserPointer: false,
    tracklight: true,
    laserPlummet: false,
    isMeasuring: false,
    isSearching: false,
    isSlewing: false,
  };

  constructor(initialStation: StationSetup) {
    this.station = initialStation;
    this.simPrism = {
      x: initialStation.stationX + 21.5,
      y: initialStation.stationY - 12.8,
      z: initialStation.stationZ + 0.35,
    };
    this.syncSimFromPrism();
  }

  public getTelemetry(): S5Telemetry {
    return {...this.telemetry};
  }

  public getSimPrism(): SimPrismState {
    return {...this.simPrism};
  }

  public getMode(): ConnectionMode {
    return this.mode;
  }

  public updateContext(station: StationSetup, prismConstantMm: number, ht: number) {
    this.station = station;
    this.prismConstantMm = prismConstantMm;
    this.currentHt = ht;
    if (this.mode === 'simulator' && this.telemetry.prismLocked && this.telemetry.trackingMode !== 'MANUAL') {
      this.syncSimFromPrism();
      this.emitTelemetry();
    }
  }

  public shiftHorizontalTo(currentDisplayedF1Ha: number, targetF1HaRad = 0): void {
    const delta = normalizeRad(currentDisplayedF1Ha - targetF1HaRad);
    if (this.mode === 'simulator') {
      const nextF1 = normalizeRad(currentDisplayedF1Ha - delta);
      this.telemetry.haRad =
        this.telemetry.face === 1 ? nextF1 : normalizeRad(nextF1 + Math.PI);
      this.log(
        'SYS',
        targetF1HaRad === 0
          ? '水平角 0セットを実行しました (HA=0°00′00″ · SIM)'
          : `水平角セットを実行しました (HA=${formatAngleShort(nextF1)} · SIM)`
      );
      this.emitTelemetry();
      return;
    }
    this.haCircleOffsetRad = normalizeRad(this.haCircleOffsetRad + delta);
    this.telemetry.haRad = normalizeRad(this.telemetry.haRad - delta);
    this.log(
      'SYS',
      targetF1HaRad === 0
        ? '水平角 0セットを実行しました (HA=0°00′00″)'
        : `水平角セットを実行しました (HA=${formatAngleShort(
            this.telemetry.face === 1
              ? this.telemetry.haRad
              : normalizeRad(this.telemetry.haRad - Math.PI)
          )})`
    );
    this.emitTelemetry();
  }

  public zeroHorizontalAt(currentDisplayedF1Ha: number): void {
    this.shiftHorizontalTo(currentDisplayedF1Ha, 0);
  }

  public subscribeTelemetry(cb: TelemetryListener): () => void {
    this.telemetryListeners.add(cb);
    cb(this.getTelemetry(), this.getSimPrism());
    return () => this.telemetryListeners.delete(cb);
  }

  public subscribeLog(cb: LogListener): () => void {
    this.logListeners.add(cb);
    return () => this.logListeners.delete(cb);
  }

  public subscribeConnectionLost(cb: DisconnectListener): () => void {
    this.disconnectListeners.add(cb);
    return () => this.disconnectListeners.delete(cb);
  }

  private emitTelemetry() {
    const t = this.getTelemetry();
    const p = this.getSimPrism();
    this.telemetryListeners.forEach((cb) => cb(t, p));
  }

  private log(direction: 'TX' | 'RX' | 'SYS', message: string) {
    const entry: CommLogEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      direction,
      message,
      timestamp: new Date().toLocaleTimeString('ja-JP', {hour12: false}),
    };
    this.logListeners.forEach((cb) => cb(entry));
  }

  public static isAndroidNative(): boolean {
    return getAndroidBridge() !== null;
  }

  public static getAndroidBridge(): AndroidS5BridgeApi | null {
    return getAndroidBridge();
  }

  public static isFtConnectAvailable(): boolean {
    const b = getAndroidBridge();
    return Boolean(b && typeof b.isFtConnectInstalled === 'function' && b.isFtConnectInstalled());
  }

  public static isWebBluetoothSupported(): boolean {
    return getAndroidBridge() !== null || (typeof navigator !== 'undefined' && 'bluetooth' in navigator);
  }

  public async connectSimulator(): Promise<void> {
    await this.disconnect();
    this.mode = 'simulator';
    this.haCircleOffsetRad = 0;
    this.simManualTilt = null;
    this.telemetry.s5Verified = true;
    this.telemetry.instrumentModel = 'S5 Simulator';
    this.telemetry.instrumentSerial = 'DEMO';
    this.telemetry.compensatorStatus = 0x02;
    this.telemetry.tiltOutOfRange = false;
    this.telemetry.tiltZeroCalibrated = true;
    this.telemetry.streamRxCount = 0;
    this.telemetry.lastStreamFrameHex = undefined;
    this.telemetry.lastWarning = undefined;
    this.startSimulatorLoop();
    this.log('SYS', 'Trimble S5 シミュレータ接続完了 (SLIP Binary / Autolock Ready)');
    this.emitTelemetry();
  }

  public async connectWebBluetooth(): Promise<void> {
    if (!TrimbleS5Driver.isWebBluetoothSupported()) {
      throw new Error('このブラウザは Web Bluetooth API に対応していません');
    }
    await this.disconnect();
    const bt = (
      navigator as unknown as {
        bluetooth: {
          requestDevice: (opts: unknown) => Promise<BluetoothDeviceLike>;
        };
      }
    ).bluetooth;

    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: [NUS_SERVICE_UUID],
    });
    const server = await device.gatt?.connect();
    if (!server) throw new Error('Bluetooth GATT サーバーに接続できませんでした');

    const service = await server.getPrimaryService(NUS_SERVICE_UUID);
    const txChar = await service.getCharacteristic(NUS_TX_CHAR_UUID);
    const rxChar = await service.getCharacteristic(NUS_RX_CHAR_UUID);

    this.bleDevice = device;
    this.bleWriteChar = rxChar;
    this.mode = 'web_ble';
    this.slipDecoder.reset();
    this.asciiBuffer = '';
    this.streamRxCount = 0;
    this.resetHardwareTiltState();

    await txChar.startNotifications();
    txChar.addEventListener('characteristicvaluechanged', (ev: unknown) => {
      const target = (ev as {target?: {value?: DataView}}).target;
      if (target?.value) {
        const chunk = new Uint8Array(
          target.value.buffer,
          target.value.byteOffset,
          target.value.byteLength
        );
        this.handleIncomingBytes(chunk);
      }
    });

    this.log('SYS', `BLE シリアルブリッジ接続: ${device.name || 'Trimble S5'} -> S5 SLIP初期化開始`);
    this.startKeepaliveLoop();
    await this.runS5Handshake();
  }

  public async connectAndroidBluetooth(address: string): Promise<string> {
    const bridge = getAndroidBridge();
    if (!bridge) throw new Error('Androidネイティブ通信ブリッジが利用できません');
    await this.disconnect();
    this.connectedBtAddress = address.toUpperCase();
    return this.connectViaAndroidBridge('android_bt', () => bridge.connectBluetooth(address));
  }

  public async connectAndroidFtConnect(address: string, deviceType = 2): Promise<string> {
    const bridge = getAndroidBridge();
    if (!bridge || typeof bridge.connectFtConnectBluetooth !== 'function') {
      throw new Error('Android FTConnectブリッジが利用できません');
    }
    if (!TrimbleS5Driver.isFtConnectAvailable()) {
      throw new Error('FTConnectアプリ (jp.co.fukuicompu.ftconnect) がインストールされていません');
    }
    await this.disconnect();
    this.connectedBtAddress = address.toUpperCase();
    this.ftConnectDeviceType = deviceType;
    return this.connectViaAndroidBridge('android_ftconnect', () =>
      bridge.connectFtConnectBluetooth!(address, deviceType)
    );
  }

  public cancelPendingAndroidConnect() {
    if (this.pendingAndroidConnectCancel) {
      this.pendingAndroidConnectCancel();
      this.pendingAndroidConnectCancel = null;
    }
    getAndroidBridge()?.disconnect();
  }

  private setupFtConnectWindowHooks() {
    const win = window as unknown as {
      __onAndroidFtConnectEvent?: (ev: Record<string, unknown>) => void;
      __onAndroidFtConnectResponse?: (
        reqId: string,
        data: Record<string, unknown> | null,
        error: string | null
      ) => void;
    };

    win.__onAndroidFtConnectResponse = (reqId, data, error) => {
      const waiter = this.ftConnectWaiters.get(reqId);
      if (!waiter) return;
      this.ftConnectWaiters.delete(reqId);
      window.clearTimeout(waiter.timer);
      if (error) {
        waiter.reject(new Error(error));
      } else {
        waiter.resolve(data ?? {});
      }
    };

    win.__onAndroidFtConnectEvent = (ev) => {
      if (this.mode !== 'android_ftconnect' || !ev) return;
      const type = String(ev.type || '');
      const isTiltErrMsg = (msg: string) =>
        /tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(msg);
      if (type === 'monitoring' || type === 'observe') {
        const ha = typeof ev.haRad === 'number' ? ev.haRad : undefined;
        const va = typeof ev.vaRad === 'number' ? ev.vaRad : undefined;
        const sd = typeof ev.sd === 'number' ? ev.sd : undefined;
        if (ha !== undefined) this.telemetry.haRad = normalizeRad(ha - this.haCircleOffsetRad);
        if (va !== undefined) {
          this.telemetry.vaRad = normalizeRad(va);
          this.telemetry.face = this.telemetry.vaRad >= Math.PI ? 2 : 1;
        }
        if (sd !== undefined) {
          this.telemetry.sd = sd;
        }
        this.telemetry.hd = Math.abs(this.telemetry.sd * Math.sin(this.telemetry.vaRad));
        this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);
        if (typeof ev.prismLocked === 'boolean') {
          this.telemetry.prismLocked = ev.prismLocked;
        }
        if (typeof ev.batteryPct === 'number') {
          this.telemetry.batteryPct = ev.batteryPct;
        }
        this.streamRxCount += 1;
        this.telemetry.streamRxCount = this.streamRxCount;
        this.telemetry.s5Verified = true;
        const evErr = typeof ev.error === 'string' ? ev.error.trim() : '';
        if (evErr) {
          this.telemetry.lastWarning = evErr;
          if (isTiltErrMsg(evErr)) {
            this.telemetry.tiltOutOfRange = true;
          }
          this.log('SYS', `FTConnectエラー: ${evErr}`);
        } else if (type === 'observe') {
          this.telemetry.tiltOutOfRange = false;
          this.telemetry.lastWarning = undefined;
        } else if (!this.telemetry.tiltOutOfRange) {
          this.telemetry.lastWarning = undefined;
        }
        this.emitTelemetry();
      } else if (type === 'search_state' || type === 'tracking_state') {
        if (typeof ev.prismLocked === 'boolean') {
          this.telemetry.prismLocked = ev.prismLocked;
        }
        const evErr = typeof ev.error === 'string' ? ev.error.trim() : '';
        if (evErr) {
          this.telemetry.lastWarning = evErr;
          if (isTiltErrMsg(evErr)) {
            this.telemetry.tiltOutOfRange = true;
          }
          this.log('SYS', `FTConnectエラー: ${evErr}`);
        }
        this.emitTelemetry();
      } else if (type === 'settings') {
        if (typeof ev.useLaser === 'boolean') this.telemetry.laserPointer = ev.useLaser;
        if (typeof ev.guideLight === 'boolean') this.telemetry.tracklight = ev.guideLight;
        if (typeof ev.targetLockMode === 'number') {
          this.telemetry.trackingMode =
            ev.targetLockMode === 0 ? 'MANUAL' : ev.targetLockMode === 2 ? 'FINELOCK' : 'AUTOLOCK';
        }
        if (typeof ev.targetType === 'number' && ev.targetType === 1) {
          this.telemetry.edmMode = 'DR';
        }
        this.emitTelemetry();
      } else if (type === 'linkdown') {
        const reason = String(ev.reason || 'FTConnect経由のTS通信が切断されました');
        this.log('SYS', reason);
        this.telemetry.isSlewing = false;
        this.telemetry.s5Verified = false;
        this.emitTelemetry();
        this.disconnectListeners.forEach((cb) => cb(reason));
      } else if (type === 'warning' || type === 'ft_error') {
        const msg = String(ev.message || ev.error || '').trim();
        if (msg) {
          this.telemetry.lastWarning = msg;
          if (isTiltErrMsg(msg)) {
            this.telemetry.tiltOutOfRange = true;
          }
          this.log('SYS', msg);
          this.emitTelemetry();
        }
      }
    };
  }

  private callFtConnectRpc(
    invoke: (reqId: string) => void,
    timeoutMs = 15000
  ): Promise<Record<string, unknown>> {
    this.setupFtConnectWindowHooks();
    const reqId = `ft_${++this.ftConnectReqSeq}_${Date.now()}`;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.ftConnectWaiters.delete(reqId);
        reject(new Error('FTConnect応答タイムアウト'));
      }, timeoutMs);
      this.ftConnectWaiters.set(reqId, {resolve, reject, timer});
      try {
        invoke(reqId);
      } catch (e) {
        this.ftConnectWaiters.delete(reqId);
        window.clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  private connectViaAndroidBridge(
    targetMode: 'android_bt' | 'android_ftconnect',
    trigger: () => void
  ): Promise<string> {
    this.setupFtConnectWindowHooks();
    return new Promise((resolve, reject) => {
      const win = window as unknown as {
        __onAndroidS5Bytes?: (b64: string) => void;
        __onAndroidS5Connected?: (mode: string, label: string) => void;
        __onAndroidS5Error?: (msg: string) => void;
        __onAndroidS5Disconnected?: (reason: string) => void;
      };

      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.pendingAndroidConnectCancel = null;
          getAndroidBridge()?.disconnect();
          reject(new Error('接続がタイムアウトしました (相手機器の電源・距離・ペアリング・通信方式を確認してください)'));
        }
      }, 75000);

      this.pendingAndroidConnectCancel = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          getAndroidBridge()?.disconnect();
          reject(new Error('接続をキャンセルしました'));
        }
      };

      win.__onAndroidS5Bytes = (b64: string) => {
        try {
          this.handleIncomingBytes(base64ToUint8(b64));
        } catch {
          // ignore malformed base64
        }
      };

      win.__onAndroidS5Disconnected = (reason: string) => {
        this.log('SYS', reason);
        this.telemetry.isSlewing = false;
        this.cancelActiveSlew();
        this.emitTelemetry();
        this.disconnectListeners.forEach((cb) => cb(reason));
      };

      win.__onAndroidS5Error = (msg: string) => {
        this.log('SYS', `通信エラー: ${msg}`);
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          this.pendingAndroidConnectCancel = null;
          reject(new Error(msg));
        } else {
          this.disconnectListeners.forEach((cb) => cb(msg));
        }
      };

      win.__onAndroidS5Connected = (_m: string, label: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.pendingAndroidConnectCancel = null;
        this.mode = targetMode;
        this.slipDecoder.reset();
        this.asciiBuffer = '';
        this.streamRxCount = 0;
        this.s5ResponseCount = 0;
        this.haCircleOffsetRad = 0;
        this.resetHardwareTiltState();

        if (targetMode === 'android_ftconnect') {
          this.telemetry.s5Verified = true;
          this.telemetry.instrumentModel =
            this.ftConnectDeviceType === 0
              ? 'FOCUS 35 (FTConnect)'
              : this.ftConnectDeviceType === 1
              ? 'FOCUS 50 (FTConnect)'
              : 'Trimble S5/S9 (FTConnect)';
          this.telemetry.instrumentSerial = this.connectedBtAddress ?? undefined;
          this.log('SYS', `${label} IPC接続完了 (FTConnect サービス経由で観測・追尾可能)`);
          this.emitTelemetry();
          resolve(label);
          return;
        }

        this.telemetry.s5Verified = false;
        this.telemetry.instrumentModel = undefined;
        this.telemetry.instrumentSerial = undefined;
        this.log('SYS', `${label} 接続完了 -> S5 SLIP初期化開始`);
        this.startKeepaliveLoop();
        this.runS5Handshake().catch(() => {});
        this.emitTelemetry();
        resolve(label);
      };

      try {
        trigger();
      } catch (e) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          this.pendingAndroidConnectCancel = null;
          reject(e);
        }
      }
    });
  }

  private cancelActiveSlew() {
    this.slewLoopToken += 1;
    this.slewLoopActive = false;
    if (this.discreteJogStopTimer !== null) {
      window.clearTimeout(this.discreteJogStopTimer);
      this.discreteJogStopTimer = null;
    }
    if (this.jogWatchdogTimer !== null) {
      window.clearTimeout(this.jogWatchdogTimer);
      this.jogWatchdogTimer = null;
    }
    if (this.simJogTimer !== null) {
      window.clearInterval(this.simJogTimer);
      this.simJogTimer = null;
    }
  }

  public async disconnect(): Promise<void> {
    this.handshakeSeq += 1;
    this.cancelActiveSlew();
    this.clearSlipFrameWaiters();
    this.ftConnectWaiters.forEach((w) => {
      window.clearTimeout(w.timer);
      w.reject(new Error('切断されました'));
    });
    this.ftConnectWaiters.clear();
    if (this.pendingAndroidConnectCancel) {
      const cancel = this.pendingAndroidConnectCancel;
      this.pendingAndroidConnectCancel = null;
      cancel();
    }
    if (this.simTimer !== null) {
      window.clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.keepaliveTimer !== null) {
      window.clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    const wasSlipHardware =
      this.mode === 'web_ble' ||
      this.mode === 'android_bt';
    if (wasSlipHardware) {
      try {
        await this.sendSlipFrame(buildS5StopFrame(), true);
        await this.sendSlipFrame(
          buildS5PreSessionFrame(0x03, this.activeSessionEndpoint),
          true
        );
        await new Promise((r) => setTimeout(r, 150));
      } catch {
        // ignore teardown send errors
      }
    }
    if (
      this.mode === 'android_bt' ||
      this.mode === 'android_ftconnect'
    ) {
      getAndroidBridge()?.disconnect();
    }
    if (this.bleDevice?.gatt) {
      try {
        this.bleDevice.gatt.disconnect();
      } catch {
        // ignore
      }
      this.bleDevice = null;
      this.bleWriteChar = null;
    }
    this.slipDecoder.reset();
    this.asciiBuffer = '';
    this.streamRxCount = 0;
    this.s5ResponseCount = 0;
    this.activeSessionEndpoint = 0x02;
    this.activeCmdSrc = 0x01;
    this.haCircleOffsetRad = 0;
    this.telemetry.isSlewing = false;
    this.telemetry.s5Verified = false;
    this.connectedBtAddress = null;
    this.log('SYS', 'トータルステーション切断');
  }

  private clearSlipFrameWaiters() {
    this.slipFrameWaiters.forEach((w) => {
      window.clearTimeout(w.timer);
      w.resolve(null);
    });
    this.slipFrameWaiters.clear();
  }

  private waitForSlipFrame(
    predicate: (frame: Uint8Array, info: ReturnType<typeof decodeTrimbleS5Packet>) => boolean,
    timeoutMs: number
  ): Promise<Uint8Array | null> {
    return new Promise((resolve) => {
      const waiter = {
        predicate,
        resolve: (frame: Uint8Array | null) => {
          window.clearTimeout(waiter.timer);
          this.slipFrameWaiters.delete(waiter);
          resolve(frame);
        },
        timer: 0,
      };
      waiter.timer = window.setTimeout(() => {
        this.slipFrameWaiters.delete(waiter);
        resolve(null);
      }, timeoutMs);
      this.slipFrameWaiters.add(waiter);
    });
  }

  private startKeepaliveLoop() {
    if (this.keepaliveTimer !== null) window.clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = window.setInterval(() => {
      if (this.mode === 'web_ble' || this.mode === 'android_bt') {
        this.sendSlipFrame(S5_KEEPALIVE_FRAME, true).catch(() => {});
      }
    }, 2500);
  }

  private resetHardwareTiltState() {
    this.telemetry.tiltXSec = 0;
    this.telemetry.tiltYSec = 0;
    this.telemetry.compensatorStatus = 0x00;
    this.telemetry.tiltXRaw = undefined;
    this.telemetry.tiltYRaw = undefined;
    this.telemetry.tiltZeroCalibrated = false;
    this.telemetry.tiltOutOfRange = false;
    this.telemetry.streamRxCount = 0;
    this.telemetry.lastStreamFrameHex = undefined;
    this.telemetry.lastWarning = undefined;
  }

  public async runS5Handshake(): Promise<void> {
    if (this.mode === 'simulator' || this.mode === 'android_ftconnect') return;
    const mySeq = ++this.handshakeSeq;
    this.activeSessionEndpoint = 0x02;
    this.activeCmdSrc = 0x01;
    const initFrames = getS5SessionInitFrames();

    // 1. Pre-session discovery (0x0B op=0x09 -> expect 0x2B 3E serial response)
    let got2B = false;
    let cuOccupied = false;
    const probeFrame = buildS5PreSessionFrame(0x09, 0x00, 0x00, 0x00);
    const waitDiscovery = this.waitForSlipFrame((f) => f.length >= 12 && f[0] === 0x2b, 900);
    await this.sendSlipFrame(probeFrame);
    if (await waitDiscovery) {
      got2B = true;
    } else {
      await this.sendSlipFrame(S5_KEEPALIVE_FRAME, true);
      await new Promise((r) => setTimeout(r, 250));
      if (mySeq !== this.handshakeSeq) return;
      const retryWait = this.waitForSlipFrame((f) => f.length >= 12 && f[0] === 0x2b, 900);
      await this.sendSlipFrame(probeFrame);
      if (await retryWait) got2B = true;
    }

    if (mySeq !== this.handshakeSeq) return;

    // 2. Open Session Endpoint (0B op=0x01 ep=0x02 -> handle 2B status=0x03 BUSY when CU attached)
    const waitOpen = this.waitForSlipFrame(
      (f) => f.length >= 8 && f[0] === 0x2b && (f[5] === 0x02 || f[5] === 0x0a),
      900
    );
    await this.sendSlipFrame(buildS5PreSessionFrame(0x01, 0x02));
    const openReply = await waitOpen;
    if (openReply) {
      got2B = true;
      const openStatus = openReply[6];
      if (openStatus === 0x03) {
        cuOccupied = true;
        this.log(
          'SYS',
          'S5 セッション窓口 0x02 が占有中 (status=03: CU接続中または前回セッション残存) -> 非破壊で代替EP探索'
        );
        let acquired = false;
        for (const ep of [0x03, 0x04, 0x05, 0x06, 0x07, 0x01]) {
          if (mySeq !== this.handshakeSeq) return;
          const waitAlt = this.waitForSlipFrame(
            (f) => f.length >= 8 && f[0] === 0x2b && f[5] === 0x02,
            400
          );
          await this.sendSlipFrame(buildS5PreSessionFrame(0x01, ep));
          const altReply = await waitAlt;
          if (altReply && (altReply[6] === 0x01 || altReply[6] === 0x02)) {
            this.activeSessionEndpoint = altReply[7] || ep;
            acquired = true;
            this.log(
              'SYS',
              `代替セッション窓口 EP=0x${this.activeSessionEndpoint
                .toString(16)
                .padStart(2, '0')
                .toUpperCase()} を確保しました`
            );
            break;
          }
        }
        if (!acquired) {
          this.telemetry.lastWarning =
            'コントローラー(CU)等とチャネル競合中 (2B status=03) — CUを切断せず共有プローブを試行します';
          this.log(
            'SYS',
            '全EPで0x03応答(CU占有中)のため、CUセッションを維持したまま共有プローブを継続します'
          );
        }
      } else if (openStatus === 0x01 || openStatus === 0x02) {
        this.activeSessionEndpoint = openReply[7] || 0x02;
      }
    }

    if (mySeq !== this.handshakeSeq) return;

    // 3. Link confirm (0B op=0x0B ep)
    const waitLink = this.waitForSlipFrame((f) => f.length >= 8 && f[0] === 0x2b, 650);
    await this.sendSlipFrame(buildS5PreSessionFrame(0x0b, this.activeSessionEndpoint));
    if (await waitLink) got2B = true;

    if (mySeq !== this.handshakeSeq) return;
    if (!got2B && this.streamRxCount === 0) {
      await this.waitForSlipFrame((f) => f.length >= 69 && f[5] === 0x64, 650);
    }

    if (mySeq !== this.handshakeSeq) return;
    if (!got2B && this.streamRxCount === 0) {
      const isSecondarySilentMac = this.connectedBtAddress?.startsWith('00:01:95') ?? false;
      this.telemetry.lastWarning = isSecondarySilentMac
        ? '副ポート(00:01:95)は無応答です。00:12:F3 (シリアル番号表記) 側へ接続してください'
        : 'S5からPre-Session応答(0x2B)がありません';
      this.log(
        'SYS',
        isSecondarySilentMac
          ? `警告: ${this.connectedBtAddress} はS5からの応答(RX)が返らないポートです。BT機器選択で「00:12:F3:... (S/N表記)」のConnectBlue SPP側へ接続してください。`
          : '警告: S5本体からPre-Session応答(0x2B)がありません。Bluetooth機器(00:12:F3側)または無線アダプタの電源・ペアリングを確認してください。'
      );
      this.emitTelemetry();
    }

    // FieldPocket waits ~1,050ms after 2B 0C before sending 0xA0 to prevent 0x62 BUSY rejection
    if (got2B) {
      await new Promise((r) => setTimeout(r, 1100));
    }

    // 4. ACK-paced Session Setup (0xA0 Challenge -> 0xA1 Response -> Stream 0x68 / Config)
    let authChallenge: Uint8Array | null = null;
    let authAccepted = false;
    let authRejectedStatus: number | null = null;
    let rejected58Count = 0;

    for (let i = 0; i < initFrames.length; i++) {
      if (mySeq !== this.handshakeSeq) return;
      let frame = initFrames[i];
      const cmdByte = frame[5];

      if (cmdByte === 0xa1 && authChallenge) {
        const computed = computeS5AuthResponse(authChallenge);
        frame = buildS5AuthResponseFrame(computed.response);
        this.log(
          'SYS',
          computed.matchedKnown
            ? `0xA0 チャレンジ ${computed.challengeHex} に対する既知応答を送信`
            : `0xA0 チャレンジ ${computed.challengeHex} を受信 (動的キー演算が未組込のため既定応答を送信)`
        );
      }

      const waitAck = this.waitForSlipFrame(
        (f) => f.length >= 7 && f[5] === cmdByte && f[6] === 0x80,
        cmdByte === 0xa0 || cmdByte === 0xa1 || cmdByte === 0xad ? 950 : 650
      );
      await this.sendSlipFrame(frame);
      let ack = await waitAck;

      // When CU occupies 0x01->0x02, probe alternate source client IDs if 0xA0 got no reply
      if (!ack && cmdByte === 0xa0 && (cuOccupied || this.activeSessionEndpoint !== 0x02)) {
        const candidates = [this.activeSessionEndpoint, 0x03, 0x04, 0x05].filter(
          (v, idx, arr) => v !== 0x01 && arr.indexOf(v) === idx
        );
        for (const srcId of candidates) {
          if (mySeq !== this.handshakeSeq) return;
          this.activeCmdSrc = srcId;
          const waitAltAck = this.waitForSlipFrame(
            (f) => f.length >= 7 && f[5] === 0xa0 && f[6] === 0x80,
            600
          );
          await this.sendSlipFrame(frame);
          ack = await waitAltAck;
          if (ack) {
            this.log('SYS', `コマンド送信元ID src=0x0${srcId} で応答を確認しました`);
            break;
          }
        }
        if (!ack) this.activeCmdSrc = 0x01;
      }

      if (cmdByte === 0xa0) {
        if (ack && ack.length >= 8 && ack[7] === 0x62) {
          this.log('SYS', '0xA0 BUSY(0x62) -> クールダウン後に再送します');
          await new Promise((r) => setTimeout(r, 1100));
          if (mySeq !== this.handshakeSeq) return;
          const waitRetryA0 = this.waitForSlipFrame(
            (f) => f.length >= 7 && f[5] === 0xa0 && f[6] === 0x80,
            950
          );
          await this.sendSlipFrame(frame);
          ack = await waitRetryA0;
        }
        if (ack && ack.length >= 12 && ack[7] === 0x00) {
          authChallenge = ack.slice(8, 12);
        }
        // FieldPocket cadence: ~1,005ms between 0xA0 and 0xA1
        await new Promise((r) => setTimeout(r, 1010));
      } else if (cmdByte === 0xa1) {
        if (ack && ack.length >= 8) {
          if (ack[7] === 0x00) {
            authAccepted = true;
            this.log('SYS', '0xA1 認証成功 (0x00)');
          } else {
            authRejectedStatus = ack[7];
            this.log(
              'SYS',
              `0xA1 認証拒否 (status=0x${ack[7].toString(16).padStart(2, '0').toUpperCase()}) -> 0x64ストリーム・測距はS5側でロックされます`
            );
          }
        }
      } else if (ack && ack.length >= 8 && ack[7] === 0x58) {
        rejected58Count += 1;
      }
    }

    if (mySeq === this.handshakeSeq) {
      if (this.streamRxCount > 0 || (authAccepted && rejected58Count === 0)) {
        this.telemetry.s5Verified = true;
        this.telemetry.lastWarning = undefined;
        this.log(
          'SYS',
          `S5 セッション確立 (${this.telemetry.instrumentModel || 'Trimble S5'} / S/N ${
            this.telemetry.instrumentSerial || '-'
          })`
        );
      } else if (authRejectedStatus !== null || rejected58Count > 0) {
        this.telemetry.s5Verified = false;
        this.telemetry.lastWarning =
          'S5 認証失敗 (0xA1拒否/0x58): 気泡管(0x64)と測距(0x69)がS5にロックされています';
        this.log(
          'SYS',
          '警告: S5が0xA1認証を拒否(0x63/0x58)したため、0x64角度ストリーム（気泡管）およびEDM測距が有効化されていません'
        );
      } else {
        this.telemetry.s5Verified = false;
        this.log('SYS', 'S5 初期化完了 (実機からの認証済みSLIP応答待機中)');
      }
      this.emitTelemetry();
    }
  }

  public async refreshTiltStream(): Promise<void> {
    if (this.mode === 'simulator' || this.mode === 'android_ftconnect') return;
    const frames = [
      new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x97, 0x40, 0x01]),
      new Uint8Array([0x13, 0x08, 0x00, 0x01, 0x02, 0x68, 0x40, 0x05]),
      new Uint8Array([0x13, 0x07, 0x00, 0x01, 0x02, 0x9f, 0x40]),
    ];
    for (const f of frames) {
      const cmdByte = f[5];
      const waitAck = this.waitForSlipFrame(
        (rx) => rx.length >= 7 && rx[5] === cmdByte && rx[6] === 0x80,
        500
      );
      await this.sendSlipFrame(f);
      const ack = await waitAck;
      if (ack && ack.length >= 8 && ack[7] === 0x58) {
        this.telemetry.lastWarning =
          '0x68角度/チルトストリーム開始が0x58(未認証)で拒否されました';
        this.log(
          'SYS',
          `警告: 0x${cmdByte.toString(16).padStart(2, '0').toUpperCase()} 要求がS5から0x58(未認証)で拒否されたため気泡管(0x64)を受信できません`
        );
        this.emitTelemetry();
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private async writeWireBytes(payload: Uint8Array): Promise<void> {
    if (this.mode === 'web_ble' && this.bleWriteChar) {
      // BLE GATT MTU safety chunking (20B)
      for (let i = 0; i < payload.length; i += 20) {
        await this.bleWriteChar.writeValue(payload.slice(i, i + 20));
      }
    } else if (this.mode === 'android_bt') {
      getAndroidBridge()?.writeBase64(uint8ToBase64(payload));
    }
  }

  public async sendSlipFrame(frame: Uint8Array, quiet = false): Promise<void> {
    let txFrame = frame;
    if (
      this.activeCmdSrc !== 0x01 &&
      frame.length >= 7 &&
      (frame[0] === 0x13 || frame[0] === 0x12 || frame[0] === 0x02) &&
      frame[4] === 0x02 &&
      frame[6] === 0x40
    ) {
      txFrame = new Uint8Array(frame);
      txFrame[3] = this.activeCmdSrc;
    }
    const encoded = slipEncode(txFrame);
    if (!quiet) {
      const decoded = decodeTrimbleS5Packet(txFrame);
      this.log(
        'TX',
        decoded ? `${decoded.title} | ${bytesToHex(txFrame)}` : bytesToHex(txFrame)
      );
    }
    await this.writeWireBytes(encoded);
  }

  private async sendRawCommand(cmd: string): Promise<void> {
    if (this.mode === 'simulator') {
      this.log('TX', cmd);
      return;
    }
    if (this.telemetry.s5Verified || this.s5ResponseCount > 0 || this.streamRxCount > 0) {
      this.log('SYS', `S5バイナリ接続中 (${cmd} はASCIIコマンドのため送信省略)`);
      return;
    }
    this.log('TX', cmd);
    const payload = new TextEncoder().encode(cmd + '\r\n');
    await this.writeWireBytes(payload);
  }

  private handleIncomingBytes(chunk: Uint8Array) {
    // Decode SLIP frames
    const frames = this.slipDecoder.push(chunk);
    for (const frame of frames) {
      this.handleIncomingSlipFrame(frame);
    }

    // Fallback: also detect plain ASCII GeoCOM/NMEA lines if adapter uses ASCII
    const hasSlipOrBinary = chunk.some((b) => b === 0xc0 || b === 0xdb || b < 0x09);
    if (!hasSlipOrBinary && frames.length === 0) {
      this.asciiBuffer += new TextDecoder().decode(chunk, {stream: true});
      const lines = this.asciiBuffer.split(/\r?\n/);
      this.asciiBuffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) this.handleIncomingAsciiFrame(line.trim());
      }
    }
  }

  private handleIncomingSlipFrame(frame: Uint8Array) {
    const info = decodeTrimbleS5Packet(frame);

    if (this.slipFrameWaiters.size > 0) {
      Array.from(this.slipFrameWaiters).forEach((w) => {
        if (w.predicate(frame, info)) {
          w.resolve(frame);
        }
      });
    }

    if (!info) {
      this.s5ResponseCount += 1;
      this.log('RX', bytesToHex(frame));
      return;
    }

    if (info.kind === 'KEEPALIVE') return;

    this.s5ResponseCount += 1;

    if (info.kind === 'PRE_SESSION') {
      if (info.instrumentSerial) {
        this.telemetry.instrumentSerial = info.instrumentSerial;
      }
      if (frame.length >= 20 || (frame.length >= 8 && (frame[6] === 0x01 || frame[6] === 0x02))) {
        this.telemetry.lastWarning = undefined;
      }
      this.log('RX', `${info.title} | ${bytesToHex(frame)}`);
      this.emitTelemetry();
      return;
    }

    if (info.kind === 'CMD_RESP') {
      if (info.instrumentModel) this.telemetry.instrumentModel = info.instrumentModel;
      if (info.instrumentSerial) this.telemetry.instrumentSerial = info.instrumentSerial;
      const st = info.cmdStatus ?? 0;
      if (st === 0x00) {
        if (info.cmdHex !== 'A0') {
          this.telemetry.s5Verified = true;
          this.telemetry.lastWarning = undefined;
        }
      } else if (st === 0x63) {
        this.telemetry.s5Verified = false;
        this.telemetry.lastWarning =
          'S5 認証チャレンジ不一致 (0xA1=0x63): 動的チャレンジ応答キーの解析が必要です';
      } else if (st === 0x58) {
        this.telemetry.s5Verified = false;
        this.telemetry.lastWarning = `S5 未認証拒否 (0x${info.cmdHex}=0x58): 0xA1認証失敗のため気泡管・測距が実行不可`;
      } else if (st === 0x62) {
        this.telemetry.lastWarning = `S5 セッションBUSY (0x${info.cmdHex}=0x62)`;
      }
      this.log('RX', `${info.title} | ${bytesToHex(frame)}`);
      this.emitTelemetry();
      return;
    }

    if (info.kind === 'EVENT') {
      if (info.cmdHex === 'FE') {
        this.telemetry.lastWarning = 'S5 0xFE Abort (非対応電文受信)';
      } else if (info.tiltOutOfRange) {
        this.telemetry.tiltOutOfRange = true;
        this.telemetry.lastWarning = info.title;
      }
      if (info.batteryPct !== undefined) {
        this.telemetry.batteryPct = info.batteryPct;
      }
      if (info.tempC !== undefined) {
        this.telemetry.tempC = info.tempC;
        this.telemetry.ppm = calcPPM(this.telemetry.tempC, this.telemetry.pressureHpa);
      }
      this.log('RX', `${info.title} | ${bytesToHex(frame)}`);
      this.emitTelemetry();
      return;
    }

    if (info.kind === 'STREAM_64') {
      this.streamRxCount += 1;
      this.telemetry.s5Verified = true;
      this.telemetry.streamRxCount = this.streamRxCount;
      this.telemetry.lastStreamFrameHex = bytesToHex(frame);
      const wasSlewing = this.telemetry.isSlewing;
      const wasTiltErr = this.telemetry.tiltOutOfRange;
      if (info.haRad !== undefined) this.telemetry.haRad = normalizeRad(info.haRad - this.haCircleOffsetRad);
      if (info.vaRad !== undefined) {
        this.telemetry.vaRad = normalizeRad(info.vaRad);
        this.telemetry.face = this.telemetry.vaRad >= Math.PI ? 2 : 1;
      }
      if (info.batteryPct !== undefined) {
        this.telemetry.batteryPct = info.batteryPct;
      }
      if (info.sdM !== undefined) this.telemetry.sd = info.sdM;
      if (info.measShotId !== undefined) this.telemetry.measShotId = info.measShotId;
      if (info.measCompleted !== undefined) this.telemetry.measCompleted = info.measCompleted;
      if (info.isMoving !== undefined) {
        this.telemetry.isSlewing = info.isMoving || this.slewLoopActive;
      }
      if (info.trackingA !== undefined && this.telemetry.trackingMode !== 'MANUAL' && info.motorStatus === 0x02) {
        this.telemetry.prismLocked = info.trackingA === 0x02;
      }
      if (info.compensatorStatus !== undefined) {
        this.telemetry.compensatorStatus = info.compensatorStatus;
        this.telemetry.tiltOutOfRange = info.tiltOutOfRange;
        if (info.compensatorOk) {
          this.telemetry.lastWarning = undefined;
        } else if (info.tiltOutOfRange) {
          this.telemetry.lastWarning = 'チルト補償範囲外（要整準）';
        }
      }
      if (info.tiltXRaw !== undefined && info.tiltYRaw !== undefined) {
        this.telemetry.tiltXRaw = info.tiltXRaw;
        this.telemetry.tiltYRaw = info.tiltYRaw;
        const {xSec, ySec, calibrated} = this.convertRawTiltToArcSec(
          info.tiltXRaw,
          info.tiltYRaw
        );
        this.telemetry.tiltXSec = xSec;
        this.telemetry.tiltYSec = ySec;
        this.telemetry.tiltZeroCalibrated = calibrated;
      }
      if (info.tempC !== undefined) this.telemetry.tempC = info.tempC;
      if (info.pressureHpa !== undefined) this.telemetry.pressureHpa = info.pressureHpa;
      if (info.tempC !== undefined || info.pressureHpa !== undefined) {
        this.telemetry.ppm = calcPPM(this.telemetry.tempC, this.telemetry.pressureHpa);
      }
      this.telemetry.hd = Math.abs(this.telemetry.sd * Math.sin(this.telemetry.vaRad));
      this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);

      if (
        wasSlewing !== this.telemetry.isSlewing ||
        wasTiltErr !== this.telemetry.tiltOutOfRange ||
        this.streamRxCount % 25 === 1
      ) {
        this.log('RX', info.title);
      }
      this.emitTelemetry();
      return;
    }

    this.log('RX', `${info.title} | ${bytesToHex(frame)}`);
  }

  private getTiltCalStorageKey(): string {
    const serial = (this.telemetry.instrumentSerial || 'default').trim() || 'default';
    return `s5_tilt_zero_cal_${serial}`;
  }

  private loadSavedTiltZero(): {rawX: number; rawY: number; countsPerArcsec: number} | null {
    try {
      const raw = localStorage.getItem(this.getTiltCalStorageKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        typeof parsed?.rawX === 'number' &&
        typeof parsed?.rawY === 'number' &&
        Number.isFinite(parsed.rawX) &&
        Number.isFinite(parsed.rawY)
      ) {
        const counts =
          typeof parsed.countsPerArcsec === 'number' &&
          parsed.countsPerArcsec > 100 &&
          Math.abs(parsed.countsPerArcsec - 1000) > 1
            ? parsed.countsPerArcsec
            : S5_TILT_COUNTS_PER_ARCSEC;
        return {rawX: parsed.rawX, rawY: parsed.rawY, countsPerArcsec: counts};
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  private convertRawTiltToArcSec(
    rawX: number,
    rawY: number
  ): {xSec: number; ySec: number; calibrated: boolean} {
    const saved = this.loadSavedTiltZero();
    if (saved) {
      return {
        xSec: Number(((rawX - saved.rawX) / saved.countsPerArcsec).toFixed(1)),
        ySec: Number(((rawY - saved.rawY) / saved.countsPerArcsec).toFixed(1)),
        calibrated: true,
      };
    }

    return {
      xSec: Number((rawX / S5_TILT_COUNTS_PER_ARCSEC).toFixed(1)),
      ySec: Number((rawY / S5_TILT_COUNTS_PER_ARCSEC).toFixed(1)),
      calibrated: false,
    };
  }

  public calibrateTiltZero(): boolean {
    if (this.mode === 'simulator') {
      this.simManualTilt = {x: 0, y: 0};
      this.telemetry.tiltXSec = 0.0;
      this.telemetry.tiltYSec = 0.0;
      this.telemetry.compensatorStatus = 0x02;
      this.telemetry.tiltOutOfRange = false;
      this.telemetry.tiltZeroCalibrated = true;
      this.telemetry.lastWarning = undefined;
      this.log('SYS', '電子気泡管 ゼロ基準を較正しました (SIM)');
      this.emitTelemetry();
      return true;
    }

    if (this.telemetry.tiltXRaw === undefined || this.telemetry.tiltYRaw === undefined) {
      return false;
    }
    try {
      localStorage.setItem(
        this.getTiltCalStorageKey(),
        JSON.stringify({
          rawX: this.telemetry.tiltXRaw,
          rawY: this.telemetry.tiltYRaw,
          countsPerArcsec: S5_TILT_COUNTS_PER_ARCSEC,
        })
      );
      this.telemetry.tiltXSec = 0.0;
      this.telemetry.tiltYSec = 0.0;
      this.telemetry.tiltZeroCalibrated = true;
      this.log(
        'SYS',
        `電子気泡管 ゼロ基準を保存しました (Raw X=${this.telemetry.tiltXRaw}, Y=${this.telemetry.tiltYRaw})`
      );
      this.emitTelemetry();
      return true;
    } catch {
      return false;
    }
  }

  public resetTiltCalibration(): void {
    try {
      localStorage.removeItem(this.getTiltCalStorageKey());
    } catch {
      // ignore
    }
    this.telemetry.tiltZeroCalibrated = false;
    if (this.mode === 'simulator') {
      this.simManualTilt = null;
    } else if (this.telemetry.tiltXRaw !== undefined && this.telemetry.tiltYRaw !== undefined) {
      const {xSec, ySec, calibrated} = this.convertRawTiltToArcSec(
        this.telemetry.tiltXRaw,
        this.telemetry.tiltYRaw
      );
      this.telemetry.tiltXSec = xSec;
      this.telemetry.tiltYSec = ySec;
      this.telemetry.tiltZeroCalibrated = calibrated;
    }
    this.emitTelemetry();
  }

  public setSimTilt(tiltXSec: number, tiltYSec: number | null): void {
    if (this.mode !== 'simulator') return;
    if (tiltYSec === null) {
      this.simManualTilt = null;
      this.telemetry.tiltOutOfRange = false;
      this.telemetry.compensatorStatus = 0x02;
      this.telemetry.lastWarning = undefined;
    } else {
      const clampedX = Math.max(-540, Math.min(540, tiltXSec));
      const clampedY = Math.max(-540, Math.min(540, tiltYSec));
      this.simManualTilt = {x: clampedX, y: clampedY};
      this.telemetry.tiltXSec = Number(clampedX.toFixed(1));
      this.telemetry.tiltYSec = Number(clampedY.toFixed(1));
      const out = Math.hypot(clampedX, clampedY) > 360;
      this.telemetry.tiltOutOfRange = out;
      this.telemetry.compensatorStatus = out ? 0x01 : 0x02;
      this.telemetry.lastWarning = out ? 'チルト補償範囲外（要整準）' : undefined;
    }
    this.emitTelemetry();
  }

  public clearTiltAlert(): void {
    this.telemetry.tiltOutOfRange = false;
    if (
      this.telemetry.lastWarning &&
      /tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(this.telemetry.lastWarning)
    ) {
      this.telemetry.lastWarning = undefined;
    }
    this.emitTelemetry();
  }

  private handleIncomingAsciiFrame(frame: string) {
    this.log('RX', frame);
    if (frame.startsWith('%R1P')) {
      const dataPart = frame.split(':')[1];
      if (dataPart) {
        const vals = dataPart.split(',').map(Number);
        if (vals.length >= 3 && !vals.some(Number.isNaN)) {
          this.telemetry.haRad = normalizeRad(vals[0] - this.haCircleOffsetRad);
          this.telemetry.vaRad = normalizeRad(vals[1]);
          this.telemetry.sd = vals[2];
          this.telemetry.hd = Math.abs(vals[2] * Math.sin(vals[1]));
          this.telemetry.vd = vals[2] * Math.cos(vals[1]);
          this.emitTelemetry();
        }
      }
    } else if (frame.includes('HA=') && frame.includes('VA=')) {
      const haMatch = frame.match(/HA=([0-9.-]+)/);
      const vaMatch = frame.match(/VA=([0-9.-]+)/);
      const sdMatch = frame.match(/SD=([0-9.-]+)/);
      if (haMatch && vaMatch) {
        this.telemetry.haRad = normalizeRad(degToRad(parseFloat(haMatch[1])) - this.haCircleOffsetRad);
        this.telemetry.vaRad = normalizeRad(degToRad(parseFloat(vaMatch[1])));
        if (sdMatch) {
          const sd = parseFloat(sdMatch[1]);
          this.telemetry.sd = sd;
          this.telemetry.hd = Math.abs(sd * Math.sin(this.telemetry.vaRad));
          this.telemetry.vd = sd * Math.cos(this.telemetry.vaRad);
        }
        this.emitTelemetry();
      }
    }
  }

  private startSimulatorLoop() {
    if (this.simTimer !== null) window.clearInterval(this.simTimer);
    this.simTimer = window.setInterval(() => {
      if (this.simManualTilt) {
        const jitterX = Math.sin(Date.now() / 1900) * 0.15;
        const jitterY = Math.cos(Date.now() / 2300) * 0.15;
        const x = Number((this.simManualTilt.x + jitterX).toFixed(1));
        const y = Number((this.simManualTilt.y + jitterY).toFixed(1));
        this.telemetry.tiltXSec = x;
        this.telemetry.tiltYSec = y;
        const out = Math.hypot(x, y) > 360;
        this.telemetry.tiltOutOfRange = out;
        this.telemetry.compensatorStatus = out ? 0x01 : 0x02;
        this.telemetry.lastWarning = out ? 'チルト補償範囲外（要整準）' : undefined;
      } else {
        this.telemetry.tiltXSec = Number((1.2 + Math.sin(Date.now() / 2400) * 0.4).toFixed(1));
        this.telemetry.tiltYSec = Number((-0.8 + Math.cos(Date.now() / 3100) * 0.4).toFixed(1));
        this.telemetry.tiltOutOfRange = false;
        this.telemetry.compensatorStatus = 0x02;
      }

      if (
        this.telemetry.isSlewing &&
        this.telemetry.targetAngleHaRad !== undefined &&
        this.telemetry.targetAngleVaRad !== undefined
      ) {
        const dHa = signedAngleDiffRad(this.telemetry.targetAngleHaRad, this.telemetry.haRad);
        const dVa = signedAngleDiffRad(this.telemetry.targetAngleVaRad, this.telemetry.vaRad);
        const step = degToRad(12);
        if (Math.abs(dHa) <= step && Math.abs(dVa) <= step) {
          this.telemetry.haRad = normalizeRad(this.telemetry.targetAngleHaRad);
          this.telemetry.vaRad = normalizeRad(this.telemetry.targetAngleVaRad);
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.checkSimulatedPrismLock();
          this.log('RX', `SLEW_DONE HA=${formatAngleShort(this.telemetry.haRad)}`);
        } else {
          this.telemetry.haRad = normalizeRad(
            this.telemetry.haRad + Math.sign(dHa) * Math.min(Math.abs(dHa), step)
          );
          this.telemetry.vaRad = normalizeRad(
            this.telemetry.vaRad + Math.sign(dVa) * Math.min(Math.abs(dVa), step)
          );
        }
      } else if (
        this.telemetry.edmMode === 'TRK' &&
        this.telemetry.prismLocked &&
        this.telemetry.trackingMode !== 'MANUAL'
      ) {
        this.syncSimFromPrism();
      }

      this.emitTelemetry();
    }, 180);
  }

  private syncSimFromPrism() {
    const {azimuthRad, hd, vd} = calcAzimuthAndDist(
      this.station.stationX,
      this.station.stationY,
      this.station.stationZ,
      this.simPrism.x,
      this.simPrism.y,
      this.simPrism.z
    );
    const rawVd = this.simPrism.z + this.currentHt - (this.station.stationZ + this.station.hi);
    const f1Ha = normalizeRad(azimuthRad - this.station.backsightZeroOffsetRad);
    const f1Va = normalizeRad(Math.atan2(hd, rawVd));
    const sd = Math.hypot(hd, rawVd);

    if (this.telemetry.face === 1) {
      this.telemetry.haRad = f1Ha;
      this.telemetry.vaRad = f1Va;
    } else {
      this.telemetry.haRad = normalizeRad(f1Ha + Math.PI);
      this.telemetry.vaRad = normalizeRad(Math.PI * 2 - f1Va);
    }
    this.telemetry.sd = sd;
    this.telemetry.hd = hd;
    this.telemetry.vd = vd + this.currentHt - this.station.hi;
  }

  private checkSimulatedPrismLock() {
    if (this.telemetry.trackingMode === 'MANUAL') {
      this.telemetry.prismLocked = false;
      return;
    }
    const {azimuthRad, hd} = calcAzimuthAndDist(
      this.station.stationX,
      this.station.stationY,
      this.station.stationZ,
      this.simPrism.x,
      this.simPrism.y,
      this.simPrism.z
    );
    const rawVd = this.simPrism.z + this.currentHt - (this.station.stationZ + this.station.hi);
    const prismHa = normalizeRad(azimuthRad - this.station.backsightZeroOffsetRad);
    const prismVa = normalizeRad(Math.atan2(hd, rawVd));

    const f1Ha =
      this.telemetry.face === 1 ? this.telemetry.haRad : normalizeRad(this.telemetry.haRad - Math.PI);
    const f1Va =
      this.telemetry.face === 1 ? this.telemetry.vaRad : normalizeRad(Math.PI * 2 - this.telemetry.vaRad);

    const dHa = Math.abs(signedAngleDiffRad(prismHa, f1Ha));
    const dVa = Math.abs(signedAngleDiffRad(prismVa, f1Va));

    if (dHa < degToRad(6) && dVa < degToRad(6)) {
      this.telemetry.prismLocked = true;
      this.syncSimFromPrism();
    } else {
      this.telemetry.prismLocked = false;
    }
  }

  public moveSimPrism(x: number, y: number, z?: number) {
    this.simPrism = {
      x,
      y,
      z: z !== undefined ? z : this.simPrism.z,
    };
    if (this.mode === 'simulator' && this.telemetry.trackingMode !== 'MANUAL') {
      this.telemetry.prismLocked = true;
      this.syncSimFromPrism();
      this.emitTelemetry();
    }
  }

  public async setEdmMode(mode: EdmMode): Promise<void> {
    this.telemetry.edmMode = mode;
    if (mode === 'DR') {
      this.telemetry.trackingMode = 'MANUAL';
      this.telemetry.prismLocked = false;
    }
    if (this.mode === 'simulator') {
      this.log('TX', `EDMモード切替 -> ${mode}`);
      this.emitTelemetry();
      return;
    }
    if (this.mode === 'android_ftconnect') {
      const targetType = mode === 'DR' ? 1 : 0;
      const lockMode = mode === 'DR' || this.telemetry.trackingMode === 'MANUAL' ? 0 : 1;
      getAndroidBridge()?.ftConnectSetTarget?.(
        targetType,
        0,
        this.telemetry.laserPointer,
        this.telemetry.tracklight
      );
      getAndroidBridge()?.ftConnectSetLockMode?.(lockMode);
      this.log('TX', `FTConnect EDM/ターゲット設定 -> ${mode}`);
      this.emitTelemetry();
      return;
    }
    const modeFrame =
      mode === 'DR'
        ? buildS5TrackingModeFrame(0x01, 0x01)
        : this.telemetry.trackingMode === 'MANUAL'
        ? buildS5TrackingModeFrame(0x01, 0x02)
        : buildS5TrackingModeFrame(0x02, 0x02);
    await this.sendSlipFrame(modeFrame);
    await this.sendSlipFrame(buildS5EdmConfigFrame());
    this.emitTelemetry();
  }

  public async setTrackingMode(mode: TrackingMode): Promise<void> {
    this.telemetry.trackingMode = mode;
    if (mode === 'MANUAL') {
      this.telemetry.prismLocked = false;
    } else if (this.mode === 'simulator') {
      this.checkSimulatedPrismLock();
    }
    if (this.mode === 'simulator') {
      this.log('TX', `追尾モード切替 -> ${mode}`);
      this.emitTelemetry();
      return;
    }
    if (this.mode === 'android_ftconnect') {
      const lockMode = mode === 'MANUAL' ? 0 : mode === 'FINELOCK' ? 2 : 1;
      getAndroidBridge()?.ftConnectSetLockMode?.(lockMode);
      this.log('TX', `FTConnect 追尾モード切替 -> ${mode} (${lockMode})`);
      this.emitTelemetry();
      return;
    }
    const frame =
      mode === 'MANUAL'
        ? buildS5TrackingModeFrame(0x01, this.telemetry.edmMode === 'DR' ? 0x01 : 0x02)
        : buildS5TrackingModeFrame(0x02, 0x02);
    await this.sendSlipFrame(frame);
    this.emitTelemetry();
  }

  public async setAtmosphere(tempC: number, pressureHpa: number): Promise<void> {
    this.telemetry.tempC = tempC;
    this.telemetry.pressureHpa = pressureHpa;
    this.telemetry.ppm = calcPPM(tempC, pressureHpa);
    if (this.mode === 'simulator') {
      this.log('TX', `気象補正適用 ${tempC.toFixed(1)}°C / ${pressureHpa.toFixed(1)}hPa (PPM ${this.telemetry.ppm.toFixed(1)})`);
      this.emitTelemetry();
      return;
    }
    if (this.mode === 'android_ftconnect') {
      this.log('SYS', `気象PPM(${this.telemetry.ppm.toFixed(1)}) をローカル補正に適用`);
      this.emitTelemetry();
      return;
    }
    await this.sendSlipFrame(buildS5AtmConfigFrame());
    this.log('SYS', `気象PPM(${this.telemetry.ppm.toFixed(1)}) をローカル補正・0x6D送信しました`);
    this.emitTelemetry();
  }

  public async toggleLaserPointer(): Promise<void> {
    this.telemetry.laserPointer = !this.telemetry.laserPointer;
    if (this.mode === 'simulator') {
      this.log('TX', `レーザーポインタ ${this.telemetry.laserPointer ? 'ON' : 'OFF'}`);
    } else if (this.mode === 'android_ftconnect') {
      getAndroidBridge()?.ftConnectSetTarget?.(
        this.telemetry.edmMode === 'DR' ? 1 : 0,
        0,
        this.telemetry.laserPointer,
        this.telemetry.tracklight
      );
      this.log('TX', `FTConnect レーザーポインタ -> ${this.telemetry.laserPointer ? 'ON' : 'OFF'}`);
    } else {
      this.log('SYS', `レーザーポインタ表示切替 (${this.telemetry.laserPointer ? 'ON' : 'OFF'}) ※S5本体への専用SLIP Opcodeは未割当`);
    }
    this.emitTelemetry();
  }

  public async toggleTracklight(): Promise<void> {
    this.telemetry.tracklight = !this.telemetry.tracklight;
    if (this.mode === 'simulator') {
      this.log('TX', `ガイドライト ${this.telemetry.tracklight ? 'ON' : 'OFF'}`);
    } else if (this.mode === 'android_ftconnect') {
      getAndroidBridge()?.ftConnectSetGuideLight?.(this.telemetry.tracklight);
      this.log('TX', `FTConnect ガイドライト -> ${this.telemetry.tracklight ? 'ON' : 'OFF'}`);
    } else {
      this.log('SYS', `ガイドライト表示切替 (${this.telemetry.tracklight ? 'ON' : 'OFF'}) ※S5本体への専用SLIP Opcodeは未割当`);
    }
    this.emitTelemetry();
  }

  public async toggleLaserPlummet(): Promise<void> {
    this.telemetry.laserPlummet = !this.telemetry.laserPlummet;
    if (this.mode === 'simulator') {
      this.log('TX', `レーザー求心 ${this.telemetry.laserPlummet ? 'ON' : 'OFF'}`);
    } else {
      this.log('SYS', `レーザー求心表示切替 (${this.telemetry.laserPlummet ? 'ON' : 'OFF'})`);
    }
    this.emitTelemetry();
  }

  public async changeFace(): Promise<void> {
    const nextFace = this.telemetry.face === 1 ? 2 : 1;
    const targetHa = normalizeRad(this.telemetry.haRad + Math.PI);
    const targetVa = normalizeRad(Math.PI * 2 - this.telemetry.vaRad);
    this.telemetry.face = nextFace;
    await this.slewToRawAngles(targetHa, targetVa);
  }

  /**
   * Continuous velocity jog (Trimble S5 0x73 binary command).
   * @param haDegPerSec Horizontal speed in deg/s (negative=Left, positive=Right; ±12.57°/s = ±150,000 units)
   * @param vaDegPerSec Vertical speed in deg/s (negative=Up, positive=Down; ±20.95°/s = ±250,000 units)
   */
  public async startJog(haDegPerSec: number, vaDegPerSec: number): Promise<void> {
    this.cancelActiveSlew();
    // Face 1: 0° Zenith -> -VA moves Up. Face 2: 360° Zenith -> +VA moves Up.
    const effVaDegPerSec = this.telemetry.face === 2 ? -vaDegPerSec : vaDegPerSec;
    const vHaUnits = Math.round(haDegPerSec * S5_VEL_UNITS_PER_DEG_PER_SEC);
    const vVaUnits = Math.round(effVaDegPerSec * S5_VEL_UNITS_PER_DEG_PER_SEC);
    const frame = buildS5JogFrame(vHaUnits, vVaUnits);
    this.telemetry.isSlewing = vHaUnits !== 0 || vVaUnits !== 0;

    if (this.mode === 'simulator') {
      this.log(
        'TX',
        `連続旋回 0x73 (HA ${haDegPerSec >= 0 ? '+' : ''}${haDegPerSec.toFixed(2)}°/s, VA ${
          effVaDegPerSec >= 0 ? '+' : ''
        }${effVaDegPerSec.toFixed(2)}°/s) | ${bytesToHex(frame)}`
      );
      const tickMs = 100;
      this.simJogTimer = window.setInterval(() => {
        this.telemetry.haRad = normalizeRad(this.telemetry.haRad + degToRad((haDegPerSec * tickMs) / 1000));
        this.telemetry.vaRad = normalizeRad(this.telemetry.vaRad + degToRad((effVaDegPerSec * tickMs) / 1000));
        this.telemetry.face = this.telemetry.vaRad >= Math.PI ? 2 : 1;
        this.emitTelemetry();
      }, tickMs);
      this.emitTelemetry();
      return;
    }

    if (this.mode === 'android_ftconnect') {
      const dir =
        Math.abs(haDegPerSec) >= Math.abs(vaDegPerSec)
          ? haDegPerSec < 0
            ? 3 // Left
            : 4 // Right
          : effVaDegPerSec < 0
          ? 1 // Up
          : 2; // Down
      const maxSpd = Math.max(Math.abs(haDegPerSec), Math.abs(vaDegPerSec));
      const speedLevel = Math.max(1, Math.min(5, Math.round(maxSpd / 3)));
      getAndroidBridge()?.ftConnectJoystick?.(dir, speedLevel);
      this.log('TX', `FTConnect ジョイスティック旋回 (dir=${dir}, speed=${speedLevel})`);
      this.jogWatchdogTimer = window.setTimeout(() => {
        this.stopJog().catch(() => {});
      }, 15000);
      this.emitTelemetry();
      return;
    }

    await this.sendSlipFrame(frame);
    // Safety watchdog: never leave real S5 servo spinning if pointerUp event is missed
    this.jogWatchdogTimer = window.setTimeout(() => {
      this.stopJog().catch(() => {});
    }, 15000);
    this.emitTelemetry();
  }

  /**
   * Stops continuous servo jog (Trimble S5 0x5B binary command).
   */
  public async stopJog(): Promise<void> {
    this.cancelActiveSlew();
    this.telemetry.isSlewing = false;
    this.telemetry.targetAngleHaRad = undefined;
    this.telemetry.targetAngleVaRad = undefined;
    const stopFrame = buildS5StopFrame();

    if (this.mode === 'simulator') {
      this.log('TX', `サーボ停止 0x5B | ${bytesToHex(stopFrame)}`);
      if (this.telemetry.trackingMode !== 'MANUAL') {
        this.checkSimulatedPrismLock();
      }
      this.emitTelemetry();
      return;
    }

    if (this.mode === 'android_ftconnect') {
      getAndroidBridge()?.ftConnectStop?.();
      this.log('TX', 'FTConnect サーボ停止');
      this.emitTelemetry();
      return;
    }

    await this.sendSlipFrame(stopFrame);
    this.emitTelemetry();
  }

  public async jogServo(dHaDeg: number, dVaDeg: number): Promise<void> {
    const effDVaDeg = this.telemetry.face === 2 ? -dVaDeg : dVaDeg;
    const speedHa =
      dHaDeg === 0
        ? 0
        : Math.sign(dHaDeg) * (Math.abs(dHaDeg) >= 3 ? 12.57 : Math.abs(dHaDeg) >= 0.5 ? 4.5 : 1.2);
    const speedVa =
      effDVaDeg === 0
        ? 0
        : Math.sign(effDVaDeg) * (Math.abs(effDVaDeg) >= 2 ? 20.95 : Math.abs(effDVaDeg) >= 0.5 ? 6.0 : 1.2);
    const vHaUnits = Math.round(speedHa * S5_VEL_UNITS_PER_DEG_PER_SEC);
    const vVaUnits = Math.round(speedVa * S5_VEL_UNITS_PER_DEG_PER_SEC);
    const frame = buildS5JogFrame(vHaUnits, vVaUnits);

    if (this.mode === 'simulator') {
      this.cancelActiveSlew();
      this.telemetry.haRad = normalizeRad(this.telemetry.haRad + degToRad(dHaDeg));
      this.telemetry.vaRad = normalizeRad(this.telemetry.vaRad + degToRad(effDVaDeg));
      this.telemetry.face = this.telemetry.vaRad >= Math.PI ? 2 : 1;
      this.log(
        'TX',
        `S5旋回 0x73 (${dHaDeg >= 0 ? '+' : ''}${dHaDeg.toFixed(2)}°, ${
          effDVaDeg >= 0 ? '+' : ''
        }${effDVaDeg.toFixed(2)}°) | ${bytesToHex(frame)}`
      );
      if (this.telemetry.trackingMode !== 'MANUAL') {
        this.checkSimulatedPrismLock();
      } else {
        const slopeFactor = Math.max(0.15, Math.abs(Math.sin(this.telemetry.vaRad)));
        const estHd = 18.0 + (Math.cos(this.telemetry.haRad) * 6 + 6);
        this.telemetry.hd = estHd;
        this.telemetry.sd = estHd / slopeFactor;
        this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);
      }
      this.emitTelemetry();
      return;
    }

    if (this.mode === 'android_ftconnect') {
      this.cancelActiveSlew();
      this.telemetry.isSlewing = true;
      this.emitTelemetry();
      try {
        await this.callFtConnectRpc((reqId) =>
          getAndroidBridge()?.ftConnectTurnBy?.(reqId, degToRad(dHaDeg), degToRad(effDVaDeg))
        );
        this.log('TX', `FTConnect 相対旋回 (ΔHA=${dHaDeg.toFixed(2)}°, ΔVA=${effDVaDeg.toFixed(2)}°)`);
      } catch (err) {
        const msg = (err as Error).message;
        if (/tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(msg)) {
          this.telemetry.tiltOutOfRange = true;
          this.telemetry.lastWarning = msg;
        }
        this.log('SYS', `FTConnect旋回エラー: ${msg}`);
      } finally {
        this.telemetry.isSlewing = false;
        this.emitTelemetry();
      }
      return;
    }

    // Real S5: send 0x73 velocity jog, then auto-send 0x5B stop after calculated step duration
    this.cancelActiveSlew();
    const durHa = speedHa !== 0 ? (Math.abs(dHaDeg) / Math.abs(speedHa)) * 1000 : 0;
    const durVa = speedVa !== 0 ? (Math.abs(effDVaDeg) / Math.abs(speedVa)) * 1000 : 0;
    const durationMs = Math.max(110, Math.min(1800, Math.round(Math.max(durHa, durVa))));

    this.telemetry.isSlewing = true;
    await this.sendSlipFrame(frame);
    this.emitTelemetry();

    this.discreteJogStopTimer = window.setTimeout(() => {
      this.stopJog().catch(() => {});
    }, durationMs);
  }

  public async turnToAngles(haRad: number, vaRad: number): Promise<void> {
    const targetHa = this.telemetry.face === 1 ? normalizeRad(haRad) : normalizeRad(haRad + Math.PI);
    const targetVa =
      this.telemetry.face === 1 ? normalizeRad(vaRad) : normalizeRad(Math.PI * 2 - vaRad);
    await this.slewToRawAngles(targetHa, targetVa);
  }

  private async slewToRawAngles(targetHa: number, targetVa: number): Promise<void> {
    this.cancelActiveSlew();
    const myToken = ++this.slewLoopToken;
    this.slewLoopActive = true;
    this.telemetry.targetAngleHaRad = targetHa;
    this.telemetry.targetAngleVaRad = targetVa;
    this.telemetry.isSlewing = true;
    this.emitTelemetry();

    if (this.mode === 'simulator') {
      return;
    }

    if (this.mode === 'android_ftconnect') {
      const hwTargetHa = normalizeRad(targetHa + this.haCircleOffsetRad);
      try {
        this.log(
          'TX',
          `FTConnect 自動旋回 HA=${formatAngleShort(targetHa)} VA=${formatAngleShort(targetVa)}`
        );
        await this.callFtConnectRpc((reqId) =>
          getAndroidBridge()?.ftConnectTurnTo?.(reqId, hwTargetHa, targetVa)
        );
        this.log('RX', `FTConnect 旋回完了 HA=${formatAngleShort(this.telemetry.haRad)}`);
      } catch (err) {
        const msg = (err as Error).message;
        if (/tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(msg)) {
          this.telemetry.tiltOutOfRange = true;
          this.telemetry.lastWarning = msg;
        }
        this.log('SYS', `FTConnect 自動旋回エラー: ${msg}`);
      } finally {
        if (myToken === this.slewLoopToken) {
          this.slewLoopActive = false;
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.emitTelemetry();
        }
      }
      return;
    }

    const computeSignedDeg = (target: number, cur: number) =>
      (signedAngleDiffRad(target, cur) * 180) / Math.PI;

    // 1. Try verified direct S5 binary GoTo (0x5B Stop + 0x6E target HA/VA in 10^-4 gon)
    const hwTargetHa = normalizeRad(targetHa + this.haCircleOffsetRad);
    const gotoFrame = buildS5TurnToFrame(hwTargetHa, targetVa);
    await this.sendSlipFrame(buildS5StopFrame(), true);
    const waitGotoAck = this.waitForSlipFrame(
      (f) => f.length >= 7 && f[5] === 0x6e && f[6] === 0x80,
      900
    );
    await this.sendSlipFrame(gotoFrame);
    const gotoAck = await waitGotoAck;

    if (gotoAck && myToken === this.slewLoopToken) {
      if (this.streamRxCount === 0) {
        await new Promise((r) => setTimeout(r, 900));
        if (myToken === this.slewLoopToken) {
          this.slewLoopActive = false;
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.emitTelemetry();
        }
        return;
      }

      const startedAt = Date.now();
      try {
        while (myToken === this.slewLoopToken) {
          await new Promise((r) => setTimeout(r, 180));
          if (myToken !== this.slewLoopToken) return;
          const dHaDeg = Math.abs(computeSignedDeg(targetHa, this.telemetry.haRad));
          const dVaDeg = Math.abs(computeSignedDeg(targetVa, this.telemetry.vaRad));
          const elapsed = Date.now() - startedAt;
          if ((dHaDeg <= 0.15 && dVaDeg <= 0.15) || elapsed > 12000) {
            this.slewLoopActive = false;
            this.telemetry.isSlewing = false;
            this.telemetry.targetAngleHaRad = undefined;
            this.telemetry.targetAngleVaRad = undefined;
            this.log(
              'RX',
              elapsed > 12000
                ? '0x6E 旋回監視タイムアウト'
                : `0x6E 自動旋回完了 HA=${formatAngleShort(this.telemetry.haRad)}`
            );
            this.emitTelemetry();
            return;
          }
        }
      } finally {
        if (myToken === this.slewLoopToken) {
          this.slewLoopActive = false;
        }
      }
      return;
    }

    // 2. Fallback: if no 0x6E ACK and no live 0x64 stream, timed single 0x73 burst + 0x5B stop
    if (this.streamRxCount === 0) {
      const dHaDeg = computeSignedDeg(targetHa, this.telemetry.haRad);
      const dVaDeg = computeSignedDeg(targetVa, this.telemetry.vaRad);
      const speedHa = Math.abs(dHaDeg) > 0.1 ? Math.sign(dHaDeg) * 12.57 : 0;
      const speedVa = Math.abs(dVaDeg) > 0.1 ? Math.sign(dVaDeg) * 20.95 : 0;
      if (speedHa === 0 && speedVa === 0) {
        this.slewLoopActive = false;
        this.telemetry.isSlewing = false;
        this.telemetry.targetAngleHaRad = undefined;
        this.telemetry.targetAngleVaRad = undefined;
        this.emitTelemetry();
        return;
      }
      const durHa = speedHa !== 0 ? (Math.abs(dHaDeg) / Math.abs(speedHa)) * 1000 : 0;
      const durVa = speedVa !== 0 ? (Math.abs(dVaDeg) / Math.abs(speedVa)) * 1000 : 0;
      const durMs = Math.max(120, Math.min(4000, Math.round(Math.max(durHa, durVa))));
      this.log(
        'SYS',
        `S5 角度ストリーム(0x64)未受信のため推定時間で 0x73 旋回 (${durMs}ms -> 0x5B停止)`
      );
      const frame = buildS5JogFrame(
        speedHa * S5_VEL_UNITS_PER_DEG_PER_SEC,
        speedVa * S5_VEL_UNITS_PER_DEG_PER_SEC
      );
      await this.sendSlipFrame(frame);
      this.discreteJogStopTimer = window.setTimeout(() => {
        if (myToken === this.slewLoopToken) {
          this.stopJog().catch(() => {});
        }
      }, durMs);
      return;
    }

    // 3. Fallback: closed-loop 0x73 + 0x64 + 0x5B feedback slew
    const startedAt = Date.now();
    let lastProgressAt = startedAt;
    let prevAbsSum =
      Math.abs(computeSignedDeg(targetHa, this.telemetry.haRad)) +
      Math.abs(computeSignedDeg(targetVa, this.telemetry.vaRad));

    try {
      while (myToken === this.slewLoopToken) {
        const dHaDeg = computeSignedDeg(targetHa, this.telemetry.haRad);
        const dVaDeg = computeSignedDeg(targetVa, this.telemetry.vaRad);
        const absHa = Math.abs(dHaDeg);
        const absVa = Math.abs(dVaDeg);

        if (absHa <= 0.12 && absVa <= 0.12) {
          await this.sendSlipFrame(buildS5StopFrame());
          this.slewLoopActive = false;
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.log('RX', `SLEW_DONE HA=${formatAngleShort(this.telemetry.haRad)}`);
          this.emitTelemetry();
          return;
        }

        const elapsed = Date.now() - startedAt;
        if (elapsed > 15000) {
          await this.sendSlipFrame(buildS5StopFrame());
          this.slewLoopActive = false;
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.log('SYS', '旋回タイムアウトのため 0x5B 停止しました');
          this.emitTelemetry();
          return;
        }

        const curAbsSum = absHa + absVa;
        if (Math.abs(curAbsSum - prevAbsSum) > 0.05) {
          prevAbsSum = curAbsSum;
          lastProgressAt = Date.now();
        } else if (Date.now() - lastProgressAt > 1800) {
          await this.sendSlipFrame(buildS5StopFrame());
          this.slewLoopActive = false;
          this.telemetry.isSlewing = false;
          this.telemetry.targetAngleHaRad = undefined;
          this.telemetry.targetAngleVaRad = undefined;
          this.log('SYS', '角度変化が検出されないためサーボ停止(0x5B)しました');
          this.emitTelemetry();
          return;
        }

        const speedHa =
          absHa <= 0.12 ? 0 : Math.sign(dHaDeg) * Math.min(12.57, Math.max(1.8, absHa * 2.4));
        const speedVa =
          absVa <= 0.12 ? 0 : Math.sign(dVaDeg) * Math.min(20.95, Math.max(1.8, absVa * 2.6));
        const frame = buildS5JogFrame(
          speedHa * S5_VEL_UNITS_PER_DEG_PER_SEC,
          speedVa * S5_VEL_UNITS_PER_DEG_PER_SEC
        );
        await this.sendSlipFrame(frame, elapsed > 200);
        await new Promise((r) => setTimeout(r, 170));
      }
    } finally {
      if (myToken === this.slewLoopToken) {
        this.slewLoopActive = false;
      }
    }
  }

  public async searchPrism(): Promise<boolean> {
    this.telemetry.isSearching = true;
    this.emitTelemetry();

    if (this.mode === 'simulator') {
      this.log('TX', 'プリズムサーチ開始 (SIM)');
      await new Promise((r) => setTimeout(r, 750));
      const {azimuthRad, hd} = calcAzimuthAndDist(
        this.station.stationX,
        this.station.stationY,
        this.station.stationZ,
        this.simPrism.x,
        this.simPrism.y,
        this.simPrism.z
      );
      const rawVd = this.simPrism.z + this.currentHt - (this.station.stationZ + this.station.hi);
      const f1Ha = normalizeRad(azimuthRad - this.station.backsightZeroOffsetRad);
      const f1Va = normalizeRad(Math.atan2(hd, rawVd));
      this.telemetry.targetAngleHaRad =
        this.telemetry.face === 1 ? f1Ha : normalizeRad(f1Ha + Math.PI);
      this.telemetry.targetAngleVaRad =
        this.telemetry.face === 1 ? f1Va : normalizeRad(Math.PI * 2 - f1Va);
      this.telemetry.isSearching = false;
      this.telemetry.isSlewing = true;
      this.telemetry.prismLocked = true;
      this.log('RX', `PRISM_LOCKED HD=${hd.toFixed(3)}m`);
      this.emitTelemetry();
      return true;
    }

    if (this.mode === 'android_ftconnect') {
      this.log('TX', 'FTConnect プリズムサーチ開始 (±15°)');
      try {
        const res = await this.callFtConnectRpc(
          (reqId) => getAndroidBridge()?.ftConnectSearch?.(reqId, 15.0, 15.0),
          28000
        );
        const ok = Boolean(res.ok);
        if (ok) this.telemetry.prismLocked = true;
        this.log('RX', ok ? 'FTConnect プリズムサーチ完了 (LOCKED)' : 'FTConnect サーチ対象未検出');
        this.telemetry.isSearching = false;
        this.emitTelemetry();
        return ok;
      } catch (err) {
        const msg = (err as Error).message;
        if (/tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(msg)) {
          this.telemetry.tiltOutOfRange = true;
          this.telemetry.lastWarning = msg;
        }
        this.log('SYS', `FTConnectサーチエラー: ${msg}`);
        this.telemetry.isSearching = false;
        this.emitTelemetry();
        return false;
      }
    }

    // Real S5: ensure Autolock target mode (0x99), send 0x98 prep, then 0x6B scan start
    await this.sendSlipFrame(buildS5TrackingModeFrame(0x02, 0x02));
    const wait98 = this.waitForSlipFrame(
      (f) => f.length >= 7 && f[5] === 0x98 && f[6] === 0x80,
      600
    );
    await this.sendSlipFrame(buildS5SearchInitFrame());
    await wait98;

    const wait6B = this.waitForSlipFrame(
      (f) => f.length >= 7 && f[5] === 0x6b && f[6] === 0x80,
      800
    );
    await this.sendSlipFrame(buildS5SearchStartFrame());
    const ack6B = await wait6B;

    if (this.streamRxCount > 0) {
      // Wait briefly for search completion / lock state in 0x64 stream
      await this.waitForSlipFrame(
        (_f, info) => info?.kind === 'STREAM_64' && info.motorStatus === 0x02 && !info.isMoving,
        4500
      );
    }

    this.telemetry.isSearching = false;
    this.emitTelemetry();
    return ack6B !== null;
  }

  public async measureSingle(): Promise<S5Telemetry> {
    this.telemetry.isMeasuring = true;
    this.emitTelemetry();

    if (this.mode === 'simulator') {
      this.log('TX', `単発測距 EDM 0x69 (${this.telemetry.edmMode} · SIM)`);
      const delay =
        this.telemetry.edmMode === 'TRK' ? 180 : this.telemetry.edmMode === 'FSTD' ? 420 : 850;
      await new Promise((r) => setTimeout(r, delay));

      if (this.telemetry.edmMode !== 'DR' && this.telemetry.prismLocked) {
        this.syncSimFromPrism();
        const noiseMm = (Math.random() - 0.5) * 0.002;
        const noiseRad = degToRad((Math.random() - 0.5) / 3600);
        this.telemetry.sd = Math.max(0.5, this.telemetry.sd + noiseMm);
        this.telemetry.haRad = normalizeRad(this.telemetry.haRad + noiseRad);
        this.telemetry.hd = Math.abs(this.telemetry.sd * Math.sin(this.telemetry.vaRad));
        this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);
      } else {
        const slopeSin = Math.max(0.15, Math.abs(Math.sin(this.telemetry.vaRad)));
        const baseHd = this.telemetry.hd > 1 ? this.telemetry.hd : 22.4;
        this.telemetry.hd = baseHd + (Math.random() - 0.5) * 0.003;
        this.telemetry.sd = this.telemetry.hd / slopeSin;
        this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);
      }

      this.log(
        'RX',
        `MEAS HA=${formatAngleShort(this.telemetry.haRad)} VA=${formatAngleShort(
          this.telemetry.vaRad
        )} SD=${this.telemetry.sd.toFixed(4)}m`
      );
      this.telemetry.isMeasuring = false;
      this.emitTelemetry();
      return this.getTelemetry();
    }

    if (this.mode === 'android_ftconnect') {
      this.log('TX', 'FTConnect 測距観測 (OBSERVE_VHSD 10500)');
      try {
        const res = await this.callFtConnectRpc(
          (reqId) => getAndroidBridge()?.ftConnectObserve?.(reqId, true),
          16000
        );
        if (typeof res.haRad === 'number') this.telemetry.haRad = normalizeRad(res.haRad - this.haCircleOffsetRad);
        if (typeof res.vaRad === 'number') {
          this.telemetry.vaRad = normalizeRad(res.vaRad);
          this.telemetry.face = this.telemetry.vaRad >= Math.PI ? 2 : 1;
        }
        if (typeof res.sd === 'number') this.telemetry.sd = res.sd;
        this.telemetry.hd = Math.abs(this.telemetry.sd * Math.sin(this.telemetry.vaRad));
        this.telemetry.vd = this.telemetry.sd * Math.cos(this.telemetry.vaRad);
        if (typeof res.prismLocked === 'boolean') this.telemetry.prismLocked = res.prismLocked;
        if (typeof res.batteryPct === 'number') this.telemetry.batteryPct = res.batteryPct;
        const resErr = typeof res.error === 'string' ? res.error.trim() : '';
        if (resErr) {
          this.telemetry.lastWarning = resErr;
          if (/tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(resErr)) {
            this.telemetry.tiltOutOfRange = true;
          }
        } else {
          this.telemetry.tiltOutOfRange = false;
          this.telemetry.lastWarning = undefined;
        }
        this.log(
          'RX',
          `FTConnect 測距完了 HA=${formatAngleShort(this.telemetry.haRad)} VA=${formatAngleShort(
            this.telemetry.vaRad
          )} SD=${this.telemetry.sd.toFixed(5)}m`
        );
      } catch (err) {
        const msg = (err as Error).message;
        this.telemetry.lastWarning = msg;
        if (/tilt|チルト|整準|level|compens|傾|水平範囲|comp/i.test(msg)) {
          this.telemetry.tiltOutOfRange = true;
        }
        this.log('SYS', `FTConnect 測距エラー: ${msg}`);
      } finally {
        this.telemetry.isMeasuring = false;
        this.emitTelemetry();
      }
      return this.getTelemetry();
    }

    // Real Trimble S5: SLIP binary EDM measurement (0x78 setup -> 0x69 measure -> 0x64 SD at offset 54)
    const prevShotId = this.telemetry.measShotId ?? 0;
    const prevSd = this.telemetry.sd;

    const wait78 = this.waitForSlipFrame(
      (f) => f.length >= 7 && f[5] === 0x78 && f[6] === 0x80,
      450
    );
    await this.sendSlipFrame(buildS5EdmConfigFrame());
    const ack78 = await wait78;
    if (ack78 && ack78.length >= 8 && ack78[7] === 0x58) {
      this.telemetry.isMeasuring = false;
      this.telemetry.lastWarning = '測距設定(0x78)が0x58(未認証)で拒否されました';
      this.log('SYS', '測距不可 (0x78 status=0x58): 接続時の0xA1認証が未通過のため測距できません');
      this.emitTelemetry();
      return this.getTelemetry();
    }

    const wait69Ack = this.waitForSlipFrame(
      (f) => f.length >= 7 && f[5] === 0x69 && f[6] === 0x80,
      900
    );
    const wait64Shot = this.waitForSlipFrame(
      (_f, info) =>
        info?.kind === 'STREAM_64' &&
        info.sdM !== undefined &&
        (info.measCompleted === true ||
          (info.measShotId !== undefined && info.measShotId !== 0 && info.measShotId !== prevShotId) ||
          Math.abs(info.sdM - prevSd) > 0.00001),
      4500
    );

    await this.sendSlipFrame(buildS5MeasureFrame(0x02));
    const ack69 = await wait69Ack;
    if (ack69 && ack69.length >= 8 && ack69[7] !== 0x00) {
      const codeHex = ack69[7].toString(16).padStart(2, '0').toUpperCase();
      this.telemetry.isMeasuring = false;
      this.telemetry.lastWarning =
        ack69[7] === 0x58
          ? '測距(0x69)が0x58(未認証)で拒否されました (0xA1認証失敗)'
          : `測距コマンド(0x69)がエラー 0x${codeHex} で拒否されました`;
      this.log(
        'SYS',
        ack69[7] === 0x58
          ? '測距拒否 (0x69 status=0x58): 0xA1認証未完了のためEDM測距を実行できません'
          : `測距コマンド(0x69)エラー応答: status=0x${codeHex}`
      );
      this.emitTelemetry();
      return this.getTelemetry();
    }
    if (!ack69) {
      this.log('SYS', '警告: S5 測距コマンド(0x69)のACKが返りませんでした');
      if (this.streamRxCount === 0) {
        this.telemetry.isMeasuring = false;
        this.telemetry.lastWarning = '測距応答なし (0x69無応答 / 0x64ストリーム未接続)';
        this.emitTelemetry();
        return this.getTelemetry();
      }
    }
    const shotFrame = await wait64Shot;
    if (shotFrame) {
      this.log(
        'RX',
        `S5 測距完了 HA=${formatAngleShort(this.telemetry.haRad)} VA=${formatAngleShort(
          this.telemetry.vaRad
        )} SD=${this.telemetry.sd.toFixed(5)}m`
      );
    } else {
      this.log('SYS', '測距タイムアウト: 0x64ストリームから新しい斜距離SDを取得できませんでした');
    }

    this.telemetry.isMeasuring = false;
    this.emitTelemetry();
    return this.getTelemetry();
  }
}
