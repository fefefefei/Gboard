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
  assert.ok(script.includes('ensure_webui_deps'), '启动前应按锁文件自举 Vite 依赖');
});

test('Dev Preview 单页同源：/ 与 /workbench 都由生产 index.html 提供，切换控件仅开发注入', () => {
  const config = read('vite.config.js');
  assert.ok(config.includes("root: webuiRoot"), 'Vite 根应指向 WebUI 以默认服务 Web Preview');
  assert.ok(config.includes("req.url = `/index.html${parsed.search}`"), '/ 与 /workbench 都应重写到生产 index.html');
  assert.ok(config.includes('isWorkbench'), '/workbench 路由由 dev 中间件识别');
  assert.ok(!config.includes('/dev/workbench.html'), '工作台没有独立页面，不得再引用旧入口');
  assert.ok(!existsSync(`${root}WebUI/dev/workbench.html`), '独立工作台页面应已删除');
  assert.ok(config.includes('if (!ctx.server) return withIcon'), '切换控件只能在开发服务注入，不得进入静态构建');
  assert.ok(config.includes('/src/dev-preview/preview-switch.js'), '开发服务应注入可见切换脚本');
  assert.ok(config.includes('/src/dev-preview/workbench.jsx'), 'workbench 路由应额外注入工作台层');

  const switcher = read('WebUI/src/dev-preview/preview-switch.js');
  assert.ok(switcher.includes("href: '/index.html'") && switcher.includes("href: '/workbench'"),
    '切换控件的两个链接是 /index.html 与 /workbench');

  const workbench = read('WebUI/src/dev-preview/workbench.jsx');
  assert.ok(workbench.includes("'gboard-component-workbench'"), '工作台应叠加在生产页面上，而非独立外壳');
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
  globalThis.location = { pathname: '/workbench' };
  try {
    await import(`../../WebUI/src/dev-preview/preview-switch.js?case=workbench-${Date.now()}`);
  } finally {
    globalThis.document = previousDocument;
    globalThis.location = previousLocation;
  }

  const anchors = [...shadow.innerHTML.matchAll(/<a\b[^>]*>/g)].map(match => match[0]);
  assert.equal(anchors.length, 2);
  assert.ok(anchors.some(tag => tag.includes('href="/workbench"') && tag.includes('aria-current="page"')), '当前页链接应标记 aria-current');
  assert.ok(anchors.some(tag => tag.includes('href="/index.html"') && !tag.includes('aria-current')), '另一页链接不应标记当前页');
  for (const tag of anchors) {
    assert.ok(!/\sstyle=/.test(tag), '链接样式必须来自 Shadow DOM 样式表，不能使用内联 style');
  }
  assert.match(shadow.innerHTML, /\.link\[aria-current="page"\]/);
  assert.match(shadow.innerHTML, /text-decoration:\s*none/);
  assert.ok(marker.some(([name]) => name === 'data-dev-preview'), '注入后应标记文档以便工作台页面避让切换条');
});

test('Release 构建入口只含生产 index.html，Debug 另含原生调色盘；工作台与 sourcemap 不进入构建', () => {
  const config = read('vite.config.js');
  assert.ok(config.includes("stripDevPreviewImport"), '构建期应剥离浏览器预览面板加载分支');
  assert.ok(config.includes('preview-chrome'), '剥离目标应指向 dev/preview-chrome.js 加载分支');
  assert.ok(config.includes('sourcemap: false'), '产物不生成 sourcemap');
  assert.ok(config.includes(": { index: path.join(webuiRoot, 'index.html') }"), 'Release 输入仅包含生产 index.html');
  assert.ok(config.includes("palette: path.join(webuiRoot, 'dev', 'palette.html')"), 'Debug 在生产入口之外只多一个原生调色盘');
  assert.ok(!/workbench\w*:\s*workbenchEntry/.test(config) && !config.includes("'src/dev-preview/workbench.jsx'"), '工作台没有构建入口');
  assert.ok(config.includes("files.push('dev/palette-values.js', 'dev/palette.js')"), 'Debug 经典脚本需随产物复制');
  assert.ok(config.includes("'GboardBridge.js'") && config.includes("'vendor/markdown-it-14.1.0.min.js'"), '生产经典脚本需随产物复制');
  assert.ok(read('.gitignore').split('\n').includes('node_modules/'));

  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.build, 'vite build --mode release');
  assert.equal(pkg.scripts['build:debug'], 'vite build --mode debug');
  assert.ok(pkg.dependencies.react && pkg.dependencies['react-dom']);
  assert.ok(pkg.devDependencies.vite && pkg.devDependencies['@vitejs/plugin-react']);
  assert.ok(pkg.devDependencies.vitest && pkg.devDependencies.jsdom, 'React 切片组件测试由 Vitest 承载');
});

