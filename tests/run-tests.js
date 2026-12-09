"use strict";
const path = require("path");
const Module = require("module");
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return require(path.join(__dirname, "obsidian-stub.js"));
  return originalLoad.call(this, request, parent, isMain);
};

const InkFormulaPlugin = require("../main.js");
const t = InkFormulaPlugin.__internals;
let failures = 0;
function eq(actual, expected, label) {
  if (actual !== expected) {
    failures += 1;
    console.error("FAIL " + label + "\n  expected: " + JSON.stringify(expected) + "\n  actual:   " + JSON.stringify(actual));
  } else {
    console.log("ok   " + label);
  }
}
function ok(condition, label) {
  if (condition) {
    console.log("ok   " + label);
  } else {
    failures += 1;
    console.error("FAIL " + label);
  }
}
function includes(haystack, needle, label) {
  if (String(haystack).indexOf(needle) === -1) {
    failures += 1;
    console.error("FAIL " + label + " (missing " + JSON.stringify(needle) + ")");
  } else {
    console.log("ok   " + label);
  }
}

eq(t.normalizeHex("#abc"), "#AABBCC", "normalizeHex expands 3-digit");
eq(t.normalizeHex("c8102e"), "#C8102E", "normalizeHex without hash");
eq(t.normalizeHex("not-a-color"), null, "normalizeHex rejects junk");
eq(t.resolveColor("大红"), "#C8102E", "resolveColor Chinese name");
eq(t.resolveColor("rgb(200, 16, 46)"), "#C8102E", "resolveColor rgb()");
eq(t.resolveColor("酞青蓝"), "#0F4C81", "resolveColor 酞青蓝");
eq(t.nearestColorName("#E60012"), "正红", "nearestColorName red");
eq(t.sanitizeFileName('A/B:C*?<>|#^[]'), "A B C", "sanitizeFileName");
eq(t.formatPercent(12, 100), "12.0%", "formatPercent");

const data = {
  name: "亮光大红",
  code: "INK-001",
  color: "#C8102E",
  colorName: "大红",
  base: "醇溶性聚酰胺树脂",
  usage: "塑料薄膜表印",
  unit: "份",
  viscosity: "18 s（涂4杯）",
  fineness: "15 μm",
  drying: "25 s",
  notes: "冬季溶剂多加 2 份。",
  tags: ["调墨配方", "客户A"],
  extra: { aliases: ["大红样"], cssclasses: ["ink-formula-note"] },
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-02T00:00:00.000Z",
  components: [
    { name: "大红粉", ratio: 12 },
    { name: "钛白粉", ratio: 2 },
    { name: "树脂液", ratio: 60 },
    { name: "溶剂", ratio: 26 },
  ],
  images: ["调墨配方/附件/色样-20260101-120000-0-abcd.png"],
};
const md = t.buildNoteContent(data, { imageWidth: 400 });
includes(md, "type: \"ink-formula\"", "frontmatter type");
includes(md, "color: \"#C8102E\"", "frontmatter color quoted");
includes(md, "  - name: \"大红粉\"", "frontmatter components");
includes(md, "![[调墨配方/附件/色样-20260101-120000-0-abcd.png|400]]", "image embed width");
includes(md, "| 大红粉 | 12 | 12.0% |", "component percentage");
includes(md, "| **合计** | **100** | **100%** |", "component total");
includes(md, "> [!abstract] 色样", "callout");
includes(md, "## 工艺参数", "params section");
includes(md, "## 备注", "notes section");
includes(md, 'notes: "冬季溶剂多加 2 份。"', "notes in frontmatter");
includes(md, '  - "客户A"', "custom tag preserved");
includes(md, 'aliases: ["大红样"]', "unknown frontmatter preserved");
if (md.indexOf("undefined") !== -1) {
  failures += 1;
  console.error("FAIL markdown contains undefined");
} else {
  console.log("ok   no undefined in markdown");
}

// frontmatter block should be closed and contain no empty unquoted # value
const first = md.indexOf("---");
const second = md.indexOf("\n---", first + 3);
if (first !== 0 || second === -1) {
  failures += 1;
  console.error("FAIL frontmatter fences");
} else {
  console.log("ok   frontmatter fences");
}

// 用真正的 YAML 解析器验证 frontmatter（可选依赖，只在测试环境使用）
let yaml = null;
try {
  yaml = require("js-yaml");
} catch (error) {
  console.log("skip YAML parse (js-yaml not installed)");
}
if (yaml) {
  const start = md.indexOf("---\n") + 4;
  const end = md.indexOf("\n---", start);
  const parsed = yaml.load(md.slice(start, end));
  eq(parsed.type, "ink-formula", "yaml: type");
  eq(parsed.color, "#C8102E", "yaml: color with hash");
  eq(parsed.notes, "冬季溶剂多加 2 份。", "yaml: notes");
  eq(parsed.components.length, 4, "yaml: components count");
  eq(parsed.components[0].name, "大红粉", "yaml: component name");
  eq(parsed.components[0].ratio, 12, "yaml: component ratio");
  eq(parsed.images[0], "调墨配方/附件/色样-20260101-120000-0-abcd.png", "yaml: image path");
  eq(parsed.tags.indexOf("客户A") !== -1, true, "yaml: custom tag");
  eq(parsed.aliases[0], "大红样", "yaml: alias");
  eq(parsed.cssclasses[0], "ink-formula-note", "yaml: cssclasses");
}

