import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { FundCandidate, FundDetail, IndexDetail } from "./types/fund";
import { fetchFundCandidates, fetchFundDetails } from "./services/fundApi";
import { fetchIndexDetails } from "./services/indexApi";
import { useFundStore } from "./store/fundStore";
import { loadState, saveState } from "./store/persistence";
import { AddFund } from "./components/AddFund";
import { FundRow } from "./components/FundRow";
import { DetailPanel } from "./components/DetailPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { MockPanel } from "./components/MockPanel";
import { checkAlerts } from "./services/alerts";
import { setMockNow } from "./services/clock";
import { formatTrayTitleNamed, shortenName, formatTime } from "./utils/format";
import { sortFunds, filterFunds, type SortBy } from "./services/sortFunds";

export default function App() {
  const [candidates, setCandidates] = useState<FundCandidate[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [detailCode, setDetailCode] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showMock, setShowMock] = useState(false);
  // 功能①:列表排序(默认按添加顺序,用户可拖拽重排)/搜索(临时 UI 态,不持久化)
  const [sortBy, setSortBy] = useState<SortBy>("added");
  // 拖拽排序:dragCode 用 ref(同步,避免 setState 异步导致首次 dragover 读不到值
  // 从而不 preventDefault、drop 不触发的经典 HTML5 drag 坑)
  const dragCodeRef = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  // 置顶:置顶后失焦不自动隐藏,方便按截图快捷键(每次打开重置为未置顶)
  const [pinned, setPinned] = useState(false);

  // 截图模式:?shot=1 时自动打开第一只基金详情
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("shot") === "1") {
      const t = setTimeout(() => {
        const first = useFundStore.getState().funds[0];
        if (first) setDetailCode(first.code);
      }, 2500);
      return () => clearTimeout(t);
    }
  }, []);

  const store = useFundStore();
  const { funds, activeCode, details, errors, refreshing, lastRefreshAt, settings } =
    store;

  // 功能①:可见列表 = 先过滤再排序(纯函数,临时态)
  const visibleFunds = useMemo(
    () => sortFunds(filterFunds(funds, query), details, sortBy),
    [funds, query, details, sortBy]
  );

  // 订阅 store 变化用于持久化(用 ref 避免重复)
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 标记持久化数据是否已加载完成,避免初始化前用空状态覆盖磁盘
  const hydrated = useRef(false);

  // ---- 初始化:加载持久化数据 + 搜索候选 + 首次刷新 ----
  useEffect(() => {
    (async () => {
      const persisted = await loadState();
      if (persisted) store.hydrate(persisted);
      hydrated.current = true; // 标记完成,允许后续持久化

      // 加载搜索候选(失败不阻塞,搜索功能降级)
      try {
        const list = await fetchFundCandidates();
        setCandidates(list);
      } catch (e) {
        console.error("[init] 加载基金候选失败:", e);
      } finally {
        setCandidatesLoading(false);
      }

      // 首次刷新
      refresh();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- 持久化:store 变化时防抖保存 ----
  const estimateHistory = useFundStore((s) => s.estimateHistory);
  useEffect(() => {
    // 初始化完成前不持久化,避免空状态覆盖磁盘上的预置数据
    if (!hydrated.current) return;
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      saveState(store.exportPersisted());
    }, 500);
  }, [funds, activeCode, settings, estimateHistory]);

  // ---- 刷新逻辑 ----
  const refresh = useCallback(async () => {
    const allFunds = useFundStore.getState().funds;
    const fundCodes = allFunds
      .filter((f) => (f.kind ?? "fund") === "fund")
      .map((f) => f.code);
    const indexSecids = allFunds
      .filter((f) => f.kind === "index")
      .map((f) => f.code);
    if (fundCodes.length === 0 && indexSecids.length === 0) return;
    store.setRefreshing(true);
    try {
      const [fundMap, indexMap] = await Promise.all([
        fundCodes.length > 0
          ? fetchFundDetails(fundCodes)
          : Promise.resolve(new Map<string, FundDetail | Error>()),
        indexSecids.length > 0
          ? fetchIndexDetails(indexSecids)
          : Promise.resolve(new Map<string, IndexDetail | Error>()),
      ]);
      // 合并两个 map
      const merged = new Map<string, FundDetail | IndexDetail | Error>();
      for (const [k, v] of fundMap) merged.set(k, v);
      for (const [k, v] of indexMap) merged.set(k, v);
      store.setDetails(merged);

      // 采集估算快照:仅基金(指数无 estimate 概念)
      const st = useFundStore.getState();
      for (const [code, val] of merged) {
        if (!(val instanceof Error) && val.kind === "fund") {
          st.recordEstimate(code, val);
        }
      }
      // 阈值检查(spec §3.1:挂载于刷新流程)
      await checkAlerts(merged);
      // 触发态图标管理:有 alerted 则亮,否则灭
      await syncTrayAlert();
    } catch (e) {
      console.error("[refresh] 刷新失败:", e);
    } finally {
      store.setRefreshing(false);
    }
  }, [store]);

  /** 同步菜单栏触发态图标:有未查看的 alerted 就亮,否则灭(spec §5.5) */
  const syncTrayAlert = useCallback(async () => {
    const st = useFundStore.getState();
    await invoke("set_tray_alert", { active: st.alertedCodes.size > 0 });
  }, []);

  /** 切换置顶态:置顶后失焦不隐藏,方便截图 */
  const togglePin = useCallback(() => {
    setPinned((prev) => {
      const next = !prev;
      invoke("set_pinned", { pinned: next });
      return next;
    });
  }, []);

  /** 拖动无标题栏窗口:CSS 的 -webkit-app-region:drag 在 decorations:false 下不可靠,
   *  改用 startDragging() 手动触发。只在 header 非按钮区按下时生效。 */
  const onHeaderMouseDown = useCallback(
    (e: React.MouseEvent) => {
      // 左键 + 目标不是按钮(按钮自己处理 click)才拖动
      if (e.button === 0 && !(e.target as HTMLElement).closest("button")) {
        getCurrentWindow().startDragging();
      }
    },
    []
  );

  /** dev Mock 面板用:注入模拟时间 + 涨幅跑 checkAlerts(spec §8.2) */
  const runMockCheck = useCallback(
    async (mockTime: Date | null, overrides: Map<string, number>) => {
      setMockNow(mockTime);
      // 用当前 store 里的真实详情构造 map(若无则空)
      const st = useFundStore.getState();
      const map = new Map<string, FundDetail | IndexDetail | Error>();
      for (const [code, val] of st.details) {
        map.set(code, val);
      }
      await checkAlerts(map, overrides);
      await syncTrayAlert();
    },
    [syncTrayAlert]
  );

  // ---- 后台定时刷新 ----
  useEffect(() => {
    const interval = setInterval(() => {
      refresh();
    }, settings.refreshInterval * 1000);
    return () => clearInterval(interval);
  }, [settings.refreshInterval, refresh]);

  // ---- 状态栏标题:轮播所有自选基金(带名称) ----
  const carouselIdx = useRef(0);
  useEffect(() => {
    // 单个资产标题更新函数
    const updateTitle = (code: string) => {
      const d = details.get(code);
      if (!d) {
        invoke("set_tray_title", { title: `${shortenName(code)} ···` });
        return;
      }
      if (d.kind === "index") {
        // 指数:点位 + 涨跌
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(d.name, d.price, d.changePct),
        });
        return;
      }
      // 基金:有估算优先估算
      if (d.estimate) {
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(
            d.name,
            d.estimate.estGsz,
            d.estimate.estGszl,
            true
          ),
        });
      } else {
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(d.name, d.dwjz, d.equityReturn),
        });
      }
    };

    // 无基金或只有一只
    if (funds.length === 0) {
      invoke("set_tray_title", { title: "¥--" });
      return;
    }
    if (!settings.carousel || funds.length === 1) {
      // 不轮播:显示 activeCode(或第一只)
      const code = activeCode ?? funds[0].code;
      updateTitle(code);
      return;
    }

    // 轮播:每隔 carouselInterval 秒切换
    updateTitle(funds[carouselIdx.current % funds.length].code);
    const timer = setInterval(() => {
      carouselIdx.current = (carouselIdx.current + 1) % funds.length;
      updateTitle(funds[carouselIdx.current].code);
    }, settings.carouselInterval * 1000);
    return () => clearInterval(timer);
  }, [funds, activeCode, details, settings.carousel, settings.carouselInterval]);

  // ---- 删除(确认逻辑已移入 FundRow 内联,这里只执行) ----
  const handleRemove = useCallback(
    (code: string) => {
      store.removeFund(code);
      if (detailCode === code) setDetailCode(null);
    },
    [store, detailCode]
  );

  // ---- 拖拽排序(仅 "added" 模式) ----
  const canDrag = sortBy === "added" && query.trim() === "";
  const handleDragStart = useCallback(
    (code: string) => (e: React.DragEvent) => {
      dragCodeRef.current = code; // ref 同步立即可用
      // dataTransfer 也存一份(双保险,某些场景 dragover 时 ref 可能被重置)
      try {
        e.dataTransfer.setData("text/plain", code);
      } catch {
        /* ignore */
      }
      e.dataTransfer.effectAllowed = "move";
    },
    []
  );
  const handleDragOver = useCallback(
    (code: string) => (e: React.DragEvent) => {
      const dragged = dragCodeRef.current;
      if (!dragged || dragged === code) return;
      // 必须 preventDefault 才能让 drop 触发(HTML5 drag 规范)
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      // 注意:不在此 setDragOverCode —— setState 触发重渲染会打断原生 drag,
      // 导致 drop 事件丢失(React 重渲染期间 DOM 事件链断裂)。高亮改用 ref+直接 DOM。
      const target = e.currentTarget as HTMLElement;
      target.classList.add("fund-row-dragover");
    },
    []
  );
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    // 离开时移除高亮(直接操作 DOM,不触发重渲染)
    (e.currentTarget as HTMLElement).classList.remove("fund-row-dragover");
  }, []);
  const handleDrop = useCallback(
    (code: string) => (e: React.DragEvent) => {
      e.preventDefault();
      const dragged = dragCodeRef.current;
      dragCodeRef.current = null;
      // 清除可能残留的高亮 class
      document.querySelectorAll(".fund-row-dragover").forEach((el) => el.classList.remove("fund-row-dragover"));
      if (!dragged || dragged === code) return;
      // 在 funds 原始数组里找 index(不用 visibleFunds,避免过滤错位)
      const allFunds = useFundStore.getState().funds;
      const from = allFunds.findIndex((f) => f.code === dragged);
      const to = allFunds.findIndex((f) => f.code === code);
      if (from !== -1 && to !== -1) {
        store.reorderFunds(from, to);
      }
    },
    [store]
  );
  const handleDragEnd = useCallback(() => {
    dragCodeRef.current = null;
    document.querySelectorAll(".fund-row-dragover").forEach((el) => el.classList.remove("fund-row-dragover"));
  }, []);

  return (
    <div className="app">
      <header className="app-header" onMouseDown={onHeaderMouseDown}>
        <span className="app-title">自选行情</span>
        <div className="header-actions">
          <button
            className={`icon-btn ${pinned ? "icon-btn-active" : ""}`}
            onClick={togglePin}
            title={pinned ? "已置顶(失焦不隐藏),点击取消" : "置顶窗口(失焦不隐藏,方便截图)"}
          >
            ↑
          </button>
          <button
            className="icon-btn"
            onClick={() => refresh()}
            disabled={refreshing}
            title="刷新"
          >
            {refreshing ? "⟳" : "↻"}
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowAdd((v) => !v)}
            title={showAdd ? "收起添加" : "添加自选"}
          >
            {showAdd ? "✕" : "+"}
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowSettings(true)}
            title="设置"
          >
            ⚙
          </button>
          {import.meta.env.DEV && (
            <button
              className="icon-btn"
              onClick={() => setShowMock(true)}
              title="模拟测试(仅开发)"
            >
              🧪
            </button>
          )}
        </div>
      </header>

      {showAdd && (
        <AddFund
          candidates={candidates}
          onAdded={() => {
            setShowAdd(false);
            refresh();
          }}
          onRefresh={() => refresh()}
        />
      )}

      {candidatesLoading && funds.length === 0 && (
        <div className="empty-hint">正在加载数据…</div>
      )}

      {!candidatesLoading && funds.length === 0 && (
        <div className="empty-hint">
          还没有自选
          <br />
          点击右上角 + 添加
        </div>
      )}

      {/* 功能①:排序切换 + 搜索框(仅在有自选基金时显示) */}
      {funds.length > 0 && (
        <div className="list-toolbar">
          {(
            [
              ["added", "默认"],
              ["est", "估涨"],
              ["day", "日涨"],
              ["year", "1年"],
            ] as [SortBy, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              className={`range-btn ${sortBy === key ? "range-btn-active" : ""}`}
              onClick={() => setSortBy(key)}
            >
              {label}
            </button>
          ))}
          <input
            className="search-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名称/代码"
          />
        </div>
      )}

      <div className="fund-list">
        {visibleFunds.length === 0 && query.trim() !== "" ? (
          <div className="empty-hint">未找到匹配</div>
        ) : (
          visibleFunds.map((item) => (
            <FundRow
              key={item.code}
              item={item}
              detail={details.get(item.code)}
              errorMsg={errors.get(item.code)}
              active={activeCode === item.code}
              draggable={canDrag}
              onSelect={() => store.setActiveCode(item.code)}
              onOpenDetail={() => setDetailCode(item.code)}
              onRemove={() => handleRemove(item.code)}
              onDragStart={handleDragStart(item.code)}
              onDragOver={handleDragOver(item.code)}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop(item.code)}
              onDragEnd={handleDragEnd}
            />
          ))
        )}
      </div>

      {lastRefreshAt > 0 && (
        <footer className="app-footer">
          更新于 {formatTime(lastRefreshAt)}
        </footer>
      )}

      {detailCode && (
        <DetailPanel
          code={detailCode}
          onClose={() => setDetailCode(null)}
        />
      )}

      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}

      {import.meta.env.DEV && showMock && (
        <MockPanel
          onClose={() => setShowMock(false)}
          onRun={runMockCheck}
        />
      )}
    </div>
  );
}
