import React, {useEffect, useMemo, useState} from 'react';
import {CheckCircle2, GitCommitHorizontal, Plus} from 'lucide-react';
import {SurveyLine, SurveyPoint} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcExtensionOffset,
  calcFourPointIntersection,
  calcPerpendicularPoint,
  calcPolygonArea,
  degToRad,
  formatDMS,
} from '../utils/surveyMath';

interface CogoIntersectionPanelProps {
  points: SurveyPoint[];
  onSaveCalculatedPoint: (pt: Omit<SurveyPoint, 'id' | 'createdAt'>) => void;
  onCreateLine?: (line: Omit<SurveyLine, 'id'>) => void;
}

function nextCalcPointName(current: string): string {
  const m = current.match(/^(.*?)(\d+)$/);
  if (!m) return `${current}-2`;
  const num = parseInt(m[2], 10) + 1;
  return `${m[1]}${String(num).padStart(m[2].length, '0')}`;
}

export const CogoIntersectionPanel: React.FC<CogoIntersectionPanelProps> = ({
  points,
  onSaveCalculatedPoint,
  onCreateLine,
}) => {
  const [mode, setMode] = useState<'st' | 'four' | 'perp' | 'ext' | 'area'>('st');
  const [p1Id, setP1Id] = useState(points[0]?.id ?? '');
  const [p2Id, setP2Id] = useState(points[1]?.id ?? points[0]?.id ?? '');
  const [p3Id, setP3Id] = useState(points[2]?.id ?? points[0]?.id ?? '');
  const [p4Id, setP4Id] = useState(points[3]?.id ?? points[1]?.id ?? points[0]?.id ?? '');
  const [distAlong, setDistAlong] = useState('10.000');
  const [offsetRight, setOffsetRight] = useState('0.000');

  // ST Radial Polar Coordinates (Azimuth DMS + HD + dZ -> New Point)
  const [radDeg, setRadDeg] = useState('45');
  const [radMin, setRadMin] = useState('0');
  const [radSec, setRadSec] = useState('0');
  const [radHd, setRadHd] = useState('10.000');
  const [radDz, setRadDz] = useState('0.000');

  const [saveName, setSaveName] = useState('CALC-1');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Keep selected point IDs synchronized whenever job or imported points change
  useEffect(() => {
    if (points.length === 0) {
      setP1Id('');
      setP2Id('');
      setP3Id('');
      setP4Id('');
      setAreaIds([]);
      return;
    }
    if (!points.some((p) => p.id === p1Id)) setP1Id(points[0].id);
    if (!points.some((p) => p.id === p2Id)) setP2Id((points[1] ?? points[0]).id);
    if (!points.some((p) => p.id === p3Id)) setP3Id((points[2] ?? points[0]).id);
    if (!points.some((p) => p.id === p4Id)) setP4Id((points[3] ?? points[1] ?? points[0]).id);
    setAreaIds((prev) => prev.filter((id) => points.some((p) => p.id === id)));
  }, [points, p1Id, p2Id, p3Id, p4Id]);

  const p1 = points.find((p) => p.id === p1Id) ?? points[0] ?? null;
  const p2 = points.find((p) => p.id === p2Id) ?? points[1] ?? points[0] ?? null;
  const p3 = points.find((p) => p.id === p3Id) ?? points[2] ?? points[0] ?? null;
  const p4 = points.find((p) => p.id === p4Id) ?? points[3] ?? points[1] ?? points[0] ?? null;

  const stResult = useMemo(() => {
    if (!p1 || !p2 || p1.id === p2.id) return null;
    const res = calcAzimuthAndDist(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    const grade = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
    return {...res, grade};
  }, [p1, p2]);

  const radialResult = useMemo(() => {
    if (!p1) return null;
    const azRad = degToRad(
      (parseFloat(radDeg) || 0) + (parseFloat(radMin) || 0) / 60 + (parseFloat(radSec) || 0) / 3600
    );
    const hd = parseFloat(radHd) || 0;
    const dz = parseFloat(radDz) || 0;
    return {
      x: p1.x + hd * Math.cos(azRad),
      y: p1.y + hd * Math.sin(azRad),
      z: p1.z + dz,
    };
  }, [p1, radDeg, radMin, radSec, radHd, radDz]);

  const fourPtResult = useMemo(() => {
    if (!p1 || !p2 || !p3 || !p4) return null;
    return calcFourPointIntersection(p1, p2, p3, p4);
  }, [p1, p2, p3, p4]);

  const perpResult = useMemo(() => {
    if (!p1 || !p2 || !p3) return null;
    return calcPerpendicularPoint(p1, p2, p3);
  }, [p1, p2, p3]);

  const extResult = useMemo(() => {
    if (!p1 || !p2) return null;
    return calcExtensionOffset(
      p1,
      p2,
      parseFloat(distAlong) || 0,
      parseFloat(offsetRight) || 0
    );
  }, [p1, p2, distAlong, offsetRight]);

  const areaPoints = useMemo(
    () =>
      areaIds
        .map((id) => points.find((p) => p.id === id))
        .filter((p): p is SurveyPoint => !!p),
    [areaIds, points]
  );
  const areaResult = useMemo(() => calcPolygonArea(areaPoints), [areaPoints]);

  const handleSave = (coord: {x: number; y: number; z: number}, code: string) => {
    const name = saveName.trim() || `CALC-${Date.now().toString().slice(-3)}`;
    onSaveCalculatedPoint({
      name,
      x: Number(coord.x.toFixed(4)),
      y: Number(coord.y.toFixed(4)),
      z: Number(coord.z.toFixed(4)),
      code,
      type: 'stakeout',
    });
    setSaveName(nextCalcPointName(name));
    setSavedNotice(`${name} を測設点として登録しました`);
    window.setTimeout(() => setSavedNotice(null), 2400);
  };

  const renderSelect = (label: string, val: string, onChange: (v: string) => void) => (
    <div>
      <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
        {label}
      </label>
      <select
        value={val}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-11 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold text-slate-900 dark:text-white"
      >
        {points.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.code})
          </option>
        ))}
      </select>
    </div>
  );

  if (points.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
        計算に使用できる座標点がありません。「データ交換」または「観測」から点を追加してください。
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Calculation Mode Switcher */}
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1 p-1 rounded-xl bg-slate-200/75 dark:bg-slate-800">
        {(
          [
            {id: 'st', label: 'ST・放射'},
            {id: 'four', label: '4点交点'},
            {id: 'perp', label: '3点垂直'},
            {id: 'ext', label: '延長・幅'},
            {id: 'area', label: '面積'},
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`min-h-[42px] px-1 rounded-lg text-xs font-bold whitespace-nowrap ${
              mode === m.id
                ? 'bg-[#FACC15] text-slate-950 font-extrabold border border-[#CA8A04] shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
        {mode === 'st' && (
          <>
            <div className="text-xs font-bold text-[#92400E]">ST計算 (2点間の方向角・距離)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderSelect('始点 (P1)', p1Id, setP1Id)}
              {renderSelect('終点 (P2)', p2Id, setP2Id)}
            </div>
            {stResult ? (
              <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono tabular-nums text-xs">
                <div>
                  <div className="text-[11px] text-slate-500">水平距離 HD</div>
                  <div className="text-base font-bold text-[#B45309] dark:text-amber-400">
                    {stResult.hd.toFixed(4)} m
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">方向角</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white">
                    {formatDMS(stResult.azimuthRad)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">斜距離 SD</div>
                  <div className="font-bold">{stResult.sd.toFixed(4)} m</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">高低差 / 勾配</div>
                  <div className="font-bold">
                    {stResult.vd >= 0 ? '+' : ''}
                    {stResult.vd.toFixed(3)}m ({stResult.grade.toFixed(2)}%)
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">異なる2点を選択すると方向角・距離を算出します</div>
            )}

            {/* 放射新点計算 */}
            <div className="pt-2 border-t border-slate-200 space-y-2">
              <div className="text-xs font-bold text-[#92400E]">
                P1からの放射新点算出 (方向角・HD → 座標登録)
              </div>
              <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 text-xs">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[10px] text-slate-500">度</label>
                  <input
                    type="number"
                    value={radDeg}
                    onChange={(e) => setRadDeg(e.target.value)}
                    className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[10px] text-slate-500">分</label>
                  <input
                    type="number"
                    value={radMin}
                    onChange={(e) => setRadMin(e.target.value)}
                    className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[10px] text-slate-500">秒</label>
                  <input
                    type="number"
                    value={radSec}
                    onChange={(e) => setRadSec(e.target.value)}
                    className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                  />
                </div>
                <div className="col-span-3 sm:col-span-1">
                  <label className="block text-[10px] text-slate-500">HD(m)</label>
                  <input
                    type="number"
                    step="0.001"
                    value={radHd}
                    onChange={(e) => setRadHd(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-sm sm:text-xs"
                  />
                </div>
                <div className="col-span-3 sm:col-span-1">
                  <label className="block text-[10px] text-slate-500">dZ(m)</label>
                  <input
                    type="number"
                    step="0.001"
                    value={radDz}
                    onChange={(e) => setRadDz(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-sm sm:text-xs"
                  />
                </div>
              </div>
              {radialResult && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-mono text-xs font-bold text-slate-900">
                    算出座標: X {radialResult.x.toFixed(4)} · Y {radialResult.y.toFixed(4)} · Z{' '}
                    {radialResult.z.toFixed(3)}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(radialResult, '放射計算')}
                      className="min-h-[40px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {mode === 'four' && (
          <>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              直線(P1–P2) と 直線(P3–P4) の交点を算出
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderSelect('線1 始点 (P1)', p1Id, setP1Id)}
              {renderSelect('線1 終点 (P2)', p2Id, setP2Id)}
              {renderSelect('線2 始点 (P3)', p3Id, setP3Id)}
              {renderSelect('線2 終点 (P4)', p4Id, setP4Id)}
            </div>
            {fourPtResult ? (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                  交点座標: X {fourPtResult.x.toFixed(4)} · Y {fourPtResult.y.toFixed(4)} · Z{' '}
                  {fourPtResult.z.toFixed(3)}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    className="flex-1 h-11 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => handleSave(fourPtResult, '4点交点')}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>座標登録</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-xs text-amber-600">2直線が平行のため交点がありません</div>
            )}
          </>
        )}

        {mode === 'perp' && (
          <>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              点 P3 から 直線(P1–P2) へ下ろした垂線の足を算出
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {renderSelect('P1', p1Id, setP1Id)}
              {renderSelect('P2', p2Id, setP2Id)}
              {renderSelect('対象点 P3', p3Id, setP3Id)}
            </div>
            {perpResult && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200">
                  P1からの距離: {perpResult.distFromP1.toFixed(4)}m · 離れ:{' '}
                  {perpResult.offsetRight >= 0 ? '右 ' : '左 '}
                  {Math.abs(perpResult.offsetRight).toFixed(4)}m
                </div>
                <div className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                  垂線足: X {perpResult.x.toFixed(4)} · Y {perpResult.y.toFixed(4)} · Z{' '}
                  {perpResult.z.toFixed(3)}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    className="flex-1 h-11 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => handleSave(perpResult, '3点垂直')}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>座標登録</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {mode === 'ext' && (
          <>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              P1→P2 方向の延長距離・幅員オフセット点を算出
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {renderSelect('基点 P1', p1Id, setP1Id)}
              {renderSelect('方向点 P2', p2Id, setP2Id)}
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  P1からの距離 (m)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={distAlong}
                  onChange={(e) => setDistAlong(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-sm sm:text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  幅員オフセット (+右/-左 m)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={offsetRight}
                  onChange={(e) => setOffsetRight(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-sm sm:text-xs font-bold"
                />
              </div>
            </div>
            {extResult && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                  算出座標: X {extResult.x.toFixed(4)} · Y {extResult.y.toFixed(4)} · Z{' '}
                  {extResult.z.toFixed(3)}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    className="flex-1 h-10 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => handleSave(extResult, '延長オフセット')}
                    className="min-h-[40px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>座標登録</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {mode === 'area' && (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">
                求積する点を順にタップ ({areaPoints.length}点)
              </span>
              {areaIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAreaIds([])}
                  className="text-slate-500 hover:text-red-600 font-semibold"
                >
                  クリア
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {points.map((p) => {
                const selected = areaIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setAreaIds((prev) =>
                        selected ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                      )
                    }
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-mono font-bold border ${
                      selected
                        ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs space-y-2">
              <div className="text-slate-500">
                順路: {areaPoints.map((p) => p.name).join(' → ') || '3点以上を選択'}
              </div>
              <div className="flex items-baseline justify-between pt-1">
                <span className="text-lg font-bold text-[#B45309] dark:text-amber-400">
                  {areaResult.areaM2.toFixed(3)} m²
                </span>
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  {areaResult.tsubo.toFixed(2)} 坪 · 周長 {areaResult.perimeter.toFixed(3)} m
                </span>
              </div>
              {onCreateLine && areaPoints.length >= 3 && (
                <button
                  type="button"
                  onClick={() => {
                    onCreateLine({
                      name: `求積境界 (${areaResult.areaM2.toFixed(1)}㎡)`,
                      style: 'boundary',
                      pointIds: [...areaIds, areaIds[0]],
                    });
                    setSavedNotice('求積外周を現場マップの境界線として登録しました');
                    window.setTimeout(() => setSavedNotice(null), 2400);
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-sans font-extrabold text-xs flex items-center justify-center gap-1.5"
                >
                  <GitCommitHorizontal className="w-4 h-4" />
                  <span>境界線をマップに登録</span>
                </button>
              )}
            </div>
          </>
        )}

        {savedNotice && (
          <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedNotice}</span>
          </div>
        )}
      </div>
    </div>
  );
};
