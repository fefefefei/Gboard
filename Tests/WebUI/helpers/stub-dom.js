// Focus Card 行为测试的最小 DOM 替身：只实现 focus-card.js 公开路径实际触及的结构，
// 供可控时间（engine.advance）驱动；不模拟渲染、像素或真实帧率。
//
// 语义契约（Tests/WebUI/stub-dom-contract.test.mjs 逐条钉住；#101 合并时两种语义假设曾
// 互相破坏——DECISION-LOG D036——共享替身的语义变更必须同步更新本契约并跑全部套件）：
// 1. innerHTML 解析为结构化替身树：保留标签、class、属性（data-* 映射进 dataset），
//    重复赋值先清空旧子树；文本节点不建模（textContent 恒空）。
// 2. 样式与几何是注入的测试输入：style 属性直存直取，offset*/client*/scroll* 恒 0，
//    除非测试显式赋值；不做布局、不解析 CSS。
// 3. 事件按类型记录监听器，dispatchEvent 按注册顺序同步执行；target/currentTarget 缺省
//    指向派发元素（显式提供的保留——替身不模拟冒泡，文档级监听用它指认冒泡来源）；
//    不模拟捕获/冒泡与 preventDefault/stopPropagation 的路由效果（对象方法原样可调用）。
// 4. isConnected 仅在节点挂在 installBrowserStubs().docRoot（isRoot）之下为真；
//    已知偏差：整棵 docRoot 被丢弃时旧节点 isConnected 仍为真（生产中会变 false），
//    需要真实脱离语义的测试用 freshList 的「reset 旧闭包 → 重挂载」模式隔离。
// 5. 画布与 Web Animation 是空能力边界：getContext() 返回 null（genie 组件退回
//    非定制绘制路径），animate() 返回惰性句柄，getAnimations() 恒空。
// 6. getElementById 只返回替身文档里真实存在的元素（installBrowserStubs 显式登记或
//    解析/创建进 docRoot 的 id），未渲染或拼错的 id 返回 null，不凭空造元素。

class ClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...names) { names.forEach(name => this.set.add(name)); }
  remove(...names) { names.forEach(name => this.set.delete(name)); }
  contains(name) { return this.set.has(name); }
  toggle(name, force) {
    const want = force === undefined ? !this.set.has(name) : Boolean(force);
    if (want) this.set.add(name); else this.set.delete(name);
    return want;
  }
}

