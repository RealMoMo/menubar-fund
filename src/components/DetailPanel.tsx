import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import type { FundDetail, IndexDetail, NetWorthPoint } from "../types/fund";
import { fetchFundDetail } from "../services/fundApi";
import { fetchIndexDetail } from "../services/indexApi";
import { useFundStore } from "../store/fundStore";
import type { EstimateSnapshot } from "../store/fundStore";
import {
  periodReturn,
  maxDrawdown,
  rangeExtremes,
  accuracyStats,
  estimateDeviation,
} from "../services/metrics";
import {
  formatNetValue,
  formatPercent,
  trend,
  formatDate,
  formatTime,
  dataLabel,
} from "../utils/format";
import { PercentileBar } from "./PercentileBar";
import type { PercentileRange } from "../services/percentile";

interface DetailPanelProps {
  code: string;
  onClose: () => void;
}

type Range = "1m" | "3m" | "1y" | "all";

/** 模块级空数组常量:estimateHistory 选择器兜底用,避免每次 render 新建引用 */
const EMPTY_HISTORY: EstimateSnapshot[] = [];

const RANGE_DAYS: Record<Range, number> = {
  "1m": 30,
  "3m": 90,
  "1y": 365,
  all: 99999,
};

/** 功能③:区间指标卡(累计收益/最大回撤/区间极值),随走势图 range 联动 */
function MetricsCards({ points }: { points: NetWorthPoint[] }) {
  const ret = periodReturn(points);
  const dd = maxDrawdown(points);
  const ext = rangeExtremes(points);
  const retTr = ret !== null ? trend(ret) : "flat";
  return (
    <div className="detail-metrics">
      <div className="metric-card">
        <span className="metric-label">区间收益</span>
        <span className={`metric-value fund-return-${retTr}`}>
          {ret !== null ? formatPercent(ret) : "--"}
        </span>
      </div>
      <div className="metric-card">
        <span className="metric-label">最大回撤</span>
        <span className="metric-value fund-return-down">
          {dd !== null ? formatPercent(dd) : "--"}
        </span>
      </div>
      <div className="metric-card">
        <span className="metric-label">区间极值</span>
        <span className="metric-value metric-sub">
          {ext ? (
            <>
              高{formatNetValue(ext.max)}
              <br />
              低{formatNetValue(ext.min)}
            </>
          ) : (
            "--"
          )}
        </span>
      </div>
    </div>
  );
}

/** 指数走势图(基于 IndexKlinePoint,结构与 NetWorthPoint 兼容) */
function IndexChart({ points }: { points: NetWorthPoint[] }) {
  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!chartRef.current || points.length === 0) return;
    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }
    const chart = chartInstance.current;
    const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;

    chart.setOption({
      grid: { left: 40, right: 12, top: 16, bottom: 28 },
      xAxis: {
        type: "category",
        data: points.map((p) => formatDate(p.x).slice(5)),
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        axisLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#d2d2d7" } },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#e5e5ea" } },
      },
      series: [
        {
          type: "line",
          data: points.map((p) => p.y),
          showSymbol: false,
          smooth: true,
          lineStyle: { width: 1.5, color: "#0071e3" },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(0,113,227,0.2)" },
              { offset: 1, color: "rgba(0,113,227,0)" },
            ]),
          },
        },
      ],
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = points[params[0].dataIndex];
          if (!p) return "";
          return `${formatDate(p.x)}<br/>点位: ${p.y.toFixed(2)}`;
        },
      },
    });
    chart.resize();
  }, [points]);

  useEffect(() => {
    const handler = () => chartInstance.current?.resize();
    window.addEventListener("resize", handler);
    return () => {
      window.removeEventListener("resize", handler);
      chartInstance.current?.dispose();
      chartInstance.current = null;
    };
  }, []);

  if (points.length === 0) {
    return <div className="empty-hint">暂无历史数据</div>;
  }
  return <div ref={chartRef} className="detail-chart" />;
}

