// Draw a Vega-Lite spec to SVG (for web and email) and PNG (for MCP clients and chat images).
// Runs fully in Node: no browser, no canvas, no data leaves the server.

import * as vega from "vega";
import { compile } from "vega-lite";
import { Resvg } from "@resvg/resvg-js";

export async function renderSvg(spec: Record<string, unknown>): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vg = compile(spec as any).spec;
  const view = new vega.View(vega.parse(vg), { renderer: "none" });
  try {
    return await view.toSVG();
  } finally {
    view.finalize();
  }
}

export function svgToPng(svg: string, width = 1280): Buffer {
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    background: "#ffffff",
    font: { loadSystemFonts: true, defaultFontFamily: "Helvetica" },
  }).render();
  return png.asPng();
}
