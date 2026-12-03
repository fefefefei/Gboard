> 历史交接快照。正文保留原文；其中的 claimed、待实施清单及部分设计已失效。继续工作前先读 [当前地图](../map.md) 和 [交接索引](./README.md)。

# Gboard 原型交接：2026-12-03 待实施批改

## 接手目标与状态

继续处理 Issue 05 的交互原型。用户最新要求是先写一份新的交接文档；本轮不实施界面修改。下面八项浏览器批改尚未实施，不要把它们当成已完成工作。

工作区：`/Users/binqiuyu/Develop/Gboard`。
原型：`/Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/prototype/board-layouts-prototype.html`。
预览：[Gboard 原型](http://127.0.0.1:4173/board-layouts-prototype.html)。
当前 Issue 05 仍为 `Status: claimed`，等待最终验收；不要擅自关闭并转入正式生产实现。

## 先读现有资料

已完成改动、原型参数和历次决定已经写入下列文件，不在此复制：

- 仓库约定：`/Users/binqiuyu/Develop/Gboard/AGENTS.md`。
- 编码与交互约束：`/Users/binqiuyu/Develop/Gboard/CODING_STANDARDS.md`。
- 领域术语：`/Users/binqiuyu/Develop/Gboard/GLOSSARY.md`。
- 当前 issue 与此前完成内容：`/Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/issues/05-prototype-board-layouts-and-motion.md`，重点看末尾 2026-12-02 的更新。
- 参数依据：`/Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/research/designbookmark-motion-tokens.md`，含本地交互参数一节。
- 全局索引和后续票：`/Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/map.md`。
- ADR：`/Users/binqiuyu/Develop/Gboard/docs/adr/`。
- 本地 issue 约定：`/Users/binqiuyu/Develop/Gboard/docs/agents/issue-tracker.md`。

旧交接 `/var/folders/9k/rpfn69355n58z2168p18gxrm0000gn/T/gboard-prototype-handoff.md` 早于上述 issue 更新，里面的 64px 侧栏、左右主从展开等描述已经过时。以当前源码、规范和 issue 最新评论为准。本次新文档没有覆盖旧文档。

## 最新八项要求：全部待实施

### 1. 左侧图标轨的动画裁切范围向上下扩展

用户选中：`#colRhythmPane > .ex-list-scroll`，截图为左侧简略轨。

用户反馈：动画播放时，上边缘会截掉一部分内容；希望这个框上下拉长一点。

处理目标是扩大左轨内部的动画可见范围，检查 `.col-pane.compressed` 的 padding、滚动区边界，以及入场和退场层的裁切关系。保留固定 Desktop Board 外框和侧栏与收拢态 Perspective Dock 的水平对齐。不要仅扩大外窗口。验收时检查图标从上方落入和向下退出的完整边缘。

### 2. 右侧切换改回渐变，标题也参与

用户选中右侧详细栏 `#colAdhocPane`，原话：“右边还是换成渐变吧（记得把标题带上）”。

结合上一轮瀑布切换上下文，按右侧内容切换改为渐隐/渐现理解，包含 `.col-head` 的栏题与所有卡片，而非仅改变背景颜色；这是一项上下文推断。左侧继续保留此前的下落交换和轻微按压缩放。不要继续让右侧卡片下落，也不要让标题瞬间替换。

### 3. 右侧栏题与下方卡片左边缘对齐

用户选中 `#colAdhocPane > .col-head`。

统一标题与卡片容器的左侧基准，检查 `.col-head` 与 `.ex-list-scroll` 的嵌套 padding。两个事件类别作为详细内容显示时均应成立，并保留 Focus Card 放大安全边距。

### 4. 已完成与归档箱复用主页的点击显现操作组件

用户选中 Completed View 常驻的“撤销完成”按钮。

- 两个视角内的按钮均改为点击卡片后才显现，点击空白、切换卡片和 Esc 的收起路径与主页一致。
- 按钮尺寸与主页一致，复用同一渲染与交互来源，不仅复制相同 CSS。
- 已完成卡片提供两个动作：返回（撤销完成）和归档。
- 归档箱继续承担恢复和彻底清理，但这些动作也按同一点击显现方式展示。用户未要求取消 Rule 恢复、Event 恢复或永久清理。
- 保留统一的 `Undo Archive` 手势、红色长按永久清理，以及共享退场补位；不要退回点击即重建列表。

### 5. 操作按钮用渐变蒙布遮盖文字，不再挤压文字

用户选中含长备注的 `.ex-card.expanded > .ex-head`。

当前按钮显现时，`focusDeck.frameRender` 会动态增大 `r.head.style.paddingRight`，导致文字往左收缩。移除这种改变文字可用宽度的做法。

用户要求：按钮出现的同时，从右向左拉出渐变蒙布；按钮主体区域须被完全遮盖，按钮左侧为渐变过渡。已有文字保持原来的宽度和位置，由蒙布覆盖按钮背后的文字。去程、回程都应连续，并与操作按钮同步。

用户原话包含“给整个页面从右往左拉一个渐变的蒙布”。明确的视觉目标是遮挡按钮覆盖到的文字；蒙布究竟覆盖整页还是限于卡片操作层，截图不足以完全确认。不要擅自把整页做成遮挡主内容的模态层；先按卡片操作区验证目标效果，必要时再说明范围取舍。不同卡片底色、逾期态及浅色模式都需要验证。

### 6. 通知改为一个双态图标按钮

用户说明：“现在通知只有两个档位，无通知和有通知。”要求替换 `[无通知 | 标准 | 强提醒]` 分段胶囊，改为一个按钮，点击切换状态与图标。

需要同步检查编辑草稿 `notifyLevel`、种子数据 `reminderLevel`、保存与回填、提醒时间显隐、Rule 和 Event 的通知语义。现有实现仍有 `silent`、`standard`、`critical` 三种值；不要仅隐藏强提醒按钮而保留不一致的状态。结合 GLOSSARY 中 Dynamic Island 的统一提醒职责校准文档，后续 07/09 的未决提醒设计仍由对应票处理。

### 7. 单次/循环改为一个双态图标按钮

用户选中 `[单次 | 循环]` 分段胶囊。改为一个按钮，点击切换模式与图标。

保留截止时间、循环时刻、每日/每周以及星期选择的数据和显隐联动。用户只要求改动单次/循环控制器，没有要求把每日/每周也改成单按钮。

### 8. 提醒设置入口改为铃铛左侧的粘液分裂按钮

用户选中当前 `#edAlertCollapse .alert-surface`，要求把这组设置的入口移到编辑器右上角铃铛处：

- 在铃铛左侧增加下拉按钮。
- 鼠标进入铃铛与其左侧区域时，该按钮才显现；整个热区应连续，鼠标从铃铛移向左侧按钮时不能先合并。
- 新按钮从铃铛中以粘液分裂动效伸出；鼠标移走时沿连续回程合并。
- 点击新按钮后，能够调整提醒设置；设置内容包括上面的单次/循环、时间输入和通知双态按钮。
- 显现、点击、离开与设置展开态须分别建模，避免移入设置内容时入口合并导致设置意外关闭；具体面板位置和保持展开规则尚未由用户逐项指定。

**与旧规范的冲突已有用户授权覆盖。** 当前 CODING_STANDARDS、GLOSSARY 的 Alert Switch 条目明确写过“不引入分裂悬停菜单”，但本次用户明确要求悬停粘液分裂入口。应按新要求修改并同步相关规范和词表，不要因为旧规范再次索要许可。铃铛本体点击的最终职责需与新入口协调，不能因增加入口而丢失原有定时/循环数据或原型保存路径。

## 代码定位与实现注意

以下是接手时的定位提示，行号可能随改动失效，请先用 `rg -n` 查函数名：

- `focusDeck.registerContainer`、`setFocused`、`frameRender`、`exitCard`：卡片聚焦、按钮显现、景深、退场和补位。
- `focusDeck.switchColumns`、`departures`、`.column-fall-layer`：上一轮左右瀑布切换；右侧渐变需替换对应分支，并覆盖标题。
- `renderExpandableCardHtml`：主页 Focus Card 的当前动作结构。
- `registerRecordList`、`renderCompletedView`、`renderArchiveView`：目前记录视角用 `.item-row`，按钮仍常驻；需接入同源聚焦组件。两种视角已有共享退场，避免重写成独立动画。
- `renderEditorView`、`openUnifiedEditor`、`syncAlertSubcontrols`、`mountBellButton`：提醒编辑、状态和铃铛入口。
- `#btnAlertSwitch`、`#edAlertCollapse`、`[data-alert-mode]`、`[data-notify-level]`：本次提醒入口及两组按钮的直接定位点。

源码仍为原型，没有生产工程初始化。本轮八项反馈到来后只做了文档与源码读取，尚无相应 UI 改动、issue 追加或规范修改。

## 验收与运行

本地服务命令：

```sh
python3 -m http.server 4173 --bind 127.0.0.1 -d /Users/binqiuyu/Develop/Gboard/.scratch/gboard-mvp/prototype
```

检查服务时，沙箱中的 curl 失败不等于服务停止。此前非沙箱检查返回 HTTP 200，重启曾报端口占用。先核验，再启动，不要无故杀进程。

完成本轮后：

- 检查内联 JavaScript 与本地 vendor JavaScript 的语法，继续满足零源码注释规范。
- 在 `1280×860`、`640×860` 验证固定外框、上下裁切、标题对齐和长备注文字不重排。
- 验证正常速度、`0.25×` 和减弱动效，左右两方向均测试；右侧标题与卡片必须一起渐变。
- 验证已完成与归档卡片的点击显现、动作尺寸、恢复、归档及共享补位。
- 验证提醒两个单按钮的切换、保存后重新编辑、循环星期与时间值保留。
- 验证粘液入口的完整热区、快速移入移出、反向合并、设置展开与关闭。无障碍键盘入口也须可达。
- 将结果追加到 Issue 05 的 Comments，修改与本轮新要求冲突的规范、词表和参数记录。

浏览器自动化使用 CUA。此前用户处于浏览器批注模式时，原页点击被批注层拦截；可新建临时隐藏 QA 页验证，结束后关闭 QA 页并保留用户原预览。不要把批注层拦截误诊为应用逻辑错误。

## Suggested skills

下一位 agent 应按需调用相应 Skill（环境中若没有专用 Skill 工具，读取对应 SKILL.md）：

- `mattpocock-skills:prototype`：继续当前原型迭代，直接按用户八项反馈修改，无需重新发散多个布局。
- `mattpocock-skills:domain-modeling`：通知双态、Alert Switch 分裂入口和各视角共用交互定义改变后，同步术语。
- `frontend-design`：粘液分裂、渐变蒙布和两种视角切换效果的视觉处理。
- `mattpocock-skills:diagnosing-bugs`：仅在动画裁切或状态回填出现难以定位的故障时使用。
- `caveman`：用户此前启用简短回复风格；问题、选项和落盘文档保持完整句子。
- `mattpocock-skills:code-review`：最终关闭 Issue 05 前按仓库规范审查，遵守技能规定的审查流程。

用户偏好中文、结论先行、减少客套。用户已明确授权这八项改动，不要重新询问是否开始。
