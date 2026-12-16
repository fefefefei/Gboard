import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webuiRoot = path.join(rootDir, 'WebUI');

// Dev Preview（开发预览）：Vite 根指向 WebUI，默认页即 Web Preview（index.html），
// Component Workbench 位于 /dev/workbench.html；/workbench 作为直达路由重写。
function devPreviewPlugin() {
  return {
    name: 'gboard-dev-preview',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url || '/';
        const parsed = new URL(url, 'http://localhost');
        if (parsed.pathname === '/' || parsed.pathname === '') {
          req.url = `/index.html${parsed.search}`;
        } else if (parsed.pathname === '/workbench' || parsed.pathname === '/workbench/') {
          req.url = `/dev/workbench.html${parsed.search}`;
        }
        next();
      });
    },
    // 仅开发服务注入切换控件：静态构建产物与旧静态预览不包含任何 Dev Preview 壳层。
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!ctx.server) return html;
        const tag = '<script type="module" src="/src/dev-preview/preview-switch.js"></script>';
        const favicon = /rel="icon"/.test(html) ? '' : '<link rel="icon" href="data:," />\n  ';
        const withIcon = favicon && html.includes('</head>') ? html.replace('</head>', `  ${favicon}</head>`) : html;
        return withIcon.includes('</body>') ? withIcon.replace('</body>', `  ${tag}\n</body>`) : withIcon + tag;
      }
    }
  };
}

// 生产/离线构建不打包浏览器预览面板：移除 app.js 中非原生环境挂载 dev/preview-chrome.js
// 的整段分支，Rollup 不再为其生成代码分片，dev/ 内容与 Web Preview 调试壳层零进入离线产物。
function stripDevPreviewImport() {
  const blockStart = 'if (!client.capabilities.nativeWindow) {';
  function matchBrace(code, openIndex) {
    let depth = 0;
    let quote = null;
    let lineComment = false;
    let blockComment = false;
    for (let i = openIndex; i < code.length; i += 1) {
      const char = code[i];
      const next = code[i + 1];
      if (lineComment) {
        if (char === '\n') lineComment = false;
        continue;
      }
      if (blockComment) {
        if (char === '*' && next === '/') { blockComment = false; i += 1; }
        continue;
      }
      if (quote) {
        if (char === '\\') { i += 1; continue; }
        if (char === quote) quote = null;
        continue;
      }
      if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
      if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
      if (char === '\'' || char === '"' || char === '`') { quote = char; continue; }
      if (char === '{') depth += 1;
      if (char === '}') {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
    }
    return -1;
  }
  return {
    name: 'gboard-strip-dev-preview-import',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/WebUI/modules/app.js')) return null;
      const start = code.indexOf(blockStart);
      if (start < 0 || !code.slice(start, start + 600).includes('preview-chrome')) return null;
      const end = matchBrace(code, start + blockStart.length - 1);
      if (end < 0) return null;
      return { code: code.slice(0, start) + code.slice(end).replace(/^\n?/, '\n'), map: null };
    }
  };
}

// Vite 只处理模块脚本；index.html 的 GboardBridge.js / vendor 与 Debug 调色盘的经典脚本
// 按原路径随构建产物复制，保持离线自定义协议下的相对/绝对路径行为一致。
function copyClassicAssets(outDir, includeDev) {
  return {
    name: 'gboard-copy-classic-assets',
    apply: 'build',
    closeBundle() {
      const files = [
        'GboardBridge.js',
        'vendor/markdown-it-14.1.0.min.js',
        'vendor/markdown-it-LICENSE',
        'vendor/useanimations-calendar-LICENSE'
      ];
      if (includeDev) files.push('dev/palette-values.js', 'dev/palette.js');
      for (const name of files) {
        const destination = path.join(outDir, name);
        mkdirSync(path.dirname(destination), { recursive: true });
        copyFileSync(path.join(webuiRoot, name), destination);
      }
    }
  };
}

function variantOf(mode) {
  return mode === 'debug' ? 'debug' : 'release';
}

export default defineConfig(({ command, mode }) => {
  const variant = variantOf(mode);
  const isDebug = variant === 'debug';
  const outDir = path.join(rootDir, 'build', 'webui-vite', variant);
  const workbenchEntry = path.join(webuiRoot, 'dev', 'workbench.html');
  const paletteEntry = path.join(webuiRoot, 'dev', 'palette.html');

  return {
    root: webuiRoot,
    base: '/',
    publicDir: false,
    plugins: [
      react(),
      devPreviewPlugin(),
      ...(command === 'build' ? [stripDevPreviewImport(), copyClassicAssets(outDir, isDebug)] : [])
    ],
    server: {
      port: 5173,
      strictPort: true,
      fs: { allow: [rootDir] }
    },
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: isDebug
          ? {
              index: path.join(webuiRoot, 'index.html'),
              ...(existsSync(workbenchEntry) ? { workbench: workbenchEntry } : {}),
              ...(existsSync(paletteEntry) ? { palette: paletteEntry } : {})
            }
          : { index: path.join(webuiRoot, 'index.html') }
      }
    }
  };
});
