<p align="center"><img src="Resources/icon.png" width="160" alt="Gboard"></p>

<h1 align="center">Gboard</h1>

<p align="center">面向 macOS 个人的轻量事件驱动桌面看板，用于实时展示并直接操作固定周期触发及临时创建的个人事项。</p>

## Gboard 是什么

Gboard 是一块常驻在 macOS 桌面层的事件看板：贴着桌面显示，不占 Dock，也不挡住窗口。每天或每周重复的事项交给 Rule（循环规则），它会自动生成当天的 Event（事件）；只做一次的事，随手加成 Ad-hoc Event（临时轻量事件）。每个 Event 带一个 Tag（标签），用颜色和图标区分，一眼就能认出。在任何应用里按 ⌃⌥Space 都能把它呼到最前，看完就走。所有数据只存在本机，运行时不访问网络。

## 安装

需要 macOS 15 或更高版本，以及 Apple silicon 芯片。

1. 从 [Releases](https://github.com/fefefefei/Gboard/releases/latest) 下载 `Gboard-v<版本>-macos-arm64.zip`。
2. 解压，把 `Gboard.app` 拖进「应用程序」文件夹。
3. 首次打开时，在「系统设置 › 隐私与安全性」点「仍要打开」。

应用使用自签证书签名，没有经过 Apple 公证，所以首次打开需要这一步。每个版本的校验值见该版本的发布说明。

## 相关链接

- [Releases](https://github.com/fefefefei/Gboard/releases)
- [Issues](https://github.com/fefefefei/Gboard/issues)
