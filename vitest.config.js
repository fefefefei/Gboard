import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vitest 承载公开交互测试：React 组件挂生产 mount 实现，经真实 jsdom DOM 与可控时钟验证外部行为。
// 无 DOM 依赖的核契约（动效引擎、Write Contract、传输层）由 scripts/test.sh 的 node:test 套件覆盖。
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['Tests/WebUI/**/*.test.jsx'],
    setupFiles: ['Tests/WebUI/helpers/vitest-setup.js'],
    css: { modules: { classNameStrategy: 'non-scoped' } }
  }
});
