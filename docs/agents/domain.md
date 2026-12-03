# Domain Docs

工程技能在探索代码库时应按如下规则消费本仓库的领域文档。

## 探索前先阅读

- 仓库根目录的 **`GLOSSARY.md`**，或
- 若仓库根目录存在 **`GLOSSARY-MAP.md`**：它会指向各上下文独立的 `GLOSSARY.md`，请阅读与当前主题相关的部分。
- **`docs/adr/`**：阅读与即将改动区域相关的 ADR。在多上下文仓库中，还需检查 `src/<context>/docs/adr/` 下的上下文级决策文档。

如果上述文件尚不存在，**静默继续即可**。不要提示缺失，也不要建议预先创建；`/domain-modeling` 技能（可通过 `/grill-with-docs` 和 `/improve-codebase-architecture` 触发）会在术语或架构决策真正落定时按需创建它们。

## 文件结构

单上下文仓库（绝大多数仓库）：

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

多上下文仓库（根目录存在 `GLOSSARY-MAP.md`）：

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← 系统级决策
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← 上下文级决策
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用术语表中的词汇

当输出内容涉及领域概念命名时（如 issue 标题、重构提案、假设描述、测试名称），使用 `GLOSSARY.md` 中定义的术语，不要漂移到术语表明确规避的同义词。

如果所需的概念尚未出现在术语表中，说明要么你在引入项目未使用的自造词（需重新考虑），要么确实存在领域模型缺口（记录下来留待 `/domain-modeling` 处理）。

## 标出 ADR 冲突

如果你的输出与既有 ADR 相矛盾，请明确指出，不要静默覆盖：

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
