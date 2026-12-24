// One analysis, many front doors. The same numbers become:
// - a Vega-Lite spec (web pages, Power BI Deneb visual, rendered to SVG/PNG for MCP clients and email)
// - an Adaptive Card with a native chart (Teams, Microsoft 365 Copilot, Outlook)
// - CSV (Excel, Power BI import)
// - plain Markdown (Slack, any chat that only shows text)

import type { Analysis } from "./analyze.js";
import { fmt } from "./analyze.js";

export const BRAND = {
  blue: "#1d4cff",
  ink: "#0b1220",
  grey: "#5a6475",
  line: "#e3e7ed",
  palette: ["#1d4cff", "#0b1220", "#7c95ff", "#c6f36b", "#5a6475", "#b9c6ff", "#98a1b0", "#2f6b3a"],
  font: "Helvetica Neue, Helvetica, Arial, sans-serif",
};

const OTHER = "__other";

export function vegaLiteSpec(a: Analysis, opts: { width?: number; height?: number; bare?: boolean; compact?: boolean } = {}): Record<string, unknown> {
  // compact: for narrow places (phone, side panel). Bigger text, shorter labels.
  const width = opts.width ?? (opts.compact ? 300 : 640);
  const fs = opts.compact ? 13 : 11;
  const labelLimit = opts.compact ? 130 : 260;
  // In compact charts "Name (ID)" becomes "Name"; the facts text keeps the ID.
  const short = (p: { key: string; label: string }) => (opts.compact && p.key !== OTHER ? p.label.replace(/ \([^)]*\)$/, "") : p.label);
  const values = a.points.map((p, i) => ({ label: short(p), value: p.value, order: i, other: p.key === OTHER, partial: Boolean(p.partial) }));
  const unit = a.measure.unit ? ` (${a.measure.unit})` : "";
  const yTitle = `${a.measure.label}${unit}`;
  const config = {
    font: BRAND.font,
    background: "#ffffff",
    view: { stroke: null },
    axis: { labelColor: BRAND.grey, titleColor: BRAND.grey, gridColor: BRAND.line, domainColor: BRAND.line, tickColor: BRAND.line, labelFontSize: fs, titleFontSize: fs, titleFontWeight: 500 },
    title: { color: BRAND.ink, fontSize: 16, fontWeight: 600, anchor: "start", subtitleColor: BRAND.grey, subtitleFontSize: 11, offset: 14 },
    legend: { labelColor: BRAND.grey, titleColor: BRAND.grey, labelFontSize: fs },
  };
  const base = {
    $schema: "https://vega.github.io/schema/vega-lite/v6.json",
    // bare: no title, for places that already show it (Teams card, email, web page).
    ...(opts.bare ? {} : { title: { text: a.title, subtitle: `${a.source} · ${a.coverage.text}` } }),
    data: { values },
    config,
    padding: 16,
  };
  const axisFormat = { format: "~s" };

  switch (a.chart) {
    case "bar": {
      const height = opts.height ?? Math.max(160, values.length * (opts.compact ? 34 : 30));
      const y = { field: "label", type: "nominal", sort: null, title: null, axis: { labelLimit } };
      return {
        ...base,
        width,
        height,
        encoding: { y, x: { field: "value", type: "quantitative", title: yTitle, axis: axisFormat } },
        layer: [
          {
            mark: { type: "bar", cornerRadiusEnd: 4, height: { band: 0.7 } },
            encoding: { color: { condition: { test: "datum.other", value: "#b9c2cf" }, value: BRAND.blue } },
          },
          {
            mark: { type: "text", align: "left", dx: 4, color: BRAND.ink, fontSize: fs },
            encoding: { text: { field: "value", type: "quantitative", format: ",.3~s" } },
          },
        ],
      };
    }
    case "column":
      return {
        ...base,
        width,
        height: opts.height ?? 280,
        mark: { type: "bar", cornerRadiusEnd: 4, color: BRAND.blue },
        encoding: {
          x: { field: "label", type: "nominal", sort: null, title: null, axis: { labelAngle: 0 } },
          y: { field: "value", type: "quantitative", title: yTitle, axis: axisFormat },
        },
      };
    case "line":
      return {
        ...base,
        width,
        height: opts.height ?? 280,
        encoding: {
          x: { field: "label", type: "ordinal", sort: null, title: null, axis: { labelAngle: values.length > 12 ? -45 : 0 } },
          y: { field: "value", type: "quantitative", title: yTitle, axis: axisFormat },
        },
        // A period that is still running is shown as a hollow grey point, not as a drop in the line.
        layer: [
          { transform: [{ filter: "!datum.partial" }], mark: { type: "area", color: { x1: 1, y1: 1, x2: 1, y2: 0, gradient: "linear", stops: [{ offset: 0, color: "#ffffff" }, { offset: 1, color: "#c9d5ff" }] } } },
          { transform: [{ filter: "!datum.partial" }], mark: { type: "line", color: BRAND.blue, strokeWidth: 2.5, point: { filled: true, size: 40, color: BRAND.blue } } },
          { transform: [{ filter: "datum.partial" }], mark: { type: "point", filled: false, size: 60, strokeWidth: 2, color: "#98a1b0" } },
        ],
      };
    case "pie":
    case "donut":
      return {
        ...base,
        width: Math.min(width, 520),
        height: opts.height ?? 280,
        mark: { type: "arc", innerRadius: a.chart === "donut" ? 70 : 0, stroke: "#ffffff", strokeWidth: 2 },
        encoding: {
          theta: { field: "value", type: "quantitative", stack: true },
          order: { field: "order" },
          color: { field: "label", type: "nominal", sort: null, title: null, scale: { range: BRAND.palette } },
          tooltip: [{ field: "label" }, { field: "value", format: "," }],
        },
      };
  }
}

