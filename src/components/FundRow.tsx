import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
import { formatNetValue, formatPercent, trend, formatDate, formatTime, dataLabel } from "../utils/format";
import { useFundStore } from "../store/fundStore";

interface FundRowProps {
  item: FundItem;
  detail?: FundDetail | IndexDetail;
  errorMsg?: string;
  active: boolean;
  /** 是否可拖拽(仅"默认"排序模式下启用,显示拖拽手柄) */
  draggable?: boolean;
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
  onSelect,
  onOpenDetail,
  onRemove,
  onDragHandleDown,
}: FundRowProps) {
  // 当天是否触发过阈值(辅助提示,spec §5.6)
  const alerted = useFundStore((s) => s.alertedCodes.has(item.code));
  const isIndex = detail?.kind === "index";

  // 指数:点位 + changePct;基金:估算优先,否则净值
  const est = detail?.kind === "fund" ? detail.estimate : undefined;
  const showEstimate = !!est;
  const value = isIndex
    ? (detail as IndexDetail | undefined)?.price ?? 0
    : showEstimate
      ? est!.estGsz
      : (detail as FundDetail | undefined)?.dwjz ?? 0;
  const ret = isIndex
    ? (detail as IndexDetail | undefined)?.changePct ?? 0
    : showEstimate
      ? est!.estGszl
      : (detail as FundDetail | undefined)?.equityReturn ?? 0;
  const tr = trend(ret);
  // 数据来源标签:基金盘中=估,收盘实际看日期今/昨;指数实时=实·今,非今日=实·昨
  const dataDateTs = isIndex
    ? (detail as IndexDetail | undefined)?.tradeDate ?? 0
    : (detail as FundDetail | undefined)?.dwjzDate ?? 0;
  const label = detail ? dataLabel(showEstimate, dataDateTs) : "";
  const valueTime = isIndex
    ? (detail as IndexDetail | undefined)?.quoteTime ?? 0
    : showEstimate
      ? est!.estGztime
      : (detail as FundDetail | undefined)?.dwjzDate ?? 0;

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
                  label === "估" ? "est" : label === "实·今" ? "real-today" : "real-prev"
                }`}
                title={
                  label === "估"
                    ? "盘中估算值(基于持仓推算)"
                    : label === "实·今"
                      ? "今日收盘实际数据"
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
            {/* 盘中估算时,额外小字显示收盘净值(估+实都呈现) */}
            {showEstimate && !isIndex && (
              <span className="fund-dwjz-sub" title="上一交易日收盘净值">
                收{formatNetValue((detail as FundDetail).dwjz)}
              </span>
            )}
            <span className="fund-date">
              {showEstimate || isIndex ? formatTime(valueTime) : formatDate(valueTime)}
            </span>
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
