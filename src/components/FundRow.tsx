import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
import type { SortBy } from "../services/sortFunds";
import { formatNetValue, formatPercent, trend, formatDate, formatTime, dataLabel } from "../utils/format";
import { useFundStore } from "../store/fundStore";

/** 时间戳与"今天"是否同一天(本地时区,仅比 YYYY-MM-DD) */
function isSameDay(ts: number, now = Date.now()): boolean {
  const d = new Date(ts);
  const n = new Date(now);
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  );
}

interface FundRowProps {
  item: FundItem;
  detail?: FundDetail | IndexDetail;
  errorMsg?: string;
  active: boolean;
  /** 是否可拖拽(仅"默认"排序模式下启用,显示拖拽手柄) */
  draggable?: boolean;
  /** 当前排序模式:"1年"模式下基金行内涨幅改显示近1年收益率 */
  sortBy?: SortBy;
  onSelect: () => void;
  onOpenDetail: () => void;
  onRemove: () => void;
  /** 拖拽手柄 mousedown(由 App 层处理排序逻辑) */
  onDragHandleDown?: (e: React.MouseEvent) => void;
}

export function FundRow({
  item,
  detail,
  errorMsg,
  active,
  draggable = false,
  sortBy,
  onSelect,
  onOpenDetail,
  onRemove,
  onDragHandleDown,
}: FundRowProps) {
  // 当天是否触发过阈值(辅助提示,spec §5.6)
  const alerted = useFundStore((s) => s.alertedCodes.has(item.code));
  const isIndex = detail?.kind === "index";
  const fundDetail = !isIndex ? (detail as FundDetail | undefined) : undefined;
  const indexDetail = isIndex ? (detail as IndexDetail | undefined) : undefined;
  // "1年"排序模式:基金用 syl1n(近一年收益率),指数用 return1y(K线推算),行内涨幅改显示该值
  const isYearMode =
    sortBy === "year" &&
    ((!!fundDetail && fundDetail.syl1n != null) ||
      (!!indexDetail && indexDetail.return1y != null));

  // 指数:点位 + changePct;基金:估算优先,否则净值;1年模式用实际净值
  const est = fundDetail?.estimate;
  const showEstimate = !!est;
  const value = isIndex
    ? (detail as IndexDetail | undefined)?.price ?? 0
    : isYearMode
      ? (fundDetail!.dwjz ?? 0)
      : showEstimate
        ? est!.estGsz
        : (fundDetail?.dwjz ?? 0);
  const ret = isYearMode
    ? isIndex
      ? (indexDetail!.return1y as number)
      : (fundDetail!.syl1n as number)
    : isIndex
      ? (indexDetail?.changePct ?? 0)
      : showEstimate
        ? est!.estGszl
        : (fundDetail?.equityReturn ?? 0);
  const tr = trend(ret);
  // 数据来源标签:1年模式="1年";基金盘中=估,收盘实际看日期今/昨;指数实时=实·今,非今日=实·昨
  const dataDateTs = isIndex
    ? (detail as IndexDetail | undefined)?.tradeDate ?? 0
    : (fundDetail?.dwjzDate ?? 0);
  const label = isYearMode ? "1年" : detail ? dataLabel(showEstimate, dataDateTs) : "";
  const valueTime = isIndex
    ? (detail as IndexDetail | undefined)?.quoteTime ?? 0
    : showEstimate
      ? est!.estGztime
      : (fundDetail?.dwjzDate ?? 0);

  const handleRemoveClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onRemove();
  };

  return (
    <div
      className={`fund-row ${active ? "fund-row-active" : ""} ${
        alerted ? "fund-row-alerted" : ""
      }`}
      data-row-code={item.code}
    >
      <button
        className="fund-radio"
        title={active ? "状态栏显示中" : "设为状态栏显示"}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        {active ? "●" : "○"}
      </button>

      {/* 拖拽手柄(仅"默认"排序模式显示)。按住拖动到其它行重排 */}
      {draggable && (
        <span
          className="drag-handle"
          title="按住拖动排序"
          onMouseDown={onDragHandleDown}
        >
          ⋮⋮
        </span>
      )}

      <div className="fund-main" onClick={onOpenDetail}>
        <div className="fund-name-line">
          <span className="fund-name">{detail?.name ?? item.name}</span>
          <span className="fund-code">{item.code}</span>
        </div>
        {errorMsg ? (
          <span className="fund-error">{errorMsg}</span>
        ) : detail ? (
          <div className="fund-value-line">
            {detail && (
              <span
                className={`data-badge data-badge-${
                  label === "估"
                    ? "est"
                    : label === "实·今"
                      ? "real-today"
                      : label === "1年"
                        ? "year"
                        : "real-prev"
                }`}
                title={
                  label === "估"
                    ? "盘中估算值(基于持仓推算)"
                    : label === "实·今"
                      ? "今日收盘实际数据"
                      : label === "1年"
                        ? "近一年收益率"
                        : "上一交易日实际数据"
                }
              >
                {label}
              </span>
            )}
            {alerted && (
              <span className="alert-badge" title="今日触发过阈值">
                🔔
              </span>
            )}
            <span className="fund-value">
              {isIndex ? value.toFixed(2) : formatNetValue(value)}
            </span>
            <span className={`fund-return fund-return-${tr}`}>
              {formatPercent(ret)}
            </span>
            {/* 盘中估算时,额外小字显示收盘净值(估+实都呈现)。1年模式不显示 */}
            {showEstimate && !isIndex && !isYearMode && (
              <span className="fund-dwjz-sub" title="上一交易日收盘净值">
                收{formatNetValue((detail as FundDetail).dwjz)}
              </span>
            )}
            {/* 1年模式不显示时刻(近1年收益率无具体时点)。
                估涨时间:当天显示时分,跨天(收盘后回放)显示日期,避免误导 */}
            {!isYearMode && (
              <span className="fund-date">
                {isIndex
                  ? formatTime(valueTime)
                  : showEstimate
                    ? isSameDay(valueTime)
                      ? formatTime(valueTime)
                      : formatDate(valueTime)
                    : formatDate(valueTime)}
              </span>
            )}
          </div>
        ) : (
          <span className="fund-loading">加载中…</span>
        )}
      </div>

      <button
        className="fund-remove"
        title="删除"
        onClick={handleRemoveClick}
      >
        ×
      </button>
    </div>
  );
}
