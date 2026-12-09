---
name: verify
description: "Verify Gboard at runtime when asked to run or reproduce behavior, or before delivering core logic, bridge, system service, UI/UX, or animation changes under docs/development.md."
---

# Verify Gboard

按 [VERIFICATION_STANDARDS.md](../../../VERIFICATION_STANDARDS.md) 确定覆盖范围、证据和裁决。

1. **定范围。** 主 Agent 确认基准、被测提交和真实用户入口。交付门禁验证拟交付的干净提交。按用户要求验证未提交改动时，记录 HEAD、暂存与未暂存差异、相关未跟踪文件及其内容摘要；验证期间使用同一份快照。分轮取证时给每轮分配独立目录 `build/verify/<run-id>/`。
2. **派发。** 主 Agent 将快照、验证范围和证据目录交给独立上下文子 Agent。验证者保持源码和测试只读。缺陷修复使用同一场景验证修复前和修复后两个版本。
3. **执行并取证。** 通过 `scripts/test.sh` 运行受影响检查。WebUI 可用无缓存的 `python3 scripts/preview.py --port <port>`；涉及原生窗口、桥接或系统服务时使用 `bash scripts/run-dev.sh` 或实机。XCTest 使用 `.test` 身份。实跑使用 `.dev` 身份和 `Gboard-Dev/` 数据目录，等到本轮的 `[GBOARD_READY]` 再操作。按 Standard 记录每项场景、裁决和证据，原始日志与截图留在本轮目录。
4. **清场并回传。** 在通过、失败或中断时，终止本轮启动的进程，清理本轮创建的临时文件，保留证据和清场记录。子 Agent 向主 Agent 只用纯文本列出失败项和无法验证项。每项写明场景、复现步骤、预期、实际或缺失能力，以及证据位置。没有问题时回复「未发现问题」。完整验证记录留在本轮证据目录。
5. **人工交付。** 主 Agent 在向用户报告验证结果时，读取各轮记录并生成单页自包含 HTML `build/verify/<run-id>/report.html`，按 Standard 补齐证据和仍需人工终审的项目，并把报告链接交给用户。返工与重验按 [开发流程](../../../docs/development.md#verification) 执行。
