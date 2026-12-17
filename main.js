"use strict";

/*
 * 调墨配方管理（Ink Formula Manager）
 * 适用于 Obsidian 1.4+，无需构建：直接加载 main.js。
 */

const obsidian = require("obsidian");
const {
  Plugin,
  PluginSettingTab,
  Setting,
  Modal,
  ItemView,
  Notice,
  TFile,
  TFolder,
  FuzzySuggestModal,
  normalizePath,
  stringifyYaml,
} = obsidian;

const VIEW_TYPE = "ink-formula-library";
const FORMULA_TYPE = "ink-formula";
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const FORMULA_TAG = "调墨配方";

const DEFAULT_SETTINGS = {
  formulaFolder: "调墨配方",
  attachmentFolder: "调墨配方/附件",
  defaultUnit: "份",
  openAfterCreate: true,
  imageWidth: 400,
  defaultBatchKg: 20,
  defaultWastage: 2,
  defaultLabCondition: "D65/10",
  aniloxUnit: "lpi",
  aniloxPresets: "200,250,300,350,400,450,500,600,700,800,1000",
  factories: "青岛合兴,天津世凯威",
  defaultFactory: "天津世凯威",
};

/* 常用印墨颜色名 → 十六进制，用于中文色名识别与自动命名 */
const NAMED_COLORS = [
  ["大红", "#C8102E"],
  ["正红", "#E60012"],
  ["朱红", "#E34234"],
  ["深红", "#8B0000"],
  ["洋红", "#C2185B"],
  ["玫红", "#E4007F"],
  ["桃红", "#F06292"],
  ["橙色", "#F58220"],
  ["橘黄", "#F7A600"],
  ["金黄", "#F2B705"],
  ["柠檬黄", "#F7E017"],
  ["中黄", "#FFD100"],
  ["浅黄", "#FFF3A0"],
  ["草绿", "#7CB342"],
  ["中绿", "#009944"],
  ["深绿", "#006B3C"],
  ["墨绿", "#1B4D3E"],
  ["青绿", "#00A99D"],
  ["天蓝", "#4FC3F7"],
  ["中蓝", "#0057B8"],
  ["品蓝", "#2B3A8F"],
  ["深蓝", "#0B1F66"],
  ["酞青蓝", "#0F4C81"],
  ["紫色", "#6A1B9A"],
  ["紫红", "#8E2A6B"],
  ["棕色", "#6D4C41"],
  ["咖啡", "#4E342E"],
  ["金色", "#C9A227"],
  ["银色", "#BFC5CC"],
  ["黑色", "#111111"],
  ["白色", "#FFFFFF"],
  ["灰色", "#808080"],
  ["透明", "#E8EDF2"],
];

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function clearEl(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
}

function normalizeHex(value) {
  let s = String(value === undefined || value === null ? "" : value).trim();
  s = s.replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) {
    s = s.split("").map((c) => c + c).join("");
  }
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return "#" + s.toUpperCase();
}

function hexToRgb(hex) {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const n = parseInt(normalized.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** 支持 #RRGGBB / rgb(r,g,b) / 中文颜色名 */
function resolveColor(raw) {
  const s = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!s) return null;
  const hex = normalizeHex(s);
  if (hex) return hex;
  const rgb = s.match(/^rgba?\s*\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i);
  if (rgb) {
    const parts = [rgb[1], rgb[2], rgb[3]].map((n) => Math.max(0, Math.min(255, parseInt(n, 10))));
    return "#" + parts.map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  const named = NAMED_COLORS.find(([name]) => s === name || s.includes(name));
  if (named) return named[1];
  return null;
}

function nearestColorName(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return "";
  let best = NAMED_COLORS[NAMED_COLORS.length - 1];
  let bestDist = Infinity;
  for (const entry of NAMED_COLORS) {
    const c = hexToRgb(entry[1]);
    if (!c) continue;
    const dr = rgb.r - c.r;
    const dg = rgb.g - c.g;
    const db = rgb.b - c.b;
    const dist = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (dist < bestDist) {
      bestDist = dist;
      best = entry;
    }
  }
  return best[0];
}

function contrastColor(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return "#ffffff";
  const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return lum > 0.62 ? "#1b1b1b" : "#ffffff";
}

/* ------------------------------------------------------------------ */
/* 颜色科学：CIELAB / sRGB / 色差                                       */
/* ------------------------------------------------------------------ */

const LAB_D65 = { x: 95.047, y: 100.0, z: 108.883 };

function lchToLab(l, c, h) {
  const radians = (Number(h) * Math.PI) / 180;
  return {
    l: Number(l),
    a: Number(c) * Math.cos(radians),
    b: Number(c) * Math.sin(radians),
  };
}

function labToLch(lab) {
  const c = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
  let h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l: lab.l, c, h };
}

/** CIELAB (D65) → sRGB；inGamut=false 表示屏幕无法准确显示 */
function labToSrgb(lab) {
  const L = Number(lab && lab.l);
  const a = Number(lab && lab.a);
  const b = Number(lab && lab.b);
  if (![L, a, b].every(Number.isFinite)) {
    return { hex: "#9AA3AD", rgb: null, inGamut: false };
  }

  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  const pivot = (value) => {
    const cube = value * value * value;
    return cube > epsilon ? cube : (116 * value - 16) / kappa;
  };
  const xr = pivot(fx);
  const yr = L > kappa * epsilon ? Math.pow((L + 16) / 116, 3) : L / kappa;
  const zr = pivot(fz);

  const x = (xr * LAB_D65.x) / 100;
  const y = (yr * LAB_D65.y) / 100;
  const z = (zr * LAB_D65.z) / 100;

  const linear = {
    r: 3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    g: -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    b: 0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  };
  const inGamut = [linear.r, linear.g, linear.b].every((value) => value >= -0.0005 && value <= 1.0005);
  const gamma = (value) => {
    const c = Math.max(0, Math.min(1, value));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };
  const channels = [linear.r, linear.g, linear.b].map((value) => Math.round(gamma(value) * 255));
  const hex =
    "#" +
    channels
      .map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  return { hex, rgb: { r: channels[0], g: channels[1], b: channels[2] }, inGamut };
}

/** sRGB → CIELAB (D65)，用于“从色样反算 Lab” */
function srgbToLab(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const linear = [rgb.r, rgb.g, rgb.b].map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const X = (0.4124564 * linear[0] + 0.3575761 * linear[1] + 0.1804375 * linear[2]) * 100;
  const Y = (0.2126729 * linear[0] + 0.7151522 * linear[1] + 0.072175 * linear[2]) * 100;
  const Z = (0.0193339 * linear[0] + 0.119192 * linear[1] + 0.9503041 * linear[2]) * 100;
  const xr = X / LAB_D65.x;
  const yr = Y / LAB_D65.y;
  const zr = Z / LAB_D65.z;
  const f = (value) =>
    value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;
  const fx = f(xr);
  const fy = f(yr);
  const fz = f(zr);
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function deltaE76(lab1, lab2) {
  return Math.sqrt(
    Math.pow(lab1.l - lab2.l, 2) + Math.pow(lab1.a - lab2.a, 2) + Math.pow(lab1.b - lab2.b, 2)
  );
}

/** CIEDE2000 色差（Sharma 实现） */
function deltaE2000(lab1, lab2) {
  const L1 = lab1.l;
  const a1 = lab1.a;
  const b1 = lab1.b;
  const L2 = lab2.l;
  const a2 = lab2.a;
  const b2 = lab2.b;

  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.sqrt(a1p * a1p + b1 * b1);
  const C2p = Math.sqrt(a2p * a2p + b2 * b2);

  const hue = (aValue, bValue) => {
    if (aValue === 0 && bValue === 0) return 0;
    let h = (Math.atan2(bValue, aValue) * 180) / Math.PI;
    if (h < 0) h += 360;
    return h;
  };
  const h1p = hue(a1p, b1);
  const h2p = hue(a2p, b2);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360);

  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos(((hbarp - 30) * Math.PI) / 180) +
    0.24 * Math.cos(((2 * hbarp) * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hbarp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hbarp - 63) * Math.PI) / 180);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const SL = 1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin((2 * dTheta * Math.PI) / 180) * RC;

  const termL = dLp / SL;
  const termC = dCp / SC;
  const termH = dHp / SH;
  return Math.sqrt(termL * termL + termC * termC + termH * termH + RT * termC * termH);
}

function parseLabText(raw) {
  let text = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!text) return null;
  text = text
    .replace(/，/g, ",")
    .replace(/；/g, ";")
    .replace(/：/g, ":")
    .replace(/＊/g, "*")
    .replace(/－/g, "-")
    .replace(/＋/g, "+");

  const extract = (label) => {
    const pattern = new RegExp(
      "(?:^|[^a-z])" + label + "\\s*\\*?\\s*[:=]?\\s*([-+]?(?:\\d+\\.?\\d*|\\.\\d+))",
      "i"
    );
    const match = pattern.exec(text);
    return match ? Number(match[1]) : null;
  };

  const l = extract("l");
  const a = extract("a");
  const b = extract("b");
  if (l !== null && a !== null && b !== null) return { l, a, b };

  const c = extract("c");
  const h = extract("h");
  if (l !== null && c !== null && h !== null) return lchToLab(l, c, h);

  if (/lch/i.test(text)) {
    const values = text.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g);
    if (values && values.length >= 3) {
      const parsed = values.slice(0, 3).map(Number);
      if (parsed.every(Number.isFinite)) return lchToLab(parsed[0], parsed[1], parsed[2]);
    }
  }

  const values = text.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g);
  if (values && values.length >= 3) {
    const parsed = values.slice(0, 3).map(Number);
    if (parsed.every(Number.isFinite)) return { l: parsed[0], a: parsed[1], b: parsed[2] };
  }
  return null;
}

function isLabValid(lab) {
  return !!(
    lab &&
    Number.isFinite(lab.l) &&
    Number.isFinite(lab.a) &&
    Number.isFinite(lab.b) &&
    lab.l >= -50 &&
    lab.l <= 150 &&
    lab.a >= -200 &&
    lab.a <= 200 &&
    lab.b >= -200 &&
    lab.b <= 200
  );
}

function formatLab(lab) {
  if (!isLabValid(lab)) return "";
  return (
    "L* " + lab.l.toFixed(2) + " / a* " + lab.a.toFixed(2) + " / b* " + lab.b.toFixed(2)
  );
}

/** 写入 Markdown 时去掉星号，避免被当成强调语法 */
function formatLabMarkdown(lab) {
  if (!isLabValid(lab)) return "";
  return "L " + lab.l.toFixed(2) + " / a " + lab.a.toFixed(2) + " / b " + lab.b.toFixed(2);
}

function describeDeltaE(value) {
  if (!Number.isFinite(value)) return "—";
  if (value <= 1) return "极接近";
  if (value <= 2) return "很小";
  if (value <= 3) return "可接受";
  if (value <= 5) return "明显";
  return "较大";
}

function formatKg(value) {
  if (!Number.isFinite(value)) return "—";
  const rounded = Number(value.toFixed(3));
  return String(rounded);
}

/** 按总重量（kg）换算各组分投料量 */
function computeBatch(components, batchKg, wastagePercent) {
  const list = Array.isArray(components) ? components : [];
  const totalRatio = list.reduce((sum, item) => sum + Math.max(0, Number(item.ratio) || 0), 0);
  const wastage = Number.isFinite(Number(wastagePercent)) ? Math.max(0, Number(wastagePercent)) : 0;
  const baseKg = Number.isFinite(Number(batchKg)) ? Math.max(0, Number(batchKg)) : 0;
  const effectiveKg = baseKg * (1 + wastage / 100);
  const items = list.map((item) => {
    const ratio = Math.max(0, Number(item.ratio) || 0);
    const fraction = totalRatio > 0 ? ratio / totalRatio : 0;
    return {
      name: String(item.name || ""),
      ratio,
      fraction,
      percent: fraction * 100,
      kg: fraction * effectiveKg,
    };
  });
  return { totalRatio, batchKg: baseKg, wastage, effectiveKg, items };
}

function buildBatchMarkdown(formula, batch) {
  const lines = [];
  lines.push("### 开料单：" + formula.name);
  lines.push("");
  lines.push("- 配方编号：" + (formula.code || "—"));
  if (formula.lab) lines.push("- 色差仪：" + formatLabMarkdown(formula.lab));
  lines.push("- 目标批量：" + formatKg(batch.batchKg) + " kg");
  lines.push("- 损耗：" + formatKg(batch.wastage) + "%，实际投料：" + formatKg(batch.effectiveKg) + " kg");
  lines.push("");
  lines.push("| 材料 | 比例 | 占比 | 投料量（kg） |");
  lines.push("| --- | ---: | ---: | ---: |");
  batch.items.forEach((item) => {
    lines.push(
      "| " +
        escapeCell(item.name) +
        " | " +
        formatRatio(item.ratio) +
        " | " +
        item.percent.toFixed(1) +
        "% | " +
        formatKg(item.kg) +
        " |"
    );
  });
  lines.push("| **合计** | **" + formatRatio(batch.totalRatio) + "** | **100%** | **" + formatKg(batch.effectiveKg) + "** |");
  return lines.join("\n");
}

/** 以最接近的历史配方为基色，给出定性的微调方向 */
function buildCorrectionAdvice(targetLab, baseFormula, referenceFormulas) {
  if (!baseFormula || !baseFormula.lab) return null;
  const dL = targetLab.l - baseFormula.lab.l;
  const dA = targetLab.a - baseFormula.lab.a;
  const dB = targetLab.b - baseFormula.lab.b;
  const hints = [];
  const pool = [];
  [baseFormula].concat(referenceFormulas || []).forEach((formula) => {
    (formula.components || []).forEach((component) => {
      const name = String(component.name || "").trim();
      if (name && pool.indexOf(name) === -1) pool.push(name);
    });
  });
  const findName = (keywords) => pool.find((name) => keywords.some((keyword) => name.indexOf(keyword) !== -1));

  const threshold = 1.0;
  if (Math.abs(dL) >= threshold) {
    if (dL > 0) {
      hints.push({
        axis: "L",
        text: "目标更亮（ΔL = +" + dL.toFixed(1) + "）：可增加白墨/减少黑墨，或适当降低墨层厚度",
      });
    } else {
      hints.push({
        axis: "L",
        text: "目标更暗（ΔL = " + dL.toFixed(1) + "）：可少量加黑墨，或适当增加墨量",
      });
    }
  }

  if (Math.abs(dA) >= threshold) {
    const name = dA > 0 ? findName(["红", "品红", "洋红", "玫红"]) : findName(["绿", "青"]);
    if (dA > 0) {
      hints.push({
        axis: "a",
        text:
          "目标更红（Δa = +" + dA.toFixed(1) + "）：可少量补红/品红色浆" +
          (name ? "（库中候选：" + name + "）" : ""),
      });
    } else {
      hints.push({
        axis: "a",
        text:
          "目标更绿（Δa = " + dA.toFixed(1) + "）：可少量补绿/黄绿色浆，或减少红色浆" +
          (name ? "（库中候选：" + name + "）" : ""),
      });
    }
  }

  if (Math.abs(dB) >= threshold) {
    const name = dB > 0 ? findName(["黄", "橙"]) : findName(["蓝", "紫", "青"]);
    if (dB > 0) {
      hints.push({
        axis: "b",
        text:
          "目标更黄（Δb = +" + dB.toFixed(1) + "）：可少量补黄色浆" +
          (name ? "（库中候选：" + name + "）" : ""),
      });
    } else {
      hints.push({
        axis: "b",
        text:
          "目标更蓝（Δb = " + dB.toFixed(1) + "）：可少量补蓝/紫色浆，或减少黄色浆" +
          (name ? "（库中候选：" + name + "）" : ""),
      });
    }
  }

  return {
    dL,
    dA,
    dB,
    hints,
    summary: hints.length
      ? "以「" + baseFormula.name + "」为基色，先打 100–200 g 小样，逐步微调并复测 ΔE，不要一次加满。"
      : "目标与「" + baseFormula.name + "」已经很接近，可直接按该配方开料，再复测一次确认。",
  };
}

/** 用最近的历史配方加权，给出一个起始配方（不是物理精确解） */
function recommendFromHistory(targetLab, scored, batchKg) {
  const usable = (scored || []).filter(
    (entry) => entry.formula && entry.formula.components && entry.formula.components.length
  );
  const chosen = usable.slice(0, 3);
  if (!chosen.length) return null;

  const weights = chosen.map((entry) => 1 / Math.pow(Math.max(0, Number(entry.deltaE) || 0) + 1.5, 2));
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const merged = new Map();

  chosen.forEach((entry, index) => {
    const formula = entry.formula;
    const totalRatio = formula.components.reduce(
      (sum, component) => sum + Math.max(0, Number(component.ratio) || 0),
      0
    );
    if (totalRatio <= 0) return;
    const weight = weights[index] / weightSum;
    formula.components.forEach((component) => {
      const name = String(component.name || "").trim();
      if (!name) return;
      const fraction = Math.max(0, Number(component.ratio) || 0) / totalRatio;
      const item = merged.get(name) || { name, fraction: 0, sourceCount: 0 };
      item.fraction += fraction * weight;
      item.sourceCount += 1;
      merged.set(name, item);
    });
  });

  let items = Array.from(merged.values()).filter((item) => item.fraction > 0.0005);
  const itemSum = items.reduce((sum, item) => sum + item.fraction, 0);
  if (!items.length || itemSum <= 0) return null;
  items = items
    .map((item) => {
      const fraction = item.fraction / itemSum;
      return {
        name: item.name,
        fraction,
        percent: fraction * 100,
        kg: fraction * Math.max(0, Number(batchKg) || 0),
        sourceCount: item.sourceCount,
      };
    })
    .sort((a, b) => b.fraction - a.fraction);

  const predicted = { l: 0, a: 0, b: 0 };
  chosen.forEach((entry, index) => {
    const weight = weights[index] / weightSum;
    const lab = entry.lab || entry.formula.lab;
    predicted.l += lab.l * weight;
    predicted.a += lab.a * weight;
    predicted.b += lab.b * weight;
  });

  return {
    items,
    chosen,
    predicted,
    predictedDeltaE: deltaE2000(targetLab, predicted),
    batchKg: Math.max(0, Number(batchKg) || 0),
  };
}

async function copyText(text) {
  const value = String(text || "");
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (error) {
    /* fall through */
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.top = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    const success = document.execCommand("copy");
    area.remove();
    return success;
  } catch (error) {
    return false;
  }
}




/* ------------------------------------------------------------------ */
/* 配方 → Lab 的经验模型                                                */
/* 只用用户实测且未过期的 Lab 作为训练数据；预测值不写回训练集。          */
/* ------------------------------------------------------------------ */

function invertMatrix(matrix) {
  const n = matrix.length;
  if (!n) return [];
  const augmented = matrix.map((row, rowIndex) =>
    row.concat(Array.from({ length: n }, (_, columnIndex) => (rowIndex === columnIndex ? 1 : 0)))
  );
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) return null;
    if (pivot !== column) {
      const temporary = augmented[pivot];
      augmented[pivot] = augmented[column];
      augmented[column] = temporary;
    }
    const divisor = augmented[column][column];
    for (let j = column; j < 2 * n; j += 1) augmented[column][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (factor === 0) continue;
      for (let j = column; j < 2 * n; j += 1) augmented[row][j] -= factor * augmented[column][j];
    }
  }
  return augmented.map((row) => row.slice(n));
}


const COMPONENT_ROLES = {
  colorant: "色浆",
  vehicle: "调墨油",
  solvent: "溶剂",
  other: "其他",
};

function inferComponentRole(name) {
  const text = String(name || "");
  if (/(调墨油|凡立水|光油|树脂|连结料|连接料|基料|清漆|白油|蜡|助剂)/.test(text)) {
    return "vehicle";
  }
  if (/(溶剂|稀释剂|乙醇|醋酸|乙酯|丁酯|丙酯|甲苯|二甲苯|丁酮|丙酮|丙二醇|水)/.test(text)) {
    return "solvent";
  }
  if (/(色浆|色膏|颜料|色粉|色种|红|黄|蓝|绿|黑|白|紫|橙|青|金|银|荧光|钛白|炭黑|酞青|永固|耐晒|联苯|偶氮)/.test(text)) {
    return "colorant";
  }
  return "other";
}

function normalizeComponentRole(role, name) {
  return COMPONENT_ROLES[role] ? role : inferComponentRole(name);
}

function componentRoleLabel(role) {
  return COMPONENT_ROLES[role] || COMPONENT_ROLES.other;
}

function componentFractionMap(components) {
  const total = (components || []).reduce(
    (sum, component) => sum + Math.max(0, Number(component.ratio) || 0),
    0
  );
  const map = new Map();
  if (total <= 0) return map;
  (components || []).forEach((component) => {
    const name = String(component.name || "").trim();
    if (!name) return;
    const value = Math.max(0, Number(component.ratio) || 0) / total;
    map.set(name, (map.get(name) || 0) + value);
  });
  return map;
}

