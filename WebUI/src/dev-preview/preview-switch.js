// Dev Preview（开发预览）切换控件：仅在 Vite 开发服务注入（transformIndexHtml, serve），
// 不进入任何静态构建或原生运行路径。使用 Shadow DOM 隔离预览页自身样式。
if (!document.getElementById('gboard-dev-preview-switch')) {
  const host = document.createElement('div');
  host.id = 'gboard-dev-preview-switch';
  host.setAttribute('data-dev-preview-switch', '');
  host.style.cssText = 'position:fixed;top:10px;right:12px;z-index:2147483000;';
  const shadow = host.attachShadow({ mode: 'open' });
  const isWorkbench = /\/workbench\/?$/.test(location.pathname) || location.pathname.endsWith('/workbench.html');
  const routes = [
    { key: 'web-preview', label: 'Web Preview', href: '/index.html' },
    { key: 'workbench', label: 'Component Workbench', href: '/dev/workbench.html' }
  ];
  const active = isWorkbench ? 'workbench' : 'web-preview';
  const linkStyle = on =>
    'display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;' +
    'font:600 12px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;text-decoration:none;' +
    `color:${on ? '#171719' : '#f7f6f3'};background:${on ? '#f7f6f3' : 'rgba(255,255,255,0.08)'};` +
    `border:1px solid ${on ? 'transparent' : 'rgba(255,255,255,0.16)'};`;
  shadow.innerHTML = `
    <style>
      .bar { display:flex; align-items:center; gap:4px; padding:4px; border-radius:999px;
        background:rgba(24,24,28,0.86); border:1px solid rgba(255,255,255,0.18);
        box-shadow:0 8px 24px rgba(0,0,0,0.28); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px); }
      .label { font:600 11px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;
        color:rgba(255,255,255,0.6); padding:0 6px 0 8px; letter-spacing:0.02em; }
    </style>
    <nav class="bar" aria-label="Dev Preview 页面切换">
      <span class="label">Dev Preview</span>
      ${routes.map(route => `<a href="${route.href}" data-preview-route="${route.key}" ${route.key === active ? 'aria-current="page"' : ''} style="${linkStyle(route.key === active)}">${route.label}</a>`).join('')}
    </nav>`;
  document.documentElement.appendChild(host);
}
