import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { FundCandidate, FundDetail, IndexDetail } from "./types/fund";
import { fetchFundCandidates, fetchFundDetails, applyLastEstimate } from "./services/fundApi";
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
  const [candidatesError, setCandidatesError] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [detailCode, setDetailCode] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showMock, setShowMock] = useState(false);
  // 功能①:列表排序(默认按添加顺序,用户可拖拽重排)/搜索(临时 UI 态,不持久化)
  const [sortBy, setSortBy] = useState<SortBy>("added");
  const [query, setQuery] = useState("");
  // 置顶:置顶后失焦不自动隐藏,方便按截图快捷键(每次打开重置为未置顶)
  const [pinned, setPinned] = useState(false);

  // 截图模式:VITE_SHOT_ADD=1 时自动展开添加面板(展示指数预设)
  useEffect(() => {
    if (import.meta.env.VITE_SHOT_ADD) {
      const t = setTimeout(() => setShowAdd(true), 1500);
      return () => clearTimeout(t);
    }
  }, []);

  // 截图模式:?shot=1 时自动打开第一只基金详情
  // 或 VITE_SHOT_DETAIL=code 构建期注入打开指定详情(自动化截图用)
  useEffect(() => {
    const shotDetail = import.meta.env.VITE_SHOT_DETAIL as string | undefined;
    if (shotDetail) {
      const t = setTimeout(() => setDetailCode(shotDetail), 3000);
      return () => clearTimeout(t);
    }
    if (new URLSearchParams(window.location.search).get("shot") === "1") {
      const t = setTimeout(() => {
        const first = useFundStore.getState().funds[0];
        if (first) setDetailCode(first.code);
      }, 3000);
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

  // ---- 搜索候选:可重入的加载器 ----
  // 候选列表只在启动时加载一次;若当时网络抖动失败,搜索会一直搜不到任何基金
  // (应用常驻,用户可能几天不重启)。因此加载失败不静默:记录错误态,
  // 并在打开添加面板时自动重试(见下方 showAdd effect)。
  const loadCandidates = useCallback(async () => {
    setCandidatesLoading(true);
    setCandidatesError(false);
    try {
      const list = await fetchFundCandidates();
      setCandidates(list);
    } catch (e) {
      console.error("[candidates] 加载基金候选失败:", e);
      setCandidatesError(true);
    } finally {
      setCandidatesLoading(false);
    }
  }, []);

  // 打开添加面板时:候选为空(启动时加载失败)则自动重新加载一次。
  // 用 ref 防抖:面板持续打开期间只自动重试一次(失败后靠手动"重试"按钮),
  // 避免加载失败 → loading 翻转 → 再触发 → 无限循环请求。
  const retriedOnOpen = useRef(false);
  useEffect(() => {
    if (!showAdd) {
      retriedOnOpen.current = false; // 关面板重置,下次打开可再自动重试
      return;
    }
    if (!retriedOnOpen.current && candidates.length === 0 && !candidatesLoading) {
      retriedOnOpen.current = true;
      void loadCandidates();
    }
  }, [showAdd, candidates.length, candidatesLoading, loadCandidates]);

  // ---- 初始化:加载持久化数据 + 搜索候选 + 首次刷新 ----
  useEffect(() => {
    (async () => {
      const persisted = await loadState();
      if (persisted) store.hydrate(persisted);

      // 截图模式:若无持久化数据,注入示例数据(基金+指数混合)便于截图
      // 通过 VITE_SHOT_MODE 构建期变量触发,正常构建不注入
      if (import.meta.env.VITE_SHOT_MODE && useFundStore.getState().funds.length === 0) {
        const now = Date.now();
        const samples: Array<{ code: string; name: string; kind: "fund" | "index" }> = [
          { code: "000001", name: "华夏成长混合", kind: "fund" },
          { code: "110011", name: "易方达中小盘", kind: "fund" },
          { code: "161725", name: "招商中证白酒", kind: "fund" },
          { code: "sh000001", name: "上证指数", kind: "index" },
          { code: "sz399006", name: "创业板指", kind: "index" },
          { code: "hkHSI", name: "恒生指数", kind: "index" },
        ];
        samples.forEach((s, i) =>
          store.addFund({ code: s.code, name: s.name, addedAt: now + i * 1000, kind: s.kind })
        );
      }

      hydrated.current = true; // 标记完成,允许后续持久化

      // 加载搜索候选(失败不阻塞;AddFund 打开时会自动重试,见 loadCandidates)
      await loadCandidates();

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

      // 采集估算快照(仅基金):用本次 fetch 的原始 detail 记录,先于回放,
      // 避免把回放的历史估算误当作"今日实时估算"写入今日快照
      const st = useFundStore.getState();
      for (const [code, val] of merged) {
        if (!(val instanceof Error) && val.kind === "fund") {
          st.recordEstimate(code, val);
        }
      }
      // 非交易时段回放:对本次未产生 estimate 的基金,从历史快照恢复最近一次估算,
      // 让"估涨"在收盘后/周末仍显示与"日涨"区分的估算值(仅作用于 UI 缓存)
      const detailsForUi = new Map<string, FundDetail | IndexDetail | Error>();
      for (const [code, val] of merged) {
        if (!(val instanceof Error) && val.kind === "fund" && !val.estimate) {
          detailsForUi.set(code, applyLastEstimate(val, st.estimateHistory[code]));
        } else {
          detailsForUi.set(code, val);
        }
      }
      store.setDetails(detailsForUi);

      // 阈值检查:用原始 merged(不含历史回放,避免非交易时段基于旧估算误触发告警)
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
  // 用鼠标事件实现(非 HTML5 DnD):WKWebView 对 HTML5 drag-and-drop 支持不稳定,
  // drop 事件经常不触发。改用 mousedown/mousemove/mouseup + elementFromPoint 定位目标行。
  const canDrag = sortBy === "added" && query.trim() === "";
  const dragStateRef = useRef<{
    code: string;
    moved: boolean;
  } | null>(null);

  // 拖拽手柄 mousedown:记录起始 code,挂全局 move/up
  const handleDragHandleDown = useCallback(
    (code: string) => (e: React.MouseEvent) => {
      // 只响应左键
      if (e.button !== 0) return;
      e.preventDefault(); // 阻止默认的文本选择/原生拖拽
      e.stopPropagation(); // 不触发行的 onClick(打开详情)
      dragStateRef.current = { code, moved: false };

      const onMove = (ev: MouseEvent) => {
        if (!dragStateRef.current) return;
        dragStateRef.current.moved = true;
        // 用鼠标位置找当前悬停的行
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const row = el?.closest("[data-row-code]") as HTMLElement | null;
        // 清除所有高亮,只高亮当前
        document
          .querySelectorAll(".fund-row-dragover")
          .forEach((n) => n.classList.remove("fund-row-dragover"));
        if (row && row.dataset.rowCode !== dragStateRef.current.code) {
          row.classList.add("fund-row-dragover");
        }
      };

      const onUp = (ev: MouseEvent) => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        const st = dragStateRef.current;
        dragStateRef.current = null;
        document
          .querySelectorAll(".fund-row-dragover")
          .forEach((n) => n.classList.remove("fund-row-dragover"));
        if (!st || !st.moved) return; // 没移动 = 普通点击,不排序

        // 找松开位置的行
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const row = el?.closest("[data-row-code]") as HTMLElement | null;
        const targetCode = row?.dataset.rowCode;
        if (!targetCode || targetCode === st.code) return;

        // 在 funds 原始数组里找 index
        const allFunds = useFundStore.getState().funds;
        const from = allFunds.findIndex((f) => f.code === st.code);
        const to = allFunds.findIndex((f) => f.code === targetCode);
        if (from !== -1 && to !== -1) {
          store.reorderFunds(from, to);
        }
      };

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [store]
  );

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
          candidatesLoading={candidatesLoading}
          candidatesError={candidatesError}
          onRetryCandidates={() => void loadCandidates()}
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
              sortBy={sortBy}
              onSelect={() => store.setActiveCode(item.code)}
              onOpenDetail={() => setDetailCode(item.code)}
              onRemove={() => handleRemove(item.code)}
              onDragHandleDown={handleDragHandleDown(item.code)}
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

      {showSettings && (
        <SettingsPanel
          onClose={() => setShowSettings(false)}
          onImported={() => refresh()}
          setOpPinned={async (op) => {
            // op=true:导入导出期间固定(失焦不隐藏);op=false:恢复用户原本图钉状态
            // 必须 await,确保 Rust 端先设置好 pinned 再继续后续操作(否则失焦事件竞态导致隐藏)
            await invoke("set_pinned", { pinned: op || pinned });
          }}
        />
      )}

      {import.meta.env.DEV && showMock && (
        <MockPanel
          onClose={() => setShowMock(false)}
          onRun={runMockCheck}
        />
      )}
    </div>
  );
}