function buildColorModel(formulas) {
  const sources = [];
  (formulas || []).forEach((formula) => {
    if (!formula || !formula.lab || formula.labTrusted === false) return;
    if (!isLabValid(formula.lab)) return;
    if (!formula.components || !formula.components.length) return;
    const fractions = componentFractionMap(formula.components);
    if (!fractions.size) return;
    sources.push({ formula, fractions, lab: formula.lab });
  });
  if (!sources.length) return null;

  const frequency = new Map();
  sources.forEach((sample) => {
    sample.fractions.forEach((value, name) => frequency.set(name, (frequency.get(name) || 0) + 1));
  });
  const allNames = Array.from(frequency.keys());
  const maxFeatures = 32;
  const sortedNames = allNames.slice().sort((a, b) => {
    const countDiff = (frequency.get(b) || 0) - (frequency.get(a) || 0);
    return countDiff || a.localeCompare(b);
  });
  const features = sortedNames.slice(0, maxFeatures);
  const dropped = new Set(sortedNames.slice(maxFeatures));

  const samples = sources.map((sample) => {
    const x = features.map((name) => sample.fractions.get(name) || 0);
    const known = x.reduce((sum, value) => sum + value, 0);
    x.push(Math.max(0, Math.min(1, 1 - known)));
    return {
      name: sample.formula.name,
      code: sample.formula.code || "",
      x,
      lab: sample.lab,
      fractionCount: sample.fractions.size,
    };
  });

  const count = samples.length;
  const meanLab = samples.reduce(
    (sum, sample) => ({
      l: sum.l + sample.lab.l / count,
      a: sum.a + sample.lab.a / count,
      b: sum.b + sample.lab.b / count,
    }),
    { l: 0, a: 0, b: 0 }
  );

  const knn = buildKnnModel(samples, meanLab);
  let ridge = null;
  if (count >= 4 && features.length + 1 <= 40) ridge = fitRidgeModel(samples, features.length + 1);

  let mode = "knn";
  if (
    ridge &&
    ridge.loocv !== null &&
    (knn.loocv === null || ridge.loocv <= knn.loocv + 0.5)
  ) {
    mode = "ridge";
  }
  const chosen = mode === "ridge" ? ridge : knn;

  return {
    samples,
    features,
    dropped,
    meanLab,
    count,
    knn,
    ridge,
    mode,
    loocv: chosen ? chosen.loocv : null,
    lambda: ridge ? ridge.lambda : null,
  };
}

function buildKnnModel(samples, meanLab) {
  const k = Math.min(5, samples.length);
  const predict = (x, excludeIndex) => {
    const scored = [];
    samples.forEach((sample, index) => {
      if (index === excludeIndex) return;
      let l1 = 0;
      for (let j = 0; j < x.length; j += 1) l1 += Math.abs(x[j] - sample.x[j]);
      const similarity = Math.max(0, 1 - l1 / 2);
      if (similarity > 0.02) scored.push({ sample, similarity });
    });
    scored.sort((a, b) => b.similarity - a.similarity);
    const top = scored.slice(0, k);
    if (!top.length) return { l: meanLab.l, a: meanLab.a, b: meanLab.b };
    let totalWeight = 0;
    const lab = { l: 0, a: 0, b: 0 };
    top.forEach((entry) => {
      const weight = entry.similarity * entry.similarity;
      totalWeight += weight;
      lab.l += entry.sample.lab.l * weight;
      lab.a += entry.sample.lab.a * weight;
      lab.b += entry.sample.lab.b * weight;
    });
    if (totalWeight <= 0) return { l: meanLab.l, a: meanLab.a, b: meanLab.b };
    return { l: lab.l / totalWeight, a: lab.a / totalWeight, b: lab.b / totalWeight };
  };

  let loocv = null;
  if (samples.length >= 3) {
    let total = 0;
    samples.forEach((sample, index) => {
      const predicted = predict(sample.x, index);
      total += deltaE2000(sample.lab, predicted);
    });
    loocv = total / samples.length;
  }
  return { predict, loocv, k };
}

function fitRidgeModel(samples, dimension) {
  const count = samples.length;
  const meanX = Array.from({ length: dimension }, (_, j) => {
    let sum = 0;
    samples.forEach((sample) => {
      sum += sample.x[j];
    });
    return sum / count;
  });
  const meanY = samples.reduce(
    (sum, sample) => ({
      l: sum.l + sample.lab.l / count,
      a: sum.a + sample.lab.a / count,
      b: sum.b + sample.lab.b / count,
    }),
    { l: 0, a: 0, b: 0 }
  );

  const centeredX = samples.map((sample) => sample.x.map((value, j) => value - meanX[j]));
  const centeredY = samples.map((sample) => ({
    l: sample.lab.l - meanY.l,
    a: sample.lab.a - meanY.a,
    b: sample.lab.b - meanY.b,
  }));

  const grid = [0.01, 0.1, 1, 10];
  let best = null;
  for (const lambda of grid) {
    const matrix = Array.from({ length: dimension }, () => Array(dimension).fill(0));
    for (let i = 0; i < count; i += 1) {
      for (let row = 0; row < dimension; row += 1) {
        for (let column = row; column < dimension; column += 1) {
          matrix[row][column] += centeredX[i][row] * centeredX[i][column];
        }
      }
    }
    for (let row = 0; row < dimension; row += 1) {
      for (let column = 0; column < row; column += 1) matrix[row][column] = matrix[column][row];
      matrix[row][row] += lambda;
    }
    const inverse = invertMatrix(matrix);
    if (!inverse) continue;

    const weights = Array.from({ length: dimension }, () => ({ l: 0, a: 0, b: 0 }));
    // 计算 W = (X^T X + λI)^-1 X^T Y，三个颜色通道分别求解
    const xtyL = Array(dimension).fill(0);
    const xtyA = Array(dimension).fill(0);
    const xtyB = Array(dimension).fill(0);
    for (let row = 0; row < dimension; row += 1) {
      for (let i = 0; i < count; i += 1) {
        xtyL[row] += centeredX[i][row] * centeredY[i].l;
        xtyA[row] += centeredX[i][row] * centeredY[i].a;
        xtyB[row] += centeredX[i][row] * centeredY[i].b;
      }
    }
    const solve = (values) => {
      const result = Array(dimension).fill(0);
      for (let row = 0; row < dimension; row += 1) {
        for (let column = 0; column < dimension; column += 1) {
          result[row] += inverse[row][column] * values[column];
        }
      }
      return result;
    };
    const wl = solve(xtyL);
    const wa = solve(xtyA);
    const wb = solve(xtyB);
    for (let row = 0; row < dimension; row += 1) {
      weights[row].l = wl[row];
      weights[row].a = wa[row];
      weights[row].b = wb[row];
    }

    const predict = (x) => {
      const lab = { l: meanY.l, a: meanY.a, b: meanY.b };
      for (let j = 0; j < dimension; j += 1) {
        const delta = x[j] - meanX[j];
        lab.l += delta * weights[j].l;
        lab.a += delta * weights[j].a;
        lab.b += delta * weights[j].b;
      }
      return lab;
    };

    let total = 0;
    let valid = 0;
    for (let i = 0; i < count; i += 1) {
      let hat = 0;
      for (let row = 0; row < dimension; row += 1) {
        let rowSum = 0;
        for (let column = 0; column < dimension; column += 1) {
          rowSum += inverse[row][column] * centeredX[i][column];
        }
        hat += centeredX[i][row] * rowSum;
      }
      if (1 - hat < 1e-6) continue;
      const predicted = predict(samples[i].x);
      const residual = {
        l: samples[i].lab.l - predicted.l,
        a: samples[i].lab.a - predicted.a,
        b: samples[i].lab.b - predicted.b,
      };
      const loocvLab = {
        l: samples[i].lab.l - residual.l / (1 - hat),
        a: samples[i].lab.a - residual.a / (1 - hat),
        b: samples[i].lab.b - residual.b / (1 - hat),
      };
      total += deltaE2000(samples[i].lab, loocvLab);
      valid += 1;
    }
    const loocv = valid ? total / valid : null;
    if (!best || (loocv !== null && (best.loocv === null || loocv < best.loocv))) {
      best = { lambda, predict, loocv, weights, meanX, meanY };
    }
  }
  return best;
}

function predictFormulaColor(model, components) {
  if (!model || !components || !components.length) return null;
  const fractions = componentFractionMap(components);
  if (!fractions.size) return null;

  const x = model.features.map((name) => fractions.get(name) || 0);
  const known = x.reduce((sum, value) => sum + value, 0);
  x.push(Math.max(0, Math.min(1, 1 - known)));
  const unknown = [];
  fractions.forEach((value, name) => {
    if (model.features.indexOf(name) === -1 && value > 0.0005) unknown.push(name);
  });

  const chosen = model.mode === "ridge" && model.ridge ? model.ridge : model.knn;
  if (!chosen) return null;
  const lab = model.mode === "ridge" && model.ridge ? model.ridge.predict(x) : model.knn.predict(x, -1);
  const srgb = labToSrgb(lab);
  const coverage = Math.max(0, Math.min(1, known));
  const expectedDeltaE = chosen.loocv;

  let confidence = "低";
  if (model.count >= 10 && expectedDeltaE !== null && expectedDeltaE <= 2.5 && coverage >= 0.85) {
    confidence = "高";
  } else if (model.count >= 5 && expectedDeltaE !== null && expectedDeltaE <= 4.5 && coverage >= 0.6) {
    confidence = "中";
  }

  const warnings = [];
  if (unknown.length) {
    warnings.push("有 " + unknown.length + " 种组分没有出现在历史实测数据中：" + unknown.join("、"));
  }
  if (coverage < 0.7) warnings.push("目标配方只有约 " + Math.round(coverage * 100) + "% 的组分被模型认识。");
  if (model.count < 3) warnings.push("实测样本少于 3 个，预测只能作方向参考。");
  if (expectedDeltaE !== null && expectedDeltaE > 4) warnings.push("历史拟合误差较大，建议补充更多实测配方。");

  const nearest = model.samples
    .map((sample) => {
      let l1 = 0;
      for (let j = 0; j < x.length; j += 1) l1 += Math.abs(x[j] - sample.x[j]);
      return { name: sample.name, code: sample.code, similarity: Math.max(0, 1 - l1 / 2), lab: sample.lab };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3);

  return {
    lab,
    srgb,
    coverage,
    unknown,
    expectedDeltaE,
    confidence,
    warnings,
    nearest,
    mode: model.mode,
    modeLabel: model.mode === "ridge" ? "岭回归（按历史配方拟合）" : "相似配方加权（kNN）",
    sampleCount: model.count,
  };
}

function sanitizeFileName(name) {
  return String(name || "")
    .replace(/[\\/:*?"<>|#^\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

function formatRatio(n) {
  const v = Number(n);
  if (!isFinite(v)) return "0";
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(3)));
}

function formatPercent(part, total) {
  if (!isFinite(part) || !isFinite(total) || total <= 0) return "—";
  return ((part / total) * 100).toFixed(1) + "%";
}

function escapeCell(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function basename(path) {
  const parts = String(path || "").split("/");
  return parts[parts.length - 1] || "";
}

function isImageFile(file) {
  if (!file) return false;
  if (String(file.type || "").startsWith("image/")) return true;
  return IMAGE_EXT_RE.test(String(file.name || ""));
}

/** 读取二级标题小节的正文；找不到返回 null，空小节返回 "" */
function extractSection(markdown, title) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const target = "## " + String(title).trim();
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() === target) {
      start = index + 1;
      break;
    }
  }
  if (start === -1) return null;
  const body = [];
  for (let index = start; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index])) break;
    body.push(lines[index]);
  }
  return body.join("\n").trim();
}

function isHiddenVaultPath(path) {
  return String(path || "")
    .split("/")
    .some((segment) => segment === ".obsidian" || segment === ".trash");
}


/** 简单稳定的字符串哈希，用于记录“Lab 是为哪一版组分测的” */
function hashString(value) {
  let hash = 2166136261;
  const text = String(value || "");
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function componentsSignature(components) {
  const parts = (components || [])
    .filter((component) => component && String(component.name || "").trim())
    .map((component) => String(component.name).trim() + ":" + Number(component.ratio || 0).toFixed(3))
    .sort();
  return hashString(parts.join("|"));
}

function formatStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "-" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

async function ensureFolder(app, path) {
  const target = normalizePath(String(path || "").trim());
  if (!target || target === "/") return;
  const existing = app.vault.getAbstractFileByPath(target);
  if (existing instanceof TFolder) return;
  if (existing) throw new Error("路径已被文件占用：" + target);
  const segments = target.split("/").filter(Boolean);
  let current = "";
  for (const segment of segments) {
    current = current ? current + "/" + segment : segment;
    if (!app.vault.getAbstractFileByPath(current)) {
      try {
        await app.vault.createFolder(current);
      } catch (err) {
        // 可能被其他流程并发创建，二次确认
        if (!app.vault.getAbstractFileByPath(current)) throw err;
      }
    }
  }
}

function uniqueMarkdownPath(app, folder, baseName) {
  const safeFolder = normalizePath(folder);
  const safeBase = sanitizeFileName(baseName) || "未命名配方";
  let path = safeFolder ? safeFolder + "/" + safeBase + ".md" : safeBase + ".md";
  let index = 2;
  while (app.vault.getAbstractFileByPath(path)) {
    path = (safeFolder ? safeFolder + "/" : "") + safeBase + " " + index + ".md";
    index += 1;
  }
  return path;
}


/* ------------------------------------------------------------------ */
/* Lab 输入组件（配方编辑 / 调色匹配共用）                              */
/* ------------------------------------------------------------------ */

class LabField {
  constructor(parent, initialLab, options) {
    this.options = options || {};
    this.onChange = this.options.onChange || function () {};
    this.wrap = createEl("div", "ink-lab-field");
    this.derived = false;
    parent.appendChild(this.wrap);

    const grid = createEl("div", "ink-form-grid ink-form-grid-3");
    this.wrap.appendChild(grid);

    this.lEl = this.makeNumberInput(initialLab ? initialLab.l : "", "例如 45.2");
    this.aEl = this.makeNumberInput(initialLab ? initialLab.a : "", "例如 60.1");
    this.bEl = this.makeNumberInput(initialLab ? initialLab.b : "", "例如 38.4");
    this.appendNumberField(grid, "L*（明度）", this.lEl);
    this.appendNumberField(grid, "a*（红绿）", this.aEl);
    this.appendNumberField(grid, "b*（黄蓝）", this.bEl);

    if (this.options.paste !== false) {
      const pasteWrap = createEl("div", "ink-field is-wide");
      pasteWrap.appendChild(createEl("span", "ink-field-label", "粘贴色差仪读数"));
      this.pasteEl = createEl("input", "ink-input ink-lab-paste");
      this.pasteEl.type = "text";
      this.pasteEl.placeholder =
        this.options.pastePlaceholder || "L=45.2 a=60.1 b=38.4；也支持 45.2 60.1 38.4 或 LCh";
      pasteWrap.appendChild(this.pasteEl);
      pasteWrap.appendChild(
        createEl("span", "ink-field-hint", "自动识别常见格式；三项都填好后保存，以色差仪数据为准")
      );
      this.wrap.appendChild(pasteWrap);
    }

    const previewRow = createEl("div", "ink-lab-preview-row");
    this.previewEl = createEl("span", "ink-lab-preview");
    this.hexEl = createEl("span", "ink-lab-hex", "—");
    this.statusEl = createEl("span", "ink-lab-status", "");
    previewRow.appendChild(this.previewEl);
    previewRow.appendChild(this.hexEl);
    previewRow.appendChild(this.statusEl);
    this.wrap.appendChild(previewRow);

    if (this.options.actions !== false) {
      const actions = createEl("div", "ink-lab-actions");
      if (typeof this.options.getColorHex === "function") {
        const fromColor = createEl("button", "ink-btn ink-btn-small", "从当前色样反算");
        fromColor.type = "button";
        fromColor.addEventListener("click", () => {
          const hex = this.options.getColorHex();
          const lab = srgbToLab(hex);
          if (!lab) {
            new Notice("请先填写有效的色样颜色");
            return;
          }
          this.setLab(lab, true);
          new Notice("已从色样反算 Lab（屏幕近似值，不会用于模型训练）");
        });
        actions.appendChild(fromColor);
      }
      const clear = createEl("button", "ink-btn ink-btn-small", "清空 Lab");
      clear.type = "button";
      clear.addEventListener("click", () => this.setLab(null));
      actions.appendChild(clear);
      this.wrap.appendChild(actions);
    }

    [this.lEl, this.aEl, this.bEl].forEach((input) => {
      input.addEventListener("input", () => {
        this.derived = false;
        this.update();
      });
    });
    if (this.pasteEl) {
      this.pasteEl.addEventListener("input", () => {
        if (!this.pasteEl.value.trim()) return;
        const parsed = parseLabText(this.pasteEl.value);
        if (!parsed) return;
        this.setLab(parsed, false);
      });
      this.pasteEl.addEventListener("blur", () => {
        if (!this.pasteEl.value.trim()) return;
        const parsed = parseLabText(this.pasteEl.value);
        if (!parsed) new Notice("未能识别这组色差仪数据，请检查格式");
      });
    }

    this.update();
  }

  makeNumberInput(value, placeholder) {
    const input = createEl("input", "ink-input ink-lab-number");
    input.type = "number";
    input.step = "0.01";
    input.inputMode = "decimal";
    input.placeholder = placeholder;
    input.value =
      value === null || value === undefined || value === "" ? "" : String(Number(value).toFixed(2));
    return input;
  }

  appendNumberField(parent, label, input) {
    const field = createEl("div", "ink-field");
    field.appendChild(createEl("span", "ink-field-label", label));
    field.appendChild(input);
    parent.appendChild(field);
  }

  getLab() {
    const values = [this.lEl.value, this.aEl.value, this.bEl.value].map((value) => value.trim());
    if (values.some((value) => value === "")) return null;
    const lab = { l: Number(values[0]), a: Number(values[1]), b: Number(values[2]) };
    return isLabValid(lab) ? lab : null;
  }

  /** 全部为空返回 null，填写不完整或越界返回 undefined */
  getStrictLab() {
    const values = [this.lEl.value, this.aEl.value, this.bEl.value].map((value) => value.trim());
    if (values.every((value) => value === "")) return null;
    if (values.some((value) => value === "")) return undefined;
    const lab = { l: Number(values[0]), a: Number(values[1]), b: Number(values[2]) };
    return isLabValid(lab) ? lab : undefined;
  }

  setLab(lab, derived) {
    this.derived = !!lab && derived === true;
    if (!lab) {
      this.lEl.value = "";
      this.aEl.value = "";
      this.bEl.value = "";
    } else {
      this.lEl.value = Number(lab.l).toFixed(2);
      this.aEl.value = Number(lab.a).toFixed(2);
      this.bEl.value = Number(lab.b).toFixed(2);
    }
    this.update();
  }

  clear() {
    this.setLab(null);
  }

  getSource() {
    return this.derived ? "derived" : "measured";
  }

  update() {
    const lab = this.getLab();
    if (!lab) {
      this.previewEl.style.background =
        "repeating-linear-gradient(45deg, var(--background-secondary), var(--background-secondary) 4px, var(--background-modifier-border) 4px, var(--background-modifier-border) 8px)";
      this.hexEl.textContent = "—";
      this.statusEl.textContent = "填写 L、a、b 或粘贴读数";
      this.statusEl.classList.remove("is-warning");
      this.onChange(null);
      return;
    }
    const srgb = labToSrgb(lab);
    this.previewEl.style.background = srgb.hex;
    this.hexEl.textContent = srgb.hex;
    this.statusEl.textContent = this.derived
      ? "屏幕反算值，仅作参考"
      : srgb.inGamut
      ? "屏幕近似色"
      : "超出 sRGB 色域，仅作参考";
    this.statusEl.classList.toggle("is-warning", !srgb.inGamut || this.derived);
    this.onChange(lab, srgb);
  }
}



function parseFactoryList(value) {
  const names = String(value || "")
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return Array.from(new Set(names));
}

function factoryName(value) {
  const name = String(value === undefined || value === null ? "" : value).trim();
  return name || "未分类";
}

function parseAniloxPresets(value) {
  const numbers = String(value || "")
    .split(/[,，\s]+/)
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item) && item > 0);
  return Array.from(new Set(numbers)).sort((a, b) => a - b);
}

function normalizeLineValue(value) {
  return String(value || "")
    .trim()
    .replace(/\s*(lpi|l\/cm|线\/英寸|线\/厘米)\s*$/i, "")
    .trim();
}

