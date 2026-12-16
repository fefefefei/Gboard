// Dev Preview（开发预览）切换控件：仅在 Vite 开发服务注入（transformIndexHtml, serve），
// 不进入任何静态构建或原生运行路径。使用 Shadow DOM 隔离预览页自身样式。
if (!document.getElementById('gboard-dev-preview-switch')) {
  const host = document.createElement('div');
  host.id = 'gboard-dev-preview-switch';
  host.setAttribute('data-dev-preview-switch', '');
  host.style.cssText = 'position:fixed;top:10px;right:12px;z-index:2147483000;';
  const shadow = host.attachShadow({ mode: 'open' });
  const isWorkbench = /\/workbench\/?$/.test(location.pathname);
  const routes = [
    { key: 'web-preview', label: 'Web Preview', href: '/index.html' },
    { key: 'workbench', label: 'Component Workbench', href: '/workbench' }
  ];
  const active = isWorkbench ? 'workbench' : 'web-preview';
  shadow.innerHTML = `
    <style>
      :host { display: block; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; }
      .bar { display: flex; align-items: center; gap: 4px; padding: 4px; border-radius: 999px;
        background: rgba(24, 24, 28, 0.86); border: 1px solid rgba(255, 255, 255, 0.18);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }
      .label { font-size: 11px; font-weight: 600; line-height: 1; color: rgba(255, 255, 255, 0.6);
        padding: 0 6px 0 8px; letter-spacing: 0.02em; white-space: nowrap; }
      .link { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 999px;
        font-size: 12px; font-weight: 600; line-height: 1; text-decoration: none;
        color: #f7f6f3; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.16);
        white-space: nowrap; }
      .link:hover { background: rgba(255, 255, 255, 0.14); }
      .link[aria-current="page"] { color: #171719; background: #f7f6f3; border-color: transparent; }
    </style>
    <nav class="bar" aria-label="Dev Preview 页面切换">
      <span class="label">Dev Preview</span>
      ${routes.map(route => `<a href="${route.href}" class="link" data-preview-route="${route.key}" ${route.key === active ? 'aria-current="page"' : ''}>${route.label}</a>`).join('')}
    </nav>`;
  document.documentElement.setAttribute('data-dev-preview', '');
  if (isWorkbench) document.documentElement.setAttribute('data-dev-preview-workbench', '');
  document.documentElement.appendChild(host);
}
