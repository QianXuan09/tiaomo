"use strict";
/* Minimal Obsidian API stub for offline unit tests. */
class Component {
  constructor() { this._registered = []; }
  registerEvent() {}
  registerDomEvent() {}
  registerInterval() {}
}
class Plugin extends Component {
  constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; }
  async loadData() { return null; }
  async saveData() {}
  addRibbonIcon() {}
  addCommand() {}
  registerView() {}
  addSettingTab() {}
}
class PluginSettingTab extends Component {
  constructor(app, plugin) { super(); this.app = app; this.plugin = plugin; this.containerEl = { empty() {}, appendChild() {} }; }
}
class Setting {
  constructor() {}
  setName() { return this; }
  setDesc() { return this; }
  addText() { return this; }
  addDropdown() { return this; }
  addSlider() { return this; }
  addToggle() { return this; }
  addButton() { return this; }
}
class Modal extends Component {
  constructor(app) {
    super();
    this.app = app;
    this.titleEl = { setText() {} };
    this.contentEl = { empty() {}, classList: { add() {} } };
    this.modalEl = { classList: { add() {} } };
  }
  open() {}
  close() {}
}
class ItemView extends Component {
  constructor(leaf) { super(); this.leaf = leaf; this.contentEl = { empty() {}, classList: { add() {} } }; }
}
class FuzzySuggestModal extends Modal {
  setPlaceholder() {}
}
class TFile {}
class TFolder {}
function normalizePath(path) {
  return String(path || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
}
function stringifyYaml(obj) {
  return Object.keys(obj).map((key) => key + ": " + JSON.stringify(obj[key])).join("\n") + "\n";
}
module.exports = { Component, Plugin, PluginSettingTab, Setting, Modal, ItemView, FuzzySuggestModal, TFile, TFolder, normalizePath, stringifyYaml, Notice: class { constructor() {} } };