const SELECTOR_CLASSES = sel => (sel.match(/\.[\w-]+/g) || []).map(token => token.slice(1));
const SELECTOR_IDS = sel => (sel.match(/#[\w-]+/g) || []).map(token => token.slice(1));
// 复合选择器逐 token 匹配：类、id、属性存在与属性=值（贴近生产 querySelector 用法）。
const SELECTOR_TOKENS = sel => (sel.match(/\.[\w-]+|#[\w-]+|\[[^\]]+\]/g) || []);
const matchesSelectorToken = (el, token) => {
  if (token.startsWith('.')) return el.classList.contains(token.slice(1));
  if (token.startsWith('#')) return el.getAttribute('id') === token.slice(1);
  const attr = token.slice(1, -1);
  const assign = attr.indexOf('=');
  if (assign < 0) return attr in el.attrs;
  const name = attr.slice(0, assign).trim();
  const value = attr.slice(assign + 1).trim().replace(/^["']|["']$/g, '');
  return el.getAttribute(name) === value;
};

const matchesSelector = (el, sel) => {
  const tokens = SELECTOR_TOKENS(sel);
  if (!tokens.length) return el.tagName?.toLowerCase() === sel.toLowerCase();
  return tokens.every(token => matchesSelectorToken(el, token));
};

// innerHTML 解析为结构化替身树：只提取标签、class 与属性（data-* 映射进 dataset），
// 供渲染器 querySelector/firstChild 等结构读取；文本内容与样式布局不在替身范围。
const VOID_TAGS = new Set(['br', 'img', 'input', 'hr', 'meta', 'link', 'source', 'track', 'wbr',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'use', 'stop']);
const TAG_TOKEN = /<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)(\/?)>|([^<]+)/g;
const ATTR_TOKEN = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseHtml(parent, html) {
  const stack = [parent];
  for (const match of html.matchAll(TAG_TOKEN)) {
    const [raw, tag, attrText, selfClose] = match;
    if (tag === undefined) continue;
    if (raw.startsWith('</')) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = new StubElement(tag.toLowerCase());
    for (const attr of (attrText || '').matchAll(ATTR_TOKEN)) {
      el.setAttribute(attr[1], attr[2] ?? attr[3] ?? attr[4] ?? '');
    }
    stack[stack.length - 1].appendChild(el);
    if (!selfClose && !VOID_TAGS.has(el.tagName.toLowerCase())) stack.push(el);
  }
}

export class StubElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.classList = new ClassList(this);
    this.dataset = {};
    this.attrs = {};
    this.style = {
      cssText: '',
      setProperty(name, value) { this[name] = value; },
      removeProperty(name) { delete this[name]; },
      getPropertyValue(name) { return this[name] === undefined ? '' : String(this[name]); }
    };
    this.listeners = {};
    this.clientHeight = 0;
    this.clientWidth = 0;
    this.scrollHeight = 0;
    this.scrollTop = 0;
    this.offsetHeight = 0;
    this.offsetWidth = 0;
    this.offsetTop = 0;
    this.offsetLeft = 0;
    this.inert = false;
  }
  get className() { return [...this.classList.set].join(' '); }
  set className(value) { this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean)); }
  getClientRects() { return this.isConnected ? [{}] : []; }
  get isConnected() {
    let node = this;
    while (node.parent) node = node.parent;
    return Boolean(node.isRoot);
  }
  appendChild(child) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  insertBefore(child, reference) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter(entry => entry !== child);
    child.parent = null;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  replaceWith(node) {
    if (!this.parent) return;
    const parent = this.parent;
    const index = parent.children.indexOf(this);
    parent.removeChild(this);
    parent.children.splice(index, 0, node);
    node.parent = parent;
  }
  replaceChildren(...children) {
    [...this.children].forEach(child => { child.parent = null; });
    this.children = [];
    children.forEach(child => this.appendChild(child));
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean));
    if (name.startsWith('data-')) {
      this.dataset[name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = String(value);
    }
  }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  hasAttribute(name) { return name in this.attrs; }
  removeAttribute(name) {
    delete this.attrs[name];
    if (name.startsWith('data-')) {
      delete this.dataset[name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())];
    }
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    const list = this.listeners[type];
    if (list) this.listeners[type] = list.filter(item => item !== fn);
  }
  dispatchEvent(event) {
    // target/currentTarget 缺省指向派发元素；显式提供的原样保留（替身不模拟冒泡，
    // 文档级监听用它指认冒泡来源）。window/document 注册面同规则。
    if (event.target === undefined) event.target = this;
    if (event.currentTarget === undefined) event.currentTarget = this;
    (this.listeners[event.type] || []).forEach(fn => fn(event));
    return true;
  }
  closest(sel) {
    let node = this;
    while (node) {
      if (matchesSelector(node, sel)) return node;
      node = node.parent;
    }
    return null;
  }
  descendants(sel, out = []) {
    this.children.forEach(child => {
      if (matchesSelector(child, sel)) out.push(child);
      child.descendants(sel, out);
    });
    return out;
  }
  set innerHTML(html) {
    this.children = [];
    this.htmlSource = String(html);
    parseHtml(this, this.htmlSource);
  }
  get innerHTML() { return this.htmlSource || ''; }
  get firstChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  get parentElement() { return this.parent; }
  contains(node) {
    let cursor = node;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parent;
    }
    return false;
  }
  prepend(...nodes) { [...nodes].reverse().forEach(node => this.insertBefore(node, this.children[0] || null)); }
  // 画布与 Web Animation 边界：返回空能力（无 WebGL/genie），组件退回非定制绘制路径。
  getContext() { return null; }
  animate() {
    return { cancel() {}, finish() {}, play() {}, pause() {}, updatePlaybackRate() {}, currentTime: 0, playbackRate: 1, onfinish: null, transitionProperty: '' };
  }
  getAnimations() { return []; }
  setPointerCapture() {}
  releasePointerCapture() {}
  querySelector(sel) { return this.descendants(sel)[0] || null; }
  querySelectorAll(sel) { return this.descendants(sel); }
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  scrollTo() {}
  focus() {}
  cloneNode(deep) {
    const clone = new StubElement(this.tagName.toLowerCase());
    Object.assign(clone.attrs, this.attrs);
    Object.assign(clone.dataset, this.dataset);
    Object.assign(clone.style, this.style);
    clone.classList.set = new Set(this.classList.set);
    clone.clientHeight = this.clientHeight;
    clone.clientWidth = this.clientWidth;
    clone.scrollHeight = this.scrollHeight;
    clone.scrollTop = this.scrollTop;
    clone.offsetHeight = this.offsetHeight;
    clone.offsetWidth = this.offsetWidth;
    clone.offsetTop = this.offsetTop;
    clone.offsetLeft = this.offsetLeft;
    if (deep) this.children.forEach(child => clone.appendChild(child.cloneNode(true)));
    return clone;
  }
}

