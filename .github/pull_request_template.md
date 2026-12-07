## Summary

Closes #

说明原来的问题及修改后的行为。

## Evidence

- 测试契约：新增或修改测试时，说明其保护的真实缺陷或外部契约；无测试改动可删除。
- 临时探针清理：确认未落在 seam 上的探索探针与脚手架测试已在提交前删除。
- 本地验证：填写定向与全量验证结果，如 `bash scripts/test.sh static`、`bash scripts/test.sh unit [Class[/method] ...]`。
- 实机验收：列明待人工实机验收项；无改动界面可删除。

GitHub Full CI 必须通过后才能合并。