/**
 * Adaptive Card 1.5 with a native chart element. Teams (desktop, web, mobile) draws
 * Chart.* elements itself; other hosts ignore them, so the facts are repeated as text.
 */
export function adaptiveCard(a: Analysis, opts: { powerBiUrl?: string; imageUrl?: string } = {}): Record<string, unknown> {
  const data = a.points;
  let chart: Record<string, unknown>;
  switch (a.chart) {
    case "line":
      chart = { type: "Chart.Line", title: a.measure.label, data: [{ legend: a.measure.label, values: data.map((p) => ({ x: p.label, y: p.value })) }] };
      break;
    case "pie":
    case "donut":
      chart = { type: a.chart === "pie" ? "Chart.Pie" : "Chart.Donut", title: a.measure.label, data: data.map((p) => ({ legend: p.label, value: p.value })) };
      break;
    case "bar":
      chart = { type: "Chart.HorizontalBar", title: a.measure.label, data: data.map((p) => ({ x: p.label, y: p.value })) };
      break;
    default:
      chart = { type: "Chart.VerticalBar", title: a.measure.label, data: data.map((p) => ({ x: p.label, y: p.value })) };
  }
  // Hosts without chart support show the image instead (if one is hosted) or the facts below.
  if (opts.imageUrl) chart.fallback = { type: "Image", url: opts.imageUrl, altText: a.title };

  const actions: Record<string, unknown>[] = [];
  if (opts.powerBiUrl) actions.push({ type: "Action.OpenUrl", title: "Open the full report in Power BI", url: opts.powerBiUrl });

  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: a.title, weight: "Bolder", size: "Medium", wrap: true },
      chart,
      ...a.insights.map((t) => ({ type: "TextBlock", text: `• ${t}`, wrap: true, spacing: "Small" })),
      ...a.notes.map((t) => ({ type: "TextBlock", text: t, wrap: true, isSubtle: true, size: "Small", spacing: "Small" })),
      { type: "TextBlock", text: `Source: ${a.source}. Filter: ${a.filter}. ${a.coverage.text}`, wrap: true, isSubtle: true, size: "Small", spacing: "Medium" },
    ],
    ...(actions.length ? { actions } : {}),
  };
}

export function toCsv(a: Analysis): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = [a.group_by.label, `${a.measure.label}${a.measure.unit ? ` (${a.measure.unit})` : ""}`];
  return [header.map(esc).join(","), ...a.points.map((p) => `${esc(p.label)},${p.value}`)].join("\n") + "\n";
}

export function toMarkdown(a: Analysis): string {
  const rows = a.points.map((p) => `| ${p.label.replace(/\|/g, "/")} | ${fmt(p.value, a.measure.unit)} |`);
  return [
    `**${a.title}**`,
    "",
    ...a.insights.map((t) => `- ${t}`),
    "",
    `| ${a.group_by.label} | ${a.measure.label} |`,
    "|---|---:|",
    ...rows,
    "",
    `_${a.source}. Filter: ${a.filter}. ${a.coverage.text}_`,
  ].join("\n");
}
