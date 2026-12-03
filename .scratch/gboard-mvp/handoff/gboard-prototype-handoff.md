> 历史交接快照。正文保留原文；其中的 claimed、待实施清单及部分设计已失效。继续工作前先读 [当前地图](../map.md) 和 [交接索引](./README.md)。

# Gboard Prototype Session Handoff

## 1. Current State & Workspace

- **Workspace Root**: `/Users/binqiuyu/Develop/Gboard` (no Git repository initialized).
- **Live Prototype**: [board-layouts-prototype.html](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/prototype/board-layouts-prototype.html) (`4355` lines, `0` HTML/CSS/JS comments, served on `http://127.0.0.1:4173/board-layouts-prototype.html`).
  - HTTP server daemon `python3 -m http.server 4173 --bind 127.0.0.1 -d /Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/prototype` may stop between sessions; restart if port `4173` is not listening.
- **Active Ticket**: [05-prototype-board-layouts-and-motion.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/05-prototype-board-layouts-and-motion.md) (`Status: claimed`, awaiting final user sign-off before proceeding to Issues `06`, `07`, `09`).

## 2. Canonical References (Read First)

Do not rely on memory; consult these single-source documents directly:
- Domain terms & module boundaries: [GLOSSARY.md](file:///Users/binqiuyu/Develop/Gboard/GLOSSARY.md)
- Coding, UI, & physics motion gates: [CODING_STANDARDS.md](file:///Users/binqiuyu/Develop/Gboard/CODING_STANDARDS.md)
- Project index & issue dependency graph: [map.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/map.md)
- Spring physics tokens: [designbookmark-motion-tokens.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/research/designbookmark-motion-tokens.md)
- Iteration chronology & settled prototype decisions: [05-prototype-board-layouts-and-motion.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/05-prototype-board-layouts-and-motion.md)
- Remaining unblocked / downstream tickets in `.scratch/gboard-mvp/issues/`:
  - [06-grill-zero-chrome-interactions.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/06-grill-zero-chrome-interactions.md)
  - [07-grill-reminder-and-alert-flow.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/07-grill-reminder-and-alert-flow.md)
  - [09-grill-dynamic-island-llm.md](file:///Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/09-grill-dynamic-island-llm.md)

## 3. Summary of Latest Prototype Baseline

- **Outer Frame & Surfaces**: Fixed `760×560` outer `#boardWindow` (`608×560` at `640×860`) with inner vertical scroll; zero stroke (`--rim: transparent`), zero permanent shadow (`--sh: 0`).
- **Perspective Dock**: 3 perspectives (`Overview`, `Completed View`, `Archive Box`; `.view-dock-track` width `128px`, `N = 3`). `Calendar View` has been completely removed (`calCtrl`, `.cal-*` CSS, `ICONS.calendar`/`chevronL`/`chevronR`). `#viewDockMask` scales symmetrically with `#viewDockBg` on collapse, while monotonic `layoutW` prevents rightward jitter on `#btnOverdueToggle`.
- **Overview**: Asymmetric `Daily Rhythm` + `Ad-hoc Stream` two-column view. Active column expands (`~652px` at `1280×860`); compressed column (symmetric on both left and right) narrows to a `64px` icon-only rail hiding `.col-head` and all card text while centering circular `Tag` / check icons. In-place depth-layered `Focus Card`, zero `Reflection`, zero `line-through` on completed items.
- **Unified `800ms` Gestures & Exit Transitions**: `Hold-to-Complete` (`HOLD_MS = 800`) waits `540ms` for burst+confetti before `focusDeck.exitCard` fades the card out and glides remaining siblings up to close the gap. `Undo Archive` (`DUR = 800`, upright `undo-2` icon on neutral surface) shares `exitCard`. `Archive Box` permanent delete uses `800ms` red danger hold.
- **Icons**: Static Lucide SVGs sourced from Animate UI Lucide geometry; hover icon animations removed by user request while preserving click animations and standalone bespoke `mountBellButton` (`Alert Switch`).
- **Default Tag & Tag Picker**: Every Event requires a Tag. Protected first Default Tag (`id: 'default'`, hollow `circle` icon, non-deletable); clicking it again while selected toggles `recolor-only` mode to live-update its background. All Tag and swatch orbs use `.orb-surface` (`makeOrbBackground` + base64 `feTurbulence` grain without `//`). Unclipped `.compartment-items`, bidirectional `#tagCreatorCollapse` & `#popColors`/`#popIcons`, live preview `#previewTagPill` sliding `+` right via `runFlip`, custom color `+` (`<input type="color">`), and shared `bindOrbDragDeleteItem` + FLIP gap-closing for colors and non-default Tags.
- **Alert Switch & Segmented Controls**: `#btnAlertSwitch` retains original click toggle expanding `.alert-surface` (inset 2-row layout: Row 1 `[单次|循环]` + inline `截止` or `[每日|每周]` + time + optional weekday pills; Row 2 `[无通知|标准|强提醒]` + smooth inline `提醒`). All `.seg-pills` use `mountElasticSegmented` (`dockLead`/`dockTrail` + `clip-path`, synced via `requestAnimationFrame` + direct `_syncElastic`).

## 4. Open Decisions & Known Gaps

1. **Non-today Weekly `Rule` Entry**: Removing `Calendar View` leaves non-today weekly `Rule`s (e.g., `r4 周五桌面整理`) without an inspection/edit path on non-trigger days. Decide whether to add a lightweight collapsed entry under `Daily Rhythm` or defer until Issues `06`/`07`.
2. **Dock Horizontal Scroll Reset**: Earlier QA observed hovering clipped hidden Dock tabs scrolled `#viewDockTrack` horizontally and `#btnReset` did not reset `scrollLeft`; re-check if reproducible under the 3-tab Dock.
3. **`Dynamic Island` vs `Critical Alert`**: User recently edited `GLOSSARY.md` (`Hold-to-Complete` line referencing `Dynamic Island` alongside `Critical Alert`). Reconcile terminology explicitly when tackling Issues `07` and `09`.

## 5. Verification Baseline

Run both after edits to `board-layouts-prototype.html`:
- **Static Gate & Server**:
  ```bash
  python3 -c '
  import re
  path = "/Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/prototype/board-layouts-prototype.html"
  txt = open(path).read()
  lines = txt.splitlines()
  js_start = txt.find("<script>")
  print({
      "lines": len(lines),
      "html_comments": len(re.findall(r"<!--", txt)),
      "css_comments": len(re.findall(r"/\*", txt)),
      "js_comment_lines": [i+1 for i, l in enumerate(lines) if i+1 > txt[:js_start].count("\n") and re.search(r"(^|\s)//", l)],
  })
  ' && curl -s -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:4173/board-layouts-prototype.html
  ```
- **Browser QA**: Check `http://127.0.0.1:4173/board-layouts-prototype.html` at `1280×860` and `640×860` (`0` console errors, fixed `760×560` outer frame).

## 6. Suggested Skills

Invoke the Skill tool as needed for the next session:
- `caveman` — User had `/caveman` active for terse chat replies (keep full sentences for questions, options, safety notes, and persisted docs/issues).
- `prototype` — If iterating further on `board-layouts-prototype.html` / Issue `05`.
- `grilling` & `domain-modeling` — When transitioning to Issues `06`, `07`, `09` and keeping `GLOSSARY.md` + ADRs aligned.
- `code-review` — Before closing Issue `05` against `CODING_STANDARDS.md`.
- `frontend-design` — If further visual polish or layout exploration is requested.
