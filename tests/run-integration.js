"use strict";
const path = require("path");
const Module = require("module");

const stub = require(path.join(__dirname, "obsidian-dom-stub.js"));
const { document, notices, TFile, TFolder, normalizePath } = stub;

global.document = document;
global.window = { setTimeout, clearTimeout, setInterval, clearInterval };
global.URL.createObjectURL = () => "blob:mock";
global.URL.revokeObjectURL = () => {};
if (typeof global.File === "undefined") global.File = class File {};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return stub;
  return originalLoad.call(this, request, parent, isMain);
};

const InkFormulaPlugin = require("../main.js");
const t = InkFormulaPlugin.__internals;
let failures = 0;
function ok(condition, label, detail) {
  if (condition) console.log("ok   " + label);
  else {
    failures += 1;
    console.error("FAIL " + label + (detail ? "\n  " + detail : ""));
  }
}
function eq(actual, expected, label) {
  ok(actual === expected, label, "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

/* ----------------------------- fake vault ----------------------------- */
const files = new Map();
const contents = new Map();
const folders = new Set();
const cache = new Map();

function addFile(file) { files.set(file.path, file); return file; }

const vault = {
  getMarkdownFiles() { return [...files.values()].filter((f) => f instanceof TFile && f.extension === "md"); },
  getFiles() { return [...files.values()].filter((f) => f instanceof TFile); },
  getAbstractFileByPath(pathname) {
    pathname = normalizePath(pathname);
    if (files.has(pathname)) return files.get(pathname);
    if (folders.has(pathname)) return new TFolder(pathname);
    return null;
  },
  async createFolder(pathname) { folders.add(normalizePath(pathname)); },
  async create(pathname, content) {
    pathname = normalizePath(pathname);
    const file = addFile(new TFile(pathname));
    contents.set(pathname, content);
    file.stat.mtime = Date.now();
    return file;
  },
  async createBinary(pathname, buffer) {
    pathname = normalizePath(pathname);
    const file = addFile(new TFile(pathname));
    contents.set(pathname, buffer);
    return file;
  },
  async modify(file, content) {
    contents.set(file.path, content);
    file.stat.mtime = Date.now();
  },
  async read(file) { return contents.get(file.path) || ""; },
  adapter: { getResourcePath: (pathname) => "app://" + pathname },
};

const app = {
  vault,
  metadataCache: {
    getFileCache(file) { return cache.get(file.path) || null; },
    on() { return {}; },
  },
  workspace: {
    getLeavesOfType() { return []; },
    getLeaf() { return { openFile: async () => {} }; },
    getActiveFile() { return null; },
    revealLeaf() {},
  },
  fileManager: {
    async processFrontMatter(file, callback) {
      let entry = cache.get(file.path);
      if (!entry) {
        entry = { frontmatter: {} };
        cache.set(file.path, entry);
      }
      callback(entry.frontmatter);
    },
  },
};

const plugin = new InkFormulaPlugin(app, { id: "ink-formula-manager" });
plugin.settings = Object.assign({}, t.DEFAULT_SETTINGS, {
  openAfterCreate: false,
  defaultFactory: "未分类",
});

/* --------------------------- create formula --------------------------- */
(async () => {
  const modal = new t.FormulaModal(app, plugin, null);
  modal.open();
  eq(modal.titleEl.textContent, "新建调墨配方", "modal title new");
  ok(modal.compListEl.querySelectorAll(".ink-comp-row").length === 3, "three initial component rows");

  modal.nameEl.value = "亮光大红";
  modal.codeEl.value = "INK-001";
  modal.colorTextEl.value = "大红";
  modal.baseEl.value = "醇溶性聚酰胺树脂";
  modal.usageEl.value = "塑料薄膜表印";
  modal.viscosityEl.value = "18 s（涂4杯）";
  modal.finenessEl.value = "15 μm";
  modal.dryingEl.value = "25 s";
  modal.notesEl.value = "冬季溶剂多加 2 份。";

  const rows = [...modal.compListEl.querySelectorAll(".ink-comp-row")];
  rows[0].querySelector(".ink-comp-name").value = "大红粉";
  rows[0].querySelector(".ink-ratio").value = "12";
  rows[1].querySelector(".ink-comp-name").value = "钛白粉";
  rows[1].querySelector(".ink-ratio").value = "2";
  modal.addComponentRow("树脂液", "60");
  modal.addComponentRow("溶剂", "26");
  modal.recalcComponents();

  const fakeImage = {
    name: "色样照片.png",
    type: "image/png",
    size: 128,
    arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
  };
  modal.addImageFiles([fakeImage]);
  eq(modal.images.length, 1, "image added to modal");

  await modal.save();

  ok(!modal.isOpen, "modal closed after save");
  const notePath = "调墨配方/INK-001 亮光大红.md";
  ok(files.has(notePath), "note created at expected path", [...files.keys()].join(", "));
  const note = contents.get(notePath) || "";
  ok(note.indexOf('name: "亮光大红"') !== -1, "frontmatter name");
  ok(note.indexOf('color: "#C8102E"') !== -1, "frontmatter color resolved from 大红");
  ok(note.indexOf('  - name: "树脂液"') !== -1, "frontmatter component");
  ok(note.indexOf("| 大红粉 | 12 | 12.0% |") !== -1, "component percent table");
  ok(note.indexOf("![[调墨配方/附件/") !== -1, "image embed in note");
  ok(note.indexOf("|400]]") !== -1, "image embed width");
  ok(note.indexOf('notes: "冬季溶剂多加 2 份。"') !== -1, "notes stored in frontmatter");
  const imagePath = [...contents.keys()].find((p) => p.startsWith("调墨配方/附件/") && p.endsWith(".png"));
  ok(!!imagePath, "binary attachment created", [...contents.keys()].join(", "));
  ok(note.indexOf(imagePath) !== -1, "note references attachment path");
  ok(notices.indexOf("配方已创建") !== -1, "success notice");

  /* --------------------------- library view --------------------------- */
  const file = files.get(notePath);
  cache.set(notePath, {
    frontmatter: {
      type: "ink-formula",
      name: "亮光大红",
      code: "INK-001",
      color: "#C8102E",
      colorName: "大红",
      base: "醇溶性聚酰胺树脂",
      usage: "塑料薄膜表印",
      unit: "份",
      notes: "冬季溶剂多加 2 份。",
      viscosity: "18 s",
      fineness: "15 μm",
      drying: "25 s",
      tags: ["调墨配方"],
      components: [
        { name: "大红粉", ratio: 12 },
        { name: "钛白粉", ratio: 2 },
        { name: "树脂液", ratio: 60 },
        { name: "溶剂", ratio: 26 },
      ],
      images: [imagePath],
      updated: new Date().toISOString(),
    },
  });

  const view = new t.FormulaLibraryView({ app }, plugin);
  await view.onOpen();
  eq(view.gridEl.querySelectorAll(".ink-card").length, 1, "library renders one card");
  ok(view.contentEl.textContent.indexOf("亮光大红") !== -1, "card shows name");
  ok(view.contentEl.textContent.indexOf("大红粉") !== -1, "card shows component chip");
  eq(view.filtersEl.querySelectorAll(".ink-filter").length, 2, "filter chips: all + one color");
  eq(view.contentEl.querySelectorAll(".ink-thumb").length, 1, "card thumbnail rendered");

  view.searchEl.value = "不存在";
  view.searchEl.dispatchEvent(new document.defaultView.Event("input"));
  eq(view.gridEl.querySelectorAll(".ink-card").length, 0, "search filters out card");
  ok(view.gridEl.textContent.indexOf("没有匹配") !== -1, "no-match state");

  view.searchEl.value = "钛白";
  view.searchEl.dispatchEvent(new document.defaultView.Event("input"));
  eq(view.gridEl.querySelectorAll(".ink-card").length, 1, "search by component name");

  view.searchEl.value = "";
  view.searchEl.dispatchEvent(new document.defaultView.Event("input"));
  eq(view.gridEl.querySelectorAll(".ink-card").length, 1, "search cleared");

  /* ----------------------------- edit flow ---------------------------- */
  const edit = new t.FormulaModal(app, plugin, file);
  edit.open();
  eq(edit.titleEl.textContent, "编辑调墨配方", "modal title edit");
  eq(edit.nameEl.value, "亮光大红", "edit prefills name");
  eq(edit.compListEl.querySelectorAll(".ink-comp-row").length, 4, "edit prefills component rows");
  eq(edit.images.length, 1, "edit prefills images");
  eq(edit.notesEl.value, "冬季溶剂多加 2 份。", "edit prefills notes");
  edit.nameEl.value = "亮光大红（改进）";
  await edit.save();
  const updated = contents.get(notePath) || "";
  ok(updated.indexOf('name: "亮光大红（改进）"') !== -1, "edit updates frontmatter");
  ok(updated.indexOf("冬季溶剂多加 2 份。") !== -1, "edit preserves notes");

  // 手动改正文备注后，编辑弹窗应以正文为准
  const bodyOnly = updated.replace(
    "## 备注\n\n冬季溶剂多加 2 份。",
    "## 备注\n\n正文修改后的备注。"
  );
  ok(bodyOnly !== updated, "test setup: body notes changed");
  contents.set(notePath, bodyOnly);
  const editBody = new t.FormulaModal(app, plugin, file);
  editBody.open();
  await new Promise((resolve) => setTimeout(resolve, 20));
  eq(editBody.notesEl.value, "正文修改后的备注。", "body notes win over frontmatter");
  await editBody.save();
  const updatedBody = contents.get(notePath) || "";
  ok(updatedBody.indexOf('notes: "正文修改后的备注。"') !== -1, "body notes written back to frontmatter");
  ok(files.has(notePath), "edit keeps original path");
  eq([...files.keys()].filter((p) => p.endsWith(".md")).length, 1, "edit does not create a second note");

  /* ---------------------- 色差仪 Lab 新建配方 ------------------------ */
  const labModal = new t.FormulaModal(app, plugin, null);
  labModal.open();
  labModal.nameEl.value = "色差仪配方";
  labModal.codeEl.value = "INK-002";
  labModal.factoryEl.value = "天津世凯威";
  labModal.baseEl.value = "水性树脂";
  labModal.usageEl.value = "标签印刷";
  const labRows = [...labModal.compListEl.querySelectorAll(".ink-comp-row")];
  labRows[0].querySelector(".ink-comp-name").value = "大红粉";
  labRows[0].querySelector(".ink-ratio").value = "100";
  labModal.printLabField.setLab({ l: 53.24, a: 80.09, b: 67.2 });
  labModal.proofLabField.setLab({ l: 55.1, a: 76.2, b: 62.8 });
  labModal.lineControl.setValue("150", "lpi");
  await labModal.save();

  const labPath = "调墨配方/INK-002 色差仪配方.md";
  ok(files.has(labPath), "lab formula created");
  const labNote = contents.get(labPath) || "";
  ok(labNote.indexOf("labL: 53.24") !== -1 && labNote.indexOf("labA: 80.09") !== -1, "lab frontmatter saved");
  ok(labNote.indexOf('color: "#FF0000"') !== -1, "lab derives sRGB color");
  ok(labNote.indexOf("L 53.24 / a 80.09 / b 67.20") !== -1, "lab written into note");
  ok(labNote.indexOf("printLabL: 53.24") !== -1, "print lab frontmatter saved");
  ok(labNote.indexOf("proofLabL: 55.1") !== -1, "proof lab frontmatter saved");
  ok(labNote.indexOf("screenRuling: 150") !== -1, "screen ruling saved");
  ok(labNote.indexOf("rulingUnit: \"lpi\"") !== -1, "line unit saved");
  ok(labNote.indexOf("labCondition: \"D65/10\"") !== -1, "measurement condition saved");
  ok(labNote.indexOf('factory: "天津世凯威"') !== -1, "factory saved");
  ok(labNote.indexOf('role: "colorant"') !== -1, "component role saved");
  ok(labNote.indexOf("labBasis: \"print\"") !== -1, "print is authoritative basis");
  ok(labNote.indexOf("展色 → 印刷") !== -1, "note contains proof/print comparison");

  const labFile = files.get(labPath);
  cache.set(labPath, {
    frontmatter: {
      type: "ink-formula",
      name: "色差仪配方",
      code: "INK-002",
      color: "#FF0000",
      colorName: "大红",
      labL: 53.24,
      labA: 80.09,
      labB: 67.2,
      unit: "份",
      components: [{ name: "大红粉", ratio: 100 }],
      images: [],
    },
  });

  /* ---------------------------- 开料计算 ----------------------------- */
  const batchFormula = plugin.readFormula(labFile);
  const batchModal = new t.BatchModal(app, plugin, batchFormula);
  batchModal.open();
  eq(batchModal.kgEl.value, "20", "batch modal default kg from settings");
  batchModal.kgEl.value = "10";
  batchModal.kgEl.dispatchEvent(new document.defaultView.Event("input"));
  batchModal.wastageEl.value = "0";
  batchModal.wastageEl.dispatchEvent(new document.defaultView.Event("input"));
  ok(batchModal.totalEl.textContent.indexOf("10 kg") !== -1, "batch modal recalculates total");
  ok(batchModal.tableEl.textContent.indexOf("大红粉") !== -1, "batch modal lists material");
  ok(batchModal.tableEl.textContent.indexOf("10 kg") !== -1, "batch modal lists component kg");

  /* ---------------------------- 调色匹配 ----------------------------- */
  // 给第一份配方也补一个 Lab，形成两个历史样本
  cache.get(notePath).frontmatter.labL = 50;
  cache.get(notePath).frontmatter.labA = 60;
  cache.get(notePath).frontmatter.labB = 40;

  const matchModal = new t.ColorMatchModal(app, plugin);
  matchModal.open();
  matchModal.labField.setLab({ l: 52, a: 68, b: 48 });
  matchModal.kgEl.value = "10";
  matchModal.batchKg = 10;
  matchModal.analyze();
  eq(matchModal.scored.length, 2, "color match scores both lab formulas");
  eq(matchModal.resultsEl.querySelectorAll(".ink-match-item").length, 2, "color match renders nearest list");
  ok(matchModal.resultsEl.textContent.indexOf("最接近的历史配方") !== -1, "color match section title");
  ok(matchModal.resultsEl.textContent.indexOf("推荐起始配方") !== -1, "color match recommendation");
  ok(matchModal.resultsEl.textContent.indexOf("调色方向") !== -1, "color match advice");
  ok(matchModal.copyButton.disabled === false, "color match copy enabled");

  /* ------------------- 目标类型 / 排除材料 ---------------------------- */
  const firstFrontmatter = cache.get(notePath).frontmatter;
  firstFrontmatter.proofLabL = 52;
  firstFrontmatter.proofLabA = 58;
  firstFrontmatter.proofLabB = 42;
  firstFrontmatter.proofSource = "measured";

  const labFrontmatter = cache.get(labPath).frontmatter;
  labFrontmatter.proofLabL = 54;
  labFrontmatter.proofLabA = 76;
  labFrontmatter.proofLabB = 63;
  labFrontmatter.proofSource = "measured";

  const proofMatch = new t.ColorMatchModal(app, plugin);
  proofMatch.open();
  proofMatch.targetType = "proof";
  proofMatch.targetTypeEl.value = "proof";
  proofMatch.labField.setLab({ l: 52, a: 66, b: 46 });
  proofMatch.analyze();
  eq(proofMatch.scored.length, 2, "proof target matches proof labs");
  ok(
    proofMatch.resultsEl.textContent.indexOf("目标色样 · 展色轮色") !== -1,
    "proof target label shown"
  );
  ok(
    proofMatch.scored.every((entry) => entry.lab && Number.isFinite(entry.lab.l)),
    "proof scoring uses proof lab"
  );

  proofMatch.excluded.add("钛白粉");
  proofMatch.renderExclusions();
  ok(
    proofMatch.excludeChipsEl.textContent.indexOf("钛白粉") !== -1,
    "excluded material chip shown"
  );
  proofMatch.analyze();
  eq(proofMatch.scored.length, 1, "excluded material removes matching formula");
  ok(
    proofMatch.resultsEl.textContent.indexOf("钛白粉") === -1,
    "recommendation does not contain excluded colorant"
  );
  proofMatch.close();

  /* ------------------------- 厂区隔离 -------------------------------- */
  firstFrontmatter.factory = "青岛合兴";
  labFrontmatter.factory = "天津世凯威";
  plugin.invalidateColorModel();
  eq(plugin.getColorModel("青岛合兴").count, 1, "model scoped to Qingdao factory");
  eq(plugin.getColorModel("天津世凯威").count, 1, "model scoped to Tianjin factory");
  eq(plugin.getColorModel().count, 2, "all-factory model includes both");

  const factoryMatch = new t.ColorMatchModal(app, plugin);
  factoryMatch.open();
  Array.from(factoryMatch.factoryEl.querySelectorAll("option")).forEach((option) => {
    option.selected = option.value === "天津世凯威";
  });
  factoryMatch.labField.setLab({ l: 55, a: 70, b: 58 });
  factoryMatch.analyze();
  eq(factoryMatch.scored.length, 1, "factory filter keeps only selected factory");
  eq(factoryMatch.scored[0].formula.factory, "天津世凯威", "match result belongs to selected factory");
  factoryMatch.close();

  firstFrontmatter.factory = "未分类";
  labFrontmatter.factory = "未分类";
  plugin.invalidateColorModel();

  /* ---------------------------- 颜色预测 ------------------------------ */
  const predictModal = new t.FormulaModal(app, plugin, null);
  predictModal.open();
  const predictRows = [...predictModal.compListEl.querySelectorAll(".ink-comp-row")];
  predictRows[0].querySelector(".ink-comp-name").value = "大红粉";
  predictRows[0].querySelector(".ink-ratio").value = "100";
  predictModal.predictColor();
  ok(predictModal.predictResultEl.textContent.indexOf("预测色样") !== -1, "formula modal renders prediction");
  ok(predictModal.predictResultEl.textContent.indexOf("实测样本 2") !== -1, "prediction shows sample count");
  predictModal.close();

  const model = t.buildColorModel(plugin.getFormulaList());
  ok(!!model, "color model builds from measured formulas");
  eq(model.count, 2, "color model sample count");
  const predicted = t.predictFormulaColor(model, [{ name: "大红粉", ratio: 100 }]);
  ok(!!predicted, "formula color prediction returns a result");
  ok(Number.isFinite(predicted.lab.l) && Number.isFinite(predicted.lab.a), "prediction lab is finite");
  ok(/^#[0-9A-F]{6}$/.test(predicted.srgb.hex), "prediction renders hex swatch");
  eq(predicted.sampleCount, 2, "prediction reports sample count");
  ok(predicted.confidence === "低", "small sample prediction is low confidence");

  /* ---------------------------- 颜色校准 ------------------------------ */
  const calibration = new t.CalibrationModal(app, plugin, batchFormula);
  calibration.open();
  calibration.labField.setLab({ l: 55, a: 75, b: 60 });
  calibration.batchEl.value = "10";
  calibration.lineControl.setValue("175", "lpi");
  calibration.notesEl.value = "测试校准";
  await calibration.save();
  const calibratedFrontmatter = cache.get(labPath).frontmatter;
  eq(calibratedFrontmatter.labL, 55, "calibration overwrites primary lab L");
  eq(calibratedFrontmatter.labA, 75, "calibration overwrites primary lab a");
  ok(!!calibratedFrontmatter.labSignature, "calibration writes component signature");
  eq(calibratedFrontmatter.calibrations.length, 1, "calibration history appended");
  eq(calibratedFrontmatter.calibrations[0].notes, "测试校准", "calibration note saved");
  eq(calibratedFrontmatter.calibrations[0].type, "print", "calibration type saved");
  eq(calibratedFrontmatter.calibrations[0].screenRuling, "175", "calibration screen ruling saved");
  eq(calibratedFrontmatter.screenRuling, 175, "screen ruling written as number");
  eq(calibratedFrontmatter.rulingUnit, "lpi", "line unit written by calibration");
  eq(calibratedFrontmatter.labCondition, "D65/10", "measurement condition written by calibration");
  eq(calibratedFrontmatter.labStale, undefined, "calibration clears stale flag");

  // 再补一次展色轮校准：不应覆盖印刷主色和网线数
  const afterPrint = plugin.readFormula(labFile);
  const proofCalibration = new t.CalibrationModal(app, plugin, afterPrint);
  proofCalibration.open();
  eq(proofCalibration.measureType, "print", "calibration defaults to print type");
  proofCalibration.typeEl.value = "proof";
  proofCalibration.switchMeasureType();
  proofCalibration.labField.setLab({ l: 54, a: 78, b: 64 });
  proofCalibration.lineControl.setValue("200", "lpi");
  await proofCalibration.save();
  eq(calibratedFrontmatter.proofLabL, 54, "proof calibration saved");
  eq(calibratedFrontmatter.labL, 55, "proof calibration keeps print as primary");
  eq(calibratedFrontmatter.screenRuling, 175, "proof calibration keeps print screen ruling");
  eq(calibratedFrontmatter.calibrations.length, 2, "proof calibration appends history");
  eq(calibratedFrontmatter.calibrations[1].type, "proof", "proof calibration type recorded");

  // 签名与当前组分不一致时，旧 Lab 不参与训练
  calibratedFrontmatter.labSignature = "deadbeef";
  const staleFormula = plugin.readFormula(labFile);
  eq(staleFormula.labStale, true, "signature mismatch marks lab stale");
  eq(staleFormula.labTrusted, false, "stale lab is not trusted");
  const trustedCount = plugin.getFormulaList().filter((item) => item.labTrusted).length;
  eq(trustedCount, 1, "model training excludes stale lab");
  plugin.invalidateColorModel();
  ok(plugin.getColorModel().count === 1, "model rebuild uses trusted samples only");

  // 反算值不能直接当实测值提交
  calibratedFrontmatter.labSignature = "";
  calibratedFrontmatter.labSource = "derived";
  calibratedFrontmatter.printSource = "derived";
  const derivedFormula = plugin.readFormula(labFile);
  eq(derivedFormula.labTrusted, false, "derived lab is not trusted");
  const blockedCalibration = new t.CalibrationModal(app, plugin, derivedFormula);
  blockedCalibration.open();
  await blockedCalibration.save();
  eq(cache.get(labPath).frontmatter.labL, 55, "derived calibration is blocked without edits");

  /* ---------------------------- settings ------------------------------ */
  const settingsTab = new t.InkFormulaSettingTab(app, plugin);
  settingsTab.display();
  ok(settingsTab.containerEl.querySelector("h2") !== null, "settings tab renders heading");

  console.log(failures ? "\n" + failures + " integration test(s) failed" : "\nall integration tests passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error("UNCAUGHT", error);
  process.exit(1);
});
