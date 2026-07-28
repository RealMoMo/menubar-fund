import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
import { formatNetValue, formatPercent, trend, formatDate, formatTime } from "../utils/format";
import { useFundStore } from "../store/fundStore";

interface FundRowProps {
  item: FundItem;
  detail?: FundDetail | IndexDetail;
  errorMsg?: string;
  active: boolean;
  /** 是否可拖拽(仅"默认"排序模式下启用) */
  draggable?: boolean;
  onSelect: () => void;
  onOpenDetail: () => void;
  onRemove: () => void;
  /** 拖拽相关(由 App 层管理状态,FundRow 透传 DOM 事件) */
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  /** 是否为拖拽悬停目标(高亮) */
  dragOver?: boolean;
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
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  dragOver = false,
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
      } ${dragOver ? "fund-row-dragover" : ""}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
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

      <div className="fund-main" onClick={onOpenDetail}>
        <div className="fund-name-line">
          <span className="fund-name">{detail?.name ?? item.name}</span>
          <span className="fund-code">{item.code}</span>
        </div>
        {errorMsg ? (
          <span className="fund-error">{errorMsg}</span>
        ) : detail ? (
          <div className="fund-value-line">
            {showEstimate && <span className="est-badge">估</span>}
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
