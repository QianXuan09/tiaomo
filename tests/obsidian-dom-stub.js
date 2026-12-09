"use strict";
const { parseHTML } = require(process.env.LINKEDOM_PATH || "/data/user/0/app.dsh.mobile/files/dsh-home/.testdeps/node_modules/linkedom");
const { document } = parseHTML("<html><body></body></html>");

const notices = [];

/* linkedom 没有实现 select.value，这里补一个最小实现 */
const selectProto = Object.getPrototypeOf(document.createElement("select"));
Object.defineProperty(selectProto, "value", {
  configurable: true,
  get() {
    const options = [...this.querySelectorAll("option")];
    const selected = options.find((option) => option.selected);
    return selected ? selected.value : "";
  },
  set(value) {
    const wanted = String(value);
    [...this.querySelectorAll("option")].forEach((option) => {
      option.selected = option.value === wanted;
    });
  },
});

function splitPath(path) {
  const parts = String(path).split("/");
  return { name: parts.pop(), dir: parts.join("/") };
}

class Component {
  constructor() { this._events = []; }
  registerEvent() {}
  registerDomEvent(el, type, handler) { el.addEventListener(type, handler); }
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
  constructor(app, plugin) {
    super();
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement("div");
    this.containerEl.empty = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
    };
  }
}

function chainable(extra) {
  const api = {
    setPlaceholder() { return api; },
    setValue() { return api; },
    onChange() { return api; },
    addOptions() { return api; },
    setLimits() { return api; },
    setDynamicTooltip() { return api; },
    setButtonText() { return api; },
    setWarning() { return api; },
    setCta() { return api; },
    onClick() { return api; },
    then() {},
  };
  return Object.assign(api, extra || {});
}

class Setting {
  constructor() { this.api = chainable(); }
  setName() { return this; }
  setDesc() { return this; }
  addText(cb) { cb && cb(this.api); return this; }
  addDropdown(cb) { cb && cb(this.api); return this; }
  addSlider(cb) { cb && cb(this.api); return this; }
  addToggle(cb) { cb && cb(this.api); return this; }
  addButton(cb) { cb && cb(this.api); return this; }
}

class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = document.createElement("div");
    this.titleEl = document.createElement("div");
    this.titleEl.setText = (text) => { this.titleEl.textContent = text; };
    this.contentEl = document.createElement("div");
    this.modalEl.appendChild(this.titleEl);
    this.modalEl.appendChild(this.contentEl);
    this.isOpen = false;
  }
  onOpen() {}
  onClose() {}
  open() {
    this.isOpen = true;
    if (document.body && this.modalEl.parentNode !== document.body) document.body.appendChild(this.modalEl);
    this.onOpen();
  }
  close() { this.isOpen = false; this.onClose(); }
  setPlaceholder() {}
}

class ItemView extends Component {
  constructor(leaf) {
    super();
    this.leaf = leaf;
    this.app = (leaf && leaf.app) || null;
    this.contentEl = document.createElement("div");
  }
}

class FuzzySuggestModal extends Modal {
  constructor(app) {
    super(app);
    this.inputEl = document.createElement("input");
  }
  setPlaceholder() {}
}

class TFile {
  constructor(path) {
    const info = splitPath(path);
    this.path = path;
    this.name = info.name;
    this.basename = info.name.replace(/\.[^.]+$/, "");
    this.extension = (info.name.split(".").pop() || "").toLowerCase();
    this.stat = { mtime: Date.now() };
  }
}

class TFolder {
  constructor(path) {
    const info = splitPath(path);
    this.path = path;
    this.name = info.name;
  }
}

class Notice {
  constructor(message) { notices.push(String(message)); }
}

function stringifyYaml(obj) {
  return Object.keys(obj)
    .map((key) => key + ": " + JSON.stringify(obj[key]))
    .join("\n") + "\n";
}

function normalizePath(path) {
  return String(path || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
}

module.exports = {
  document,
  notices,
  Component,
  Plugin,
  PluginSettingTab,
  Setting,
  Modal,
  ItemView,
  FuzzySuggestModal,
  TFile,
  TFolder,
  Notice,
  normalizePath,
  stringifyYaml,
};
