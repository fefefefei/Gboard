// 由 scripts/design_tokens.py 从 DesignTokens/tokens.json 生成：跨端共享令牌唯一来源，禁止手改，漂移由 verify-architecture.py 逐字节比对拦截。

import CoreGraphics
import Foundation

public enum DesignTokens {
    /// radius.board：Desktop Board（桌面看板）外框圆角：AppKit 玻璃边界、裁切、缩放命中与 WebUI 卡片外框共享
    public static let boardCornerRadius: CGFloat = 28
    /// duration.themeFade：深浅色主题淡变时长：AppKit BoardThemeTransition 与 WebUI 主题过渡共享；缓动的具体表示各端本地（秒）
    public static let themeFadeDuration: TimeInterval = 0.42
    /// color.tag.default：默认 Tag 颜色：GboardCore 持久化种子与 WebUI 渲染回退、预览种子共享
    public static let tagDefaultColor: String = "#8E8E93"
}
