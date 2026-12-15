# 聚焦展开卡与打卡

用户在今日待办展开卡片，长按完成打卡，再从今日已完成撤销。

## Sub-features

- focus.switch — 切换或收起聚焦卡。
- complete.hold — 取消长按、确认一次、撤销完成。

## How to get to it (user POV)

点击今日待办中的标题。打卡后点击左侧标签轨「今日已完成」，再点同一标题。

## Driving it with Computer Use

Preconditions: 按[新建路径](create.md)先后创建 Verify-01 和 Verify-02。第二次保存前有一条记录。

- **聚焦。** 在最新截图中点击 Verify-01，再点 Verify-02，再点 Verify-02。只应有一张卡取得焦点，最后两张都收起。
- **打卡。** 展开 Verify-01，在「完成打卡」可见位置用 `await app.click([x,y],{durationMs:200})` 提前松开，状态仍为 open。重新定位并长按 1100 毫秒，等待补位，Verify-01 变为 completed。
- **撤销。** 执行 `await hit('今日已完成')`，展开 Verify-01，执行 `await hit('撤销完成')`。从「今日待办」确认原卡返回。每步按技能只读查询，原 ID 恢复 open，Verify-02 不变。

## Gotchas

可访问性树可能包含收起卡片的操作。长按必须命中实际可见按钮。只有一张卡时无法验证跨目标切换。
