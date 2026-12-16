import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = relative => readFileSync(`${root}${relative}`, 'utf8');

test('根目录提供 Dev Preview 启动入口，默认端口与静态预览区分', () => {
  const command = `${root}启动预览版.command`;
  assert.ok(existsSync(command), '缺少根目录 Dev Preview 启动入口');
  assert.ok((statSync(command).mode & 0o111) !== 0, '启动入口需可执行');
  assert.ok(read('启动预览版.command').includes('scripts/dev-preview.sh'), '根入口应转发到 scripts/dev-preview.sh');
  const script = read('scripts/dev-preview.sh');
  assert.ok(script.includes('node_modules/.bin/vite'), '启动脚本应使用仓库根 Vite');
  assert.ok(script.includes('--strictPort'), '端口冲突应明确失败而不是静默换端口');
  assert.ok(script.includes('port=5173'), '默认 Dev Preview 端口应与旧静态预览 4173 区分');
  assert.ok(statSync(`${root}scripts/dev-preview.sh`).mode & 0o111);
});

test('Vite Dev Preview 默认进入 Web Preview，/workbench 直达 Component Workbench，切换控件仅开发注入', () => {
  const config = read('vite.config.js');
  assert.ok(config.includes("root: webuiRoot"), 'Vite 根应指向 WebUI 以默认服务 Web Preview');
  assert.ok(config.includes("req.url = `/index.html${parsed.search}`"), '/ 应重写到 Web Preview');
  assert.ok(config.includes("req.url = `/dev/workbench.html${parsed.search}`"), '/workbench 应重写到 Component Workbench');
  assert.ok(config.includes("if (!ctx.server) return html"), '切换控件只能在开发服务注入，不得进入静态构建');
  assert.ok(config.includes('/src/dev-preview/preview-switch.js'), '开发服务应注入可见切换脚本');

  const switcher = read('WebUI/src/dev-preview/preview-switch.js');
  assert.ok(switcher.includes("href: '/index.html'") && switcher.includes("href: '/dev/workbench.html'"));
  assert.ok(switcher.includes('data-preview-route="web-preview"') || switcher.includes("data-preview-route"));
  assert.ok(switcher.includes("aria-current=\"page\""), '切换控件应标明当前页面');

  const html = read('WebUI/dev/workbench.html');
  assert.ok(html.includes('src="../src/dev-preview/workbench.jsx"'), '工作台应为 Vite 模块入口');
  assert.ok(html.includes('rel="icon"'), '工作台不应产生 favicon 404 控制台错误');
});

test('Dev Preview 切换控件输出的链接不带内联 style，当前页由 Shadow DOM 样式和 aria-current 标记', async () => {
  const shadow = { innerHTML: '' };
  const host = {
    id: '',
    style: { cssText: '' },
    setAttribute() {},
    attachShadow: () => shadow
  };
  const marker = [];
  const fakeDocument = {
    getElementById: () => null,
    createElement: () => host,
    documentElement: {
      setAttribute: (name, value) => marker.push([name, value]),
      appendChild: () => {}
    }
  };
  const previousDocument = globalThis.document;
  const previousLocation = globalThis.location;
  globalThis.document = fakeDocument;
  globalThis.location = { pathname: '/dev/workbench.html' };
  try {
    await import(`../../WebUI/src/dev-preview/preview-switch.js?case=workbench-${Date.now()}`);
  } finally {
    globalThis.document = previousDocument;
    globalThis.location = previousLocation;
  }

  const anchors = [...shadow.innerHTML.matchAll(/<a\b[^>]*>/g)].map(match => match[0]);
  assert.equal(anchors.length, 2);
  assert.ok(anchors.some(tag => tag.includes('href="/dev/workbench.html"') && tag.includes('aria-current="page"')), '当前页链接应标记 aria-current');
  assert.ok(anchors.some(tag => tag.includes('href="/index.html"') && !tag.includes('aria-current')), '另一页链接不应标记当前页');
  for (const tag of anchors) {
    assert.ok(!/\sstyle=/.test(tag), '链接样式必须来自 Shadow DOM 样式表，不能使用内联 style');
  }
  assert.match(shadow.innerHTML, /\.link\[aria-current="page"\]/);
  assert.match(shadow.innerHTML, /text-decoration:\s*none/);
  assert.ok(marker.some(([name]) => name === 'data-dev-preview'), '注入后应标记文档以便工作台页面避让切换条');
});

