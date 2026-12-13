// TradingView Lightweight Charts, wrapped the way the canvas's project/chart.js (V58) wraps it.
// The library's attribution logo stays on: its licence asks for it. Charts show their numbers only
// in the popover that follows the cursor.
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type MouseEventParams,
  type UTCTimestamp,
} from "lightweight-charts";

import { type Bar, compact, percent, type ShareColumn } from "./view.ts";

// The library treats every time as UTC, so local time is passed as if it were UTC.
const toTime = (ms: number) =>
  Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / 1000) as UTCTimestamp;

export function timeText(ms: number) {
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// The tokens live on .vx-app, so they are read off the chart's own box.
function theme(el: HTMLElement) {
  const style = getComputedStyle(el);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    up: token("--brand"),
    down: token("--destructive"),
    text: token("--ink-muted"),
    rule: token("--rule"),
    font: style.fontFamily,
    token,
  };
}

function baseChart(el: HTMLElement, colors: ReturnType<typeof theme>) {
  return createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: "transparent" },
      textColor: colors.text,
      fontFamily: colors.font,
      fontSize: 11,
    },
    grid: { vertLines: { color: colors.rule }, horzLines: { color: colors.rule } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 2 },
    handleScroll: { vertTouchDrag: false },
  });
}

// A chart created before its box has a width squeezes every bar to the right, so fit again when
// the width changes. The theme class on <html> flips the tokens, so the chart repaints then.
function watch(chart: IChartApi, el: HTMLElement, repaint: () => void) {
  let width = 0;
  const resize = new ResizeObserver(() => {
    if (el.clientWidth === width) return;
    width = el.clientWidth;
    chart.timeScale().fitContent();
  });
  resize.observe(el);
  const theme = new MutationObserver(repaint);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => {
    resize.disconnect();
    theme.disconnect();
    chart.remove();
  };
}

/** A row is [key, value, value colour, series colour]. */
type PopRow = [string, string, string?, string?];

function renderPop(
  box: HTMLElement,
  data: { title: string; big?: string; bigColor?: string; rows: PopRow[] },
) {
  const line = (cls: string, text: string, color?: string) => {
    const el = document.createElement("span");
    el.className = cls;
    el.textContent = text;
    if (color) el.style.color = color;
    return el;
  };
  box.textContent = "";
  box.append(line("vx-pop-title", data.title));
  if (data.big) box.append(line("vx-pop-big", data.big, data.bigColor));
  for (const [key, value, color, dot] of data.rows) {
    const row = line("vx-pop-row", "");
    const name = line("vx-pop-key", key);
    if (dot) {
      const swatch = line("vx-pop-dot", "");
      swatch.style.background = dot;
      name.prepend(swatch);
    }
    row.append(name, line("vx-pop-value", value, color));
    box.append(row);
  }
}

function makeTip(el: HTMLElement) {
  const tip = document.createElement("div");
  tip.className = "vx-pop vx-pop-live";
  tip.hidden = true;
  el.append(tip);
  const place = (point: { x: number; y: number }) => {
    const GAP = 14;
    const left =
      point.x + GAP + tip.offsetWidth > el.clientWidth
        ? point.x - GAP - tip.offsetWidth
        : point.x + GAP;
    const top =
      point.y + GAP + tip.offsetHeight > el.clientHeight
        ? point.y - GAP - tip.offsetHeight
        : point.y + GAP;
    tip.style.left = Math.max(0, left) + "px";
    tip.style.top = Math.max(0, top) + "px";
  };
  return { tip, place };
}

export type Mode = "line" | "candles";

/**
 * The price chart: an area line or candles, with volume under them. A `simple` chart has no volume,
 * no wheel zoom and a shorter popover.
 */
