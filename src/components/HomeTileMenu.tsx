import React, {useState} from 'react';
import {ArrowRight, Bell, Info, Settings} from 'lucide-react';
import {AppTab, ConnectionMode, S5Telemetry, SokurimoStyle, StationSetup} from '../types/survey';
import {isTiltExceeded, MiniElectronicLevelButton} from './ElectronicLevelModal';
import {PWAInstallButton} from './PWAInstallButton';
import {
  IconBrowseTile,
  IconCogoTool,
  IconCrossSectionTile,
  IconExchangeTool,
  IconFieldbookTile,
  IconInspectTool,
  IconJobsTile,
  IconLevelTool,
  IconMapTool,
  IconObserveTile,
  IconStakeoutTile,
  IconTieTool,
  IconTraverseTool,
} from './SokurimoIcons';

interface HomeTileMenuProps {
  jobName: string;
  station: StationSetup;
  telemetry?: S5Telemetry;
  connectionMode?: ConnectionMode;
  showElectronicLevel?: boolean;
  tiltToleranceSec?: number;
  pointCount: number;
  obsCount: number;
  styleVariant: SokurimoStyle;
  lastActiveTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenElectronicLevel?: () => void;
}

const SCREEN_LABELS: Record<AppTab, string> = {
  home: 'ホーム',
  jobs: '現場管理',
  observe: '現況観測',
  fieldbook: '電子野帳',
  cross_section: '縦横断',
  stakeout: '測設',
  cogo: '座標計算',
  browse: 'データ管理',
  traverse: 'トラバース',
  exchange: 'データ交換',
  settings: '設定・接続',
  map: '図面表示',
  camera: '写真リンク',
  tie: '辺長観測',
  setup: '器械設置',
  inspect: '検測',
};

