import { readFile } from 'node:fs/promises';
import { transformSync } from 'rolldown/experimental';

// node:test 直接加载生产模块图；迁移后模块图含 JSX 切片（legacy 挂载桥导入 React 组件），
// 这里用与 Vite 构建同源的 oxc 转换器给 .jsx 提供 ESM 加载，保持 node:test 套件继续覆盖存量模块。
export async function load(url, context, nextLoad) {
  if (new URL(url).pathname.endsWith('.module.css')) {
    // CSS Modules 的类名投影对 node:test 行为断言无意义，给空导出即可
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (new URL(url).pathname.endsWith('.jsx')) {
    const source = await readFile(new URL(url), 'utf8');
    const result = transformSync(url, source, { lang: 'jsx', jsx: { mode: 'automatic' } });
    if (result.errors?.length) throw new Error(`JSX 转换失败 ${url}: ${result.errors.map(error => error.message ?? String(error)).join('; ')}`);
    return { format: 'module', source: result.code, shortCircuit: true };
  }
  return nextLoad(url, context);
}
