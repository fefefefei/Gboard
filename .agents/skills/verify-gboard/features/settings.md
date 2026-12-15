# 应用设置

用户可切换外观，并通过原入口或 Esc 返回先前视角。

## Sub-features

- settings.return — 通过齿轮和 Esc 分别返回。
- settings.theme — 切换深浅色，重开后核对选择。

## How to get to it (user POV)

在今日、计划或归档点击顶栏齿轮「设置」。有逾期事件时也从逾期视角进入。

## Driving it with Computer Use

Preconditions: 记下起始视角和外观选项。逾期入口需已有逾期事件。

- **入口。** 执行 `await hit('设置')`，确认「录制全局快捷键」「外观」可见。重复点击设置，确认返回原视角。再次进入，执行 `await app.pressKey('Escape')` 并读取最新树，确认返回。
- **外观。** 进入设置，依次点击「深色」「浅色」，检查看板外观和选中项。关闭后重开，确认保留最后一项，恢复原选项。

## Gotchas

空库没有逾期事件，无法据此证明从逾期返回。验证实例覆盖了全局快捷键，不能用它证明正式版的默认键位。
