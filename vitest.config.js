import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vitest 只承载 React 切片的组件测试；旧 node:test 套件由 scripts/test.sh 的 webui_tests 并行保留。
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