// 带 Lab 的 Markdown
const labMd = t.buildNoteContent(
  Object.assign({}, data, {
    color: "#000000",
    lab: { l: 53.24, a: 80.09, b: 67.2 },
  }),
  { imageWidth: 400 }
);
includes(labMd, "labL: 53.24", "lab frontmatter L");
includes(labMd, "labA: 80.09", "lab frontmatter a");
includes(labMd, "labB: 67.2", "lab frontmatter b");
includes(labMd, 'color: "#FF0000"', "lab overrides hex color");
includes(labMd, "L 53.24 / a 80.09 / b 67.20", "lab in note table");
if (yaml) {
  const labStart = labMd.indexOf("---\n") + 4;
  const labEnd = labMd.indexOf("\n---", labStart);
  const parsedLab = yaml.load(labMd.slice(labStart, labEnd));
  eq(parsedLab.labL, 53.24, "yaml: labL");
  eq(parsedLab.labA, 80.09, "yaml: labA");
  eq(parsedLab.labB, 67.2, "yaml: labB");
  eq(parsedLab.color, "#FF0000", "yaml: color derived from lab");
}

// 颜色科学
eq(t.deltaE2000({ l: 50, a: 2.6772, b: -79.7751 }, { l: 50, a: 0, b: -82.7485 }).toFixed(4), "2.0425", "deltaE2000 Sharma test vector");
const redLab = t.srgbToLab("#FF0000");
ok(Math.abs(redLab.l - 53.2408) < 0.01, "srgbToLab red L");
ok(Math.abs(redLab.a - 80.0925) < 0.01, "srgbToLab red a");
ok(Math.abs(redLab.b - 67.2032) < 0.01, "srgbToLab red b");
eq(t.labToSrgb(redLab).hex, "#FF0000", "labToSrgb round trip red");
eq(t.labToSrgb({ l: 100, a: 0, b: 0 }).hex, "#FFFFFF", "labToSrgb white");
eq(t.labToSrgb({ l: 0, a: 0, b: 0 }).hex, "#000000", "labToSrgb black");
eq(t.labToSrgb({ l: 50, a: 100, b: 100 }).inGamut, false, "labToSrgb flags out of gamut");
eq(t.parseLabText("L=45.2 a=60.1 b=38.4").a, 60.1, "parseLabText labels");
eq(t.parseLabText("45.2 60.1 38.4").b, 38.4, "parseLabText numbers");
eq(t.parseLabText("L* 45.2 a* 60.1 b* 38.4").l, 45.2, "parseLabText stars");
const lch = t.parseLabText("LCh 45.2 30 40");
ok(Math.abs(lch.a - 22.981) < 0.01, "parseLabText LCh a");
ok(Math.abs(lch.b - 19.284) < 0.01, "parseLabText LCh b");

// 开料
const batch = t.computeBatch(
  [
    { name: "大红粉", ratio: 12 },
    { name: "钛白粉", ratio: 2 },
    { name: "树脂液", ratio: 60 },
    { name: "溶剂", ratio: 26 },
  ],
  20,
  2
);
eq(batch.effectiveKg, 20.4, "computeBatch effective kg");
eq(Number(batch.items[0].kg.toFixed(3)), 2.448, "computeBatch component kg");
eq(Number(batch.items[3].kg.toFixed(3)), 5.304, "computeBatch solvent kg");
const batchMd = t.buildBatchMarkdown(
  { name: "亮光大红", code: "INK-001", lab: { l: 50, a: 60, b: 40 } },
  batch
);
includes(batchMd, "| 大红粉 | 12 | 12.0% | 2.448 |", "batch markdown row");
includes(batchMd, "实际投料：20.4 kg", "batch markdown total");

// 调色方向
const baseFormula = {
  name: "基色配方",
  lab: { l: 50, a: 50, b: 40 },
  components: [{ name: "大红粉", ratio: 10 }, { name: "黄色浆", ratio: 5 }, { name: "黑墨", ratio: 1 }],
};
const advice = t.buildCorrectionAdvice({ l: 55, a: 55, b: 33 }, baseFormula, [baseFormula]);
eq(advice.hints.length, 3, "correction gives three axes");
includes(advice.hints[0].text, "更亮", "correction L direction");
includes(advice.hints[1].text, "大红粉", "correction red colorant hint");
includes(advice.hints[2].text, "更蓝", "correction b direction");