export function priceChart(
  el: HTMLElement,
  format: (value: number) => string,
  precision: number,
  simple = false,
) {
  let colors = theme(el);
  const priceFormat = { type: "price" as const, precision, minMove: 10 ** -precision };
  const chart = baseChart(el, colors);
  chart.applyOptions({
    rightPriceScale: {
      borderVisible: false,
      scaleMargins: { top: 0.1, bottom: simple ? 0.04 : 0.22 },
    },
    crosshair: { mode: CrosshairMode.Magnet },
    handleScroll: { vertTouchDrag: false, mouseWheel: !simple },
    handleScale: { mouseWheel: !simple },
  });
  const area = chart.addSeries(AreaSeries, {
    lineWidth: 2,
    priceLineVisible: false,
    priceFormat,
  });
  const candles = chart.addSeries(CandlestickSeries, {
    borderVisible: false,
    priceLineVisible: false,
    priceFormat,
    visible: false,
  });
  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: "",
    priceFormat: { type: "volume" },
    lastValueVisible: false,
    priceLineVisible: false,
    visible: !simple,
  });
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });

  const paint = () => {
    colors = theme(el);
    chart.applyOptions({
      layout: { textColor: colors.text },
      grid: { vertLines: { color: colors.rule }, horzLines: { color: colors.rule } },
    });
    candles.applyOptions({
      upColor: colors.up,
      downColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
    });
  };
  paint();

  const { tip, place } = makeTip(el);
  let bars: Bar[] = [];
  let byTime = new Map<number, Bar>();
  let dataKey: string | null = null;
  let shownKey = "";
  let shownMode: Mode = "line";
  let firstTime: number | null = null;
  let entryLines: IPriceLine[] = [];
  let entry: number | null = null;
  const tone = (value: number) => (value >= 0 ? colors.up : colors.down);
  const point = (bar: Bar) => {
    const time = toTime(bar.time);
    return {
      area: { time, value: bar.close },
      candle: { time, open: bar.open, high: bar.high, low: bar.low, close: bar.close },
      volume: { time, value: bar.volume, color: tone(bar.close - bar.open) + "66" },
    };
  };

  chart.subscribeCrosshairMove((param: MouseEventParams) => {
    const bar = param.time === undefined ? undefined : byTime.get(param.time as number);
    if (!param.point || !bar || !bars[0]) {
      tip.hidden = true;
      return;
    }
    const change = (bar.close / bars[0].open - 1) * 100;
    renderPop(tip, {
      title: timeText(bar.time),
      big: format(bar.close),
      bigColor: tone(bar.close - bar.open),
      rows: [
        ...(simple
          ? []
          : ([
              ["Open", format(bar.open)],
              ["High", format(bar.high)],
              ["Low", format(bar.low)],
              ["Close", format(bar.close)],
            ] as PopRow[])),
        ...(bar.volume ? [["Vol", compact(bar.volume)] as PopRow] : []),
        ["Change", percent(change), tone(change)],
      ],
    });
    tip.hidden = false;
    place(param.point);
  });

  const api = {
    /** `key` changes with the vertical or the period. Otherwise only the newest bar moves. */
    update(key: string, next: Bar[], mode: Mode) {
      if (!next.length) return;
      const fresh = key !== dataKey;
      if (fresh) paint();
      shownKey = key;
      shownMode = mode;
      bars = next;
      const last = bars.at(-1)!;
      const line = tone(last.close - bars[0]!.open);
      area.applyOptions({
        visible: mode === "line",
        lineColor: line,
        topColor: line + "55",
        bottomColor: line + "05",
      });
      candles.applyOptions({ visible: mode === "candles" });
      if (fresh || bars[0]!.time !== firstTime) {
        const points = bars.map(point);
        area.setData(points.map((each) => each.area));
        candles.setData(points.map((each) => each.candle));
        volume.setData(points.map((each) => each.volume));
        byTime = new Map(bars.map((bar) => [toTime(bar.time), bar]));
        firstTime = bars[0]!.time;
        dataKey = key;
        if (fresh) chart.timeScale().fitContent();
      } else {
        const now = point(last);
        area.update(now.area);
        candles.update(now.candle);
        volume.update(now.volume);
        byTime.set(toTime(last.time), last);
      }
    },
    /** A dashed line at the price a position was opened. */
    setEntry(price: number | null) {
      entry = price;
      const both: ISeriesApi<"Area" | "Candlestick">[] = [area, candles];
      entryLines.forEach((line, i) => both[i]!.removePriceLine(line));
      entryLines = price
        ? both.map((series) =>
            series.createPriceLine({
              price,
              color: colors.text,
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: "Your Entry",
            }),
          )
        : [];
    },
    remove: watch(chart, el, () => {
      // Volume colours are baked into the data, so the bars go in again.
      dataKey = null;
      api.update(shownKey, bars, shownMode);
      api.setEntry(entry);
    }),
  };
  return api;
}

export type SharePart = { id: string; label: string; color: string };
export type ShareMode = "line" | "area" | "relative";

/**
 * One line per vertical on a single % axis, or (`area`) stacked bands filling 0 to 100%, or
 * (`relative`) each vertical's move against its own stock, with the stock as a dashed 0% line.
 */
