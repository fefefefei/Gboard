import sys
from pathlib import Path

path = Path(sys.argv[1])
html = path.read_text()
html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-native>')
html = html.replace('</style>', '''
html[data-native] .board-window { background: transparent !important; }
</style>''', 1)
html = html.replace("      const ui = {", '''
      store.rules = [];
      store.events = [
        ['a', '早间服药', '温水送服，饭后 15 分钟', 'health'],
        ['b', '每日写作 30 分钟', '先写草稿不回头改', 'writing'],
        ['c', '周五桌面整理', '归档下载目录与截图', 'daily']
      ].map(([id, title, note, tagId]) => ({ id, title, note, tagId, kind: 'adhoc', status: 'open', reminderLevel: 'silent', createdAt: '2026-12-02T08:00:00' }));
      store.prefs.theme = 'dark';
      window.prototypeTheme = light => { store.prefs.theme = light ? 'light' : 'dark'; setTheme(store.prefs.theme); };
      document.addEventListener('click', () => setTimeout(() => console.log(JSON.stringify(window.prototypeState())), 0));
      window.prototypeState = () => ({ui, store, engine: {timeScale: engine.timeScale, reduceMotion: engine.reduceMotion}});
      window.prototypeMotion = (slow, reduce) => { engine.timeScale = slow ? 0.25 : 1; setReducedMotion(reduce); };
      const ui = {''', 1)
path.write_text(html)