/** 功能②:估算准确度分区 —— 汇总卡(平均/最大偏差) + 双线对比图 + 对照表(最近10条) */
function AccuracySection({ history }: { history: EstimateSnapshot[] }) {
  const stats = accuracyStats(history)!;
  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);

  // 取最近10条同时有 estGszl 和 actualReturn 的快照(倒序=最新在前)
  const rows = history
    .filter((s) => s.actualReturn !== undefined)
    .slice(-10)
    .reverse();

  // 画双线对比图:估算涨幅(蓝) vs 实际涨幅(涨红跌绿)。数据不足(完整序列<2)不画
  const chartData = useMemo(() => {
    // 按时间升序,包含所有快照(实际值缺失用 null 断开)
    const sorted = [...history].sort((a, b) => a.date.localeCompare(b.date));
    return {
      dates: sorted.map((s) => s.date.slice(5)),
      est: sorted.map((s) => Number(s.estGszl?.toFixed(2))),
      actual: sorted.map((s) =>
        s.actualReturn === undefined ? null : Number(s.actualReturn.toFixed(2))
      ),
    };
  }, [history]);

  useEffect(() => {
    if (!chartRef.current || chartData.dates.length < 2) return;
    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }
    const chart = chartInstance.current;
    const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const lineColor = "#86868b"; // 估算线:中性灰(辅助参考)
    chart.setOption({
      grid: { left: 36, right: 12, top: 24, bottom: 28 },
      legend: {
        data: ["估算涨幅", "实际涨幅"],
        top: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
      },
      tooltip: {
        trigger: "axis",
        valueFormatter: (v: any) => (v == null ? "无数据" : `${v > 0 ? "+" : ""}${v}%`),
      },
      xAxis: {
        type: "category",
        data: chartData.dates,
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        axisLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#d2d2d7" } },
      },
      yAxis: {
        type: "value",
        axisLabel: {
          color: isDark ? "#98989d" : "#86868b",
          fontSize: 10,
          formatter: "{value}%",
        },
        splitLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#e5e5ea" } },
      },
      series: [
        {
          name: "估算涨幅",
          type: "line",
          data: chartData.est,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { width: 1.5, color: lineColor, type: "dashed" },
          itemStyle: { color: lineColor },
          connectNulls: true, // 估算序列通常完整
        },
        {
          name: "实际涨幅",
          type: "line",
          data: chartData.actual,
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2, color: "#e2453c" }, // 涨红(主色),用项目 --up
          itemStyle: { color: "#e2453c" },
          connectNulls: false, // 实际值缺失时断开,提示"那天还没数据"
        },
      ],
    });
    chart.resize();
  }, [chartData]);

  useEffect(() => {
    const handler = () => chartInstance.current?.resize();
    window.addEventListener("resize", handler);
    return () => {
      window.removeEventListener("resize", handler);
      chartInstance.current?.dispose();
      chartInstance.current = null;
    };
  }, []);

  return (
    <div className="detail-section">
      <h4>
        估算准确度
        <span className="holdings-asof">(样本 {stats.count})</span>
      </h4>
      <div className="accuracy-summary detail-metrics">
        <div className="metric-card">
          <span className="metric-label">平均偏差</span>
          <span className="metric-value">{stats.meanAbsDev.toFixed(2)}%</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">最大偏差</span>
          <span className="metric-value">{stats.maxAbsDev.toFixed(2)}%</span>
        </div>
      </div>
      {chartData.dates.length >= 2 && (
        <div ref={chartRef} className="accuracy-chart" />
      )}
      <div className="nav-table-wrap">
        <table className="holdings-table">
          <thead>
            <tr>
              <th className="th-name">日期</th>
              <th className="th-num">估算%</th>
              <th className="th-num">实际%</th>
              <th className="th-num">偏差</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => {
              const dev = estimateDeviation(s);
              const tr = dev !== null ? trend(dev) : "flat";
              return (
                <tr key={i}>
                  <td className="td-name nav-date">{s.date.slice(5)}</td>
                  <td className="td-num">{formatPercent(s.estGszl)}</td>
                  <td className="td-num">
                    {s.actualReturn !== undefined
                      ? formatPercent(s.actualReturn)
                      : "--"}
                  </td>
                  <td className={`td-num fund-return-${tr}`}>
                    {dev !== null ? formatPercent(dev) : "--"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DetailPanel({ code, onClose }: DetailPanelProps) {
  const detail = useFundStore((s) => s.details.get(code)) as
    | FundDetail
    | IndexDetail
    | undefined;
  const errorMsg = useFundStore((s) => s.errors.get(code));
  // 功能②:本基金的估算历史快照(收盘后回填实际值,用于估算准确度分析)
  // 注意:不能用 `?? []`,否则指数(无 estimateHistory)每次 render 得到新空数组引用,
  // 触发 zustand 重渲染 → 死循环(React #185)。用模块级常量空数组。
  const estimateHistory = useFundStore((s) => s.estimateHistory[code] ?? EMPTY_HISTORY);
  // 单基金阈值 override 配置(spec §7.3)
  const fundItem = useFundStore((s) => s.funds.find((f) => f.code === code));
  const setFundAlert = useFundStore((s) => s.setFundAlert);
  const [localDetail, setLocalDetail] = useState<
    FundDetail | IndexDetail | undefined
  >(detail);
  const [loading, setLoading] = useState(!detail);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<Range>("3m");
  // 历史净值表展示天数(spec: 详情页历史净值表)
  const [navDays, setNavDays] = useState<number>(30);

  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);

  const data = localDetail ?? detail;

  // 走势图区间点:基金用 netWorthTrend,指数用 klines(功能③)
  const points = useMemo(() => {
    if (!data) return [];
    const cutoff = Date.now() - RANGE_DAYS[range] * 86400000;
    if (data.kind === "index") {
      return data.klines.filter((p) => p.x >= cutoff);
    }
    return data.netWorthTrend.filter((p) => p.x >= cutoff);
  }, [data, range]);

  // 若 store 里没有完整详情,主动拉一次(按 kind 调对应 API)
  // 依赖只用 [code, hasStoreDetail]:hasStoreDetail 是布尔值(detail 是否存在),
  // 避免 detail 对象引用随每次刷新变化导致重复触发(spec: 原 [code, detail] 在指数
  // 后台刷新时 detail 引用频繁变,触发 setLocalDetail → 重渲染 → 死循环 React #185)
  const hasStoreDetail = !!detail;
  useEffect(() => {
    if (hasStoreDetail) {
      setLocalDetail(detail);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const item = useFundStore.getState().funds.find((f) => f.code === code);
        const d = item?.kind === "index"
          ? await fetchIndexDetail(code)
          : await fetchFundDetail(code);
        if (!cancelled) {
          setLocalDetail(d);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, hasStoreDetail]);

  // 绘制净值走势图
  useEffect(() => {
    if (!data || !chartRef.current) return;

    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }
    const chart = chartInstance.current;

    // points 由 useMemo 提供(功能③:图表与指标卡共用)
    const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;

    chart.setOption({
      grid: { left: 40, right: 12, top: 16, bottom: 28 },
      xAxis: {
        type: "category",
        data: points.map((p) => formatDate(p.x).slice(5)),
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        axisLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#d2d2d7" } },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#e5e5ea" } },
      },
      series: [
        {
          type: "line",
          data: points.map((p) => p.y),
          showSymbol: false,
          smooth: true,
          lineStyle: { width: 1.5, color: "#0071e3" },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(0,113,227,0.2)" },
              { offset: 1, color: "rgba(0,113,227,0)" },
            ]),
          },
        },
      ],
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = points[params[0].dataIndex];
          if (!p) return "";
          return `${formatDate(p.x)}<br/>净值: ${formatNetValue(p.y)}`;
        },
      },
    });

    chart.resize();
  }, [data, range]);

  useEffect(() => {
    const handler = () => chartInstance.current?.resize();
    window.addEventListener("resize", handler);
    return () => {
      window.removeEventListener("resize", handler);
      chartInstance.current?.dispose();
      chartInstance.current = null;
    };
  }, []);

  if (loading) {
    return (
      <div className="detail-overlay">
        <div className="detail-panel">
          <div className="detail-loading">加载中…</div>
        </div>
      </div>
    );
  }

  if (error || errorMsg || !data) {
    return (
      <div className="detail-overlay" onClick={onClose}>
        <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
          <div className="detail-header">
            <span>数据加载失败</span>
            <button className="icon-btn" onClick={onClose}>✕</button>
          </div>
          <div className="detail-body">{error || errorMsg}</div>
        </div>
      </div>
    );
  }

  // 指数分支:独立 UI,提前 return(隐藏基金专属区块)
  if (data.kind === "index") {
    const idx = data;
    const itr = trend(idx.changePct);
    const rangePoints = points;
    const idxLabel = dataLabel(false, idx.tradeDate);

    return (
      <div className="detail-overlay" onClick={onClose}>
        <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
          <div className="detail-header">
            <div>
              <span className="detail-name">{idx.name}</span>
              <span className="detail-code">{idx.code}</span>
            </div>
            <button className="icon-btn" onClick={onClose}>✕</button>
          </div>
          <div className="detail-body">
            <div className="detail-value-row">
              <span
                className={`data-badge data-badge-${
                  idxLabel === "实·今" ? "real-today" : "real-prev"
                }`}
                title={idxLabel === "实·今" ? "今日实时/收盘数据" : "上一交易日数据"}
              >
                {idxLabel}
              </span>
              <span className="detail-value">{idx.price.toFixed(2)}</span>
              <span className={`fund-return fund-return-${itr}`}>
                {formatPercent(idx.changePct)}
              </span>
              <span className="detail-date">{formatDate(idx.tradeDate)}</span>
            </div>

            <div className="detail-value-hint">指数点位</div>

            {/* 今日开高低 */}
            <div className="detail-syl">
              {([
                ["今开", idx.open],
                ["最高", idx.high],
                ["最低", idx.low],
              ] as [string, number][]).map(([label, val]) => (
                <div key={label} className="syl-item">
                  <span className="syl-label">{label}</span>
                  <span className="syl-value">{val.toFixed(2)}</span>
                </div>
              ))}
            </div>

            {/* 区间指标卡(复用,基于 kline)。需 ≥2 根才能算区间收益/回撤 */}
            {idx.klines.length >= 2 && <MetricsCards points={rangePoints} />}

            {idx.klines.length >= 2 ? (
              <>
                <div className="detail-chart-toolbar">
                  {(["1m", "3m", "1y", "all"] as Range[]).map((r) => (
                    <button
                      key={r}
                      className={`range-btn ${range === r ? "range-btn-active" : ""}`}
                      onClick={() => setRange(r)}
                    >
                      {r === "1m" ? "近1月" : r === "3m" ? "近3月" : r === "1y" ? "近1年" : "全部"}
                    </button>
                  ))}
                </div>
                <IndexChart points={rangePoints} />
              </>
            ) : (
              <div className="detail-section">
                <h4>历史走势</h4>
                <div className="empty-hint">
                  暂无历史数据(美股/海外指数历史K线数据源暂不支持)
                </div>
              </div>
            )}

            {/* 涨跌提醒 override(复用基金同样的逻辑) */}
            <div className="detail-section">
              <h4>涨跌提醒</h4>
              <div className="setting-row">
                <label className="setting-label">单独设置</label>
                <input
                  type="checkbox"
                  checked={fundItem?.alertOverride ?? false}
                  onChange={(e) =>
                    setFundAlert(code, { alertOverride: e.target.checked })
                  }
                />
                <span className="setting-sublabel">
                  {fundItem?.alertOverride
                    ? "（使用本指数阈值）"
                    : "（关闭=跟随全局）"}
                </span>
              </div>
              {fundItem?.alertOverride && (
                <>
                  <div className="setting-row">
                    <label className="setting-label">涨超 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={fundItem.alertUp ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFundAlert(code, {
                          alertUp: v === "" ? null : Math.max(0, Number(v)),
                        });
                      }}
                      placeholder="留空=不报"
                    />
                  </div>
                  <div className="setting-row">
                    <label className="setting-label">跌超 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      max="0"
                      value={fundItem.alertDown ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFundAlert(code, {
                          alertDown: v === "" ? null : Math.min(0, Number(v)),
                        });
                      }}
                      placeholder="留空=不报"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 以下为基金分支(原逻辑)
  const ret = data.equityReturn;
  const tr = trend(ret);
  // 数据来源标签:有 estimate=估,否则看净值日期今/昨
  const fundLabel = dataLabel(!!data.estimate, data.dwjzDate);
  return (
    <div className="detail-overlay" onClick={onClose}>
      <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
        <div className="detail-header">
          <div>
            <span className="detail-name">{data.name}</span>
            <span className="detail-code">{data.code}</span>
          </div>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>

        <div className="detail-body">
          <div className="detail-value-row">
            <span
              className={`data-badge data-badge-${
                fundLabel === "估" ? "est" : fundLabel === "实·今" ? "real-today" : "real-prev"
              }`}
              title={
                fundLabel === "估"
                  ? "盘中估算值(基于持仓推算)"
                  : fundLabel === "实·今"
                    ? "今日收盘实际数据"
                    : "上一交易日实际数据"
              }
            >
              {fundLabel}
            </span>
            <span className="detail-value">{formatNetValue(data.dwjz)}</span>
            <span className={`fund-return fund-return-${tr}`}>
              {formatPercent(ret)}
            </span>
            <span className="detail-date">{formatDate(data.dwjzDate)}</span>
          </div>

          {/* 功能④:基金类型/费率/起购金额 标签行(三标签全缺则不渲染) */}
          {(data.type !== undefined ||
            data.sourceRate !== undefined ||
            data.minsg !== undefined) && (
            <div className="fund-meta-tags">
              {data.type !== undefined && (
                <span className="meta-tag">{data.type}</span>
              )}
              {data.sourceRate !== undefined && (
                <span className="meta-tag">
                  费率 {data.sourceRate.toFixed(2)}%
                </span>
              )}
              {data.minsg !== undefined && (
                <span className="meta-tag">起购 {data.minsg}元</span>
              )}
            </div>
          )}

          {data.estimate && (
            <div className={`estimate-bar fund-return-${trend(data.estimate.estGszl)}`}>
              <span className="est-badge">估</span>
              <span>估算净值 {formatNetValue(data.estimate.estGsz)}</span>
              <span>{formatPercent(data.estimate.estGszl)}</span>
              <span className="est-time">截至 {formatTime(data.estimate.estGztime)}</span>
            </div>
          )}

          <div className="detail-value-hint">
            {data.estimate
              ? `收盘净值 ${formatDate(data.dwjzDate)} · 估算基于前十大持仓${
                  data.estimate.coverage !== undefined
                    ? `(覆盖资产 ${Math.round(data.estimate.coverage * 100)}%)`
                    : ""
                }${data.holdingsAsOf ? ` · 持仓截止 ${data.holdingsAsOf}` : ""}`
              : "非交易时段,显示最新收盘净值"}
          </div>

          <div className="detail-syl">
            {[
              ["近1月", data.syl1y],
              ["近6月", data.syl6y],
              ["近1年", data.syl1n],
              ["近3年", data.syl3y],
            ].map(([label, val]) => (
              <div key={label as string} className="syl-item">
                <span className="syl-label">{label as string}</span>
                <span
                  className={`syl-value fund-return-${trend(
                    (val as number) ?? 0
                  )}`}
                >
                  {val !== undefined ? formatPercent(val as number) : "--"}
                </span>
              </div>
            ))}
          </div>

          {/* 功能③:区间指标卡(随 range 联动)。netWorthTrend 空则整块不渲染 */}
          {data.netWorthTrend.length > 0 && (
            <MetricsCards points={points} />
          )}

          <div className="detail-chart-toolbar">
            {(["1m", "3m", "1y", "all"] as Range[]).map((r) => (
              <button
                key={r}
                className={`range-btn ${range === r ? "range-btn-active" : ""}`}
                onClick={() => setRange(r)}
              >
                {r === "1m" ? "近1月" : r === "3m" ? "近3月" : r === "1y" ? "近1年" : "全部"}
              </button>
            ))}
          </div>
          <div ref={chartRef} className="detail-chart" />

          {/* 价格分位(基金自身 + 大盘基准,联动窗口)。仅基金有净值序列时显示 */}
          {data.netWorthTrend.length > 0 && (
            <PercentileBar
              fund={data}
              range={range as PercentileRange}
              fundPoints={points}
              fundType={fundItem?.type}
            />
          )}

          {data.holdings.length > 0 && (
            <div className="detail-section">
              <h4>
                十大持仓
                {data.holdingsAsOf && (
                  <span className="holdings-asof">(截止 {data.holdingsAsOf})</span>
                )}
              </h4>
              <table className="holdings-table">
                <thead>
                  <tr>
                    <th className="th-name">股票</th>
                    <th className="th-num">现价</th>
                    <th className="th-num">涨跌</th>
                    <th className="th-num">占比</th>
                  </tr>
                </thead>
                <tbody>
                  {data.holdings.map((h, i) => {
                    const q = data.quotes?.get(h.code);
                    const chg = q?.changePct;
                    const tr = chg !== undefined ? trend(chg) : "flat";
                    return (
                      <tr key={i}>
                        <td className="td-name">
                          <span className="holding-sname">{h.name ?? h.code}</span>
                          <span className="holding-code">{h.code}</span>
                        </td>
                        <td className="td-num">
                          {q ? q.price.toFixed(2) : "—"}
                        </td>
                        <td className={`td-num fund-return-${tr}`}>
                          {chg !== undefined ? formatPercent(chg) : "—"}
                        </td>
                        <td className="td-num td-weight">
                          {h.weight !== undefined ? `${h.weight}%` : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 历史净值表(spec: 详情页历史净值表) */}
          <div className="detail-section">
            <h4>
              历史净值
              <span className="holdings-asof">(单位净值)</span>
            </h4>

            {/* 天数切换 */}
            <div className="detail-chart-toolbar">
              {([30, 60, 90] as const).map((d) => (
                <button
                  key={d}
                  className={`range-btn ${navDays === d ? "range-btn-active" : ""}`}
                  onClick={() => setNavDays(d)}
                >
                  近{d}天
                </button>
              ))}
            </div>

            {data.netWorthTrend.length === 0 ? (
              <div className="empty-hint">暂无净值数据</div>
            ) : (
              <div className="nav-table-wrap">
                <table className="holdings-table nav-table">
                  <thead>
                    <tr>
                      <th className="th-name">日期</th>
                      <th className="th-num">单位净值</th>
                      <th className="th-num">日涨跌幅</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.netWorthTrend]
                      .slice(-navDays)
                      .reverse()
                      .map((p, i) => {
                        const tr = trend(p.equityReturn);
                        return (
                          <tr key={i}>
                            <td className="td-name nav-date">
                              {formatDate(p.x).slice(5)}
                            </td>
                            <td className="td-num">{formatNetValue(p.y)}</td>
                            <td className={`td-num fund-return-${tr}`}>
                              {formatPercent(p.equityReturn)}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 功能②:估算准确度(消费 estimateHistory)。仅当存在同时有 estGszl 和 actualReturn 的快照时渲染 */}
          {accuracyStats(estimateHistory) && (
            <AccuracySection history={estimateHistory} />
          )}

          {data.managers.length > 0 && (
            <div className="detail-section">
              <h4>基金经理</h4>
              {data.managers.map((m, i) => (
                <div key={i} className="manager-item">
                  <span className="manager-name">{m.name}</span>
                  {m.workTime && (
                    <span className="manager-info">任职 {m.workTime}</span>
                  )}
                  {m.fundSize && (
                    <span className="manager-info">规模 {m.fundSize}</span>
                  )}
                  {m.star !== undefined && (
                    <span className="manager-info">★ {m.star}</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 单基金涨跌提醒 override 分区 (spec §7.3) */}
          <div className="detail-section">
            <h4>涨跌提醒</h4>
            <div className="setting-row">
              <label className="setting-label">单独设置</label>
              <input
                type="checkbox"
                checked={fundItem?.alertOverride ?? false}
                onChange={(e) =>
                  setFundAlert(code, { alertOverride: e.target.checked })
                }
              />
              <span className="setting-sublabel">
                {fundItem?.alertOverride
                  ? "（使用本基金阈值）"
                  : "（关闭=跟随全局）"}
              </span>
            </div>
            {fundItem?.alertOverride && (
              <>
                <div className="setting-row">
                  <label className="setting-label">涨超 (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={fundItem.alertUp ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFundAlert(code, {
                        alertUp: v === "" ? null : Math.max(0, Number(v)),
                      });
                    }}
                    placeholder="留空=不报"
                  />
                </div>
                <div className="setting-row">
                  <label className="setting-label">跌超 (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    max="0"
                    value={fundItem.alertDown ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFundAlert(code, {
                        alertDown: v === "" ? null : Math.min(0, Number(v)),
                      });
                    }}
                    placeholder="留空=不报"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