export function shareChart(el: HTMLElement) {
  let colors = theme(el);
  const chart = baseChart(el, colors);
  chart.applyOptions({
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.06 } },
    crosshair: { mode: CrosshairMode.Normal, horzLine: { visible: false, labelVisible: false } },
  });
  const priceFormat = {
    type: "custom" as const,
    minMove: 0.1,
    formatter: (value: number) => (mode === "relative" ? percent(value) : value.toFixed(1) + "%"),
  };
  const { tip, place } = makeTip(el);
  let lines: ISeriesApi<"Line" | "Area">[] = [];
  let parts: SharePart[] = [];
  let selected = "";
  let mode: ShareMode = "line";
  let shown: ShareColumn[] = [];
  let byTime = new Map<number, ShareColumn>();
  let dataKey: string | null = null;
  let shownKey = "";
  let firstTime: number | null = null;
  let base: number[] = [];
  let baseLabel = "";
  // The library cannot read a CSS variable, so "var(--split-1)" is resolved first.
  const cssColor = (value: string) => colors.token(value.slice(4, -1));
  // Stacked, series n sits at the running total of shares 0..n, so its band spans part n's share.
  // Relative, a part's price is the stock's times its share, so its move against the stock is
  // how far its share has drifted from the first bar.
  const valueOf = (column: ShareColumn, n: number) =>
    mode === "area"
      ? column.w.slice(0, n + 1).reduce((total, w) => total + w, 0)
      : mode === "relative"
        ? ((column.w[n] ?? base[n]!) / base[n]! - 1) * 100
        : (column.w[n] ?? 0);
  const wholeScale = () => ({ priceRange: { minValue: 0, maxValue: 100 } });

  chart.subscribeCrosshairMove((param: MouseEventParams) => {
    const column = param.time === undefined ? undefined : byTime.get(param.time as number);
    if (!param.point || !column) {
      tip.hidden = true;
      return;
    }
    renderPop(tip, {
      title: timeText(column.time),
      // Stacked, rows follow the bands top to bottom; as lines, the biggest share first.
      rows: parts
        .map((part, n) => ({
          part,
          n,
          v: mode === "area" ? (column.w[n] ?? 0) : valueOf(column, n),
        }))
        .sort((a, b) => (mode === "area" ? b.n - a.n : b.v - a.v))
        .map(({ part, v }) => [
          part.label,
          mode === "relative" ? percent(v) : v.toFixed(1) + "%",
          part.id === selected ? "var(--brand)" : undefined,
          part.color,
        ]),
    });
    tip.hidden = false;
    place(param.point);
  });

  const api = {
    /** `key` changes with the stock or the period. Otherwise only the newest point moves. */
    update(
      key: string,
      nextParts: SharePart[],
      columns: ShareColumn[],
      nextSelected: string,
      nextMode: ShareMode,
      nextBaseLabel = "",
    ) {
      if (!columns.length) return;
      const fresh = key !== dataKey || nextMode !== mode;
      parts = nextParts;
      selected = nextSelected;
      mode = nextMode;
      baseLabel = nextBaseLabel;
      shown = columns;
      shownKey = key;
      if (fresh || columns[0]!.time !== firstTime) {
        if (fresh) {
          colors = theme(el);
          chart.applyOptions({
            layout: { textColor: colors.text },
            grid: { vertLines: { color: colors.rule }, horzLines: { color: colors.rule } },
          });
        }
        lines.forEach((line) => chart.removeSeries(line));
        // Each part's first known share, so a bar missing a candle does not set the baseline.
        base = parts.map((_, n) => columns.find((column) => column.w[n])?.w[n] ?? 1);
        const stacked = mode === "area";
        chart.priceScale("right").applyOptions({
          scaleMargins: stacked ? { top: 0.04, bottom: 0 } : { top: 0.08, bottom: 0.06 },
        });
        // Every band fills down to the floor, so the top one is drawn first and each lower one over
        // it. A thin edge in the page colour keeps neighbouring bands apart.
        const edge = colors.token("--background");
        const order = parts.map((_, n) => n);
        if (stacked) order.reverse();
        lines = [];
        for (const n of order) {
          const color = cssColor(parts[n]!.color);
          const series: ISeriesApi<"Line" | "Area"> = stacked
            ? chart.addSeries(AreaSeries, {
                lineColor: edge,
                lineWidth: 1,
                topColor: color,
                bottomColor: color,
                crosshairMarkerVisible: false,
                lastValueVisible: false,
                priceLineVisible: false,
                priceFormat,
                autoscaleInfoProvider: wholeScale,
              })
            : chart.addSeries(LineSeries, {
                color,
                lineWidth: 2,
                priceLineVisible: false,
                priceFormat,
              });
          series.setData(
            columns.map((column) => ({ time: toTime(column.time), value: valueOf(column, n) })),
          );
          lines[n] = series;
        }
        if (mode === "relative" && lines[0])
          lines[0].createPriceLine({
            price: 0,
            color: colors.text,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: baseLabel,
          });
        byTime = new Map(columns.map((column) => [toTime(column.time), column]));
        firstTime = columns[0]!.time;
        dataKey = key;
        if (fresh) chart.timeScale().fitContent();
      } else {
        const last = columns.at(-1)!;
        lines.forEach((line, n) =>
          line.update({ time: toTime(last.time), value: valueOf(last, n) }),
        );
        byTime.set(toTime(last.time), last);
      }
      if (mode !== "area")
        lines.forEach((line, n) =>
          line.applyOptions({ lineWidth: parts[n]!.id === selected ? 3 : 2 }),
        );
    },
    remove: watch(chart, el, () => {
      dataKey = null;
      api.update(shownKey, parts, shown, selected, mode, baseLabel);
    }),
  };
  return api;
}