// 历史加权推荐
const scored = [
  {
    formula: { name: "A", lab: { l: 50, a: 60, b: 40 }, components: [{ name: "大红粉", ratio: 100 }] },
    deltaE: 0.5,
  },
  {
    formula: { name: "B", lab: { l: 48, a: 55, b: 45 }, components: [{ name: "大红粉", ratio: 60 }, { name: "黄色浆", ratio: 40 }] },
    deltaE: 2,
  },
  {
    formula: { name: "C", lab: { l: 45, a: 50, b: 50 }, components: [{ name: "黄色浆", ratio: 100 }] },
    deltaE: 8,
  },
];
const rec = t.recommendFromHistory({ l: 50, a: 60, b: 40 }, scored, 10);
ok(rec.items.length >= 2, "recommendation has components");
eq(Number(rec.items.reduce((sum, item) => sum + item.fraction, 0).toFixed(6)), 1, "recommendation fractions sum to 1");
eq(Number(rec.items.reduce((sum, item) => sum + item.kg, 0).toFixed(6)), 10, "recommendation kg sums to batch");
ok(rec.items[0].name === "大红粉", "nearest formula dominates recommendation");
ok(rec.predictedDeltaE < 3, "predicted deltaE is reasonable");

// 配方 → 颜色经验模型
eq(
  t.componentsSignature([{ name: "A", ratio: 1 }, { name: "B", ratio: 2 }]),
  t.componentsSignature([{ name: "B", ratio: 2 }, { name: "A", ratio: 1 }]),
  "component signature ignores order"
);
ok(
  t.componentsSignature([{ name: "A", ratio: 1 }]) !==
    t.componentsSignature([{ name: "A", ratio: 2 }]),
  "component signature changes with ratio"
);
const linearFormulas = [];
for (let index = 0; index <= 5; index += 1) {
  const fraction = index / 5;
  linearFormulas.push({
    name: "线性" + index,
    labTrusted: true,
    lab: { l: 50 + 20 * fraction, a: 60 * fraction, b: 40 * fraction },
    components: [
      { name: "A", ratio: fraction * 100 },
      { name: "B", ratio: (1 - fraction) * 100 },
    ],
  });
}
const model = t.buildColorModel(linearFormulas);
eq(model.count, 6, "color model sample count");
eq(model.mode, "ridge", "color model chooses ridge on linear data");
const modelPrediction = t.predictFormulaColor(model, [
  { name: "A", ratio: 50 },
  { name: "B", ratio: 50 },
]);
ok(Math.abs(modelPrediction.lab.l - 60) < 0.2, "model predicts L");
ok(Math.abs(modelPrediction.lab.a - 30) < 0.2, "model predicts a");
ok(Math.abs(modelPrediction.lab.b - 20) < 0.2, "model predicts b");
eq(modelPrediction.srgb.hex, t.labToSrgb({ l: 60, a: 30, b: 20 }).hex, "model prediction renders swatch");
eq(t.predictFormulaColor(null, []), null, "empty model returns no prediction");

const printLab = { l: 53.24, a: 80.09, b: 67.2 };
const proofLab = { l: 55.1, a: 76.2, b: 62.8 };
const compareMd = t.buildNoteContent(
  Object.assign({}, data, {
    printLab,
    proofLab,
    lab: printLab,
    labBasis: "print",
    printSource: "measured",
    proofSource: "measured",
    screenRuling: "150",
  }),
  { imageWidth: 400 }
);
includes(compareMd, "printLabL: 53.24", "print lab frontmatter");
includes(compareMd, "proofLabL: 55.1", "proof lab frontmatter");
includes(compareMd, "screenRuling: 150", "screen ruling frontmatter");
includes(compareMd, "labBasis: \"print\"", "lab basis frontmatter");
includes(compareMd, "展色 → 印刷", "print/proof comparison in note");
includes(compareMd, "150 lpi", "screen ruling in note");

const derivedMd = t.buildNoteContent(
  Object.assign({}, data, {
    lab: { l: 50, a: 20, b: 10 },
    labSource: "derived",
  }),
  { imageWidth: 400 }
);
includes(derivedMd, 'labSource: "derived"', "derived lab source is recorded");

const ignoredModel = t.buildColorModel(
  linearFormulas.concat([
    {
      name: "反算值配方",
      labTrusted: false,
      labSource: "derived",
      lab: { l: 0, a: 0, b: 0 },
      components: [{ name: "A", ratio: 100 }],
    },
  ])
);
eq(ignoredModel.count, 6, "derived/stale lab is excluded from training");

console.log(failures ? "\n" + failures + " test(s) failed" : "\nall tests passed");
process.exit(failures ? 1 : 0);
