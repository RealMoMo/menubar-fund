// 列表排序/过滤纯函数(功能①)
// 排序不持久化(临时 UI 态);降序,缺值排末尾;过滤大小写不敏感

import type { FundItem, FundDetail, IndexDetail } from "../types/fund";

export type SortBy = "added" | "est" | "day" | "year";

/**
 * 取排序数值。无值返回 -Infinity 排末尾。
 * @param fund 基金项(文档名,当前实现按 detail 取值;下划线前缀表示本函数暂未读取,
 *   保留位置参数以匹配 spec 公开签名,便于后续按基金属性扩展排序)
 * - 指数: est/day 用 changePct,year 无值排末尾
 * - 基金 est: 盘中估算涨幅优先(estimate.estGszl),否则回退日涨幅(equityReturn)
 * - 基金 day: 日涨幅(equityReturn)
 * - 基金 year: 近1年收益(syl1n)
 */
export function sortValue(
  _fund: FundItem,
  detail: FundDetail | IndexDetail | undefined,
  sortBy: SortBy
): number {
  // 指数没有 estimate/syl1n;est/day 都用 changePct,year 无值排末尾
  if (detail?.kind === "index") {
    if (sortBy === "year") return detail.return1y ?? -Infinity;
    return detail.changePct;
  }
  switch (sortBy) {
    case "est":
      return detail?.estimate?.estGszl ?? detail?.equityReturn ?? -Infinity;
    case "day":
      return detail?.equityReturn ?? -Infinity;
    case "year":
      return detail?.syl1n ?? -Infinity;
    case "added":
      // "added" 由 sortFunds 提前处理,不会走到这里;兜底返回 -Infinity
      return -Infinity;
  }
}

/**
 * 排序(纯函数,不改原数组)。降序,缺值排末尾。
 * sortBy="added" 时保持原数组顺序(按添加顺序),供用户拖拽自定义排序后保持。
 */
export function sortFunds(
  funds: FundItem[],
  details: Map<string, FundDetail | IndexDetail>,
  sortBy: SortBy
): FundItem[] {
  // "added": 不排序,按 funds 原始顺序(即添加顺序/拖拽后的顺序)
  if (sortBy === "added") return [...funds];
  return [...funds].sort(
    (a, b) => sortValue(b, details.get(b.code), sortBy) - sortValue(a, details.get(a.code), sortBy)
  );
}

/**
 * 按名称/代码过滤(大小写不敏感)。空 query 返回原数组(不过滤)。
 */
export function filterFunds(funds: FundItem[], query: string): FundItem[] {
  const q = query.trim().toLowerCase();
  if (q === "") return funds;
  return funds.filter(
    (f) =>
      f.name.toLowerCase().includes(q) || f.code.toLowerCase().includes(q)
  );
}