/** 网辊线数：常用值下拉 + 自定义输入 + 单位选择 */
function createLineControl(initialValue, initialUnit, settings, onChange) {
  const wrap = createEl("div", "ink-line-control");
  const select = createEl("select", "ink-select ink-line-select");
  const custom = createEl("input", "ink-input ink-line-custom");
  custom.type = "text";
  custom.inputMode = "decimal";
  custom.placeholder = "自定义";
  custom.style.display = "none";
  const unit = createEl("select", "ink-select ink-line-unit");
  ["lpi", "l/cm"].forEach((value) => {
    const option = createEl("option", "", value);
    option.value = value;
    unit.appendChild(option);
  });

  const initial = normalizeLineValue(initialValue);
  let currentValue = initial;
  let currentUnit = ["lpi", "l/cm"].indexOf(initialUnit) !== -1 ? initialUnit : "lpi";
  const presets = parseAniloxPresets(settings.aniloxPresets);
  const values = [""].concat(presets.map(String));
  if (initial && values.indexOf(initial) === -1) values.push(initial);
  values.forEach((value) => {
    const option = createEl("option", "", value === "" ? "未设置" : value);
    option.value = value;
    select.appendChild(option);
  });
  const customOption = createEl("option", "", "自定义…");
  customOption.value = "__custom";
  select.appendChild(customOption);

  wrap.appendChild(select);
  wrap.appendChild(custom);
  wrap.appendChild(unit);
  Array.from(select.querySelectorAll("option")).forEach((option) => {
    option.selected = option.value === (initial || "");
  });
  Array.from(unit.querySelectorAll("option")).forEach((option) => {
    option.selected = option.value === currentUnit;
  });

  const sync = () => {
    const isCustom = select.value === "__custom";
    custom.style.display = isCustom ? "" : "none";
    if (isCustom) {
      currentValue = normalizeLineValue(custom.value);
      custom.focus();
    } else {
      currentValue = normalizeLineValue(select.value);
    }
    currentUnit = unit.value || currentUnit;
    if (typeof onChange === "function") onChange();
  };
  select.addEventListener("change", sync);
  custom.addEventListener("input", () => {
    currentValue = normalizeLineValue(custom.value);
    if (typeof onChange === "function") onChange();
  });
  unit.addEventListener("change", () => {
    currentUnit = unit.value || currentUnit;
    if (typeof onChange === "function") onChange();
  });

  const selectValue = (value) => {
    let found = false;
    Array.from(select.querySelectorAll("option")).forEach((option) => {
      if (option.value === value) found = true;
    });
    if (!found && value) {
      const option = createEl("option", "", value);
      option.value = value;
      select.insertBefore(option, customOption);
    }
    Array.from(select.querySelectorAll("option")).forEach((option) => {
      option.selected = option.value === (value || "");
    });
  };

  return {
    el: wrap,
    getValue() {
      if (select.value === "__custom") return normalizeLineValue(custom.value);
      return currentValue;
    },
    getUnit() {
      return currentUnit;
    },
    setValue(value, nextUnit) {
      const normalized = normalizeLineValue(value);
      currentValue = normalized;
      if (nextUnit && ["lpi", "l/cm"].indexOf(nextUnit) !== -1) {
        currentUnit = nextUnit;
        Array.from(unit.querySelectorAll("option")).forEach((option) => {
          option.selected = option.value === nextUnit;
        });
      }
      selectValue(normalized);
      if (typeof onChange === "function") onChange();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Markdown 生成                                                       */
/* ------------------------------------------------------------------ */

function buildNoteContent(data, settings) {
  const unit = data.unit || "份";
  const printLab = isLabValid(data.printLab) ? data.printLab : null;
  const proofLab = isLabValid(data.proofLab) ? data.proofLab : null;
  const lab = printLab || proofLab || (isLabValid(data.lab) ? data.lab : null);
  const displayLab = printLab || proofLab || lab;
  const color = displayLab ? labToSrgb(displayLab).hex : data.color || "#9AA3AD";
  const colorName = data.colorName || "";
  const labBasis = printLab ? "print" : proofLab ? "proof" : data.labBasis || "";
  const labSource =
    (printLab ? data.printSource : proofLab ? data.proofSource : data.labSource) || "measured";
  const ruling = normalizeLineValue(data.screenRuling);
  const rulingUnit = data.rulingUnit === "l/cm" ? "l/cm" : "lpi";
  const labCondition = data.labCondition || "D65/2";
  const total = (data.components || []).reduce((sum, c) => sum + (Number(c.ratio) || 0), 0);
  const lines = [];

  const put = (key, value) => lines.push(key + ": " + JSON.stringify(value));

  lines.push("---");
  put("type", FORMULA_TYPE);
  put("name", data.name);
  put("factory", data.factory || "未分类");
  put("code", data.code || "");
  put("color", color);
  put("colorName", colorName);
  if (printLab) {
    put("printLabL", Number(printLab.l.toFixed(2)));
    put("printLabA", Number(printLab.a.toFixed(2)));
    put("printLabB", Number(printLab.b.toFixed(2)));
    put("printSource", data.printSource || "measured");
  }
  if (proofLab) {
    put("proofLabL", Number(proofLab.l.toFixed(2)));
    put("proofLabA", Number(proofLab.a.toFixed(2)));
    put("proofLabB", Number(proofLab.b.toFixed(2)));
    put("proofSource", data.proofSource || "measured");
  }
  if (printLab && ruling) {
    put("screenRuling", /^\d+(\.\d+)?$/.test(ruling) ? Number(ruling) : ruling);
    put("rulingUnit", rulingUnit);
  }
  if (lab) put("labCondition", labCondition);
  if (lab) {
    put("labL", Number(lab.l.toFixed(2)));
    put("labA", Number(lab.a.toFixed(2)));
    put("labB", Number(lab.b.toFixed(2)));
    put("labBasis", labBasis);
    put("labSignature", data.labSignature || componentsSignature(data.components));
    put("labSource", labSource);
    if (data.labStale) put("labStale", true);
  }
  put("base", data.base || "");
  put("usage", data.usage || "");
  put("unit", unit);
  put("viscosity", data.viscosity || "");
  put("fineness", data.fineness || "");
  put("drying", data.drying || "");
  put("notes", data.notes || "");
  put("created", data.created || "");
  put("updated", data.updated || "");
  const tags = data.tags && data.tags.length ? data.tags : [FORMULA_TAG];
  lines.push("tags:");
  tags.forEach((tag) => lines.push("  - " + JSON.stringify(String(tag))));
  if (data.extra && Object.keys(data.extra).length) {
    const extraYaml = stringifyYaml(data.extra).replace(/\s+$/, "");
    if (extraYaml) extraYaml.split("\n").forEach((line) => lines.push(line));
  }
  if (data.components && data.components.length) {
    lines.push("components:");
    for (const c of data.components) {
      lines.push("  - name: " + JSON.stringify(String(c.name || "")));
      lines.push("    ratio: " + formatRatio(c.ratio));
      lines.push("    role: " + JSON.stringify(normalizeComponentRole(c.role, c.name)));
    }
  } else {
    lines.push("components: []");
  }
  if (data.images && data.images.length) {
    lines.push("images:");
    for (const image of data.images) {
      lines.push("  - " + JSON.stringify(String(image)));
    }
  } else {
    lines.push("images: []");
  }
  lines.push("---", "");
  lines.push("# " + data.name, "");

  const swatch = (hex) =>
    '<span style="display:inline-block;width:56px;height:56px;border-radius:9px;background:' +
    hex +
    ';border:1px solid rgba(128,128,128,0.35);vertical-align:middle"></span>';

  lines.push("> [!abstract] 色样");
  if (printLab || proofLab) {
    if (proofLab) {
      const proofHex = labToSrgb(proofLab).hex;
      lines.push("> **展色轮** " + swatch(proofHex) + " " + proofHex + " · " + formatLabMarkdown(proofLab));
    }
    if (printLab) {
      const printHex = labToSrgb(printLab).hex;
      lines.push(
        ">",
        "> **印刷色** " +
          swatch(printHex) +
          " " +
          printHex +
          " · " +
          formatLabMarkdown(printLab) +
          (ruling ? " · " + ruling + " " + rulingUnit : "")
      );
    }
    if (proofLab && printLab) {
      const compare = deltaE2000(proofLab, printLab);
      const dL = printLab.l - proofLab.l;
      const dA = printLab.a - proofLab.a;
      const dB = printLab.b - proofLab.b;
      lines.push(
        ">",
        "> **展色 → 印刷**：ΔE00 " +
          compare.toFixed(2) +
          " · ΔL " +
          dL.toFixed(1) +
          " · Δa " +
          dA.toFixed(1) +
          " · Δb " +
          dB.toFixed(1)
      );
    }
  } else if (lab) {
    lines.push("> " + swatch(color) + " **" + color.toUpperCase() + "**" + (colorName ? " · " + colorName : "") + " · " + formatLabMarkdown(lab));
  }

  const infoRows = [
    ["编号", data.code || ""],
    ["基料", data.base || ""],
    ["用途", data.usage || ""],
    ["计量单位", unit],
    ["印刷 Lab", printLab ? formatLabMarkdown(printLab) : ""],
    ["展色轮 Lab", proofLab ? formatLabMarkdown(proofLab) : ""],
    ["网辊线数", printLab && ruling ? ruling + " " + rulingUnit : ""],
    ["测量条件", lab ? labCondition : ""],
    ["色差仪 Lab", !printLab && !proofLab && lab ? formatLabMarkdown(lab) : ""],
  ].filter((row) => String(row[1]).trim());
  if (infoRows.length) {
    lines.push("", "| 项目 | 内容 |", "| --- | --- |");
    for (const row of infoRows) {
      lines.push("| " + row[0] + " | " + escapeCell(row[1]) + " |");
    }
  }

  lines.push("", "## 配方组分", "");
  lines.push("| 材料 | 比例（" + escapeCell(unit) + "） | 占比 |");
  lines.push("| --- | ---: | ---: |");
  for (const c of data.components || []) {
    lines.push(
      "| " +
        escapeCell(c.name) +
        " | " +
        formatRatio(c.ratio) +
        " | " +
        formatPercent(Number(c.ratio) || 0, total) +
        " |"
    );
  }
  lines.push("| **合计** | **" + formatRatio(total) + "** | **100%** |");

  const params = [
    ["粘度", data.viscosity || ""],
    ["细度", data.fineness || ""],
    ["干燥时间", data.drying || ""],
  ].filter((row) => String(row[1]).trim());
  if (params.length) {
    lines.push("", "## 工艺参数", "", "| 项目 | 参数 |", "| --- | --- |");
    for (const row of params) {
      lines.push("| " + row[0] + " | " + escapeCell(row[1]) + " |");
    }
  }

  if (data.images && data.images.length) {
    const width = settings && settings.imageWidth ? settings.imageWidth : 400;
    lines.push("", "## 参考图片", "");
    data.images.forEach((image, index) => {
      if (index > 0) lines.push("");
      lines.push("![[" + image + "|" + width + "]]");
    });
  }

  if (data.notes && String(data.notes).trim()) {
    lines.push("", "## 备注", "", String(data.notes).trim());
  }

  lines.push("");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* 主插件                                                              */
/* ------------------------------------------------------------------ */

class InkFormulaPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.registerView(VIEW_TYPE, (leaf) => new FormulaLibraryView(leaf, this));

    this.addRibbonIcon("palette", "打开调墨配方库", () => this.activateLibrary());
    this.addRibbonIcon("pipette", "色差仪调色匹配", () => this.openColorMatch());

    this.addCommand({
      id: "open-ink-formula-library",
      name: "打开调墨配方库",
      callback: () => this.activateLibrary(),
    });

    this.addCommand({
      id: "new-ink-formula",
      name: "新建调墨配方",
      callback: () => this.openFormulaModal(),
    });

    this.addCommand({
      id: "edit-ink-formula",
      name: "编辑当前配方",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available = !!(file && this.isFormulaFile(file));
        if (available && !checking) this.openFormulaModal(file);
        return available;
      },
    });

    this.addCommand({
      id: "color-match-ink",
      name: "色差仪调色匹配",
      callback: () => this.openColorMatch(),
    });

    this.addCommand({
      id: "bulk-set-ink-factory",
      name: "批量设置未分类配方的厂区",
      callback: () => this.openBulkFactoryAssign(),
    });

    this.addCommand({
      id: "mark-as-ink-formula",
      name: "将当前笔记标记为调墨配方",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available = !!(file && file.extension === "md" && !this.isFormulaFile(file));
        if (available && !checking) this.markAsFormula(file);
        return available;
      },
    });

    this.addCommand({
      id: "calibrate-ink-formula",
      name: "校准当前配方颜色",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const formula = file ? this.readFormula(file) : null;
        if (formula && !checking) new CalibrationModal(this.app, this, formula).open();
        return !!formula;
      },
    });

    this.addCommand({
      id: "rebuild-color-model",
      name: "重新拟合调色模型",
      callback: () => {
        this.invalidateColorModel();
        const model = this.getColorModel();
        if (!model) {
          new Notice("没有可用的实测配方，先在配方里填入色差仪 Lab");
          return;
        }
        const loocv = model.loocv === null ? "—" : model.loocv.toFixed(2);
        new Notice("模型已重建：" + model.count + " 条实测，留一验证 ΔE00 ≈ " + loocv);
      },
    });

    this.addCommand({
      id: "batch-ink-formula",
      name: "按重量开料（当前配方）",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const formula = file ? this.readFormula(file) : null;
        if (formula && !checking) new BatchModal(this.app, this, formula).open();
        return !!formula;
      },
    });

    this.addSettingTab(new InkFormulaSettingTab(this.app, this));

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile)) return;
        const formula = this.readFormula(file);
        if (!formula) return;
        menu.addItem((item) =>
          item
            .setTitle("开料计算")
            .setIcon("scale")
            .onClick(() => new BatchModal(this.app, this, formula).open())
        );
        menu.addItem((item) =>
          item
            .setTitle("编辑调墨配方")
            .setIcon("pencil")
            .onClick(() => new FormulaModal(this.app, this, file).open())
        );
        menu.addItem((item) =>
          item
            .setTitle("颜色校准")
            .setIcon("crosshair")
            .onClick(() => new CalibrationModal(this.app, this, formula).open())
        );
        menu.addItem((item) =>
          item
            .setTitle("色差仪调色匹配")
            .setIcon("pipette")
            .onClick(() => new ColorMatchModal(this.app, this).open())
        );
      })
    );

    const refresh = () => this.refreshLibraries();
    this.registerEvent(this.app.vault.on("create", refresh));
    this.registerEvent(this.app.vault.on("modify", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.metadataCache.on("changed", refresh));
  }

  onunload() {
    if (this._refreshTimer) {
      window.clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }
  }

  async loadSettings() {
    /** @type {typeof DEFAULT_SETTINGS} */
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.refreshLibraries();
  }

  async activateLibrary() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  isFormulaFile(file) {
    if (!(file instanceof TFile)) return false;
    const cache = this.app.metadataCache.getFileCache(file);
    return !!(cache && cache.frontmatter && cache.frontmatter.type === FORMULA_TYPE);
  }

  readFormula(file) {
    if (!(file instanceof TFile)) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = cache && cache.frontmatter;
    if (!fm || fm.type !== FORMULA_TYPE) return null;

    const settings = /** @type {any} */ (this.settings) || {};
    const readLab = (prefix) => {
      const base = prefix ? prefix + "Lab" : "lab";
      const values = [fm[base + "L"], fm[base + "A"], fm[base + "B"]];
      if (!values.every((value) => value !== null && value !== undefined && String(value).trim() !== "")) {
        return null;
      }
      const candidate = { l: Number(values[0]), a: Number(values[1]), b: Number(values[2]) };
      return isLabValid(candidate) ? candidate : null;
    };

    const oldLab = readLab("");
    const oldSource = fm.labSource ? String(fm.labSource) : "measured";
    let printLab = readLab("print");
    let proofLab = readLab("proof");
    if (!printLab && oldLab && fm.labBasis !== "proof") printLab = oldLab;
    if (!proofLab && oldLab && fm.labBasis === "proof") proofLab = oldLab;
    const lab = printLab || proofLab || oldLab;
    const printSource = fm.printSource
      ? String(fm.printSource)
      : printLab && printLab === oldLab
      ? oldSource
      : "measured";
    const proofSource = fm.proofSource
      ? String(fm.proofSource)
      : proofLab && proofLab === oldLab
      ? oldSource
      : "measured";
    const labBasis = printLab ? "print" : proofLab ? "proof" : fm.labBasis ? String(fm.labBasis) : "";
    const labSource = printLab ? printSource : proofLab ? proofSource : oldSource;
    const displayLab = printLab || proofLab || oldLab;
    const color = displayLab ? labToSrgb(displayLab).hex : normalizeHex(fm.color) || "#9AA3AD";
    const screenRuling =
      fm.screenRuling === undefined || fm.screenRuling === null
        ? ""
        : normalizeLineValue(fm.screenRuling);
    const rulingUnit = fm.rulingUnit === "l/cm" ? "l/cm" : settings.aniloxUnit || "lpi";
    const labCondition = fm.labCondition
      ? String(fm.labCondition)
      : settings.defaultLabCondition || "D65/10";
    let components = [];
    if (Array.isArray(fm.components)) {
      components = fm.components
        .map((item) => {
          if (typeof item === "string") {
            return { name: item, ratio: 0, role: inferComponentRole(item) };
          }
          if (item && typeof item === "object") {
            const name = String(item.name === undefined ? "" : item.name);
            return {
              name,
              ratio: Number(item.ratio) || 0,
              role: normalizeComponentRole(item.role, name),
            };
          }
          return null;
        })
        .filter((item) => item && item.name);
    }

    let images = [];
    if (Array.isArray(fm.images)) images = fm.images.filter((item) => typeof item === "string");
    else if (typeof fm.images === "string" && fm.images) images = [fm.images];

    const currentSignature = componentsSignature(components);
    const labStale = !!(
      lab &&
      (fm.labStale === true || (fm.labSignature && String(fm.labSignature) !== currentSignature))
    );
    const labTrusted = !!lab && !labStale && labSource !== "derived";
    const printTrusted = !!printLab && !labStale && printSource !== "derived";
    const proofTrusted = !!proofLab && !labStale && proofSource !== "derived";

    return {
      file,
      path: file.path,
      name: String(fm.name || file.basename),
      factory: factoryName(fm.factory),
      code: fm.code === undefined || fm.code === null ? "" : String(fm.code),
      color,
      colorName: fm.colorName ? String(fm.colorName) : (fm.color || lab) ? nearestColorName(color) : "",
      lab,
      labBasis,
      labSignature: fm.labSignature ? String(fm.labSignature) : "",
      labSource,
      labStale,
      labTrusted,
      printLab,
      printSource,
      printTrusted,
      proofLab,
      proofSource,
      proofTrusted,
      screenRuling,
      rulingUnit,
      labCondition,
      base: fm.base ? String(fm.base) : "",
      usage: fm.usage ? String(fm.usage) : "",
      unit: fm.unit ? String(fm.unit) : settings.defaultUnit,
      viscosity: fm.viscosity === undefined || fm.viscosity === null ? "" : String(fm.viscosity),
      fineness: fm.fineness === undefined || fm.fineness === null ? "" : String(fm.fineness),
      drying: fm.drying === undefined || fm.drying === null ? "" : String(fm.drying),
      notes: fm.notes === undefined || fm.notes === null ? "" : String(fm.notes),
      components,
      images,
      created: fm.created ? String(fm.created) : "",
      updated: fm.updated ? String(fm.updated) : "",
      raw: fm,
      mtime: file.stat ? file.stat.mtime : 0,
    };
  }

  getFormulaList() {
    return this.app.vault
      .getMarkdownFiles()
      .filter((file) => !isHiddenVaultPath(file.path))
      .map((file) => this.readFormula(file))
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);
  }

  getColorModel(factory) {
    const key = factory ? factoryName(factory) : "__all__";
    if (!this._colorModels) this._colorModels = new Map();
    if (!this._colorModels.has(key)) {
      const formulas = this.getFormulaList().filter((formula) => {
        return !factory || formula.factory === key;
      });
      this._colorModels.set(key, buildColorModel(formulas));
    }
    return this._colorModels.get(key);
  }

  invalidateColorModel() {
    this._colorModels = null;
  }

  refreshLibraries() {
    this._colorModels = null;
    if (this._refreshTimer) window.clearTimeout(this._refreshTimer);
    this._refreshTimer = window.setTimeout(() => {
      this._refreshTimer = null;
      this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
        if (leaf.view instanceof FormulaLibraryView) leaf.view.scheduleRender();
      });
    }, 180);
  }

  openFormulaModal(file, options) {
    if (file && !this.isFormulaFile(file)) {
      new Notice("当前笔记不是调墨配方");
      return;
    }
    new FormulaModal(this.app, this, file || null, options || {}).open();
  }

  openColorMatch() {
    new ColorMatchModal(this.app, this).open();
  }

  openBulkFactoryAssign() {
    new BulkFactoryModal(this.app, this).open();
  }

  async markAsFormula(file) {
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        frontmatter.type = FORMULA_TYPE;
        const tags = Array.isArray(frontmatter.tags)
          ? frontmatter.tags
          : frontmatter.tags
          ? [frontmatter.tags]
          : [];
        if (tags.indexOf(FORMULA_TAG) === -1) tags.push(FORMULA_TAG);
        frontmatter.tags = tags;
      });
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      new Notice("已标记为调墨配方，请补充组分和色差仪数据");
      if (this.isFormulaFile(file)) this.openFormulaModal(file);
      else new Notice("标记已写入，请重新打开该笔记后再执行「编辑当前配方」");
    } catch (error) {
      console.error("[ink-formula] mark as formula failed", error);
      new Notice("标记失败：" + (error && error.message ? error.message : String(error)));
    }
  }
}

/* ------------------------------------------------------------------ */
/* 设置页                                                              */
/* ------------------------------------------------------------------ */

class InkFormulaSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.appendChild(createEl("h2", "ink-settings-title", "调墨配方管理"));

    containerEl.appendChild(
      createEl(
        "p",
        "ink-settings-desc",
        "配方以普通 Markdown 笔记保存，属性面板中的数据可被 Obsidian 搜索、双链和 Dataview 读取。图片保存在库内附件文件夹。"
      )
    );

    new Setting(containerEl)
      .setName("配方文件夹")
      .setDesc("新建配方笔记的保存位置；库视图会显示所有带 ink-formula 类型的笔记。")
      .addText((text) =>
        text
          .setPlaceholder("调墨配方")
          .setValue(this.plugin.settings.formulaFolder)
          .onChange(async (value) => {
            this.plugin.settings.formulaFolder = value.trim() || "调墨配方";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("图片附件文件夹")
      .setDesc("粘贴、拖入或选择本地图片时，图片会复制到这个文件夹。")
      .addText((text) =>
        text
          .setPlaceholder("调墨配方/附件")
          .setValue(this.plugin.settings.attachmentFolder)
          .onChange(async (value) => {
            this.plugin.settings.attachmentFolder = value.trim() || "调墨配方/附件";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认计量单位")
      .setDesc("新建配方时组分的默认单位，可设为份、克、毫升或百分比。")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ "份": "份", "g": "克（g）", "ml": "毫升（ml）", "%": "百分比（%）" })
          .setValue(this.plugin.settings.defaultUnit)
          .onChange(async (value) => {
            this.plugin.settings.defaultUnit = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("常用厂区 / 分厂")
      .setDesc("用逗号分隔，编辑配方时可下拉选择，也可以直接输入新厂区。")
      .addText((text) =>
        text
          .setPlaceholder("青岛合兴,天津世凯威")
          .setValue(this.plugin.settings.factories)
          .onChange(async (value) => {
            this.plugin.settings.factories = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认厂区")
      .setDesc("新建配方时的默认厂区；旧配方没有厂区时显示为「未分类」。")
      .addText((text) =>
        text
          .setPlaceholder("天津世凯威")
          .setValue(this.plugin.settings.defaultFactory)
          .onChange(async (value) => {
            this.plugin.settings.defaultFactory = value.trim() || "未分类";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("色差仪测量条件")
      .setDesc("记录并显示 Lab 的光源/观察者条件；屏幕仍按 sRGB（D65）近似。")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({
            "D65/2": "D65 / 2°",
            "D65/10": "D65 / 10°",
            "D50/2": "D50 / 2°",
          })
          .setValue(this.plugin.settings.defaultLabCondition)
          .onChange(async (value) => {
            this.plugin.settings.defaultLabCondition = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("网辊线数单位")
      .setDesc("记录和对比时使用的单位：线/英寸（lpi）或线/厘米（l/cm）。")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ lpi: "lpi（线/英寸）", "l/cm": "l/cm（线/厘米）" })
          .setValue(this.plugin.settings.aniloxUnit)
          .onChange(async (value) => {
            this.plugin.settings.aniloxUnit = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("网辊线数预设")
      .setDesc("用逗号分隔，编辑配方时可从这些常用值中选择，也支持手动输入。")
      .addText((text) =>
        text
          .setPlaceholder("200,250,300,400,500,600")
          .setValue(this.plugin.settings.aniloxPresets)
          .onChange(async (value) => {
            this.plugin.settings.aniloxPresets = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("笔记内图片宽度")
      .setDesc("配方笔记中图片嵌入的宽度（像素）。库视图中的缩略图不受影响。")
      .addSlider((slider) =>
        slider
          .setLimits(160, 800, 20)
          .setValue(this.plugin.settings.imageWidth)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.imageWidth = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认开料批量（kg）")
      .setDesc("打开「开料计算」时的默认目标重量。")
      .addText((text) =>
        text
          .setPlaceholder("20")
          .setValue(String(this.plugin.settings.defaultBatchKg))
          .onChange(async (value) => {
            const parsed = parseFloat(value);
            this.plugin.settings.defaultBatchKg = Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认损耗（%）")
      .setDesc("开料计算中默认预留的损耗比例，可设为 0。")
      .addText((text) =>
        text
          .setPlaceholder("2")
          .setValue(String(this.plugin.settings.defaultWastage))
          .onChange(async (value) => {
            const parsed = parseFloat(value);
            this.plugin.settings.defaultWastage = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("创建后打开笔记")
      .setDesc("保存新配方后，立即在新标签页打开生成的笔记。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openAfterCreate).onChange(async (value) => {
          this.plugin.settings.openAfterCreate = value;
          await this.plugin.saveSettings();
        })
      );

    containerEl.appendChild(createEl("h3", "ink-settings-subtitle", "使用提示"));
    const tips = createEl("ul", "ink-settings-tips");
    [
      "点击左侧功能区的调色板图标，或执行命令「打开调墨配方库」。",
      "在配方弹窗中可直接拖入、粘贴图片，或从库中已有图片里选择。",
      "配方笔记的属性（frontmatter）可手动修改，库视图会自动同步。",
      "删除配方笔记不会自动删除附件图片，避免误删其他笔记正在引用的图片。",
    ].forEach((tip) => tips.appendChild(createEl("li", "", tip)));
    containerEl.appendChild(tips);

    new Setting(containerEl)
      .setName("恢复默认设置")
      .setDesc("只重置本插件的设置，不会删除任何配方或图片。")
      .addButton((button) =>
        button.setButtonText("恢复默认").setWarning().onClick(async () => {
          this.plugin.settings = Object.assign({}, DEFAULT_SETTINGS);
          await this.plugin.saveSettings();
          this.display();
          new Notice("已恢复默认设置");
        })
      );
  }
}

/* ------------------------------------------------------------------ */
/* 配方库视图                                                          */
/* ------------------------------------------------------------------ */

class FormulaLibraryView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.query = "";
    this.colorFilter = "";
    this.factoryFilter = "";
    this.sort = "updated";
    this.all = [];
    this._renderTimer = null;
    this._filterSignature = "";
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return "调墨配方库";
  }

  getIcon() {
    return "palette";
  }

  async onOpen() {
    const root = this.contentEl;
    clearEl(root);
    root.classList.add("ink-library");

    const header = createEl("div", "ink-header");
    const titleRow = createEl("div", "ink-title-row");
    titleRow.appendChild(createEl("h2", "ink-title", "调墨配方库"));
    this.countEl = createEl("div", "ink-count", "");
    titleRow.appendChild(this.countEl);
    header.appendChild(titleRow);

    const toolbar = createEl("div", "ink-toolbar");
    this.searchEl = createEl("input", "ink-search");
    this.searchEl.type = "search";
    this.searchEl.placeholder = "搜索名称、编号、颜色、材料…";
    this.searchEl.setAttribute("aria-label", "搜索配方");
    toolbar.appendChild(this.searchEl);

    this.sortEl = createEl("select", "ink-select ink-sort");
    [
      ["updated", "最近更新"],
      ["name", "按名称"],
      ["code", "按编号"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      this.sortEl.appendChild(option);
    });
    this.sortEl.value = this.sort;
    toolbar.appendChild(this.sortEl);

    this.factoryEl = createEl("select", "ink-select ink-factory-filter");
    this.factoryEl.setAttribute("aria-label", "按厂区筛选");
    toolbar.appendChild(this.factoryEl);

    const matchButton = createEl("button", "ink-btn", "色差匹配");
    matchButton.type = "button";
    matchButton.addEventListener("click", () => this.plugin.openColorMatch());
    toolbar.appendChild(matchButton);

    const factoryButton = createEl("button", "ink-btn", "批量设厂区");
    factoryButton.type = "button";
    factoryButton.addEventListener("click", () => this.plugin.openBulkFactoryAssign());
    toolbar.appendChild(factoryButton);

    const newButton = createEl("button", "ink-btn ink-btn-primary", "＋ 新建配方");
    newButton.type = "button";
    newButton.addEventListener("click", () => this.plugin.openFormulaModal());
    toolbar.appendChild(newButton);
    header.appendChild(toolbar);

    this.filtersEl = createEl("div", "ink-filters");
    header.appendChild(this.filtersEl);

    this.bodyEl = createEl("div", "ink-body");
    this.gridEl = createEl("div", "ink-grid");
    this.bodyEl.appendChild(this.gridEl);

    root.appendChild(header);
    root.appendChild(this.bodyEl);

    this.registerDomEvent(this.searchEl, "input", () => {
      this.query = this.searchEl.value.trim();
      this.renderGrid();
    });
    this.registerDomEvent(this.sortEl, "change", () => {
      this.sort = this.sortEl.value;
      this.renderGrid();
    });
    this.registerDomEvent(this.factoryEl, "change", () => {
      this.factoryFilter = this.factoryEl.value;
      this.renderGrid();
    });

    this.renderGrid();
  }

  async onClose() {
    if (this._renderTimer) window.clearTimeout(this._renderTimer);
  }

  scheduleRender() {
    if (this._renderTimer) window.clearTimeout(this._renderTimer);
    this._renderTimer = window.setTimeout(() => {
      this._renderTimer = null;
      this.renderGrid();
    }, 120);
  }

  getVisibleFormulas() {
    const all = this.all;
    const query = this.query.toLowerCase();
    const filtered = all.filter((formula) => {
      const group = formula.colorName || "未标注";
      if (this.colorFilter && group !== this.colorFilter) return false;
      if (this.factoryFilter && formula.factory !== this.factoryFilter) return false;
      if (!query) return true;
      const haystack = [
        formula.name,
        formula.factory,
        formula.code,
        formula.color,
        formula.colorName,
        formula.base,
        formula.usage,
        formula.notes,
        formula.screenRuling,
        formula.lab ? formatLab(formula.lab) : "",
        ...(formula.components || []).map((item) => item.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.indexOf(query) !== -1;
    });

    const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
    filtered.sort((a, b) => {
      if (this.sort === "name") return collator.compare(a.name, b.name);
      if (this.sort === "code") return collator.compare(a.code || "~", b.code || "~");
      return (b.mtime || 0) - (a.mtime || 0);
    });
    return filtered;
  }

  renderGrid() {
    if (!this.gridEl) return;
    this.all = this.plugin.getFormulaList();
    if (
      this.colorFilter &&
      !this.all.some((formula) => (formula.colorName || "未标注") === this.colorFilter)
    ) {
      this.colorFilter = "";
      this._filterSignature = "";
    }
    if (
      this.factoryFilter &&
      !this.all.some((formula) => (formula.factory || "未分类") === this.factoryFilter)
    ) {
      this.factoryFilter = "";
    }
    this.renderFactoryOptions();
    const visible = this.getVisibleFormulas();

    const withLab = this.all.filter((formula) => formula.labTrusted).length;
    this.countEl.textContent = this.all.length
      ? "共 " + visible.length + " / " + this.all.length + " 条 · " + withLab + " 条 Lab 可用"
      : "还没有配方";

    this.renderFilters();

    clearEl(this.gridEl);
    if (!this.all.length) {
      this.gridEl.appendChild(this.buildEmptyState());
      return;
    }
    if (!visible.length) {
      this.gridEl.appendChild(this.buildNoMatchState());
      return;
    }
    visible.forEach((formula) => this.gridEl.appendChild(this.buildCard(formula)));
  }

  renderFactoryOptions() {
    if (!this.factoryEl) return;
    const groups = Array.from(
      new Set(this.all.map((formula) => formula.factory || "未分类"))
    ).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    clearEl(this.factoryEl);
    const allOption = createEl("option", "", "全部厂区");
    allOption.value = "";
    this.factoryEl.appendChild(allOption);
    groups.forEach((name) => {
      const option = createEl("option", "", name);
      option.value = name;
      this.factoryEl.appendChild(option);
    });
    const selected = groups.indexOf(this.factoryFilter) !== -1 ? this.factoryFilter : "";
    Array.from(this.factoryEl.querySelectorAll("option")).forEach((option) => {
      option.selected = option.value === selected;
    });
    this.factoryFilter = selected;
  }

  renderFilters() {
    if (!this.filtersEl) return;
    const groups = [];
    this.all.forEach((formula) => {
      const group = formula.colorName || "未标注";
      if (groups.indexOf(group) === -1) groups.push(group);
    });

    const signature = groups.join("|") + "#" + this.colorFilter;
    if (signature === this._filterSignature) return;
    this._filterSignature = signature;

    clearEl(this.filtersEl);
    if (!groups.length) {
      this.filtersEl.style.display = "none";
      return;
    }
    this.filtersEl.style.display = "flex";

    const makeChip = (label, value, color) => {
      const chip = createEl("button", "ink-filter" + (this.colorFilter === value ? " is-active" : ""));
      chip.type = "button";
      if (color) {
        const dot = createEl("span", "ink-filter-dot");
        dot.style.background = color;
        chip.appendChild(dot);
      }
      chip.appendChild(document.createTextNode(label));
      chip.addEventListener("click", () => {
        this.colorFilter = value;
        this._filterSignature = "";
        this.renderGrid();
      });
      return chip;
    };

    this.filtersEl.appendChild(makeChip("全部", "", ""));
    groups.forEach((group) => {
      const found = this.all.find((formula) => (formula.colorName || "未标注") === group);
      this.filtersEl.appendChild(makeChip(group, group, found ? found.color : ""));
    });
  }

  buildEmptyState() {
    const wrap = createEl("div", "ink-empty");
    const icon = createEl("div", "ink-empty-icon");
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.7s6.3 7.2 6.3 12.2a6.3 6.3 0 0 1-12.6 0C5.7 9.9 12 2.7 12 2.7z"></path><path d="M9.4 14.7a2.7 2.7 0 0 0 2.7 2.7"></path></svg>';
    wrap.appendChild(icon);
    wrap.appendChild(createEl("div", "ink-empty-title", "还没有配方"));
    wrap.appendChild(
      createEl("div", "ink-empty-text", "把第一份调墨配方建起来：色样、组分比例、工艺参数和参考图片都会放在同一张卡片里。")
    );
    const button = createEl("button", "ink-btn ink-btn-primary", "＋ 新建第一条配方");
    button.type = "button";
    button.addEventListener("click", () => this.plugin.openFormulaModal());
    wrap.appendChild(button);
    return wrap;
  }

  buildNoMatchState() {
    const wrap = createEl("div", "ink-empty");
    wrap.appendChild(createEl("div", "ink-empty-title", "没有匹配的配方"));
    wrap.appendChild(createEl("div", "ink-empty-text", "换个关键词，或清除颜色筛选试试。"));
    const button = createEl("button", "ink-btn", "清除筛选");
    button.type = "button";
    button.addEventListener("click", () => {
      this.query = "";
      this.searchEl.value = "";
      this.colorFilter = "";
      this.factoryFilter = "";
      this._filterSignature = "";
      this.renderGrid();
    });
    wrap.appendChild(button);
    return wrap;
  }

  buildCard(formula) {
    const color = formula.color || "#9AA3AD";
    const card = createEl("div", "ink-card");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", formula.name);
    card.addEventListener("click", () => this.openNote(formula.file));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.openNote(formula.file);
      }
    });

    const band = createEl("div", "ink-card-band");
    band.style.background = color;
    band.style.color = contrastColor(color);
    band.appendChild(createEl("span", "ink-card-code", formula.code || "未编号"));
    if (formula.images.length) {
      band.appendChild(createEl("span", "ink-card-photo-count", formula.images.length + " 图"));
    }
    const hex = createEl("span", "ink-card-hex", color.toUpperCase());
    band.appendChild(hex);
    card.appendChild(band);

    const body = createEl("div", "ink-card-body");
    body.appendChild(createEl("div", "ink-card-title", formula.name));
    body.appendChild(
      createEl(
        "div",
        "ink-card-factory" + (formula.factory === "未分类" ? " is-unclassified" : ""),
        formula.factory || "未分类"
      )
    );

    const metaParts = [formula.base, formula.usage].filter((part) => String(part || "").trim());
    if (metaParts.length) {
      body.appendChild(createEl("div", "ink-card-meta", metaParts.join(" · ")));
    }
    if (formula.labTrusted) {
      const labPrefix = formula.labBasis === "proof" ? "展色 " : "印刷 ";
      body.appendChild(createEl("div", "ink-card-lab", labPrefix + formatLab(formula.lab)));
    } else if (formula.lab) {
      const label = formula.labStale
        ? "Lab 待校准 · 重新测量"
        : formula.labSource === "derived"
        ? "Lab 为反算值 · 实测校准"
        : "Lab 待校准 · 重新测量";
      const stale = createEl("button", "ink-card-lab-missing", label);
      stale.type = "button";
      stale.addEventListener("click", (event) => {
        event.stopPropagation();
        new CalibrationModal(this.app, this.plugin, formula).open();
      });
      body.appendChild(stale);
    } else {
      const missing = createEl("button", "ink-card-lab-missing", "未测 Lab · 补录");
      missing.type = "button";
      missing.addEventListener("click", (event) => {
        event.stopPropagation();
        this.plugin.openFormulaModal(formula.file, { focusLab: true });
      });
      body.appendChild(missing);
    }

    if (formula.printLab && formula.proofLab) {
      const difference = deltaE2000(formula.proofLab, formula.printLab);
      const rulingUnit = formula.rulingUnit === "l/cm" ? "l/cm" : "lpi";
      const ruling = formula.screenRuling
        ? " @" + formula.screenRuling + " " + rulingUnit
        : "";
      body.appendChild(
        createEl(
          "div",
          "ink-card-compare",
          "展色 → 印刷 ΔE00 " + difference.toFixed(2) + ruling
        )
      );
    }

    if (formula.components.length) {
      const chips = createEl("div", "ink-chips");
      const shown = formula.components.slice(0, 4);
      shown.forEach((component) => {
        const unit = formula.unit || "份";
        const chip = createEl("span", "ink-chip");
        chip.appendChild(createEl("span", "ink-chip-name", component.name));
        chip.appendChild(createEl("span", "ink-chip-ratio", formatRatio(component.ratio) + unit));
        chips.appendChild(chip);
      });
      if (formula.components.length > shown.length) {
        chips.appendChild(createEl("span", "ink-chip ink-chip-more", "+" + (formula.components.length - shown.length)));
      }
      body.appendChild(chips);
    }

    if (formula.images.length) {
      const thumbs = createEl("div", "ink-thumbs");
      formula.images.slice(0, 3).forEach((imagePath) => {
        const thumb = createEl("div", "ink-thumb");
        const img = createEl("img", "ink-thumb-img");
        img.src = this.app.vault.adapter.getResourcePath(imagePath);
        img.alt = formula.name + " 参考图片";
        img.loading = "lazy";
        img.addEventListener("error", () => thumb.classList.add("is-missing"));
        thumb.appendChild(img);
        thumb.addEventListener("click", (event) => {
          event.stopPropagation();
          this.openImage(imagePath);
        });
        thumbs.appendChild(thumb);
      });
      body.appendChild(thumbs);
    }

    const actions = createEl("div", "ink-card-actions");
    const batchButton = createEl("button", "ink-mini-btn", "开料");
    batchButton.type = "button";
    batchButton.addEventListener("click", (event) => {
      event.stopPropagation();
      new BatchModal(this.app, this.plugin, formula).open();
    });
    actions.appendChild(batchButton);
    const editButton = createEl("button", "ink-mini-btn", "编辑");
    editButton.type = "button";
    editButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.plugin.openFormulaModal(formula.file);
    });
    actions.appendChild(editButton);
    const calibrateButton = createEl("button", "ink-mini-btn", "校准");
    calibrateButton.type = "button";
    calibrateButton.addEventListener("click", (event) => {
      event.stopPropagation();
      new CalibrationModal(this.app, this.plugin, formula).open();
    });
    actions.appendChild(calibrateButton);
    body.appendChild(actions);

    card.appendChild(body);
    return card;
  }

  openNote(file) {
    this.app.workspace.getLeaf(true).openFile(file);
  }

  openImage(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) this.app.workspace.getLeaf(true).openFile(file);
    else new Notice("图片不存在：" + path);
  }
}

/* ------------------------------------------------------------------ */
/* 图片选择器（从库中选）                                              */
/* ------------------------------------------------------------------ */

class ImagePickerModal extends FuzzySuggestModal {
  constructor(app, plugin, onChoose) {
    super(app);
    this.plugin = plugin;
    this.onChoose = onChoose;
    this.files = app.vault
      .getFiles()
      .filter((file) => IMAGE_EXT_RE.test(file.path) && !isHiddenVaultPath(file.path))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  getItems() {
    return this.files;
  }

  getItemText(file) {
    return file.path;
  }

  onChooseItem(file) {
    this.onChoose(file);
  }

  onOpen() {
    super.onOpen();
    this.setPlaceholder("搜索库中的图片…");
  }
}

/* ------------------------------------------------------------------ */
/* 新建 / 编辑弹窗                                                     */
/* ------------------------------------------------------------------ */

class FormulaModal extends Modal {
  constructor(app, plugin, file, options) {
    super(app);
    this.plugin = plugin;
    this.file = file || null;
    this.options = options || {};
    this.isEdit = !!file;
    this.saving = false;
    this.images = [];
    this.objectUrls = [];
    this._pasteHandler = null;
  }

  onOpen() {
    this.modalEl.classList.add("ink-formula-modal");
    this.titleEl.setText(this.isEdit ? "编辑调墨配方" : "新建调墨配方");

    const formula = this.isEdit ? this.plugin.readFormula(this.file) : this.blankFormula();
    if (!formula) {
      new Notice("无法读取该配方");
      this.close();
      return;
    }
    this.formula = formula;
    this.originalSignature = componentsSignature(formula.components);
    this.build();

    // 备注同时存在于正文和属性中；编辑时以正文为准，避免手动改正文后被属性覆盖。
    if (this.isEdit && this.file) {
      this.app.vault
        .read(this.file)
        .then((content) => {
          const bodyNotes = extractSection(content, "备注");
          if (bodyNotes === null || !this.notesEl || !this.notesEl.isConnected) return;
          if (this.notesEl.value !== (this.formula.notes || "")) return;
          this.notesEl.value = bodyNotes;
        })
        .catch((readError) => {
          console.error("[ink-formula] read body notes failed", readError);
        });
    }

    this._pasteHandler = (event) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const files = [];
      Array.from(clipboard.files || []).forEach((file) => {
        if (isImageFile(file)) files.push(file);
      });
      Array.from(clipboard.items || []).forEach((item) => {
        if (item.kind !== "file") return;
        const file = item.getAsFile && item.getAsFile();
        if (file && isImageFile(file) && files.indexOf(file) === -1) files.push(file);
      });
      if (!files.length) return;
      event.preventDefault();
      this.addImageFiles(files);
    };
    document.addEventListener("paste", this._pasteHandler);
  }

  onClose() {
    if (this._pasteHandler) {
      document.removeEventListener("paste", this._pasteHandler);
      this._pasteHandler = null;
    }
    this.objectUrls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch (err) {
        /* ignore */
      }
    });
    this.objectUrls = [];
    clearEl(this.contentEl);
  }

  blankFormula() {
    return {
      name: "",
      factory: this.plugin.settings.defaultFactory || "未分类",
      code: "",
      color: "#C8102E",
      colorName: "",
      lab: null,
      printLab: null,
      proofLab: null,
      screenRuling: "",
      labBasis: "",
      base: "",
      usage: "",
      unit: this.plugin.settings.defaultUnit || "份",
      viscosity: "",
      fineness: "",
      drying: "",
      notes: "",
      components: [
        { name: "", ratio: "" },
        { name: "", ratio: "" },
        { name: "", ratio: "" },
      ],
      images: [],
      created: "",
    };
  }

  build() {
    const content = this.contentEl;
    content.classList.add("ink-form-body");
    clearEl(content);

    const formula = this.formula;

    /* 基本信息 */
    const basic = this.buildSection("基本信息", "名称是必填项；颜色支持十六进制、rgb() 或中文色名。");
    const grid = createEl("div", "ink-form-grid");
    basic.appendChild(grid);

    this.nameEl = this.makeInput(formula.name, "例如：亮光大红");
    this.appendField(grid, "配方名称", this.nameEl, "必填", true);

    this.codeEl = this.makeInput(formula.code, "例如：INK-001");
    this.appendField(grid, "配方编号", this.codeEl);

    const factoryDatalist = createEl("datalist", "ink-factory-datalist");
    factoryDatalist.id = "ink-factory-list";
    parseFactoryList(this.plugin.settings.factories).forEach((name) => {
      const option = createEl("option");
      option.value = name;
      factoryDatalist.appendChild(option);
    });
    content.appendChild(factoryDatalist);
    this.factoryEl = this.makeInput(
      formula.factory || this.plugin.settings.defaultFactory || "未分类",
      "例如：天津世凯威"
    );
    this.factoryEl.setAttribute("list", "ink-factory-list");
    this.appendField(grid, "厂区 / 分厂", this.factoryEl, "可从常用厂区选，也可直接输入新厂区");

    this.colorTextEl = this.makeInput(formula.color || "#C8102E", "#C8102E / 大红 / rgb(200,16,46)");
    this.colorPickerEl = createEl("input", "ink-color-picker");
    this.colorPickerEl.type = "color";
    this.colorPickerEl.value = normalizeHex(formula.color) || "#C8102E";
    this.colorPreviewEl = createEl("span", "ink-color-preview");
    this.colorPreviewEl.style.background = this.colorPickerEl.value;
    const colorRow = createEl("div", "ink-color-row");
    colorRow.appendChild(this.colorPickerEl);
    colorRow.appendChild(this.colorTextEl);
    colorRow.appendChild(this.colorPreviewEl);
    this.appendField(grid, "色样", colorRow, "可直接输入色号或颜色名", true);

    this.colorNameEl = this.makeInput(formula.colorName, "留空自动识别，如：大红");
    this.appendField(grid, "颜色名称", this.colorNameEl);

    this.baseEl = this.makeInput(formula.base, "例如：醇溶性聚酰胺树脂");
    this.appendField(grid, "基料 / 连结料", this.baseEl);

    this.usageEl = this.makeInput(formula.usage, "例如：塑料薄膜表印");
    this.appendField(grid, "用途", this.usageEl);

    const applyColor = (raw, updateText) => {
      const hex = resolveColor(raw);
      if (!hex) return;
      this.colorPickerEl.value = hex;
      this.colorPreviewEl.style.background = hex;
      if (updateText) this.colorTextEl.value = hex;
      if (!this.colorNameEl.value.trim()) {
        this.colorNameEl.placeholder = "自动识别：" + nearestColorName(hex);
      }
    };
    this.colorTextEl.addEventListener("input", () => applyColor(this.colorTextEl.value, false));
    this.colorTextEl.addEventListener("blur", () => {
      const hex = resolveColor(this.colorTextEl.value);
      if (hex) this.colorTextEl.value = hex;
    });
    this.colorPickerEl.addEventListener("input", () => {
      this.colorTextEl.value = this.colorPickerEl.value.toUpperCase();
      applyColor(this.colorPickerEl.value, false);
    });
    applyColor(formula.color, false);

    /* 颜色测量：印刷色 + 展色轮色 */
    const labSection = this.buildSection(
      "颜色测量（色差仪）",
      "印刷色优先进入颜色模型；展色轮色用于和印刷色对比。两者都可直接粘贴色差仪读数。"
    );

    const conditionRow = createEl("label", "ink-ruling-row");
    conditionRow.appendChild(createEl("span", "ink-field-label", "色差仪测量条件"));
    this.conditionEl = createEl("select", "ink-select ink-condition-select");
    [
      ["D65/2", "D65 / 2°"],
      ["D65/10", "D65 / 10°"],
      ["D50/2", "D50 / 2°"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      this.conditionEl.appendChild(option);
    });
    this.conditionEl.value = formula.labCondition || this.plugin.settings.defaultLabCondition || "D65/10";
    conditionRow.appendChild(this.conditionEl);
    labSection.appendChild(conditionRow);

    const printBlock = createEl("div", "ink-measure-block");
    const printHead = createEl("div", "ink-measure-head");
    printHead.appendChild(createEl("span", "ink-measure-title", "印刷色（最终成品）"));
    printHead.appendChild(createEl("span", "ink-measure-badge", "模型优先"));
    printBlock.appendChild(printHead);

    this.printLabField = new LabField(
      printBlock,
      formula.printLab || (formula.labBasis === "proof" ? null : formula.lab),
      {
        getColorHex: () => resolveColor(this.colorTextEl.value) || this.colorPickerEl.value,
        onChange: (lab, srgb) => {
          if (!this.printLabField) return;
          if (lab && srgb) {
            this.printLabField.wrap.classList.remove("is-empty");
            if (!this.colorNameEl.value.trim()) {
              this.colorNameEl.placeholder = "自动识别：" + nearestColorName(srgb.hex);
            }
          } else {
            this.printLabField.wrap.classList.add("is-empty");
          }
          this.updateColorComparison();
        },
      }
    );
    if (
      formula.printSource === "derived" ||
      (formula.printLab === formula.lab && formula.labSource === "derived")
    ) {
      this.printLabField.derived = true;
    }
    this.printLabField.update();

    const rulingRow = createEl("div", "ink-ruling-row");
    rulingRow.appendChild(createEl("span", "ink-field-label", "网辊线数"));
    this.lineControl = createLineControl(
      formula.screenRuling,
      formula.rulingUnit || this.plugin.settings.aniloxUnit || "lpi",
      this.plugin.settings,
      () => this.updateColorComparison()
    );
    rulingRow.appendChild(this.lineControl.el);
    printBlock.appendChild(rulingRow);
    labSection.appendChild(printBlock);

    const proofBlock = createEl("div", "ink-measure-block");
    const proofHead = createEl("div", "ink-measure-head");
    proofHead.appendChild(createEl("span", "ink-measure-title", "展色轮色（对比）"));
    proofBlock.appendChild(proofHead);
    this.proofLabField = new LabField(
      proofBlock,
      formula.proofLab || (formula.labBasis === "proof" ? formula.lab : null),
      {
        actions: false,
        onChange: () => this.updateColorComparison(),
      }
    );
    if (
      formula.proofSource === "derived" ||
      (formula.proofLab === formula.lab && formula.labSource === "derived")
    ) {
      this.proofLabField.derived = true;
    }
    this.proofLabField.update();
    labSection.appendChild(proofBlock);

    this.compareEl = createEl("div", "ink-color-compare");
    labSection.appendChild(this.compareEl);
    this.updateColorComparison();

    labSection.appendChild(
      createEl(
        "p",
        "ink-section-note",
        "提示：屏幕按 sRGB（D65）近似显示；选 D65/10 时与 2° 有细微差异。超出 sRGB 的色样只能近似显示，以实测 Lab 和打样为准。"
      )
    );

    /* 配方组分 */
    const components = this.buildSection("配方组分", "按实际配比填写；占比会按合计自动计算，保存时写入笔记表格。");
    this.unitEl = createEl("select", "ink-select ink-unit");
    const unitOptions = ["份", "g", "ml", "%"];
    const formulaUnit = formula.unit || "份";
    if (unitOptions.indexOf(formulaUnit) === -1) unitOptions.push(formulaUnit);
    unitOptions.forEach((unit) => {
      const option = createEl("option", "", unit);
      option.value = unit;
      this.unitEl.appendChild(option);
    });
    this.unitEl.value = formulaUnit;
    const toolbar = createEl("div", "ink-comp-toolbar");
    const unitLabel = createEl("label", "ink-inline-label");
    unitLabel.appendChild(document.createTextNode("计量单位 "));
    unitLabel.appendChild(this.unitEl);
    toolbar.appendChild(unitLabel);
    this.totalEl = createEl("div", "ink-total", "合计 —");
    toolbar.appendChild(this.totalEl);
    components.appendChild(toolbar);

    const head = createEl("div", "ink-comp-head");
    head.appendChild(createEl("span", "", "材料名称"));
    head.appendChild(createEl("span", "ink-col-right", "比例"));
    head.appendChild(createEl("span", "ink-col-right", "占比"));
    head.appendChild(createEl("span", "", ""));
    components.appendChild(head);

    this.compListEl = createEl("div", "ink-comp-list");
    components.appendChild(this.compListEl);

    const initialComponents = formula.components && formula.components.length
      ? formula.components
      : [{ name: "", ratio: "" }, { name: "", ratio: "" }, { name: "", ratio: "" }];
    initialComponents.forEach((component) =>
      this.addComponentRow(component.name, component.ratio, component.role)
    );

    const addRowButton = createEl("button", "ink-btn ink-btn-small", "＋ 添加组分");
    addRowButton.type = "button";
    addRowButton.addEventListener("click", () => {
      this.addComponentRow("", "");
      const rows = this.compListEl.querySelectorAll(".ink-comp-row");
      const last = rows[rows.length - 1];
      if (last) last.querySelector(".ink-comp-name").focus();
    });
    components.appendChild(addRowButton);

    const predictBox = createEl("div", "ink-predict-box");
    const predictButton = createEl("button", "ink-btn ink-btn-small", "预测这个配方的颜色");
    predictButton.type = "button";
    predictButton.addEventListener("click", () => this.predictColor());
    predictBox.appendChild(predictButton);
    this.predictResultEl = createEl("div", "ink-predict-result");
    predictBox.appendChild(this.predictResultEl);
    components.appendChild(predictBox);

    this.compListEl.addEventListener("input", () => this.recalcComponents());
    this.unitEl.addEventListener("change", () => this.recalcComponents());

    /* 工艺参数 */
    const params = this.buildSection("工艺参数", "可只填需要的项目，留空则不会写入笔记。");
    const paramGrid = createEl("div", "ink-form-grid ink-form-grid-3");
    params.appendChild(paramGrid);
    this.viscosityEl = this.makeInput(formula.viscosity, "如 18 s（涂4杯）");
    this.appendField(paramGrid, "粘度", this.viscosityEl);
    this.finenessEl = this.makeInput(formula.fineness, "如 15 μm");
    this.appendField(paramGrid, "细度", this.finenessEl);
    this.dryingEl = this.makeInput(formula.drying, "如 25 s");
    this.appendField(paramGrid, "干燥时间", this.dryingEl);

    /* 参考图片 */
    const imagesSection = this.buildSection(
      "参考图片",
      "支持拖入、直接粘贴截图，或从库中已有图片选择。图片会复制到附件文件夹并在笔记中嵌入。"
    );
    this.dropzoneEl = createEl("div", "ink-dropzone");
    const hint = createEl("div", "ink-dropzone-hint");
    hint.appendChild(createEl("div", "ink-dropzone-title", "拖入图片，或 Ctrl/⌘+V 粘贴"));
    hint.appendChild(createEl("div", "ink-dropzone-sub", "PNG / JPG / GIF / WebP / SVG"));
    this.dropzoneEl.appendChild(hint);

    const dropButtons = createEl("div", "ink-drop-buttons");
    const localButton = createEl("button", "ink-btn ink-btn-small", "选择本地图片");
    localButton.type = "button";
    localButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.fileInputEl.click();
    });
    dropButtons.appendChild(localButton);

    const vaultButton = createEl("button", "ink-btn ink-btn-small", "从库中选择");
    vaultButton.type = "button";
    vaultButton.addEventListener("click", (event) => {
      event.stopPropagation();
      new ImagePickerModal(this.app, this.plugin, (file) => this.addVaultImage(file)).open();
    });
    dropButtons.appendChild(vaultButton);
    this.dropzoneEl.appendChild(dropButtons);
    imagesSection.appendChild(this.dropzoneEl);

    this.fileInputEl = createEl("input", "ink-hidden-file");
    this.fileInputEl.type = "file";
    this.fileInputEl.accept = "image/*";
    this.fileInputEl.multiple = true;
    this.fileInputEl.addEventListener("change", () => {
      this.addImageFiles(this.fileInputEl.files);
      this.fileInputEl.value = "";
    });
    this.dropzoneEl.appendChild(this.fileInputEl);

    this.dropzoneEl.addEventListener("dragenter", (event) => {
      event.preventDefault();
      this.dropzoneEl.classList.add("is-dragging");
    });
    this.dropzoneEl.addEventListener("dragover", (event) => {
      event.preventDefault();
      this.dropzoneEl.classList.add("is-dragging");
    });
    this.dropzoneEl.addEventListener("dragleave", (event) => {
      if (!this.dropzoneEl.contains(event.relatedTarget)) {
        this.dropzoneEl.classList.remove("is-dragging");
      }
    });
    this.dropzoneEl.addEventListener("drop", (event) => {
      event.preventDefault();
      this.dropzoneEl.classList.remove("is-dragging");
      if (event.dataTransfer && event.dataTransfer.files) {
        this.addImageFiles(event.dataTransfer.files);
      }
    });

    this.imagesEl = createEl("div", "ink-image-list");
    imagesSection.appendChild(this.imagesEl);

    formula.images.forEach((path) => this.images.push({ path, name: basename(path) }));
    this.renderImages();

    /* 备注 */
    const notesSection = this.buildSection("备注", "调墨习惯、注意事项、适用材质等，会写入笔记的「备注」小节。");
    this.notesEl = createEl("textarea", "ink-textarea");
    this.notesEl.rows = 4;
    this.notesEl.placeholder = "例如：冬季车间温度低时，溶剂多加 2 份；印刷粘度控制在 16–18 s。";
    this.notesEl.value = formula.notes || "";
    notesSection.appendChild(this.notesEl);

    /* 底部按钮 */
    const footer = createEl("div", "ink-modal-footer");
    const footerHint = createEl(
      "span",
      "ink-footer-hint",
      this.isEdit ? "保存后保持原文件名与双链不变" : "保存位置：" + (this.plugin.settings.formulaFolder || "调墨配方")
    );
    footer.appendChild(footerHint);

    const footerButtons = createEl("div", "ink-footer-buttons");
    const cancelButton = createEl("button", "ink-btn", "取消");
    cancelButton.type = "button";
    cancelButton.addEventListener("click", () => this.close());
    footerButtons.appendChild(cancelButton);

    this.saveButtonEl = createEl("button", "ink-btn ink-btn-primary", this.isEdit ? "保存修改" : "创建配方");
    this.saveButtonEl.type = "button";
    this.saveButtonEl.addEventListener("click", () => this.save());
    footerButtons.appendChild(this.saveButtonEl);
    footer.appendChild(footerButtons);
    content.appendChild(footer);

    this.modalEl.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        this.save();
      }
    });

    this.recalcComponents();
    setTimeout(() => {
      if (!this.isEdit) this.nameEl.focus();
      else if (this.options.focusLab && this.printLabField) this.printLabField.lEl.focus();
    }, 40);
  }

  buildSection(title, description) {
    const section = createEl("section", "ink-section");
    section.appendChild(createEl("h3", "ink-section-title", title));
    if (description) section.appendChild(createEl("p", "ink-section-desc", description));
    this.contentEl.appendChild(section);
    return section;
  }

  makeInput(value, placeholder) {
    const input = createEl("input", "ink-input");
    input.type = "text";
    input.value = value === undefined || value === null ? "" : String(value);
    if (placeholder) input.placeholder = placeholder;
    return input;
  }

  appendField(parent, labelText, control, hint, wide) {
    const wrapper = createEl("div", "ink-field" + (wide ? " is-wide" : ""));
    wrapper.appendChild(createEl("span", "ink-field-label", labelText));
    wrapper.appendChild(control);
    if (hint) wrapper.appendChild(createEl("span", "ink-field-hint", hint));
    parent.appendChild(wrapper);
    return wrapper;
  }

  addComponentRow(name, ratio, role) {
    const row = createEl("div", "ink-comp-row");
    const nameWrap = createEl("div", "ink-comp-name-wrap");
    const nameInput = createEl("input", "ink-input ink-comp-name");
    nameInput.type = "text";
    nameInput.placeholder = "材料名称，如：大红粉";
    nameInput.value = name || "";
    nameWrap.appendChild(nameInput);

    const roleSelect = createEl("select", "ink-select ink-comp-role");
    [
      ["auto", "自动分类"],
      ["colorant", "色浆"],
      ["vehicle", "调墨油"],
      ["solvent", "溶剂"],
      ["other", "其他"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      roleSelect.appendChild(option);
    });
    roleSelect.value = role && COMPONENT_ROLES[role] ? role : "auto";
    roleSelect.title = "材料类型：色浆 / 调墨油 / 溶剂 / 其他";
    nameWrap.appendChild(roleSelect);
    row.appendChild(nameWrap);

    const ratioInput = createEl("input", "ink-input ink-ratio");
    ratioInput.type = "number";
    ratioInput.min = "0";
    ratioInput.step = "any";
    ratioInput.inputMode = "decimal";
    ratioInput.placeholder = "0";
    ratioInput.value = ratio === 0 || ratio ? String(ratio) : "";
    row.appendChild(ratioInput);

    const pct = createEl("span", "ink-row-pct", "—");
    row.appendChild(pct);

    const removeButton = createEl("button", "ink-x", "×");
    removeButton.type = "button";
    removeButton.title = "删除这一行";
    removeButton.setAttribute("aria-label", "删除这一行");
    removeButton.addEventListener("click", () => {
      row.remove();
      if (!this.compListEl.querySelector(".ink-comp-row")) this.addComponentRow("", "");
      this.recalcComponents();
    });
    row.appendChild(removeButton);

    this.compListEl.appendChild(row);
    return row;
  }

  recalcComponents() {
    if (!this.compListEl) return;
    const rows = Array.from(this.compListEl.querySelectorAll(".ink-comp-row"));
    let total = 0;
    const values = rows.map((row) => {
      const raw = row.querySelector(".ink-ratio").value;
      const value = parseFloat(raw);
      if (isFinite(value) && value > 0) total += value;
      return value;
    });
    rows.forEach((row, index) => {
      const value = values[index];
      row.querySelector(".ink-row-pct").textContent =
        isFinite(value) && value > 0 ? formatPercent(value, total) : "—";
    });
    const unit = this.unitEl ? this.unitEl.value : "份";
    this.totalEl.textContent = total > 0 ? "合计 " + formatRatio(total) + " " + unit : "合计 —";
  }

  updateColorComparison() {
    if (!this.compareEl || !this.printLabField || !this.proofLabField) return;
    const print = this.printLabField.getLab();
    const proof = this.proofLabField.getLab();
    clearEl(this.compareEl);

    if (!print || !proof) {
      this.compareEl.appendChild(
        createEl(
          "div",
          "ink-compare-hint",
          !print && !proof
            ? "分别填入印刷色和展色轮色后，这里会自动显示对比。"
            : "再填另一边，就能看到展色轮与印刷色的 ΔE 对比。"
        )
      );
      return;
    }

    const printSrgb = labToSrgb(print);
    const proofSrgb = labToSrgb(proof);
    const difference = deltaE2000(proof, print);
    const ruling = this.lineControl ? this.lineControl.getValue() : "";
    const rulingUnit = this.lineControl ? this.lineControl.getUnit() : "lpi";
    const card = createEl("div", "ink-compare-card");

    const printSide = createEl("div", "ink-compare-side");
    printSide.appendChild(createEl("div", "ink-compare-label", "印刷色"));
    const printSwatch = createEl("span", "ink-compare-swatch");
    printSwatch.style.background = printSrgb.hex;
    printSide.appendChild(printSwatch);
    printSide.appendChild(createEl("div", "ink-compare-hex", printSrgb.hex));
    printSide.appendChild(createEl("div", "ink-compare-lab", formatLab(print)));
    card.appendChild(printSide);

    const deltaSide = createEl("div", "ink-compare-delta");
    deltaSide.appendChild(createEl("strong", "", "ΔE00 " + difference.toFixed(2)));
    deltaSide.appendChild(createEl("span", "ink-compare-de", describeDeltaE(difference)));
    if (ruling) {
      deltaSide.appendChild(
        createEl("span", "ink-compare-ruling", ruling + " " + rulingUnit)
      );
    }
    deltaSide.appendChild(
      createEl(
        "span",
        "ink-compare-deltas",
        "ΔL " +
          (print.l - proof.l).toFixed(1) +
          " · Δa " +
          (print.a - proof.a).toFixed(1) +
          " · Δb " +
          (print.b - proof.b).toFixed(1)
      )
    );
    card.appendChild(deltaSide);

    const proofSide = createEl("div", "ink-compare-side");
    proofSide.appendChild(createEl("div", "ink-compare-label", "展色轮"));
    const proofSwatch = createEl("span", "ink-compare-swatch");
    proofSwatch.style.background = proofSrgb.hex;
    proofSide.appendChild(proofSwatch);
    proofSide.appendChild(createEl("div", "ink-compare-hex", proofSrgb.hex));
    proofSide.appendChild(createEl("div", "ink-compare-lab", formatLab(proof)));
    card.appendChild(proofSide);

    this.compareEl.appendChild(card);
  }

  predictColor() {
    if (!this.predictResultEl) return;
    const components = [];
    Array.from(this.compListEl.querySelectorAll(".ink-comp-row")).forEach((row) => {
      const name = row.querySelector(".ink-comp-name").value.trim();
      const ratio = parseFloat(row.querySelector(".ink-ratio").value);
      if (name && Number.isFinite(ratio) && ratio > 0) components.push({ name, ratio });
    });
    if (!components.length) {
      new Notice("请先填写至少一个组分和比例");
      return;
    }

    const model = this.plugin.getColorModel(
      this.factoryEl ? factoryName(this.factoryEl.value) : undefined
    );
    const result = predictFormulaColor(model, components);
    clearEl(this.predictResultEl);
    if (!result) {
      this.predictResultEl.appendChild(
        createEl(
          "div",
          "ink-images-empty",
          "还没有可信的实测配方。先在 2–3 个历史配方里填入色差仪 Lab，模型才能开始预测。"
        )
      );
      return;
    }

    const card = createEl("div", "ink-predict-card");
    const swatch = createEl("span", "ink-predict-swatch");
    swatch.style.background = result.srgb.hex;
    card.appendChild(swatch);
    const text = createEl("div", "ink-predict-text");
    text.appendChild(createEl("div", "ink-predict-title", "预测色样 · 置信度 " + result.confidence));
    text.appendChild(createEl("div", "ink-predict-lab", formatLab(result.lab)));
    text.appendChild(
      createEl(
        "div",
        "ink-predict-hex",
        result.srgb.hex + (result.srgb.inGamut ? "" : " · 超出 sRGB，仅作参考")
      )
    );
    card.appendChild(text);
    this.predictResultEl.appendChild(card);

    const meta = createEl("div", "ink-predict-meta");
    meta.appendChild(createEl("span", "", "实测样本 " + result.sampleCount));
    meta.appendChild(createEl("span", "", "留一验证 ΔE00 ≈ " + (result.expectedDeltaE === null ? "—" : result.expectedDeltaE.toFixed(2))));
    meta.appendChild(createEl("span", "", "组分覆盖 " + Math.round(result.coverage * 100) + "%"));
    meta.appendChild(createEl("span", "", result.modeLabel));
    this.predictResultEl.appendChild(meta);

    if (result.warnings.length) {
      const warnings = createEl("ul", "ink-predict-warnings");
      result.warnings.forEach((warning) => warnings.appendChild(createEl("li", "", warning)));
      this.predictResultEl.appendChild(warnings);
    }

    const measured = this.printLabField.getLab() || this.proofLabField.getLab();
    if (measured) {
      const difference = deltaE2000(measured, result.lab);
      this.predictResultEl.appendChild(
        createEl(
          "div",
          "ink-predict-compare",
          "当前填写 Lab 与预测相差 ΔE00 " +
            difference.toFixed(2) +
            "；如果这是实测值，保存后会优先参与模型训练。"
        )
      );
    }

    this.predictResultEl.appendChild(
      createEl(
        "p",
        "ink-predict-note",
        "预测只使用组分比例；基料、粘度、墨层厚度和承印物未进入模型。它不会写回配方，只有你保存的实测 Lab 才会进入训练数据。"
      )
    );
  }

  addImageFiles(fileList) {
    const files = Array.from(fileList || []).filter((file) => isImageFile(file));
    if (!files.length) {
      new Notice("没有识别到图片文件");
      return;
    }
    files.forEach((file) => {
      const duplicated = this.images.some(
        (item) =>
          (item.file && item.file.name === file.name && item.file.size === file.size) ||
          (item.path && basename(item.path) === file.name)
      );
      if (duplicated) return;
      const url = URL.createObjectURL(file);
      this.objectUrls.push(url);
      this.images.push({ file, url, name: file.name });
    });
    this.renderImages();
  }

  addVaultImage(file) {
    if (this.images.some((item) => item.path === file.path)) {
      new Notice("这张图片已经在列表里了");
      return;
    }
    this.images.push({ path: file.path, name: file.basename });
    this.renderImages();
  }

  renderImages() {
    if (!this.imagesEl) return;
    clearEl(this.imagesEl);
    if (!this.images.length) {
      this.imagesEl.appendChild(createEl("div", "ink-images-empty", "还没有添加图片"));
      return;
    }
    this.images.forEach((item, index) => {
      const tile = createEl("div", "ink-image-item");
      const img = createEl("img", "ink-image-thumb");
      img.alt = item.name || "参考图片";
      img.loading = "lazy";
      if (item.url) img.src = item.url;
      else img.src = this.app.vault.adapter.getResourcePath(item.path);
      img.addEventListener("error", () => tile.classList.add("is-missing"));
      tile.appendChild(img);

      const remove = createEl("button", "ink-image-remove", "×");
      remove.type = "button";
      remove.title = "移除图片";
      remove.setAttribute("aria-label", "移除图片");
      remove.addEventListener("click", () => {
        if (item.url) {
          try {
            URL.revokeObjectURL(item.url);
          } catch (err) {
            /* ignore */
          }
          const urlIndex = this.objectUrls.indexOf(item.url);
          if (urlIndex !== -1) this.objectUrls.splice(urlIndex, 1);
        }
        this.images.splice(index, 1);
        this.renderImages();
      });
      tile.appendChild(remove);
      tile.appendChild(createEl("span", "ink-image-name", item.name || "图片"));
      this.imagesEl.appendChild(tile);
    });
  }

  collectComponents() {
    const rows = Array.from(this.compListEl.querySelectorAll(".ink-comp-row"));
    const result = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const name = row.querySelector(".ink-comp-name").value.trim();
      const rawRatio = row.querySelector(".ink-ratio").value.trim();
      const ratio = parseFloat(rawRatio);
      if (!name && !rawRatio) continue;
      if (!name) {
        new Notice("第 " + (index + 1) + " 行缺少材料名称");
        row.querySelector(".ink-comp-name").focus();
        return null;
      }
      if (!isFinite(ratio) || ratio <= 0) {
        new Notice("第 " + (index + 1) + " 行的比例需要大于 0");
        row.querySelector(".ink-ratio").focus();
        return null;
      }
      const rawRole = row.querySelector(".ink-comp-role").value;
      const role = rawRole === "auto" ? inferComponentRole(name) : normalizeComponentRole(rawRole, name);
      result.push({ name, ratio, role });
    }
    if (!result.length) {
      new Notice("请至少填写一个配方组分");
      return null;
    }
    return result;
  }

  async save() {
    if (this.saving) return;

    const name = this.nameEl.value.trim();
    if (!name) {
      new Notice("请填写配方名称");
      this.nameEl.focus();
      return;
    }

    const components = this.collectComponents();
    if (!components) return;

    const printLab = this.printLabField.getStrictLab();
    const proofLab = this.proofLabField.getStrictLab();
    if (printLab === undefined || proofLab === undefined) {
      new Notice("Lab 需要同时填写 L、a、b 三项，且数值在合理范围内");
      return;
    }
    const lab = printLab || proofLab;
    const labBasis = printLab ? "print" : proofLab ? "proof" : "";
    const labSource = printLab
      ? this.printLabField.getSource()
      : proofLab
      ? this.proofLabField.getSource()
      : "";
    const printSource = printLab ? this.printLabField.getSource() : "";
    const proofSource = proofLab ? this.proofLabField.getSource() : "";
    const screenRuling = this.lineControl ? this.lineControl.getValue() : "";
    const rulingUnit = this.lineControl ? this.lineControl.getUnit() : "lpi";
    const labCondition = this.conditionEl.value || this.plugin.settings.defaultLabCondition || "D65/10";

    const colorRaw = this.colorTextEl.value.trim();
    const resolvedColor = resolveColor(colorRaw);
    if (!lab && colorRaw && !resolvedColor) {
      new Notice('无法识别颜色 "' + colorRaw + '"，将使用灰色 #9AA3AD');
    }
    const color = lab ? labToSrgb(lab).hex : resolvedColor || "#9AA3AD";
    const colorName = this.colorNameEl.value.trim() || nearestColorName(color);
    const unit = this.unitEl.value || "份";

    const labChanged = !!(
      lab &&
      (!this.formula.lab ||
        Math.abs(lab.l - this.formula.lab.l) > 0.005 ||
        Math.abs(lab.a - this.formula.lab.a) > 0.005 ||
        Math.abs(lab.b - this.formula.lab.b) > 0.005)
    );
    const newSignature = componentsSignature(components);
    const labStale = !!(
      lab &&
      !labChanged &&
      (this.formula.labStale ||
        (this.originalSignature && newSignature !== this.originalSignature))
    );

    this.saving = true;
    this.saveButtonEl.disabled = true;
    const originalLabel = this.saveButtonEl.textContent;
    this.saveButtonEl.textContent = "保存中…";

    try {
      const settings = this.plugin.settings;
      const folder = normalizePath((settings.formulaFolder || "调墨配方").trim() || "调墨配方");
      const attachmentFolder = normalizePath(
        (settings.attachmentFolder || folder + "/附件").trim() || folder + "/附件"
      );
      await ensureFolder(this.app, folder);
      await ensureFolder(this.app, attachmentFolder);

      const images = [];
      const stamp = formatStamp(new Date());
      for (let index = 0; index < this.images.length; index += 1) {
        const item = this.images[index];
        if (item.path) {
          images.push(item.path);
          continue;
        }
        if (!item.file) continue;
        const originalName = item.file.name || "image.png";
        const dotIndex = originalName.lastIndexOf(".");
        const extension = (dotIndex > -1 ? originalName.slice(dotIndex + 1) : "png")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "png";
        const stem =
          (sanitizeFileName(dotIndex > -1 ? originalName.slice(0, dotIndex) : originalName) || "图片").slice(0, 40);
        const suffix = Math.random().toString(36).slice(2, 6);
        const attachmentPath =
          attachmentFolder + "/" + stem + "-" + stamp + "-" + index + "-" + suffix + "." + extension;
        await this.app.vault.createBinary(attachmentPath, await item.file.arrayBuffer());
        images.push(attachmentPath);
      }

      const now = new Date().toISOString();
      const raw = this.formula.raw || {};
      const knownKeys = [
        "type",
        "name",
        "factory",
        "code",
        "color",
        "colorName",
        "labL",
        "labA",
        "labB",
        "labBasis",
        "labSignature",
        "labSource",
        "labStale",
        "printLabL",
        "printLabA",
        "printLabB",
        "printSource",
        "proofLabL",
        "proofLabA",
        "proofLabB",
        "proofSource",
        "screenRuling",
        "rulingUnit",
        "labCondition",
        "base",
        "usage",
        "unit",
        "viscosity",
        "fineness",
        "drying",
        "created",
        "updated",
        "tags",
        "components",
        "images",
        "notes",
      ];
      const extra = {};
      Object.keys(raw).forEach((key) => {
        if (knownKeys.indexOf(key) === -1) extra[key] = raw[key];
      });
      const rawTags = Array.isArray(raw.tags) ? raw.tags : raw.tags ? [raw.tags] : [];
      const tags = Array.from(
        new Set(rawTags.filter((tag) => typeof tag === "string" && tag.trim()).concat(FORMULA_TAG))
      );
      const data = {
        name,
        factory: factoryName(this.factoryEl.value),
        tags,
        extra,
        code: this.codeEl.value.trim(),
        color,
        colorName,
        lab,
        labBasis,
        labSignature: lab ? newSignature : "",
        labSource,
        labStale,
        printLab,
        printSource,
        proofLab,
        proofSource,
        screenRuling,
        rulingUnit,
        labCondition,
        base: this.baseEl.value.trim(),
        usage: this.usageEl.value.trim(),
        unit,
        viscosity: this.viscosityEl.value.trim(),
        fineness: this.finenessEl.value.trim(),
        drying: this.dryingEl.value.trim(),
        notes: this.notesEl.value.trim(),
        components,
        images,
        created: this.formula.created || now,
        updated: now,
      };
      const content = buildNoteContent(data, settings);

      let file = this.file;
      if (file) {
        await this.app.vault.modify(file, content);
      } else {
        const baseName = sanitizeFileName((data.code ? data.code + " " : "") + data.name);
        const path = uniqueMarkdownPath(this.app, folder, baseName);
        file = await this.app.vault.create(path, content);
      }

      this.close();
      new Notice(this.isEdit ? "配方已更新" : "配方已创建");
      this.plugin.refreshLibraries();
      if (!this.isEdit && settings.openAfterCreate) {
        try {
          await this.app.workspace.getLeaf(true).openFile(file);
        } catch (openError) {
          console.error("[ink-formula] open after create failed", openError);
        }
      }
    } catch (error) {
      console.error("[ink-formula] save failed", error);
      new Notice("保存失败：" + (error && error.message ? error.message : String(error)));
      this.saving = false;
      this.saveButtonEl.disabled = false;
      this.saveButtonEl.textContent = originalLabel;
    }
  }
}


/* ------------------------------------------------------------------ */
/* 开料计算弹窗                                                        */
/* ------------------------------------------------------------------ */

class BatchModal extends Modal {
  constructor(app, plugin, formula) {
    super(app);
    this.plugin = plugin;
    this.formula = formula;
    this.batchKg = Number(plugin.settings.defaultBatchKg) || 20;
    this.wastage = Number(plugin.settings.defaultWastage) || 0;
  }

  onOpen() {
    this.modalEl.classList.add("ink-batch-modal");
    this.titleEl.setText("开料计算 — " + this.formula.name);
    const content = this.contentEl;
    clearEl(content);
    content.classList.add("ink-batch-body");

    const summary = createEl("div", "ink-batch-summary");
    const swatch = createEl("span", "ink-batch-swatch");
    swatch.style.background = this.formula.color || "#9AA3AD";
    summary.appendChild(swatch);
    const summaryText = createEl("div", "ink-batch-summary-text");
    summaryText.appendChild(createEl("div", "ink-batch-name", this.formula.name));
    const metaParts = [this.formula.code, this.formula.base, this.formula.lab ? formatLab(this.formula.lab) : ""].filter(
      (part) => String(part || "").trim()
    );
    summaryText.appendChild(createEl("div", "ink-batch-meta", metaParts.join(" · ")));
    summary.appendChild(summaryText);
    content.appendChild(summary);

    const controls = createEl("div", "ink-batch-controls");
    const kgField = createEl("label", "ink-batch-field");
    kgField.appendChild(createEl("span", "ink-field-label", "目标批量（kg）"));
    this.kgEl = createEl("input", "ink-input ink-batch-kg");
    this.kgEl.type = "number";
    this.kgEl.min = "0.001";
    this.kgEl.step = "0.1";
    this.kgEl.value = String(this.batchKg);
    kgField.appendChild(this.kgEl);
    controls.appendChild(kgField);

    const wastageField = createEl("label", "ink-batch-field");
    wastageField.appendChild(createEl("span", "ink-field-label", "损耗（%）"));
    this.wastageEl = createEl("input", "ink-input ink-batch-wastage");
    this.wastageEl.type = "number";
    this.wastageEl.min = "0";
    this.wastageEl.step = "0.1";
    this.wastageEl.value = String(this.wastage);
    wastageField.appendChild(this.wastageEl);
    controls.appendChild(wastageField);

    const presets = createEl("div", "ink-batch-presets");
    presets.appendChild(createEl("span", "ink-field-label", "快捷"));
    [0.5, 1, 5, 10, 20, 50].forEach((value) => {
      const button = createEl("button", "ink-filter", String(value) + " kg");
      button.type = "button";
      button.addEventListener("click", () => {
        this.batchKg = value;
        this.kgEl.value = String(value);
        this.render();
      });
      presets.appendChild(button);
    });
    controls.appendChild(presets);
    content.appendChild(controls);

    this.kgEl.addEventListener("input", () => {
      const value = parseFloat(this.kgEl.value);
      this.batchKg = Number.isFinite(value) && value > 0 ? value : 0;
      this.render();
    });
    this.wastageEl.addEventListener("input", () => {
      const value = parseFloat(this.wastageEl.value);
      this.wastage = Number.isFinite(value) && value > 0 ? value : 0;
      this.render();
    });

    this.totalEl = createEl("div", "ink-batch-total");
    content.appendChild(this.totalEl);

    this.tableEl = createEl("div", "ink-batch-table");
    content.appendChild(this.tableEl);

    content.appendChild(
      createEl(
        "p",
        "ink-batch-note",
        "换算方式：投料量 = 目标批量 × (1 + 损耗) × 该组分占比。表中比例沿用配方单位；如果配方单位是「份」，可直接按 kg 投料。"
      )
    );

    const footer = createEl("div", "ink-modal-footer");
    footer.appendChild(createEl("span", "ink-footer-hint", "开料前建议先核对色样与粘度"));
    const buttons = createEl("div", "ink-footer-buttons");
    const copyButton = createEl("button", "ink-btn", "复制开料单");
    copyButton.type = "button";
    copyButton.addEventListener("click", async () => {
      const batch = computeBatch(this.formula.components, this.batchKg, this.wastage);
      const ok = await copyText(buildBatchMarkdown(this.formula, batch));
      new Notice(ok ? "开料单已复制" : "复制失败，请手动选择表格");
    });
    buttons.appendChild(copyButton);
    const closeButton = createEl("button", "ink-btn ink-btn-primary", "关闭");
    closeButton.type = "button";
    closeButton.addEventListener("click", () => this.close());
    buttons.appendChild(closeButton);
    footer.appendChild(buttons);
    content.appendChild(footer);

    this.render();
  }

  render() {
    if (!this.tableEl) return;
    const batch = computeBatch(this.formula.components, this.batchKg, this.wastage);
    const unit = this.formula.unit || "份";
    this.totalEl.innerHTML = "";
    this.totalEl.appendChild(createEl("span", "ink-batch-total-label", "实际投料"));
    this.totalEl.appendChild(createEl("strong", "ink-batch-total-value", formatKg(batch.effectiveKg) + " kg"));
    this.totalEl.appendChild(
      createEl(
        "span",
        "ink-batch-total-sub",
        "比例合计 " + formatRatio(batch.totalRatio) + " " + unit + " · 目标 " + formatKg(batch.batchKg) + " kg"
      )
    );

    clearEl(this.tableEl);
    if (!batch.items.length) {
      this.tableEl.appendChild(createEl("div", "ink-images-empty", "这个配方还没有组分，无法计算投料量。"));
      return;
    }

    const head = createEl("div", "ink-batch-row ink-batch-head");
    ["材料", "比例", "占比", "投料量"].forEach((label, index) => {
      head.appendChild(createEl("span", index === 3 ? "ink-col-right" : "", label));
    });
    this.tableEl.appendChild(head);

    batch.items.forEach((item) => {
      const row = createEl("div", "ink-batch-row");
      row.appendChild(createEl("span", "ink-batch-material", item.name));
      row.appendChild(createEl("span", "ink-batch-ratio", formatRatio(item.ratio) + unit));
      row.appendChild(createEl("span", "ink-batch-percent", item.percent.toFixed(1) + "%"));
      row.appendChild(createEl("span", "ink-batch-kg-value", formatKg(item.kg) + " kg"));
      this.tableEl.appendChild(row);
    });

    const totalRow = createEl("div", "ink-batch-row ink-batch-total-row");
    totalRow.appendChild(createEl("span", "", "合计"));
    totalRow.appendChild(createEl("span", "", formatRatio(batch.totalRatio) + unit));
    totalRow.appendChild(createEl("span", "", "100%"));
    totalRow.appendChild(createEl("span", "ink-batch-kg-value", formatKg(batch.effectiveKg) + " kg"));
    this.tableEl.appendChild(totalRow);
  }
}



/* ------------------------------------------------------------------ */
/* 颜色校准弹窗：把实测 Lab 写回配方，作为模型的高优先级数据             */
/* ------------------------------------------------------------------ */

class CalibrationModal extends Modal {
  constructor(app, plugin, formula) {
    super(app);
    this.plugin = plugin;
    this.formula = formula;
    this.batchKg = Number(plugin.settings.defaultBatchKg) || 20;
    this.prediction = null;
    this.saving = false;
  }

  onOpen() {
    this.modalEl.classList.add("ink-calibration-modal");
    this.titleEl.setText("颜色校准 — " + this.formula.name);
    const content = this.contentEl;
    clearEl(content);
    content.classList.add("ink-calibration-body");

    const summary = createEl("div", "ink-calibration-summary");
    const swatch = createEl("span", "ink-calibration-swatch");
    swatch.style.background = this.formula.color || "#9AA3AD";
    summary.appendChild(swatch);
    const info = createEl("div", "ink-calibration-info");
    info.appendChild(createEl("div", "ink-calibration-name", this.formula.name));
    info.appendChild(
      createEl(
        "div",
        "ink-calibration-meta",
        [this.formula.code, this.formula.lab ? "当前实测 " + formatLab(this.formula.lab) : "尚未录入实测 Lab"]
          .filter(Boolean)
          .join(" · ")
      )
    );
    if (this.formula.labStale) {
      info.appendChild(createEl("div", "ink-calibration-stale", "配方改过，旧 Lab 已标记为待校准；保存这次实测后会重新生效。"));
    }
    summary.appendChild(info);
    content.appendChild(summary);

    const model = this.plugin.getColorModel(this.formula.factory);
    this.prediction = predictFormulaColor(model, this.formula.components || []);
    if (this.prediction) {
      const predictBox = createEl("div", "ink-calibration-predict");
      const predictSwatch = createEl("span", "ink-calibration-predict-swatch");
      predictSwatch.style.background = this.prediction.srgb.hex;
      predictBox.appendChild(predictSwatch);
      const predictText = createEl("div", "ink-calibration-predict-text");
      predictText.appendChild(
        createEl("div", "ink-calibration-predict-title", "当前模型预测 · 置信度 " + this.prediction.confidence)
      );
      predictText.appendChild(createEl("div", "", formatLab(this.prediction.lab)));
      predictText.appendChild(
        createEl(
          "div",
          "ink-calibration-predict-meta",
          this.prediction.modeLabel +
            " · 实测样本 " +
            this.prediction.sampleCount +
            " · 留一验证 ΔE00 ≈ " +
            (this.prediction.expectedDeltaE === null ? "—" : this.prediction.expectedDeltaE.toFixed(2))
        )
      );
      predictBox.appendChild(predictText);
      content.appendChild(predictBox);
    } else {
      content.appendChild(
        createEl(
          "p",
          "ink-section-note",
          "目前还没有可用的预测模型；保存这次实测后，它会成为模型的第一条训练数据。"
        )
      );
    }

    const section = createEl("section", "ink-match-input");
    section.appendChild(createEl("h3", "ink-section-title", "本次实测"));
    section.appendChild(
      createEl(
        "p",
        "ink-section-desc",
        "选择这次测的是印刷色还是展色轮色，再填入 Lab。印刷色是模型的主数据；展色轮色用于对比。"
      )
    );

    const typeRow = createEl("div", "ink-calibration-type-row");
    typeRow.appendChild(createEl("span", "ink-field-label", "测量类型"));
    this.measureType = this.formula.printLab
      ? "print"
      : this.formula.proofLab
      ? "proof"
      : "print";
    this.typeEl = createEl("select", "ink-select ink-calibration-type");
    [
      ["print", "印刷色（最终成品）"],
      ["proof", "展色轮色（对比）"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      option.selected = value === this.measureType;
      this.typeEl.appendChild(option);
    });
    this.typeEl.value = this.measureType;
    typeRow.appendChild(this.typeEl);
    section.appendChild(typeRow);

    if (!this.formula.components || !this.formula.components.length) {
      section.appendChild(
        createEl(
          "p",
          "ink-section-note",
          "这个配方还没有组分：实测可以保存为色样，但因为缺少配方特征，不会参与颜色预测模型。"
        )
      );
    }
    this.compareEl = createEl("p", "ink-calibration-compare", "填写实测 Lab 后会显示与预测的差异");
    this.labField = new LabField(
      section,
      this.formula.labStale ? null : this.currentLabForType(this.measureType),
      {
        actions: false,
        onChange: (value) => this.updateCompare(value),
      }
    );
    if (!this.formula.labStale && this.sourceForType(this.measureType) === "derived") {
      this.labField.derived = true;
      this.labField.update();
    }
    content.appendChild(section);
    content.appendChild(this.compareEl);

    const controls = createEl("div", "ink-calibration-controls");
    const batchField = createEl("label", "ink-batch-field");
    batchField.appendChild(createEl("span", "ink-field-label", "本批重量（kg，可选）"));
    this.batchEl = createEl("input", "ink-input ink-batch-kg");
    this.batchEl.type = "number";
    this.batchEl.min = "0";
    this.batchEl.step = "0.1";
    this.batchEl.value = String(this.batchKg);
    batchField.appendChild(this.batchEl);
    controls.appendChild(batchField);

    const conditionField = createEl("label", "ink-batch-field");
    conditionField.appendChild(createEl("span", "ink-field-label", "测量条件"));
    this.conditionEl = createEl("select", "ink-select");
    [
      ["D65/2", "D65 / 2°"],
      ["D65/10", "D65 / 10°"],
      ["D50/2", "D50 / 2°"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      this.conditionEl.appendChild(option);
    });
    this.conditionEl.value = this.formula.labCondition || this.plugin.settings.defaultLabCondition || "D65/10";
    conditionField.appendChild(this.conditionEl);
    controls.appendChild(conditionField);

    const rulingField = createEl("div", "ink-line-field");
    rulingField.appendChild(createEl("span", "ink-field-label", "网辊线数"));
    this.lineControl = createLineControl(
      this.formula.screenRuling,
      this.formula.rulingUnit || this.plugin.settings.aniloxUnit || "lpi",
      this.plugin.settings
    );
    rulingField.appendChild(this.lineControl.el);
    controls.appendChild(rulingField);

    const notesField = createEl("label", "ink-calibration-notes");
    notesField.appendChild(createEl("span", "ink-field-label", "校准备注（可选）"));
    this.notesEl = createEl("input", "ink-input");
    this.notesEl.type = "text";
    this.notesEl.placeholder = "例如：冬季车间、100 g 小样、第 2 次补色";
    notesField.appendChild(this.notesEl);
    controls.appendChild(notesField);
    content.appendChild(controls);

    this.typeEl.addEventListener("change", () => this.switchMeasureType());

    const history = this.formula.raw && Array.isArray(this.formula.raw.calibrations)
      ? this.formula.raw.calibrations
      : [];
    content.appendChild(
      createEl(
        "p",
        "ink-calibration-history",
        "已有校准记录：" + history.length + " 条。每次保存都会追加一条记录，正文和其他属性不会被重写。"
      )
    );
    if (history.length) {
      const historyList = createEl("div", "ink-calibration-history-list");
      history
        .slice(-3)
        .reverse()
        .forEach((record) => {
          const type = record.type === "proof" ? "展色轮" : "印刷";
          const unit = record.rulingUnit === "l/cm" ? "l/cm" : "lpi";
          const ruling = record.screenRuling
            ? " @" + record.screenRuling + " " + unit
            : "";
          const date = record.date ? String(record.date).slice(0, 10) : "";
          const lab =
            record.labL === undefined || record.labL === null
              ? ""
              : "L " +
                Number(record.labL).toFixed(1) +
                " / a " +
                Number(record.labA).toFixed(1) +
                " / b " +
                Number(record.labB).toFixed(1);
          historyList.appendChild(
            createEl(
              "div",
              "ink-calibration-history-row",
              [date, type + ruling, lab, record.notes || ""].filter(Boolean).join(" · ")
            )
          );
        });
      content.appendChild(historyList);
    }

    const footer = createEl("div", "ink-modal-footer");
    footer.appendChild(createEl("span", "ink-footer-hint", "实测数据优先级最高；预测值永远不会自动写回"));
    const buttons = createEl("div", "ink-footer-buttons");
    const cancel = createEl("button", "ink-btn", "取消");
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    buttons.appendChild(cancel);
    this.saveButton = createEl("button", "ink-btn ink-btn-primary", "保存实测校准");
    this.saveButton.type = "button";
    this.saveButton.addEventListener("click", () => this.save());
    buttons.appendChild(this.saveButton);
    footer.appendChild(buttons);
    content.appendChild(footer);

    this.modalEl.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        this.save();
      }
    });
  }

  currentLabForType(type) {
    if (type === "print") {
      return this.formula.printLab || (this.formula.labBasis !== "proof" ? this.formula.lab : null);
    }
    return this.formula.proofLab || null;
  }

  sourceForType(type) {
    if (type === "print") {
      return this.formula.printSource ||
        (this.formula.printLab === this.formula.lab ? this.formula.labSource : "measured");
    }
    return this.formula.proofSource ||
      (this.formula.proofLab === this.formula.lab ? this.formula.labSource : "measured");
  }

  switchMeasureType() {
    if (!this.labField) return;
    if (this.formula.labStale) {
      this.labField.setLab(null);
      return;
    }
    const type = this.typeEl.value || this.measureType;
    this.measureType = type === "proof" ? "proof" : "print";
    this.labField.setLab(this.currentLabForType(type));
    if (this.sourceForType(type) === "derived") {
      this.labField.derived = true;
      this.labField.update();
    }
  }

  updateCompare(lab) {
    if (!this.compareEl) return;
    if (!lab) {
      this.compareEl.textContent = "填写实测 Lab 后会显示与预测的差异";
      return;
    }
    if (this.prediction) {
      const difference = deltaE2000(lab, this.prediction.lab);
      this.compareEl.textContent =
        "本次实测与模型预测相差 ΔE00 " +
        difference.toFixed(2) +
        "（" +
        describeDeltaE(difference) +
        "）；保存后会优先用于模型训练。";
    } else {
      this.compareEl.textContent = "这次实测会成为模型的第一条训练数据。";
    }
  }

  async save() {
    if (this.saving) return;
    const lab = this.labField.getStrictLab();
    if (lab === undefined) {
      new Notice("Lab 需要同时填写 L、a、b 三项，且数值在合理范围内");
      return;
    }
    if (lab === null) {
      new Notice("请填写这次实测的 Lab");
      this.labField.lEl.focus();
      return;
    }
    if (this.labField.getSource() === "derived") {
      new Notice("当前填的是屏幕反算值，请改成实测 Lab，不要用反算值校准模型");
      return;
    }
    const measureType = (this.typeEl.value || this.measureType) === "proof" ? "proof" : "print";
    const screenRuling = this.lineControl.getValue();
    const rulingUnit = this.lineControl.getUnit();
    const labCondition = this.conditionEl.value || this.plugin.settings.defaultLabCondition || "D65/10";
    const hasExistingPrint = !!(
      this.formula.printLab ||
      (this.formula.labBasis !== "proof" && this.formula.lab)
    );
    const batch = parseFloat(this.batchEl.value);
    const batchKg = Number.isFinite(batch) && batch > 0 ? batch : null;
    const notes = this.notesEl.value.trim();
    const now = new Date().toISOString();
    const signature = componentsSignature(this.formula.components || []);
    const prediction = this.prediction;

    this.saving = true;
    this.saveButton.disabled = true;
    const originalLabel = this.saveButton.textContent;
    this.saveButton.textContent = "保存中…";

    try {
      await this.app.fileManager.processFrontMatter(this.formula.file, (frontmatter) => {
        if (measureType === "print") {
          frontmatter.printLabL = Number(lab.l.toFixed(2));
          frontmatter.printLabA = Number(lab.a.toFixed(2));
          frontmatter.printLabB = Number(lab.b.toFixed(2));
          frontmatter.printSource = "measured";
          if (screenRuling) {
            frontmatter.screenRuling = /^\d+(\.\d+)?$/.test(screenRuling)
              ? Number(screenRuling)
              : screenRuling;
            frontmatter.rulingUnit = rulingUnit;
          } else {
            delete frontmatter.screenRuling;
          }
          frontmatter.labCondition = labCondition;
          frontmatter.labL = Number(lab.l.toFixed(2));
          frontmatter.labA = Number(lab.a.toFixed(2));
          frontmatter.labB = Number(lab.b.toFixed(2));
          frontmatter.labBasis = "print";
          frontmatter.labSignature = signature;
          frontmatter.labSource = "measured";
          delete frontmatter.labStale;
        } else {
          frontmatter.proofLabL = Number(lab.l.toFixed(2));
          frontmatter.proofLabA = Number(lab.a.toFixed(2));
          frontmatter.proofLabB = Number(lab.b.toFixed(2));
          frontmatter.proofSource = "measured";
          if (!hasExistingPrint) {
            frontmatter.labCondition = labCondition;
            frontmatter.labL = Number(lab.l.toFixed(2));
            frontmatter.labA = Number(lab.a.toFixed(2));
            frontmatter.labB = Number(lab.b.toFixed(2));
            frontmatter.labBasis = "proof";
            frontmatter.labSignature = signature;
            frontmatter.labSource = "measured";
            delete frontmatter.labStale;
          }
        }
        frontmatter.updated = now;
        const records = Array.isArray(frontmatter.calibrations) ? frontmatter.calibrations : [];
        records.push({
          type: measureType,
          screenRuling: measureType === "print" ? screenRuling : "",
          rulingUnit: measureType === "print" ? rulingUnit : "",
          condition: labCondition,
          date: now,
          batchKg: batchKg === null ? "" : batchKg,
          labL: Number(lab.l.toFixed(2)),
          labA: Number(lab.a.toFixed(2)),
          labB: Number(lab.b.toFixed(2)),
          notes,
          predictedL: prediction ? Number(prediction.lab.l.toFixed(2)) : "",
          predictedA: prediction ? Number(prediction.lab.a.toFixed(2)) : "",
          predictedB: prediction ? Number(prediction.lab.b.toFixed(2)) : "",
          predictedDeltaE:
            prediction && prediction.expectedDeltaE !== null
              ? Number(prediction.expectedDeltaE.toFixed(2))
              : "",
        });
        frontmatter.calibrations = records.slice(-100);
      });

      this.plugin.invalidateColorModel();
      this.plugin.refreshLibraries();
      new Notice(
        measureType === "print"
          ? "印刷色已保存，调色模型已用这次数据更新"
          : hasExistingPrint
          ? "展色轮色已保存，可在配方里与印刷色对比；模型仍以印刷色为准"
          : "展色轮色已保存，并成为当前模型的基准色"
      );
      this.close();
    } catch (error) {
      console.error("[ink-formula] calibration failed", error);
      new Notice("校准保存失败：" + (error && error.message ? error.message : String(error)));
      this.saving = false;
      this.saveButton.disabled = false;
      this.saveButton.textContent = originalLabel;
    }
  }
}

function buildMatchReport(
  targetLab,
  scored,
  recommendation,
  advice,
  batchKg,
  targetType,
  excluded,
  factory
) {
  const lines = [];
  const typeLabel = targetType === "proof" ? "展色轮色" : "印刷色";
  const srgb = labToSrgb(targetLab);
  lines.push("### 色差仪调色建议（" + typeLabel + "）");
  lines.push("");
  lines.push("- 目标：" + formatLabMarkdown(targetLab) + "（" + srgb.hex + (srgb.inGamut ? "" : "，超出 sRGB") + "）");
  lines.push("- 批量：" + formatKg(batchKg) + " kg");
  if (factory) lines.push("- 厂区：" + (factory === "__all" ? "全部厂区" : factory));
  if (excluded && excluded.length) lines.push("- 排除材料：" + excluded.join("、"));
  lines.push("");
  lines.push("#### 最接近的历史配方");
  lines.push("| 配方 | 编号 | ΔE00 | ΔL | Δa | Δb |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  (scored || []).slice(0, 5).forEach((entry) => {
    lines.push(
      "| " +
        escapeCell(entry.formula.name) +
        " | " +
        escapeCell(entry.formula.code || "—") +
        " | " +
        entry.deltaE.toFixed(2) +
        " | " +
        entry.dL.toFixed(1) +
        " | " +
        entry.dA.toFixed(1) +
        " | " +
        entry.dB.toFixed(1) +
        " |"
    );
  });

  if (recommendation) {
    lines.push("");
    lines.push("#### 推荐起始配方（历史邻近加权）");
    lines.push("| 材料 | 建议占比 | 投料量（kg） |");
    lines.push("| --- | ---: | ---: |");
    recommendation.items.forEach((item) => {
      lines.push(
        "| " +
          escapeCell(item.name) +
          " | " +
          item.percent.toFixed(1) +
          "% | " +
          formatKg(item.kg) +
          " |"
      );
    });
    lines.push(
      "| **合计** | **100%** | **" + formatKg(recommendation.batchKg) + "** |"
    );
    lines.push("");
    lines.push(
      "预测色样：" +
        formatLabMarkdown(recommendation.predicted) +
        "，预测 ΔE00 ≈ " +
        recommendation.predictedDeltaE.toFixed(2)
    );
  }

  if (advice) {
    lines.push("");
    lines.push("#### 调色方向");
    advice.hints.forEach((hint) => lines.push("- " + hint.text));
    lines.push("");
    lines.push(advice.summary);
  }

  lines.push("");
  lines.push("> 以上是基于历史配方的近似建议，不是精确配色解；请先打小样并复测 ΔE。");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* 色差仪调色匹配弹窗                                                  */
/* ------------------------------------------------------------------ */



class BulkFactoryModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.formulas = plugin.getFormulaList().filter((formula) => formula.factory === "未分类");
    this.saving = false;
  }

  onOpen() {
    this.titleEl.setText("批量设置未分类厂区");
    const content = this.contentEl;
    clearEl(content);
    content.appendChild(
      createEl(
        "p",
        "ink-section-note",
        this.formulas.length
          ? "把还没有厂区的 " +
              this.formulas.length +
              " 个配方统一设为一个厂区。已有厂区的配方不会被修改。"
          : "没有未分类的配方，不需要批量设置。"
      )
    );

    const field = createEl("label", "ink-batch-field");
    field.appendChild(createEl("span", "ink-field-label", "目标厂区"));
    this.selectEl = createEl("select", "ink-select");
    const factories = parseFactoryList(this.plugin.settings.factories);
    if (this.plugin.settings.defaultFactory) factories.push(this.plugin.settings.defaultFactory);
    Array.from(new Set(factories)).forEach((name) => {
      const option = createEl("option", "", name);
      option.value = name;
      this.selectEl.appendChild(option);
    });
    this.selectEl.value = this.plugin.settings.defaultFactory || factories[0] || "";
    field.appendChild(this.selectEl);
    content.appendChild(field);

    const buttons = createEl("div", "ink-modal-footer");
    const cancel = createEl("button", "ink-btn", "取消");
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const apply = createEl("button", "ink-btn ink-btn-primary", "应用");
    apply.type = "button";
    apply.disabled = !this.formulas.length || !factories.length;
    apply.addEventListener("click", () => this.apply());
    buttons.appendChild(cancel);
    buttons.appendChild(apply);
    content.appendChild(buttons);
  }

  async apply() {
    if (this.saving || !this.formulas.length) return;
    const factory = String(this.selectEl.value || "").trim();
    if (!factory || factory === "未分类") return;
    this.saving = true;
    try {
      for (const formula of this.formulas) {
        await this.app.fileManager.processFrontMatter(formula.file, (frontmatter) => {
          frontmatter.factory = factory;
        });
      }
      this.plugin.invalidateColorModel();
      this.plugin.refreshLibraries();
      new Notice("已把 " + this.formulas.length + " 个配方设为「" + factory + "」");
      this.close();
    } catch (error) {
      console.error("[ink-formula] bulk factory failed", error);
      new Notice("批量设置失败：" + (error && error.message ? error.message : String(error)));
      this.saving = false;
    }
  }
}

class ExcludeMaterialModal extends FuzzySuggestModal {
  constructor(app, formulas, excluded, onChoose) {
    super(app);
    this.onChoose = onChoose;
    const map = new Map();
    (formulas || []).forEach((formula) => {
      (formula.components || []).forEach((component) => {
        const name = String(component.name || "").trim();
        if (!name || excluded.has(name)) return;
        const role = normalizeComponentRole(component.role, name);
        const item = map.get(name) || { name, role, count: 0 };
        item.count += 1;
        map.set(name, item);
      });
    });
    const order = { colorant: 0, vehicle: 1, solvent: 2, other: 3 };
    this.items = Array.from(map.values()).sort(
      (a, b) => (order[a.role] - order[b.role]) || a.name.localeCompare(b.name)
    );
  }

  getItems() {
    return this.items;
  }

  getItemText(item) {
    return "[" + componentRoleLabel(item.role) + "] " + item.name + " · " + item.count + " 个配方";
  }

  onChooseItem(item) {
    this.onChoose(item.name);
  }

  onOpen() {
    super.onOpen();
    this.setPlaceholder("搜索要排除的色浆或材料…");
  }
}

class ColorMatchModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.batchKg = Number(plugin.settings.defaultBatchKg) || 20;
    this.scored = [];
    this.recommendation = null;
    this.advice = null;
    this.targetLab = null;
    this.targetType = "print";
    this.factory = "__all";
    this.excluded = new Set();
  }

  onOpen() {
    this.modalEl.classList.add("ink-match-modal");
    this.titleEl.setText("色差仪调色匹配");
    const content = this.contentEl;
    clearEl(content);
    content.classList.add("ink-match-body");

    content.appendChild(
      createEl(
        "p",
        "ink-section-note",
        "输入色差仪测得的 L*、a*、b*，插件会计算它与所有历史配方的 CIEDE2000 色差，并用最接近的配方给出起始配比与微调方向。"
      )
    );

    const section = createEl("section", "ink-match-input");
    section.appendChild(createEl("h3", "ink-section-title", "目标色样"));
    section.appendChild(
      createEl("p", "ink-section-desc", "支持直接粘贴色差仪读数；也可以从最近一次打样继续微调。")
    );
    this.labField = new LabField(section, null, {
      actions: false,
      pastePlaceholder: "L=45.2 a=60.1 b=38.4；也支持 45.2 60.1 38.4 或 LCh",
      onChange: () => {
        if (this.targetLab) {
          this.targetLab = null;
          if (this.copyButton) this.copyButton.disabled = true;
          if (this.resultsEl) clearEl(this.resultsEl);
        }
      },
    });
    content.appendChild(section);

    const controls = createEl("div", "ink-match-controls");
    const typeField = createEl("label", "ink-batch-field");
    typeField.appendChild(createEl("span", "ink-field-label", "目标颜色类型"));
    this.targetTypeEl = createEl("select", "ink-select");
    [
      ["print", "印刷色"],
      ["proof", "展色轮色"],
    ].forEach(([value, label]) => {
      const option = createEl("option", "", label);
      option.value = value;
      this.targetTypeEl.appendChild(option);
    });
    this.targetTypeEl.value = this.targetType;
    typeField.appendChild(this.targetTypeEl);
    controls.appendChild(typeField);

    const factoryField = createEl("label", "ink-batch-field");
    factoryField.appendChild(createEl("span", "ink-field-label", "厂区"));
    this.factoryEl = createEl("select", "ink-select");
    const factories = Array.from(
      new Set(this.plugin.getFormulaList().map((formula) => formula.factory || "未分类"))
    ).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
    const preferred = this.plugin.settings.defaultFactory || "未分类";
    this.factory = factories.indexOf(preferred) !== -1 ? preferred : "__all";
    const allOption = createEl("option", "", "全部厂区");
    allOption.value = "__all";
    this.factoryEl.appendChild(allOption);
    factories.forEach((name) => {
      const option = createEl("option", "", name);
      option.value = name;
      this.factoryEl.appendChild(option);
    });
    Array.from(this.factoryEl.querySelectorAll("option")).forEach((option) => {
      option.selected = option.value === this.factory;
    });
    factoryField.appendChild(this.factoryEl);
    controls.appendChild(factoryField);

    const kgField = createEl("label", "ink-batch-field");
    kgField.appendChild(createEl("span", "ink-field-label", "目标批量（kg）"));
    this.kgEl = createEl("input", "ink-input ink-batch-kg");
    this.kgEl.type = "number";
    this.kgEl.min = "0.001";
    this.kgEl.step = "0.1";
    this.kgEl.value = String(this.batchKg);
    kgField.appendChild(this.kgEl);
    controls.appendChild(kgField);

    this.analyzeButton = createEl("button", "ink-btn ink-btn-primary", "分析并给出建议");
    this.analyzeButton.type = "button";
    this.analyzeButton.addEventListener("click", () => this.analyze());
    controls.appendChild(this.analyzeButton);
    content.appendChild(controls);

    this.kgEl.addEventListener("input", () => {
      const value = parseFloat(this.kgEl.value);
      this.batchKg = Number.isFinite(value) && value > 0 ? value : 0;
    });
    this.kgEl.addEventListener("change", () => {
      if (this.targetLab) this.analyze();
    });
    this.targetTypeEl.addEventListener("change", () => {
      this.targetType = this.targetTypeEl.value === "proof" ? "proof" : "print";
      if (this.targetLab) this.analyze();
    });
    this.factoryEl.addEventListener("change", () => {
      this.factory = this.factoryEl.value || "__all";
      if (this.targetLab) this.analyze();
    });

    const excludeBox = createEl("div", "ink-match-exclude");
    const excludeHead = createEl("div", "ink-match-exclude-head");
    excludeHead.appendChild(createEl("span", "ink-field-label", "排除材料（可选）"));
    this.addExcludeButton = createEl("button", "ink-btn ink-btn-small", "＋ 添加排除");
    this.addExcludeButton.type = "button";
    this.addExcludeButton.addEventListener("click", () => {
      new ExcludeMaterialModal(
        this.app,
        this.plugin.getFormulaList(),
        this.excluded,
        (name) => {
          this.excluded.add(name);
          this.renderExclusions();
          if (this.targetLab) this.analyze();
        }
      ).open();
    });
    excludeHead.appendChild(this.addExcludeButton);
    excludeBox.appendChild(excludeHead);
    this.excludeChipsEl = createEl("div", "ink-exclude-chips");
    excludeBox.appendChild(this.excludeChipsEl);
    content.appendChild(excludeBox);
    this.renderExclusions();

    this.resultsEl = createEl("div", "ink-match-results");
    content.appendChild(this.resultsEl);

    const footer = createEl("div", "ink-modal-footer");
    footer.appendChild(createEl("span", "ink-footer-hint", "建议先打 100–200 g 小样，再按 ΔE 微调"));
    const buttons = createEl("div", "ink-footer-buttons");
    this.copyButton = createEl("button", "ink-btn", "复制建议");
    this.copyButton.type = "button";
    this.copyButton.disabled = true;
    this.copyButton.addEventListener("click", async () => {
      if (!this.targetLab) return;
      const text = buildMatchReport(
        this.targetLab,
        this.scored,
        this.recommendation,
        this.advice,
        this.batchKg,
        this.targetType,
        Array.from(this.excluded),
        this.factory
      );
      const ok = await copyText(text);
      new Notice(ok ? "调色建议已复制" : "复制失败");
    });
    buttons.appendChild(this.copyButton);
    const closeButton = createEl("button", "ink-btn ink-btn-primary", "关闭");
    closeButton.type = "button";
    closeButton.addEventListener("click", () => this.close());
    buttons.appendChild(closeButton);
    footer.appendChild(buttons);
    content.appendChild(footer);

    this.modalEl.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        this.analyze();
      }
    });

    setTimeout(() => {
      if (this.labField && this.labField.lEl) this.labField.lEl.focus();
    }, 40);
  }

  renderExclusions() {
    if (!this.excludeChipsEl) return;
    clearEl(this.excludeChipsEl);
    if (!this.excluded.size) {
      this.excludeChipsEl.appendChild(
        createEl("span", "ink-exclude-empty", "未排除材料；可添加不想使用的色浆或调墨油。")
      );
      return;
    }
    const formulas = this.plugin.getFormulaList();
    Array.from(this.excluded).forEach((name) => {
      let role = "other";
      for (const formula of formulas) {
        const component = (formula.components || []).find((item) => item.name === name);
        if (component) {
          role = normalizeComponentRole(component.role, name);
          break;
        }
      }
      const chip = createEl("span", "ink-exclude-chip");
      chip.appendChild(
        createEl("span", "ink-exclude-chip-label", "[" + componentRoleLabel(role) + "] " + name)
      );
      const remove = createEl("button", "ink-exclude-remove", "×");
      remove.type = "button";
      remove.title = "取消排除";
      remove.addEventListener("click", () => {
        this.excluded.delete(name);
        this.renderExclusions();
        if (this.targetLab) this.analyze();
      });
      chip.appendChild(remove);
      this.excludeChipsEl.appendChild(chip);
    });
  }

  analyze() {
    const lab = this.labField.getLab();
    if (!lab) {
      new Notice("请先填写完整的 L、a、b，或粘贴一组色差仪读数");
      return;
    }
    if (!(this.batchKg > 0)) {
      new Notice("目标批量需要大于 0");
      this.kgEl.focus();
      return;
    }

    this.targetLab = lab;
    const targetType = this.targetTypeEl.value === "proof" ? "proof" : "print";
    this.targetType = targetType;
    this.factory = this.factoryEl.value || "__all";
    const formulas = this.plugin.getFormulaList();
    const candidates = formulas.filter((formula) => {
      if (this.factory !== "__all" && formula.factory !== this.factory) return false;
      if (targetType === "print" ? !formula.printTrusted : !formula.proofTrusted) return false;
      if (
        this.excluded.size &&
        (formula.components || []).some((component) => this.excluded.has(component.name))
      ) {
        return false;
      }
      return true;
    });
    this.copyButton.disabled = false;
    this.scored = [];
    this.recommendation = null;
    this.advice = null;
    clearEl(this.resultsEl);

    if (!candidates.length) {
      this.renderNoData();
      return;
    }

    this.scored = candidates
      .map((formula) => {
        const formulaLab = targetType === "print" ? formula.printLab : formula.proofLab;
        return {
          formula,
          lab: formulaLab,
          deltaE: deltaE2000(lab, formulaLab),
          dL: lab.l - formulaLab.l,
          dA: lab.a - formulaLab.a,
          dB: lab.b - formulaLab.b,
        };
      })
      .sort((a, b) => a.deltaE - b.deltaE);

    this.recommendation = recommendFromHistory(lab, this.scored, this.batchKg);
    const baseEntry = this.scored[0];
    this.advice = buildCorrectionAdvice(
      lab,
      Object.assign({}, baseEntry.formula, { lab: baseEntry.lab }),
      this.scored.slice(0, 3).map((entry) => entry.formula)
    );

    this.renderResults(lab);
  }

  renderNoData() {
    this.copyButton.disabled = true;
    const typeLabel = this.targetType === "proof" ? "展色轮色" : "印刷色";
    const formulas = this.plugin.getFormulaList().filter((formula) => {
      return this.factory === "__all" || formula.factory === this.factory;
    });
    const totalForType = formulas.filter((formula) =>
      this.targetType === "proof" ? formula.proofTrusted : formula.printTrusted
    ).length;
    const excludedForType = formulas.filter((formula) => {
      const trusted = this.targetType === "proof" ? formula.proofTrusted : formula.printTrusted;
      return (
        trusted &&
        this.excluded.size &&
        (formula.components || []).some((component) => this.excluded.has(component.name))
      );
    }).length;
    const wrap = createEl("div", "ink-match-empty");
    wrap.appendChild(
      createEl("div", "ink-empty-title", "没有可用的" + typeLabel + "配方")
    );
    wrap.appendChild(
      createEl(
        "div",
        "ink-empty-text",
        totalForType === 0
          ? "历史配方里还没有可用的" +
              typeLabel +
              "实测数据。请打开配方，在「颜色测量」里填入" +
              typeLabel +
              " Lab 并保存。"
          : excludedForType > 0
          ? "有 " +
            excludedForType +
            " 个含" +
            typeLabel +
            "的配方，但都被你设置的排除材料过滤掉了。可以减少排除项再试。"
          : "先给历史配方补上" + typeLabel + "实测数据，再回来匹配。"
      )
    );
    const openLibrary = createEl("button", "ink-btn ink-btn-primary", "去配方库补数据");
    openLibrary.type = "button";
    openLibrary.addEventListener("click", () => {
      this.close();
      this.plugin.activateLibrary();
    });
    wrap.appendChild(openLibrary);
    this.resultsEl.appendChild(wrap);
  }

  renderResults(lab) {
    const targetSrgb = labToSrgb(lab);
    const target = createEl("div", "ink-match-target");
    const swatch = createEl("span", "ink-match-target-swatch");
    swatch.style.background = targetSrgb.hex;
    target.appendChild(swatch);
    const targetText = createEl("div", "ink-match-target-text");
    const targetTypeLabel = this.targetType === "proof" ? "展色轮色" : "印刷色";
    const factoryLabel = this.factory === "__all" ? "全部厂区" : this.factory;
    targetText.appendChild(
      createEl("div", "ink-match-target-title", "目标色样 · " + targetTypeLabel + " · " + factoryLabel)
    );
    targetText.appendChild(createEl("div", "ink-match-target-lab", formatLab(lab)));
    targetText.appendChild(
      createEl(
        "div",
        "ink-match-target-hex",
        targetSrgb.hex + (targetSrgb.inGamut ? " · 屏幕近似色" : " · 超出 sRGB，仅作参考")
      )
    );
    target.appendChild(targetText);
    this.resultsEl.appendChild(target);

    const best = this.scored[0];
    const nearestSection = createEl("section", "ink-match-section");
    nearestSection.appendChild(createEl("h3", "ink-section-title", "最接近的历史配方"));
    nearestSection.appendChild(
      createEl(
        "p",
        "ink-section-desc",
        "按 CIEDE2000 排序，比较的是目标" +
          (this.targetType === "proof" ? "展色轮色" : "印刷色") +
          "与同一类型的配方 Lab；ΔL/Δa/Δb 是「目标 − 配方」。"
      )
    );
    const list = createEl("div", "ink-match-list");
    this.scored.slice(0, 5).forEach((entry) => {
      list.appendChild(this.buildMatchItem(entry));
    });
    nearestSection.appendChild(list);
    if (best.deltaE > 5) {
      nearestSection.appendChild(
        createEl(
          "p",
          "ink-advice-warning",
          "最接近的配方 ΔE00 仍然较大，说明历史库覆盖不足；建议先按下面的方向试调，并补充新的打样数据。"
        )
      );
    }
    if (this.scored.length < 3) {
      nearestSection.appendChild(
        createEl(
          "p",
          "ink-advice-warning",
          "目前只有 " + this.scored.length + " 个带 Lab 的历史配方；样本越多，加权建议越可靠。"
        )
      );
    }
    this.resultsEl.appendChild(nearestSection);

    if (this.recommendation) {
      const recSection = createEl("section", "ink-match-section");
      recSection.appendChild(createEl("h3", "ink-section-title", "推荐起始配方（历史邻近加权）"));
      recSection.appendChild(
        createEl(
          "p",
          "ink-section-desc",
          "以最接近的 " +
            this.recommendation.chosen.length +
            " 个配方按 ΔE 加权合并，作为打样起点；这不是精确解，需按实测复调。"
        )
      );

      const table = createEl("div", "ink-match-table");
      const head = createEl("div", "ink-match-row ink-match-row-head");
      ["材料", "建议占比", "投料量", "参考配方数"].forEach((label, index) => {
        head.appendChild(createEl("span", index === 3 ? "ink-col-right" : "", label));
      });
      table.appendChild(head);
      this.recommendation.items.forEach((item) => {
        const row = createEl("div", "ink-match-row");
        row.appendChild(createEl("span", "ink-match-material", item.name));
        row.appendChild(createEl("span", "", item.percent.toFixed(1) + "%"));
        row.appendChild(createEl("span", "", formatKg(item.kg) + " kg"));
        row.appendChild(createEl("span", "ink-col-right", String(item.sourceCount)));
        table.appendChild(row);
      });
      const totalRow = createEl("div", "ink-match-row ink-match-total-row");
      totalRow.appendChild(createEl("span", "", "合计"));
      totalRow.appendChild(createEl("span", "", "100%"));
      totalRow.appendChild(createEl("span", "", formatKg(this.recommendation.batchKg) + " kg"));
      totalRow.appendChild(createEl("span", ""));
      table.appendChild(totalRow);
      recSection.appendChild(table);

      const predict = createEl("div", "ink-match-predict");
      predict.appendChild(
        createEl(
          "span",
          "",
          "预测色样 " +
            formatLab(this.recommendation.predicted) +
            " · ΔE00 ≈ " +
            this.recommendation.predictedDeltaE.toFixed(2)
        )
      );
      recSection.appendChild(predict);
      if (this.recommendation.predictedDeltaE > 3) {
        recSection.appendChild(
          createEl(
            "p",
            "ink-advice-warning",
            "按历史配方外推的预测偏差较大；建议先按最接近的单品配方打样，再参考上面的色浆配比微调。"
          )
        );
      }
      this.resultsEl.appendChild(recSection);
    }

    if (this.advice) {
      const adviceSection = createEl("section", "ink-match-section");
      adviceSection.appendChild(createEl("h3", "ink-section-title", "调色方向"));
      const deltas = createEl("div", "ink-advice-deltas");
      deltas.appendChild(createEl("span", "", "ΔL " + this.advice.dL.toFixed(1)));
      deltas.appendChild(createEl("span", "", "Δa " + this.advice.dA.toFixed(1)));
      deltas.appendChild(createEl("span", "", "Δb " + this.advice.dB.toFixed(1)));
      deltas.appendChild(
        createEl("span", "ink-advice-de", "最近 ΔE00 " + best.deltaE.toFixed(2))
      );
      adviceSection.appendChild(deltas);

      if (this.advice.hints.length) {
        const listEl = createEl("ul", "ink-advice-list");
        this.advice.hints.forEach((hint) => listEl.appendChild(createEl("li", "", hint.text)));
        adviceSection.appendChild(listEl);
      }
      adviceSection.appendChild(createEl("p", "ink-advice-summary", this.advice.summary));
      this.resultsEl.appendChild(adviceSection);
    }
  }

  buildMatchItem(entry) {
    const formula = entry.formula;
    const entryLab = entry.lab || formula.lab;
    const entryHex = entryLab ? labToSrgb(entryLab).hex : formula.color || "#9AA3AD";
    const item = createEl("div", "ink-match-item");
    const swatch = createEl("span", "ink-match-item-swatch");
    swatch.style.background = entryHex;
    item.appendChild(swatch);

    const info = createEl("div", "ink-match-item-info");
    info.appendChild(createEl("div", "ink-match-item-name", formula.name));
    info.appendChild(
      createEl(
        "div",
        "ink-match-item-meta",
        [
          formula.code,
          formula.screenRuling
            ? formula.screenRuling + " " + (formula.rulingUnit === "l/cm" ? "l/cm" : "lpi")
            : "",
          entryLab ? formatLab(entryLab) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      )
    );
    item.appendChild(info);

    const delta = createEl("div", "ink-match-item-delta");
    delta.appendChild(createEl("strong", "", "ΔE00 " + entry.deltaE.toFixed(2)));
    delta.appendChild(createEl("span", "ink-match-de-label", describeDeltaE(entry.deltaE)));
    item.appendChild(delta);

    const deltas = createEl("div", "ink-match-item-deltas");
    deltas.appendChild(createEl("span", "", "ΔL " + entry.dL.toFixed(1)));
    deltas.appendChild(createEl("span", "", "Δa " + entry.dA.toFixed(1)));
    deltas.appendChild(createEl("span", "", "Δb " + entry.dB.toFixed(1)));
    item.appendChild(deltas);

    const actions = createEl("div", "ink-match-item-actions");
    const openButton = createEl("button", "ink-mini-btn", "打开笔记");
    openButton.type = "button";
    openButton.addEventListener("click", () => {
      this.close();
      this.app.workspace.getLeaf(true).openFile(formula.file);
    });
    actions.appendChild(openButton);
    if (formula.components && formula.components.length) {
      const batchButton = createEl("button", "ink-mini-btn", "按此开料");
      batchButton.type = "button";
      batchButton.addEventListener("click", () => {
        this.close();
        window.setTimeout(() => new BatchModal(this.app, this.plugin, formula).open(), 60);
      });
      actions.appendChild(batchButton);
    }
    item.appendChild(actions);
    return item;
  }
}

/* 暴露少量纯函数，便于脱离 Obsidian 做单元测试（不影响插件运行） */
InkFormulaPlugin.__internals = {
  buildNoteContent,
  normalizeHex,
  resolveColor,
  nearestColorName,
  contrastColor,
  sanitizeFileName,
  formatPercent,
  uniqueMarkdownPath,
  DEFAULT_SETTINGS,
  labToSrgb,
  srgbToLab,
  deltaE76,
  deltaE2000,
  parseLabText,
  formatLab,
  isLabValid,
  lchToLab,
  labToLch,
  describeDeltaE,
  formatKg,
  computeBatch,
  buildBatchMarkdown,
  buildCorrectionAdvice,
  recommendFromHistory,
  buildColorModel,
  predictFormulaColor,
  componentsSignature,
  buildMatchReport,
  copyText,
  LabField,
  createLineControl,
  BatchModal,
  CalibrationModal,
  ColorMatchModal,
  FormulaModal,
  FormulaLibraryView,
  InkFormulaSettingTab,
};

module.exports = InkFormulaPlugin;