export function createDocRoot() {
  const root = new StubElement('body');
  root.isRoot = true;
  return root;
}

// 概览列表结构：scroll.ex-list-scroll > list.ex-list[data-list] > card.ex-card > (head.ex-head + more.ex-more > actions)
export function buildFocusList({ root, listKey = 'overview-pending', cardIds = ['e0', 'e1', 'e2'], scrollWidth = 400 }) {
  const scroller = new StubElement('div');
  scroller.classList.add('ex-list-scroll');
  scroller.clientHeight = 600;
  scroller.clientWidth = scrollWidth;
  scroller.scrollHeight = 900;
  const list = new StubElement('div');
  list.classList.add('ex-list');
  list.setAttribute('data-list', listKey);
  list.clientWidth = scrollWidth;
  const cards = cardIds.map(id => {
    const card = new StubElement('div');
    card.classList.add('ex-card');
    card.setAttribute('data-card-id', id);
    const head = new StubElement('div');
    head.classList.add('ex-head');
    head.offsetHeight = 44;
    const more = new StubElement('div');
    more.classList.add('ex-more');
    const actions = new StubElement('div');
    actions.classList.add('ex-actions');
    const edit = new StubElement('button');
    edit.setAttribute('data-edit-event', '');
    actions.appendChild(edit);
    more.appendChild(actions);
    card.appendChild(head);
    card.appendChild(more);
    list.appendChild(card);
    return { card, head, more, edit };
  });
    scroller.appendChild(list);
  if (root) root.appendChild(scroller);
  return { scroller, list, cards };
}

// 事件注册面替身：记录监听器供测试按类型派发（捕获标记不模拟，按注册顺序执行）。
export function createEventTargetStub() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (list) listeners.set(type, list.filter(item => item !== fn));
    },
    dispatchEvent(event) {
      if (event.target === undefined) event.target = this;
      if (event.currentTarget === undefined) event.currentTarget = this;
      (listeners.get(event.type) || []).forEach(fn => fn(event));
      return true;
    }
  };
}

// 全局浏览器边界替身：必须在导入任何 WebUI 模块前安装。
export function installBrowserStubs({ reduceMotion = false } = {}) {
  const docRoot = createDocRoot();
  const byId = new Map();
  const inspectorPanel = new StubElement('div');
  byId.set('stateInspector', inspectorPanel);
  const chainable = () => chainable;
  const windowStub = {
    GboardBridge: { isNative: false },
    matchMedia: query => ({ matches: reduceMotion && String(query).includes('reduce'), addEventListener() {} }),
    markdownit: () => ({ render: source => String(source), enable: chainable, disable: chainable })
  };
  const documentStub = {
    documentElement: new StubElement('html'),
    body: docRoot,
    activeElement: null,
    styleSheets: [],
    getElementById: id => byId.get(id) || docRoot.descendants(`#${id}`)[0] || null,
    createElement: tag => new StubElement(tag),
    createElementNS: (ns, tag) => new StubElement(tag)
  };
  Object.assign(windowStub, createEventTargetStub());
  Object.assign(documentStub, createEventTargetStub());
  windowStub.getSelection = () => null;
  globalThis.window = windowStub;
  globalThis.document = documentStub;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '16' });
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  return { docRoot, byId };
}

export class StubResizeObserver {
  static instances = [];
  constructor(callback) {
    this.callback = callback;
    this.observations = new Set();
    StubResizeObserver.instances.push(this);
  }
  observe(el) { this.observations.add(el); }
  disconnect() { this.observations.clear(); }
  flush() { this.observations.forEach(() => this.callback()); }
}
