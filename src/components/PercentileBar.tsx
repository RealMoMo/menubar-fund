import { useEffect, useState } from "react";
import type { FundDetail, NetWorthPoint } from "../types/fund";
import {
  pricePercentile,
  percentileBand,
  resolveBenchmark,
  windowToKlineLimit,
  type PercentileRange,
} from "../services/percentile";
import { fetchIndexDetail } from "../services/indexApi";
import { useFundStore } from "../store/fundStore";

interface PercentileBarProps {
  fund: FundDetail;
  /** 走势图当前窗口(联动) */
  range: PercentileRange;
  /** 已按 range 切片的基金净值序列(与走势图同源,由 DetailPanel 传入) */
  fundPoints: NetWorthPoint[];
  /** 基金类型(来自 FundItem.type,可能 undefined) */
  fundType?: string;
}

/** 档位 → 中文 + CSS 类后缀 */
function bandLabel(band: "low" | "mid" | "high" | null): {
  text: string;
  cls: string;
} {
  if (band === "low") return { text: "低位", cls: "low" };
  if (band === "high") return { text: "高位", cls: "high" };
  if (band === "mid") return { text: "中位", cls: "mid" };
  return { text: "--", cls: "none" };
}

/** 单条分位行 */
function PercentileRow({
  label,
  pct,
  band,
  extra,
}: {
  label: string;
  pct: number | null;
  band: "low" | "mid" | "high" | null;
  extra?: React.ReactNode;
}) {
  const bl = bandLabel(band);
  return (
    <div className={`percentile-row percentile-${bl.cls}`}>
      <span className="percentile-label">
        {label}
        {extra}
      </span>
      <div className="percentile-track">
        <div
          className="percentile-fill"
          style={{ width: `${pct ?? 0}%` }}
        />
        <div
          className="percentile-marker"
          style={{ left: `${pct ?? 0}%` }}
        />
      </div>
      <span className="percentile-value">
        {pct !== null ? `${Math.round(pct)}% ${bl.text}` : "数据不足"}
      </span>
    </div>
  );
}

export function PercentileBar({
  fund,
  range,
  fundPoints,
  fundType,
}: PercentileBarProps) {
  // 基金分位:直接用传入的切片序列
  const fundPct = pricePercentile(fundPoints);
  const fundBand = percentileBand(fundPct);

  // 大盘分位:匹配基准 → 取基准 K 线 → 按窗口切片 → 算分位
  const benchmark = resolveBenchmark(fund.name, fundType);
  const [indexPoints, setIndexPoints] = useState<NetWorthPoint[]>([]);
  const [indexError, setIndexError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // 先看 store 里是否已有该基准指数(用户自选了),且 K 线够长
    const storeDetail = useFundStore
      .getState()
      .details.get(benchmark.secid);
    const klineLimit = windowToKlineLimit(range);
    async function load() {
      try {
        let klines: NetWorthPoint[] = [];
        // store 里有且长度够 → 直接用(避免重复请求)
        if (
          storeDetail &&
          storeDetail.kind === "index" &&
          (klineLimit === 0 || storeDetail.klines.length >= klineLimit)
        ) {
          klines = storeDetail.klines;
        } else {
          // 不够长 → 单独请求(按窗口取数)
          const idx = await fetchIndexDetail(
            benchmark.secid,
            klineLimit === 0 ? 99999 : klineLimit
          );
          klines = idx.klines;
        }
        if (!cancelled) {
          setIndexPoints(klines);
          setIndexError(false);
        }
      } catch {
        if (!cancelled) setIndexError(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benchmark.secid, range]);

  // 基准 K 线按窗口切(与走势图 cutoff 逻辑一致:按时间戳过滤)
  const cutoff = Date.now() - RANGE_DAYS_MS[range];
  const windowedIndex = indexPoints.filter((p) => p.x >= cutoff);
  const indexPct = pricePercentile(windowedIndex);
  const indexBand = percentileBand(indexPct);

  return (
    <div className="detail-section percentile-section">
      <h4>
        价格分位
        <span className="holdings-asof">(窗口:近{rangeLabel(range)})</span>
      </h4>
      <PercentileRow
        label="基金自身"
        pct={fundPct}
        band={fundBand}
      />
      {indexError ? (
        <div className="percentile-row percentile-none">
          <span className="percentile-label">大盘 {benchmark.name}</span>
          <span className="percentile-value">基准行情不可用</span>
        </div>
      ) : (
        <PercentileRow
          label={`大盘 ${benchmark.name}`}
          pct={indexPct}
          band={indexBand}
          extra={
            benchmark.isDefault ? (
              <span
                className="benchmark-default-tag"
                title="未精确匹配该基金类型,以沪深300为参照基准"
              >
                默认
              </span>
            ) : undefined
          }
        />
      )}
      <div className="percentile-disclaimer">
        ⓘ 相对历史位置,非买卖建议
      </div>
    </div>
  );
}

/** 窗口 → 毫秒(与 DetailPanel RANGE_DAYS 对齐) */
const RANGE_DAYS_MS: Record<PercentileRange, number> = {
  "1m": 30 * 86400000,
  "3m": 90 * 86400000,
  "1y": 365 * 86400000,
  all: 99999 * 86400000,
};

function rangeLabel(range: PercentileRange): string {
  switch (range) {
    case "1m":
      return "1月";
    case "3m":
      return "3月";
    case "1y":
      return "1年";
    case "all":
      return "全部";
  }
}