export const HomeTileMenu: React.FC<HomeTileMenuProps> = ({
  jobName,
  station,
  telemetry,
  connectionMode = 'simulator',
  showElectronicLevel = true,
  tiltToleranceSec = 30,
  pointCount,
  obsCount,
  styleVariant,
  lastActiveTab,
  onSelectTab,
  onOpenElectronicLevel,
}) => {
  const tiltErrorActive = telemetry
    ? isTiltExceeded(telemetry, tiltToleranceSec, connectionMode)
    : false;
  const [showInfo, setShowInfo] = useState<'bell' | 'info' | null>(null);
  const resumeTab: AppTab = lastActiveTab === 'home' ? 'observe' : lastActiveTab;

  const iconWellClass =
    styleVariant === 'red'
      ? 'bg-gradient-to-b from-[#FEE2E2] to-[#FECACA] text-[#7F1D1D] border-[#EF4444] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]'
      : styleVariant === 'light'
      ? 'bg-gradient-to-b from-[#FEF9C3] to-[#FDE047] text-slate-900 border-[#CA8A04] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]'
      : 'bg-gradient-to-b from-[#FEF08A] via-[#FDE047] to-[#FACC15] text-slate-950 border-[#CA8A04] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]';

  const secondaryIconTone =
    styleVariant === 'red' ? 'text-[#B91C1C]' : 'text-[#92400E]';

  const resumeBtnClass =
    styleVariant === 'red'
      ? 'bg-[#DC2626] hover:bg-[#B91C1C] active:bg-[#991B1B] text-white border border-[#991B1B]'
      : 'bg-[#FACC15] hover:bg-[#FDE047] active:bg-[#EAB308] text-slate-950 border-2 border-[#B45309]';

  const mainTiles: Array<{
    id: AppTab;
    label: string;
    sub: string;
    glyph: React.ReactNode;
  }> = [
    {
      id: 'jobs',
      label: '現場管理',
      sub: `座標 ${pointCount}点`,
      glyph: <IconJobsTile className="w-8 h-8" />,
    },
    {
      id: 'browse',
      label: 'データ管理',
      sub: `観測 ${obsCount}件`,
      glyph: <IconBrowseTile className="w-8 h-8" />,
    },
    {
      id: 'fieldbook',
      label: '電子野帳',
      sub: '対回・単回',
      glyph: <IconFieldbookTile className="w-8 h-8" />,
    },
    {
      id: 'observe',
      label: '現況観測',
      sub: 'CAD・放射',
      glyph: <IconObserveTile className="w-8 h-8" />,
    },
    {
      id: 'cross_section',
      label: '縦横断',
      sub: '縦断・横断・放射',
      glyph: <IconCrossSectionTile className="w-8 h-8" />,
    },
    {
      id: 'stakeout',
      label: '測設',
      sub: '誘導・路線・検測',
      glyph: <IconStakeoutTile className="w-8 h-8" />,
    },
  ];

  return (
    <div className="h-full flex flex-col justify-between bg-[#F6F5F0] text-slate-950 select-none">
      {/* Trimble Yellow Instrument Top Header */}
      <header className="bg-white text-slate-950 border-b-[3px] border-[#EAB308] px-3 min-h-[52px] py-1.5 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onSelectTab('jobs')}
          className="flex items-center gap-2.5 min-w-0 hover:opacity-85 active:opacity-75 text-left"
        >
          <img
            src="/pwa-192x192.png"
            alt="Trimble S5"
            className="w-8 h-8 rounded-lg object-cover border border-amber-400 shadow-2xs shrink-0"
          />
          <div className="min-w-0">
            <div className="text-[15px] sm:text-base font-extrabold tracking-tight text-slate-950 truncate leading-tight">
              {jobName}
            </div>
            <div className="text-[11.5px] font-mono font-bold tabular-nums text-slate-700 truncate flex items-center gap-1.5 mt-0.5">
              <span>ST:{station.stationName}</span>
              <span aria-hidden="true">·</span>
              <span className={station.isOriented ? 'text-emerald-800 font-extrabold' : 'text-amber-800 font-extrabold'}>
                {station.isOriented ? '方位確定済' : '未設置'}
              </span>
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {showElectronicLevel && telemetry && onOpenElectronicLevel && (
            <MiniElectronicLevelButton
              telemetry={telemetry}
              tiltToleranceSec={tiltToleranceSec}
              onClick={onOpenElectronicLevel}
              variant="light"
            />
          )}
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setShowInfo((v) => (v === 'bell' ? null : 'bell'))}
            aria-label="お知らせ・設置状態"
            className={`min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center transition-colors ${
              showInfo === 'bell'
                ? 'bg-amber-200 text-slate-950'
                : 'text-slate-700 hover:bg-amber-100 hover:text-slate-950'
            }`}
          >
            <Bell className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((v) => (v === 'info' ? null : 'info'))}
            aria-label="アプリ情報"
            className={`min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center transition-colors ${
              showInfo === 'info'
                ? 'bg-amber-200 text-slate-950'
                : 'text-slate-700 hover:bg-amber-100 hover:text-slate-950'
            }`}
          >
            <Info className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            aria-label="設定・接続"
            className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-amber-100 hover:text-slate-950 transition-colors"
          >
            <Settings className="w-4.5 h-4.5" />
          </button>
        </div>
      </header>

      {showInfo && (
        <div className="bg-[#FEF9C3] text-slate-950 border-b border-amber-400 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 shrink-0">
          {showInfo === 'bell' ? (
            <div className="space-y-0.5 min-w-0">
              <div className="font-extrabold text-slate-950">現在の器械設置状態</div>
              <div className="font-mono font-bold text-slate-800 truncate">
                ST:{station.stationName} / BS:{station.backsightName || '未設定'} ·{' '}
                {station.isOriented ? '設置完了' : '要後視確認'}
              </div>
            </div>
          ) : (
            <div className="space-y-0.5 min-w-0">
              <div className="font-extrabold text-slate-950">S5 FieldSurvey (Trimble S5対応)</div>
              <div className="text-slate-800 font-medium truncate">
                SIMA/APA/CSV/図面CAD・対回観測・杭打ち誘導・縦横断対応
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => onSelectTab('setup')}
            className="px-3 py-1.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#B45309] text-slate-950 font-extrabold shrink-0 whitespace-nowrap"
          >
            器械設置へ
          </button>
        </div>
      )}

      {/* Main Precision 2-Column Grid */}
      <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col items-center">
        <div className="w-full max-w-md space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            {mainTiles.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTab(t.id)}
                className="group min-h-[112px] sm:min-h-[124px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.985] border border-slate-300 hover:border-[#CA8A04] px-3 py-3 flex flex-col items-center justify-center gap-2 transition-all duration-150 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
              >
                <div
                  className={`w-13 h-13 rounded-xl border ${iconWellClass} flex items-center justify-center transition-transform duration-150 group-hover:scale-[1.03]`}
                >
                  {t.glyph}
                </div>
                <div className="text-center">
                  <div className="text-[15px] font-extrabold text-slate-950 tracking-tight leading-tight">
                    {t.label}
                  </div>
                  <div className="text-[11.5px] font-mono font-bold tabular-nums text-slate-700 mt-0.5">
                    {t.sub}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Secondary Utility Strip */}
          <div className="grid grid-cols-4 gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onSelectTab('inspect')}
              className="min-h-[62px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] flex flex-col items-center justify-center gap-1.5 text-slate-950 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconInspectTool className={`w-5 h-5 ${secondaryIconTone}`} />
              <span className="text-xs font-extrabold tracking-tight text-slate-950">検測</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('tie')}
              className="min-h-[62px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] flex flex-col items-center justify-center gap-1.5 text-slate-950 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconTieTool className={`w-5 h-5 ${secondaryIconTone}`} />
              <span className="text-xs font-extrabold tracking-tight text-slate-950">辺長観測</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('cogo')}
              className="min-h-[62px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] flex flex-col items-center justify-center gap-1.5 text-slate-950 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconCogoTool className={`w-5 h-5 ${secondaryIconTone}`} />
              <span className="text-xs font-extrabold tracking-tight text-slate-950">座標計算</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('exchange')}
              className="min-h-[62px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] flex flex-col items-center justify-center gap-1.5 text-slate-950 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconExchangeTool className={`w-5 h-5 ${secondaryIconTone}`} />
              <span className="text-xs font-extrabold tracking-tight text-slate-950">入出力</span>
            </button>
          </div>

          <div className={`grid gap-2 ${showElectronicLevel ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={() => onSelectTab('map')}
              className="min-h-[44px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] text-xs font-extrabold text-slate-950 flex items-center justify-center gap-1.5 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconMapTool className={`w-4.5 h-4.5 shrink-0 ${secondaryIconTone}`} />
              <span>図面マップ</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('traverse')}
              className="min-h-[44px] rounded-xl bg-white hover:bg-[#FFFDF5] active:scale-[0.98] border border-slate-300 hover:border-[#CA8A04] text-xs font-extrabold text-slate-950 flex items-center justify-center gap-1.5 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <IconTraverseTool className={`w-4.5 h-4.5 shrink-0 ${secondaryIconTone}`} />
              <span>トラバース</span>
            </button>
            {showElectronicLevel && (
              <button
                type="button"
                onClick={() => onOpenElectronicLevel?.()}
                className={`min-h-[44px] rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-[0_1px_2px_rgba(15,23,42,0.06)] ${
                  tiltErrorActive
                    ? 'bg-red-50 hover:bg-red-100 border-red-500 text-red-900'
                    : 'bg-white hover:bg-[#FFFDF5] border-slate-300 hover:border-emerald-600 text-slate-950'
                }`}
              >
                <IconLevelTool
                  className={`w-4.5 h-4.5 shrink-0 ${
                    tiltErrorActive ? 'text-red-700' : 'text-emerald-700'
                  }`}
                />
                <span>電子気泡管</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Resume Action Bar */}
      <div className="px-3 py-2 bg-white border-t border-slate-300 shrink-0 pb-safe">
        <button
          type="button"
          onClick={() => onSelectTab(resumeTab)}
          className={`w-full max-w-md mx-auto min-h-[46px] rounded-xl ${resumeBtnClass} font-black text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] shadow-xs`}
        >
          <span>前回の画面を開く</span>
          <span
            className={`text-xs font-bold ${
              styleVariant === 'red' ? 'text-white' : 'text-slate-900'
            }`}
          >
            · {SCREEN_LABELS[resumeTab]}
          </span>
          <ArrowRight
            className={`w-4 h-4 ${
              styleVariant === 'red' ? 'text-white' : 'text-slate-950'
            }`}
          />
        </button>
      </div>
    </div>
  );
};