test('原生打包唯一来源是 Vite 产物，打包后立即自检隔离', () => {
  const project = read('project.yml');
  assert.ok(project.includes('scripts/package-webui-vite.sh'), 'postBuildScript 调用 Vite 打包脚本');
  const script = read('scripts/package-webui-vite.sh');
  assert.ok(script.includes('node_modules/.bin/vite build --mode debug') && script.includes('node_modules/.bin/vite build --mode release'),
    '按 configuration 构建对应变体');
  assert.ok(script.includes('build/webui-vite/debug') && script.includes('build/webui-vite/release'));
  assert.ok(script.includes('rm -rf "$destination"') && script.includes('cp -R "$source_dir/." "$destination/"'));
  assert.ok(script.includes('verify-vite-bundle.py'), '打包后立即自检隔离');
  assert.ok(script.includes('ensure_webui_deps'), '打包前自举依赖');
  assert.ok(read('scripts/test.sh').includes('verify-vite-bundle.py" --self-test'), '隔离校验器自测随 static 运行');
  const runDev = read('scripts/run-dev.sh');
  assert.ok(runDev.includes('package-webui-vite.sh') && runDev.includes('--no-build'), '仅 --no-build 时单独刷新 WebUI 资源');
});

test('首次构建按锁文件自举依赖：缺失或旧于锁文件才安装', () => {
  const bootstrap = read('scripts/build-core.sh');
  assert.ok(bootstrap.includes('ensure_webui_deps'), '依赖自举入口存在');
  assert.ok(bootstrap.includes('[[ -x "$project_dir/node_modules/.bin/vite" ]]'), '依赖缺失时触发安装');
  assert.ok(bootstrap.includes('[[ "$project_dir/package-lock.json" -nt "$project_dir/node_modules/.package-lock.json" ]]'),
    '锁文件比已安装依赖新时触发安装');
  assert.ok(bootstrap.includes('npm ci'), '按 package-lock.json 安装，不手工解析依赖树');
  assert.ok(read('scripts/dev-preview.sh').includes('ensure_webui_deps'), 'Dev Preview 启动先自举依赖');
  assert.ok(read('scripts/package-webui-vite.sh').includes('ensure_webui_deps'), '打包先自举依赖');
});

test('门禁适配：JSX 纳入扫描并逐文件登记层号，清理旧零构建资源清单', () => {
  assert.equal(existsSync(`${root}scripts/webui-resources.txt`), false, '旧零构建资源清单应已删除');
  assert.equal(existsSync(`${root}scripts/webui_resources.py`), false, '旧零构建清单校验器应已删除');
  const verifySource = read('scripts/verify-source.py');
  assert.ok(verifySource.includes("VITE_SOURCE_PREFIX = 'src/'"), '源码校验应显式识别 Vite src/ 源面');
  assert.ok(verifySource.includes('def prod_files('), '源码校验应直接扫描 WebUI/ 生产文件');
  const biome = JSON.parse(read('biome.json'));
  assert.ok(biome.files.includes.some(pattern => pattern === 'WebUI/src/**'), 'biome 应包含新 React 源目录');
  assert.ok(biome.overrides?.some(override => override.includes.includes('WebUI/modules/**')), '旧模块 gl.useProgram 误报需按路径豁免');
  const arch = read('scripts/verify-architecture.py');
  assert.ok(arch.includes("p.suffix in {'.js', '.jsx'}"), '架构门禁应扫描 JSX');
  assert.ok(arch.includes("'WebUI/src/components/BaseButton.jsx'"), '平铺目录逐文件登记层号');
  assert.ok(!arch.includes('LAYER_PREFIX_RANK'), '平铺目录不再有 layers/ 路径前缀推导');
});
