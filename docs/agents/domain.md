# Domain Docs

Gboard 是单上下文仓库。工程技能在探索代码库时按如下规则消费本仓库的领域文档。

## 探索前先阅读

- 仓库根目录的 **`GLOSSARY.md`**：领域对象、单窗口视角与交互组件的唯一术语来源。
- **`docs/adr/`**：阅读与即将改动区域相关的 ADR，先看 frontmatter 的 `status` 判断它是否已被部分取代。

## 文件结构

```
/
├── GLOSSARY.md
└── docs/
    ├── adr/
    └── research/
```

## 使用术语表中的词汇

当输出内容涉及领域概念命名时（如 issue 标题、重构提案、假设描述、测试名称），使用 `GLOSSARY.md` 中定义的术语，不要漂移到术语表明确规避的同义词。

如果所需的概念尚未出现在术语表中，说明要么你在引入项目未使用的自造词（需重新考虑），要么确实存在领域模型缺口（记录下来留待 `/domain-modeling` 处理）。

## 标出 ADR 冲突

如果你的输出与既有 ADR 相矛盾，请明确指出，不要静默覆盖：

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
