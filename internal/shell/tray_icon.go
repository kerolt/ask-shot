package shell

import _ "embed"

// 托盘图标都从 build/appicon.png 的扫描框字形生成，尺寸 44×44。
// macOS 用黑白模板图，由系统按亮暗外观着色；Windows 用彩色原图，深色任务栏上也能看见。
//
//go:embed assets/trayicon.png
var trayTemplateIconPNG []byte

//go:embed assets/trayicon-color.png
var trayColorIconPNG []byte