test('Vite 构建产物按 Debug/Release 分离输入，Release 不含工作台/调色盘/浏览器预览壳层', () => {
  const config = read('vite.config.js');
  assert.ok(config.includes("stripDevPreviewImport"), '构建期应剥离浏览器预览面板加载分支');
  assert.ok(config.includes('preview-chrome'), '剥离目标应指向 dev/preview-chrome.js 加载分支');
  assert.ok(config.includes('rollupOptions'), '应显式声明多页/单页入口');
  assert.ok(config.includes('workbench: workbenchEntry') && config.includes('palette: paletteEntry'), 'Debug 输入包含工作台与调色盘');
  assert.ok(config.includes(': { index: path.join(webuiRoot, \'index.html\') }'), 'Release 输入仅包含生产 index.html');
  assert.ok(config.includes("files.push('dev/palette-values.js', 'dev/palette.js')"), 'Debug 经典脚本需随产物复制');
  assert.ok(config.includes("'GboardBridge.js'") && config.includes("'vendor/markdown-it-14.1.0.min.js'"), '生产经典脚本需随产物复制');

  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.build, 'vite build --mode release');
  assert.equal(pkg.scripts['build:debug'], 'vite build --mode debug');
  assert.ok(pkg.dependencies.react && pkg.dependencies['react-dom']);
  assert.ok(pkg.devDependencies.vite && pkg.devDependencies['@vitejs/plugin-react']);
  assert.ok(read('.gitignore').split('\n').includes('node_modules/'));
});

test('原生打包以开关启用 Vite 产物，旧零构建打包链路保持默认', () => {
  const project = read('project.yml');
  assert.ok(project.includes('GBOARD_WEBUI_SOURCE:-legacy'), '默认仍为旧资源清单打包');
  assert.ok(project.includes('scripts/package-webui-vite.sh'), 'vite 开关应调用 Vite 打包脚本');
  const script = read('scripts/package-webui-vite.sh');
  assert.ok(script.includes('vite build --mode debug') && script.includes('vite build --mode release'));
  assert.ok(script.includes('build/webui-vite/debug') && script.includes('build/webui-vite/release'));
  assert.ok(script.includes('rm -rf "$destination"') && script.includes('cp -R "$source_dir/." "$destination/"'));
});

test('门禁适配：旧资源清单跳过 src/，生物门禁覆盖 JSX 与分层路径推导层号', () => {
  const resources = read('scripts/webui_resources.py');
  assert.ok(resources.includes("VITE_SOURCE_PREFIX = 'src/'"));
  assert.ok(resources.includes('if name.startswith(VITE_SOURCE_PREFIX)'));
  const biome = JSON.parse(read('biome.json'));
  assert.ok(biome.files.includes.some(pattern => pattern === 'WebUI/src/**'), 'biome 应包含新 React 源目录');
  assert.ok(biome.overrides?.some(override => override.includes.includes('WebUI/modules/**')), '旧模块 gl.useProgram 误报需按路径豁免');
  const arch = read('scripts/verify-architecture.py');
  assert.ok(arch.includes("p.suffix in {'.js', '.jsx'}"), '架构门禁应扫描 JSX');
  assert.ok(arch.includes("'WebUI/src/layers/base/'") && arch.includes('LAYER_PREFIX_RANK'), '分层目录可按路径推导层号');
});
