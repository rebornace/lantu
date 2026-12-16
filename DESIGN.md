---
name: "云图 LanhuCraft 设计系统"
description: "自托管的设计交付工作台：纸白底、发丝线分栏、13px 界面字、品牌蓝标“当前”、琥珀色只用来提醒"
colors:
  brand: "#2878ff"
  brand-hover: "#4e95ff"
  brand-active: "#1957d2"
  brand-active-hover: "#14429f"
  brand-tint: "rgba(40, 120, 255, 0.1)"
  select-blue: "#0092fe"
  amber-ink: "#9a4f06"
  amber-band: "#fff7e6"
  amber-badge-bg: "#fdebd3"
  page: "#ffffff"
  ink: "#1f2126"
  ink-soft: "#475467"
  ink-secondary: "#667085"
  code-ink: "#344054"
  line: "#eeeff1"
  border: "#e4e4e5"
  scroll-thumb: "#d5d9e0"
  chip: "#f2f4f7"
  field: "#f9fafb"
  ref-ground: "#f7f8fa"
  canvas: "#f0f2f5"
  error: "#ea4f3d"
  code-key: "#70109a"
  code-string: "#067647"
  code-number: "#1d4ed8"
typography:
  title:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "13px"
    fontWeight: 600
    lineHeight: "20px"
  body:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "13px"
    fontWeight: 400
  body-strong:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "13px"
    fontWeight: 500
  label:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "18px"
  badge:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "18px"
  stat:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "15px"
    fontWeight: 600
  page-bar:
    fontFamily: '"PingFang SC", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans GB", "Source Han Sans", "Noto Sans CJK Sc", "Microsoft YaHei", "Microsoft Jhenghei", sans-serif'
    fontSize: "14px"
    fontWeight: 500
  code:
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "20px"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "50px"
spacing:
  space-2: "4px"
  space-3: "8px"
  space-4: "11px"
  space-5: "12px"
  space-6: "16px"
  space-8: "24px"
  space-9: "32px"
  space-10: "40px"
components:
  button-primary:
    backgroundColor: "{colors.brand-active}"
    textColor: "{colors.page}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.brand-active-hover}"
  button-secondary:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "32px"
  button-secondary-hover:
    backgroundColor: "{colors.field}"
  icon-button:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    size: "32px"
  icon-button-hover:
    backgroundColor: "{colors.chip}"
  icon-button-pressed:
    backgroundColor: "{colors.brand-tint}"
    textColor: "{colors.brand}"
  chip:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 8px 0 10px"
    height: "32px"
  chip-open:
    backgroundColor: "{colors.chip}"
  segment:
    backgroundColor: "{colors.chip}"
    rounded: "{rounded.sm}"
    padding: "2px"
  segment-option:
    textColor: "rgba(31, 33, 38, 0.68)"
    typography: "{typography.body}"
    rounded: "{rounded.xs}"
    padding: "0 11px"
    height: "26px"
  segment-option-active:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
  menu-item:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "32px"
  menu-item-checked:
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
  popover:
    backgroundColor: "{colors.page}"
    rounded: "{rounded.md}"
    padding: "16px"
    width: "340px"
  popover-menu:
    backgroundColor: "{colors.page}"
    rounded: "{rounded.md}"
    padding: "10px"
    width: "328px"
  file-tab:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body}"
    rounded: "4px 4px 0 0"
    padding: "0 12px"
  file-tab-active:
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
  count-badge:
    backgroundColor: "{colors.amber-badge-bg}"
    textColor: "{colors.amber-ink}"
    typography: "{typography.badge}"
    rounded: "50px"
    padding: "0 5px"
    height: "18px"
  notice:
    backgroundColor: "{colors.amber-band}"
    textColor: "{colors.amber-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
  stat-value:
    textColor: "{colors.ink}"
    typography: "{typography.stat}"
  page-tab:
    typography: "{typography.page-bar}"
    width: "72px"
    height: "48px"
  page-tab-active:
    textColor: "{colors.brand}"
---

# Design System: 云图（LanhuCraft）

## Overview

**Creative North Star: "灯箱台"**

云图是给前端和设计师用的操作型工具：对着一张设计稿量间距、取切图、拿代码。界面的本分是退到设计稿后面。整套视觉可以想成一张灯箱的白面——设计稿是屏幕上唯一浓艳的东西，界面自己只有纸白、发丝线和两种有含义的颜色。品牌蓝说的是“这是当前的、选中的”；琥珀色说的是“看这里”。其余一切都是墨色的深浅。界面字是 PingFang SC 系统栈，工作区里以 13px 为基准，层级靠字重和留白拉开，不靠加大字号。

代码工作台是这套语言目前最完整的一次表达。它把标注页的「代码」视图做成一张三栏的对读台：左边是设计图，中间是带文件页签的编辑器，右边是概览。三栏之间只用 1px 发丝线分隔，静止时没有任何东西浮起；只有盖在别的内容之上的层才带阴影。一条选中贯穿三栏：在设计图上点一个图层，它在代码里对应的行被琥珀色带标出、文件页签上出现命中计数、概览显示它的位置和大小；反过来，鼠标停在一行代码上，设计图上对应的图层被虚线框出。负责人在三个方案里确认了这个方向；被它替换掉的旧布局——画布居中、设置散成漂浮的工具条、一个文件一张各自滚动的卡片——不再沿用。

**依据、覆盖范围与标记。** 本文对应 2026-12-12 14:28 的源码（`project.css` 13642 行、`project.js` 16880 行），每个数值都到源码里核对过。`.impeccable/review/` 下的截图取自同日 13:29 的一版，比源码旧：那之后改动的几处（主按钮的颜色、提醒条的颜色、代码换行、页签动效、圆角收进刻度、概览栏映射入口改成链接）只按源码核对，没有截图可对。方向契约（`.impeccable/surfaces/public-index-html.md`）写的是意图，与实现不一致的地方以实现为准。文中有两种标记。**【既有】** 指全站或标注页原来就有、工作台沿用的约定，主要出处是 `public/styles/theme.css` 的令牌和 `public/styles/project.css` 里的既有规则。**【工作台】** 指这次代码工作台新引入的东西，出处是 `project.css` 末尾的 code workbench 一节、`public/index.html` 里的 `#pjCodeStage` 和 `public/project.js` 里的 code workbench 一节。核对范围限于标注页和代码工作台；工作台首页、管理后台、分享页的样式表只看过令牌声明和引用次数，那里的组件没有逐一核对，引用时要当心。“灯箱台”这个名字是文档员根据产品文档和方向契约归纳的，还没有请负责人确认。

**Key Characteristics:**
- 纸白的面，用 1px 发丝线分栏；静止时全平，只有浮在内容上的层带阴影。
- 品牌蓝只说“当前 / 选中 / 按下”，琥珀色只说“看这里”，其余是墨色的深浅。
- 界面字 13px、PingFang SC 系统栈，强调靠字重（500、600）；等宽字只给代码和数据。
- 一行 32px 高的控件：按钮、芯片、图标按钮都是 32px，托盘里的分段选项是 26px。
- 一条选中贯穿设计图、代码和概览；按下、选中、展开这些状态写在 ARIA 属性上。
- 选区、光标、滚动条、焦点环这些浏览器默认表面都从调色板里取色。
- 窗口变窄时，侧栏变成由图标按钮开关的浮层，编辑器始终占满剩余宽度。

## Colors

调色板是一个蓝、一个琥珀、一组略带蓝的冷灰。蓝是品牌的，也是全部“当前 / 选中”的状态；琥珀只出现在要人看一眼的地方；灰色的文字和底色出自同一族，靠深浅分档。

令牌声明在 `public/styles/theme.css` 的 `:root` 里。标注页的样式表和工作台几乎全部写与令牌等值的字面值（整个 code workbench 一节只引用了一次 `var(--font-ui)`）。新界面写变量或写同样的字面值都有先例，要紧的是数值本身。

### Primary

- **品牌蓝** (#2878ff) `brand`【既有，`--color-brand`】：全站品牌色。在工作台里它是文件页签下的 2px 下划线、按下或展开的图标按钮上的图标、语言菜单里的对勾、代码区的光标、鼠标停在代码行上时设计图上那个虚线框，以及空状态插图的主色。它不承载文字（见下面的规则）。
- **浅品牌蓝** (#4e95ff) `brand-hover`【既有，`--color-brand-hover`】：标注页页头「分享」按钮的悬停色（变浅）。工作台没有用到它。
- **深品牌蓝** (#1957d2) `brand-active`【既有令牌 `--color-brand-active`；工作台把它用作所有蓝字和主按钮的填充色】：工作台主按钮的填充、蓝描边按钮的描边和文字，以及白底上所有蓝色文字——概览栏的文字链接、提醒条里的动作链接、状态栏和设计栏栏脚里的「取消选中」。
- **深品牌蓝的悬停色** (#14429f) `brand-active-hover`【工作台】：工作台主按钮悬停时再深一档。白字压在它上面是 9.09:1。
- **品牌蓝淡层** (rgba(40, 120, 255, 0.1)) `brand-tint`【既有 `--color-brand-tint`；工作台首次把它用作按下状态】：图标按钮被按下或展开时的底色，上面压品牌蓝的图标。
- **标注蓝** (#0092fe) `select-blue`【既有，标注页】：设计图上选中图层的 1px 实线框，以及鼠标掠过别的图层时的 1px 虚线框。它是标注页“量取”用的蓝，比品牌蓝亮；代码工作台原样继承，没有另画一套。

### Secondary

琥珀是第二强调色，但不是装饰色：它的每一处都在说“这里需要你看一眼”。它只有一纸一墨两个主色，提醒条和命中行用的是同一对。方向契约里写的 `#b25e09` 没有落地，实际是下面这三个。

- **琥珀墨** (#9a4f06) `amber-ink`【工作台】：命中行的行号（600 字重）、「绝对定位」统计不为 0 时的数值、文件页签上计数胶囊的文字、「要留意」提醒条里的整句文字。
- **命中浅杏** (#fff7e6) `amber-band`【既有，标注页已有；工作台沿用】：选中图层在代码里对应的整行底色，也是「要留意」提醒条的底色。琥珀墨压在它上面是 5.64:1。
- **计数杏底** (#fdebd3) `amber-badge-bg`【工作台】：文件页签上计数胶囊的底色。

### Tertiary

没有第三种强调色。代码着色是功能色，单列在后面。

### Neutral

- **纸白** (#ffffff) `page`【既有，`--color-page`】：所有面板、页头、按钮的底色。
- **墨色** (#1f2126) `ink`【既有，`--color-text`】：正文与图标，白底上 16.11:1。
- **深灰蓝** (#475467) `ink-soft`【既有，标注页已有】：灰色底上的说明文字——灰色提醒条、设计变量里的色值标签、图层类型图标。比次要文字深一档，为的是在浅灰底上站得住。
- **灰蓝** (#667085) `ink-secondary`【既有，标注页已有；工作台大量使用】：次要文字——行号、位置计数、菜单的栏目标题、提示语、状态栏、统计项的名称。白底上 4.97:1，是文字在白底上允许的最浅一档。
- **代码墨** (#344054) `code-ink`【既有，标注页已有】：代码正文的颜色。
- **发丝线** (#eeeff1) `line`【既有，`--color-line`】：所有分栏线和分节线。
- **描边灰** (#e4e4e5) `border`【既有，`--color-border`】：描边按钮的 1px 边框。
- **滚动条滑块** (#d5d9e0) `scroll-thumb`【工作台】：只用于编辑器和概览栏的滚动条滑块（细滚动条，10px 宽，带一圈纸白的边）；`scrollbar-color` 的简写里也是它配纸白。它不做别的用。
- **托盘灰** (#f2f4f7) `chip`【既有，`--color-chip`】：分段控件的托盘底；也是图标按钮、芯片、菜单项、画板名的悬停底。
- **浅底灰** (#f9fafb) `field`【既有，`--color-field`】：描边按钮和文件页签的悬停底、编辑器状态栏的底、灰色提醒条的底。
- **参考栏底** (#f7f8fa) `ref-ground`【既有，标注页已有；工作台用作设计栏的底色】：代码工作台里设计图所在那一栏的底色，比画布灰更浅，让设计图读起来像一张放在旁边的参考；也是代码行的悬停底。
- **画布灰** (#f0f2f5) `canvas`【既有，产品承诺】：标注页画布的底色。
- **警示红** (#ea4f3d) `error`【既有，`--color-error`】：危险动作的文字（退出登录）和浅红底上的危险按钮。代码工作台没有用到。

另有一个只出现一次的值：禁用态的图标用 #c2c8d2【工作台】。还有一种黑不属于调色板：窄屏下分段控件右缘那 24px 渐隐是遮罩（`mask-image` 里的 `linear-gradient(90deg, #000 …, transparent)`），只用到不透明度——遮罩一律用不透明的黑，遮罩里的黑不是颜色。

### Code Syntax

代码区的语法着色只有四类，每类一个颜色【工作台】。标注面板的代码块是另一套取值（绿 #388e3c、橙红 #ff3d00、灰 #8d929b），这是既有的不一致，这里不把它写成规则。

- **键名紫** (#70109a) `code-key`【标注页已有】：标签名、选择器、属性名。
- **字符串绿** (#067647) `code-string`：引号里的字符串。
- **数字蓝** (#1d4ed8) `code-number`：数字。源码里的说明是“数字改用蓝色，琥珀只留给‘看这里’”，所以代码里的数字不用琥珀。
- **注释灰**：`ink-secondary`，`//` 注释。

### Named Rules

**The One Look-Here Rule.** 琥珀色只有一个意思：“看这里”。它只用在选中图层在代码里的行、文件页签上的命中计数、不为 0 的「绝对定位」统计和「要留意」的提醒上。它不做装饰，不表示成功、错误或任何第三种含义；一个屏幕上琥珀色越多，每一处就越不值钱。

**The Deep-Blue Text Rule.** 蓝色承载文字时用深品牌蓝，不用品牌蓝。白底上的蓝字：品牌蓝只有 4.02:1，深品牌蓝有 6.30:1。蓝底上的白字同理，所以工作台的主按钮用深品牌蓝填充。品牌蓝留给 2px 下划线、图标、框线和淡层。

**The Grey Floor Rule.** 文字在白底上最浅到灰蓝为止（4.97:1）。在托盘灰的底上它刚好压线（4.51:1），所以托盘灰上不要再放更浅的字。比它再浅的只有禁用态：整体 45% 不透明，或者图标用 #c2c8d2。

## Typography

**Display Font:** 无。这是操作型工具，标注页和代码工作台里没有任何展示级文字。
**Body Font:** PingFang SC 系统栈（`--font-ui`）【既有，产品承诺】
**Label/Mono Font:** 代码和数据用等宽栈 `ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`【工作台】。标注面板里的代码块仍是另一套等宽栈 `"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace`【既有】。

**Character:** 界面字是一套中性的中文系统字，全部层级压在 11px 到 15px 之间，靠字重和颜色分档。等宽字只在代码和从代码里读出来的值上出现。读起来像一件量具：小、密、稳。

### Hierarchy

- **Title** (600, 13px, 20px 行高): 工作台概览栏的分节标题——布局统计、要留意、设计变量、组件映射、选中图层【工作台】。标注面板自己的分节标题是另一档：14px、500 字重、40px 行高【既有】。两档并存，没有统一。
- **Body** (400, 13px): 工作区的界面默认字号——按钮、芯片、菜单项、文件页签、链接、分段选项【工作台】。页根的默认字号是 14px【既有】。
- **Body 强调** (500, 13px): 当前画板名、选中的文件页签、勾选的菜单项、键值对里的值、状态栏里选中图层的名字。
- **Label** (400, 12px, 18px 行高): 说明性文字——位置计数、菜单的栏目标题、提醒条、提示语、状态栏、色值和图层路径。
- **Badge** (500, 11px, 18px 行高): 只用在文件页签的计数胶囊里。
- **Stat** (600, 15px, 等宽数字): 布局统计里的数值。
- **Page bar** (500, 14px): 标注页页头上的字——「标注 / 代码」页签和画板标题【既有】。
- **Code** (400, 12px 等宽, 20px 行高): 编辑器的正文和行号。制表宽度 2。长行默认在编辑器边缘自动换行；选项里可以切成不换行、横向滚动。

正文没有固定的行长：这是工具界面，不是长文。

### Named Rules

**The 13px Baseline Rule.** 工作区里的界面文字是 13px。往下降只有一档 12px，只给说明、注释和状态；11px 只存在于 18px 高的计数胶囊里。强调靠字重（500、600），不靠加大字号；唯一更大的字是统计数值（15px）。

**The Mono-Is-Data Rule.** 等宽字只用于代码和从代码里读出来的值（色值、令牌名）。文件页签、文件名、状态栏和标签都用界面字面；不要用等宽字营造“技术感”。

**The Tabular Numerals Rule.** 会变的数字——计数、尺寸、坐标、行数、进度——一律用等宽数字（`font-variant-numeric: tabular-nums`），刷新时才站得住。

## Layout

标注页是固定占满整个视口的一屏【既有】：页面自己不滚动，顶上一条页头，下面每个面板各自滚动。

**页头**【既有】: 49px 高，含底部 1px 发丝线（窗口宽度不超过 767px 时是 52px，此时画板标题不显示）。左边是关闭、画板标题和「标注 / 代码」页签，右边是标注工具、缩放、更多、交互原型、分享和帮助。进入代码视图后，标注用的工具（历史记录、图层、评论、测量、切图、取色等）不再显示，页头留下缩放、更多、交互原型、分享和帮助；标注面板、侧栏开关、面包屑和右下角的「标注」悬浮按钮也一并隐藏。

**工作台**【工作台】: 页头下面是一条工作台页头，内容行 48px，加 1px 发丝线共 49px；窄屏折行后，脚本量出它的实际高度写进 `--pj-code-head`，下面的栏按这个高度排。再往下一共三栏：

| 栏 | 1360px 及以上 | 1200–1359px | 768–1199px | 767px 及以下 |
| --- | --- | --- | --- | --- |
| 设计图 | 300px | 264px | 1019px 及以下默认隐藏，打开时是 300px 的浮层 | 同左 |
| 编辑器 | 占满剩余宽度 | 占满剩余宽度 | 占满剩余宽度 | 占满剩余宽度 |
| 概览 | 280px | 264px | 1179px 及以下是从右侧滑入的浮层，280px | 浮层，最宽 300px |

**工作台页头**【工作台】从左到右五组：导航组（页面列表按钮、上一张、画板名、下一张，间距 2px）；居中的分段控件组（组与组相距 8px）；选项芯片；操作组（复制、下载，间距 8px）。左右内边距各是 8px 和 16px，组与组之间 10px。在「图层」模式下，语言和样式两组分段控件让位给一个语言芯片。窗口不超过 1019px 时页头折成两行：第一行是导航、两个栏开关、选项芯片和操作，第二行是横向滚动的分段控件（滚动条隐藏，右缘 24px 渐隐）。不超过 767px 时折成三行：画板导航和栏开关、选项芯片和操作、分段控件。

**设计栏**【工作台】: 40px 的栏头（「设计图」和它的尺寸）、中间是底色更浅的画布、40px 的栏脚。没有选中图层时栏脚是一句提示；选中后换成图层的名字和路径，右端一个「取消选中」。栏头栏脚左右内边距 16px，整栏右缘一条通高的发丝线。

**编辑器**【工作台】: 40px 的文件页签条（左右内边距 12px）、代码区、32px 的状态栏（左右内边距 16px）。

**概览栏**【工作台】: 左右内边距 16px，底部 20px。每一节上下各 16px，节与节之间一条发丝线。布局统计和设计变量都是两列网格：统计的列距 16px、行距 8px，色板的列距 12px、行距 8px。

**间距刻度**【既有】: `theme.css` 声明了 `--space-*` 一列，其中被实际用到的步长是 4、8、11、12、16、24、32、40px。工作台另外用了几个紧凑值：2px（分段托盘的内缩）、6px（小间隔）、10px（组间距和紧凑边距）、14px（按钮的左右内边距）、20px。

**断点**【工作台引入 1359 / 1179 / 1019；767 是标注页既有的断点】:

- 不超过 1359px：设计栏和概览栏都收到 264px；画板名最宽 180px。
- 不超过 1179px：位置计数隐藏，画板名最宽 120px；概览栏离开这一行，变成从右侧滑入的浮层，由页头的「概览」图标按钮开关。
- 不超过 1019px：页头折成两行；设计栏默认隐藏，由「设计图」图标按钮开关，打开时画布带着向右的阴影浮出，栏头和栏脚作为透明浮层盖在上面。
- 不超过 767px：页头折成三行；画板名撑满一行；概览浮层最宽 300px（且不超过窗口宽度减 32px）；状态栏的间距收到 8px、左右内边距 12px。

标注页其余部分用的是另一组断点（900、760、1180、1023 等），`theme.css` 里还有一个 `--layout-break: 1039px`。全站的断点并不统一，1179 和既有的 1180 只差 1px。

**空状态**【工作台】: 设计稿没有图层数据时，编辑器区域正中是一段居中的说明，最宽 420px；页签条、状态栏、概览栏和设计栏的栏脚隐藏，复制与下载禁用，设计栏保留——它正是这段话所说的那张图。

**层级**【工作台，另注明者除外】: 工作台整体在第 25 层；概览浮层 4；选项面板 6；窄屏时画布 30、设计栏的栏头栏脚 31；语言菜单 40。画板列表在 30 层、页头在 72 层【既有】。

### Named Rules

**The Hairline Rule.** 面板之间用 1px 发丝线分隔，不留沟槽，不给静止的面板另上底色；每一栏自己滚动，页面不滚动。

**The Pane-Becomes-Overlay Rule.** 窗口变窄时，侧栏不去挤编辑器，而是离开这一行，变成由页头图标按钮开关的浮层；按钮的按下状态就是它开着的标志。

## Elevation & Depth

这套系统是混合式的，但非常克制。静止的界面全平：面板都是纸白，靠 1px 发丝线和几档冷灰区分，没有任何阴影。阴影只有一个含义——这一层盖在别的内容上面，是可以开关、会消失的。在阴影之外，深度靠色调层叠：托盘灰、浅底灰到纸白，越靠上越白。

### Shadow Vocabulary

所有阴影都用略带蓝的墨色 `rgba(29, 41, 57, …)`，都带偏移和柔化半径【既有惯例】。

- **浮层** (`box-shadow: 0 8px 28px rgba(29, 41, 57, 0.16)`)【工作台】: 盖在内容上的弹出面板——选项面板和语言菜单。
- **右侧滑入的概览** (`box-shadow: -8px 0 28px rgba(29, 41, 57, 0.14)`)【工作台，1179px 及以下】: 概览栏离开这一行之后。
- **左侧浮出的设计图** (`box-shadow: 8px 0 28px rgba(29, 41, 57, 0.14)`)【工作台，1019px 及以下】: 设计栏打开时画布的右边。
- **浮起的分段选项** (`box-shadow: 0 1px 2px rgba(29, 41, 57, 0.1)`)【既有】: 托盘里选中的那个白色选项。
- **浮动的列表面板** (`box-shadow: 0 6px 18px 1px rgba(29, 41, 57, 0.14)`)【既有】: 工作台里打开的画板列表沿用了标注页的浮层面板。
- **色板描边** (`box-shadow: inset 0 0 0 1px rgba(31, 33, 38, 0.14)`)【工作台】: 14px 的色块内缩一圈细边，让白色和浅色的色值也有轮廓。这是描边，不是深度。

### Named Rules

**The Shadow Means Floating Rule.** 静止的面没有阴影。阴影只给盖在别的内容上面的层；凡是带阴影的东西，都是可以开关、会消失的。

**The Border-Or-Shadow Rule.** 同一条边上，边框和阴影只声明一个：浮层只用阴影，描边控件只用边框。

## Shapes

圆角刻度是既有的五档【既有】: 4px、6px、8px、12px 和胶囊（`--radius-xs / sm / md / lg / pill`）。工作台的用法很收敛：控件一律 6px（按钮、图标按钮、芯片、菜单项、提醒条、图层类型图标）【工作台】；浮层一律 8px（选项面板、语言菜单）【工作台】；托盘里的分段选项 4px【既有】。工作台没有用到 12px。胶囊（50px，`--radius-pill`）给的是条状和全圆的小件：文件页签的 2px 下划线、18px 高的计数胶囊、两处滚动条滑块；色块是 4px，文件页签的上角也是 4px。工作台区段里没有刻度之外的圆角值。

胶囊是标注页页头的既有款式：「分享」是 40px 高的胶囊按钮。工作区的按钮没有沿用胶囊。

边有三种。分隔是 1px 发丝线。描边控件是 1px 描边灰。设计图上的选中框是 1px 实线的标注蓝，宽度按缩放比例折算，所以在任何缩放下屏幕上都是 1px【既有】。

长文本一律省略号：画板名、文件页签名、芯片的值、色值、状态文字。唯一的裁剪是窄屏下横向滚动的分段控件右缘那 24px 渐隐。

### Named Rules

**The 6-And-8 Rule.** 工作区的控件圆角 6px，浮层 8px，托盘里的分段选项 4px。胶囊（50px）只给条状和全圆的小件：页签下划线、计数胶囊、滚动条滑块；标注页页头的「分享」也是胶囊。工作区的按钮不用胶囊。

## Components

### Buttons

工作区的按钮轻、平、不抢眼：静止时只有一道描边或一块品牌蓝，悬停换一层很浅的底。

- **Shape:** 轻圆角（6px），32px 高【工作台】。标注页页头是另一套：48px 见方的图标按钮和 40px 高的「分享」胶囊【既有】。
- **Primary:** 深品牌蓝填充、白字、同色的 1px 边框、左右内边距 14px、13px 常规字重，图标 14px、与文字相距 6px（`.pj-code-btn.is-primary`）【工作台】。工作台页头只有这一个主按钮：右侧的「下载代码包」，在「图层」模式下改名为「下载片段」。
- **Hover / Focus:** 悬停再深一档（`brand-active-hover`）【工作台】。标注页页头的「分享」是另一颗主按钮：品牌蓝填充、悬停变浅为浅品牌蓝【既有】。同一屏上两颗主按钮的蓝并不相同，没有统一。键盘焦点沿用全站焦点环【既有】：2px 的 `rgba(40, 120, 255, 0.45)`，向外扩 2px；在会裁剪的条里（文件页签、菜单项、代码区）改成向内缩 2px。
- **Secondary:** 纸白底、1px 描边灰、墨色文字，尺寸与主按钮相同（「复制」）；悬停底色换成浅底灰。
- **Text link:** 深品牌蓝、13px，平时没有下划线，悬停出现下划线并下沉 2px。
- **Disabled:** 整体 45% 不透明，鼠标不变手形；图标按钮的禁用是图标变成 #c2c8d2、没有悬停底。到头了的上一张 / 下一张箭头就是这样。
- **蓝描边按钮:** 1px 深品牌蓝描边、白底、深品牌蓝文字（`.pj-code-map-create`）【工作台】：「组件映射」页签里的「建立组件映射」和「去选一个编组」。悬停底色是很浅的蓝 #f5f9ff。

### Chips

芯片是一个带折叠箭头的文字按钮，用来收起一组长选项。

- **Style:** 32px 高、6px 圆角、左右内边距 10px 和 8px、13px、等宽数字；右端一个 16px 的箭头，颜色是灰蓝。悬停和展开时底色换成托盘灰【工作台】。
- **Options:** 「px · 自动布局」芯片展开一个选项面板（见下）。语言芯片前面带一个灰蓝的「语言」字样，后面是当前语言，最宽 220px，超长省略。
- **Off:** 在「图层」模式选了移动端语言时，「px · 自动布局」芯片整体变淡到 55%，提示它不再是一项生效中的设置；它仍可打开看说明，悬停和展开时恢复不透明。
- **Count badge:** 文件页签上的命中计数是 18px 高的杏色胶囊，11px、500 字重的琥珀墨文字，左右内边距至少 5px，等宽数字【工作台】。

### Cards / Containers

工作台里没有卡片。容器就是栏和节，靠发丝线分开。唯一带圆角和阴影的容器是浮层：选项面板（340px 宽、内边距 16px、8px 圆角）和语言菜单（328px 宽、内边距 10px、8px 圆角、两等分栏、栏间距 4px）【工作台】。

### Inputs / Fields

代码工作台没有自由文本输入：所有选择都走分段控件、芯片和菜单。标注页既有两种输入样式并存——命名对话框的输入框（40px 高、1px 描边灰、6px 圆角、浅底灰底、13px，聚焦时边框变品牌蓝并去掉焦点环）和设置行里 28px 高的白底选择器（描边 #d0d5dd）。本文不为输入框立规则。

### Navigation

- **Page tabs**【既有】: 页头里的「标注 / 代码」是一对 72×48px 的页签，14px、500 字重。当前页签是品牌蓝的字加一条 28px 宽、2px 高的下划线。未选中的页签字色是 30% 的墨色，非常淡（白底上约 1.9:1）——这是既有的状态，本次没有改，不要把这个淡度当成次要文字的标准。
- **Board navigator**【工作台】: 页面列表按钮、上一张、画板名、下一张。页面列表按钮和画板名都会展开画板列表；按钮被按下时是淡层底加品牌蓝图标。画板名 13px、500 字重，最宽 240px；旁边的位置计数是 12px、等宽数字的灰蓝。画板列表是浮层，盖在设计栏上，宽度不小于 264px，宽屏下与设计栏同宽；点一张就打开并收起列表。
- **File tabs**【工作台】: 一排只有上角是圆的（4px）页签，底边与编辑器齐平。未选中的页签是灰蓝的字，悬停变墨色并换浅底灰的底；选中的是墨色、500 字重，底边一条两端各缩进 10px 的 2px 品牌蓝下划线。页签名最宽 220px，后面可以带一个命中计数。页签条横向滚动，滚动条隐藏。页签支持左右方向键移动，只有选中的那个在 Tab 键顺序里。文件不变时页签按钮保留不重画，所以切换页签时下划线是从中间长出来的（120ms）。

### Segmented Control

分段控件是既有的控件，工作台用了一个更矮的变体。

- **Style:** 灰色托盘里并排几个文字选项【既有】。托盘 6px 圆角；选项 13px、4px 圆角，未选中时是 68% 的墨色，选中时是白底、墨色、带一层很浅的浮起阴影。
- **Size:** 标注页原来的托盘内缩 3px、选项 32px 高；工作台的托盘内缩 2px、选项 26px 高、左右内边距 11px【工作台】。悬停时字色变成墨色。
- **State:** 选中状态写在 `aria-pressed` 上。选项不随选中移动位置，键盘焦点不会丢。在「图层」模式选了移动端语言时，单位和布局两组会整体变淡到 45% 并停止响应，因为移动端片段不随它们变化。

### Menus

语言菜单是工作台里唯一的菜单【工作台】。

- **Style:** 固定定位的浮层，328px 宽（不超过窗口宽度减 24px），纸白、8px 圆角、浮层阴影。里面两等分栏，每栏一个 12px 的灰蓝栏目标题（网页、移动端），下面是 32px 高、6px 圆角的菜单项，13px、墨色。
- **State:** 悬停和键盘焦点都是托盘灰的底；键盘焦点另有一圈向内缩 2px 的 2px 品牌蓝轮廓。勾选的项是 500 字重，右端一个 16px 的品牌蓝对勾；未勾选的项对勾透明占位，所以文字对得齐。菜单项是 `menuitemradio`，勾选状态写在 `aria-checked` 上，只有勾选的那一项在 Tab 键顺序里。
- **Keyboard:** 用键盘打开芯片时，焦点直接落到勾选的项上。四个方向键和 Home、End 在项之间移动焦点，Tab 关闭菜单并把焦点还给芯片。
- **Placement:** 菜单按芯片在屏幕上的位置摆放——在芯片下方 8px、以芯片为中心，左右至少离窗口边缘 12px，下方放不下就翻到芯片上方。所以分段控件在窄屏上横向滚动时，菜单不会被裁掉。

### Popovers

选项芯片展开的选项面板【工作台】: 340px 宽、内边距 16px、8px 圆角、浮层阴影，右缘与芯片对齐，在芯片下方 10px。里面是三行“标签加分段控件”——「单位」（px、rem、vw、rpx）、「布局」（自动布局、绝对定位）和「换行」（自动换行、不换行）——行与行相距 10px，标签是灰蓝的 13px。下面一句 12px 的说明：默认说明单位、布局和换行会记在这个浏览器里；选了移动端语言时，说明换成移动端片段不随单位和布局变化，这时单位和布局两行变淡到 45% 并停止响应，换行仍然可用。

### Code Editor

- **Style:** 纸白底，12px 等宽字、20px 行高，代码墨。制表宽度 2。上下内边距 8px 和 12px【工作台】。
- **Wrapping:** 长行默认在编辑器边缘自动换行——源码里的说法是，代码在这里是被读的，不是被写的。在选项里切成「不换行」后恢复单行、横向滚动。
- **Lines:** 每一行左边是右对齐的行号，行号栏 44px 宽、灰蓝、不可选中，与折行后的代码顶对齐；行右端留 24px。悬停时整行换参考栏底的底色，底色有 120ms 的渐变。
- **Hit lines:** 选中图层在代码里对应的行整行铺命中浅杏，行号换成琥珀墨和 600 字重，色带是 120ms 渐入的。重新生成代码后这些行的位置变了，编辑器会把第一行滚到视野正中；窗口变小把正看着的命中行挤出视野时，它也会回来。
- **Browser surfaces:** 选区是 18% 的品牌蓝，光标是品牌蓝，滚动条 10px 宽、滑块 #d5d9e0 带一圈纸白的边。代码区可以聚焦，聚焦时是一圈向内缩的焦点环。
- **Empty file:** 还没有内容时是一段 13px、22px 行高的灰蓝提示（例如“在左侧设计图点一个图层”），内边距上下 48px、左右 40px，用界面字面。

### Status Bar

编辑器底部一条 32px 高的浅底灰状态栏，顶部一条发丝线，12px 灰蓝字，间距 16px【工作台】。左边是当前文件名和行数（等宽数字）；选中了图层时接着是“已选中”和墨色、500 字重的图层名，再一个深品牌蓝的「取消选中」；最右边是播报状态（`role="status"`），目前只有一句：读取形状图片的进度“正在读取形状图片 已完成数 / 总数”。放不下的文字右端省略。

### Overview Column

概览栏是一叠用发丝线分开的节，每节一个 13px、600 字重的标题【工作台】。「整页」模式下依次是：

- **布局统计:** 两列的“名称加数值”。名称 13px 灰蓝，数值 15px、600 字重、等宽数字。项有元素、行、列、文字、图片、绝对定位，有网格和列表时再加两项。「绝对定位」不为 0 时数值换成琥珀墨。
- **要留意:** 提醒列表，没有可提醒的就不出现这一节。琥珀色的提醒条（上下 8px、左右 10px 内边距，6px 圆角，12px、18px 行高）前面一个 14px 的叹号图标；条与条相距 6px。生成器放弃了的（落到绝对定位、重叠、旋转）用琥珀色，与命中行是同一对纸和墨；其中“全部改为绝对定位”是一个独占一行的深品牌蓝下划线链接。隐藏图层、尺寸为 0、远程图片这类只是说明的，用浅底灰的底和深灰蓝的字。文字照生成器的原话写，不润色。
- **设计变量:** 两列色板，最多 8 个颜色——14px 的圆角色块加等宽字的色值，12px 深灰蓝；下面“字号”“字体”两行键值对；最后一个深品牌蓝的链接「在 tokens.css 里查看」。
- **组件映射:** 已换成代码组件的处数，或一句说明，加一个深品牌蓝的文字链接（「查看组件映射」「建立组件映射」）；链接指向「组件映射」页签，窄屏的浮层会给它让路并把焦点带到页签上。

「图层」模式下只有两节：**选中图层**（28px 的圆角类型图标、500 字重的图层名、12px 的图层路径，下面类型、大小、位置三行键值对，最后一个链接回到标注页看这个图层）和**组件映射**。

### Design Column & Selection

- **Column:** 40px 的栏头（「设计图」加“宽 × 高”的尺寸，尺寸 12px、等宽数字）、底色为参考栏底的画布、40px 的栏脚【工作台】。栏脚在没有选中时是一句 12px 的提示：整页模式下是“点击图层，在代码里找到它”，图层模式下是“点击图层，查看它的代码片段”。选中图层后是它的名字（墨色、500 字重）和路径（灰蓝、12px），右端一个同样 12px 的深品牌蓝「取消选中」。
- **Selection**【既有】: 设计图上选中的图层套一个 1px 实线的标注蓝框，没有填充。标注页原本的角点手柄和名称标签在这一页是隐藏的，所以代码视图里也没有名称标签——图层名写在编辑器的状态栏和概览里。
- **Hover from code**【工作台】: 鼠标停在一行代码上，它所画的图层在设计图上套一个 1.5px 的品牌蓝虚线框，向外偏 1px。

### Empty State

设计稿没有图层数据时，编辑器区域正中出现一个 88×66 的线插图（品牌蓝的三个深浅）、一行 14px 的墨色标题和一段 13px、1.8 行高的灰蓝说明，全部居中，最宽 420px【工作台】。

### Icons

图标来自页面内联的 SVG 雪碧图，描边式、圆头圆角、跟随文字颜色（`currentColor`）【既有】。工作台的用法【工作台】: 图标按钮里 18px，折叠箭头和对勾 16px，按钮内和提醒条里 14px。

上一张和下一张这对箭头大小不一致（雪碧图里左边那个是 7×14、描边 1.8，右边是 5×10、描边 1.6），渲染出来左边的墨点大约是右边的两倍。这是既有的雪碧图问题，工作台第一次把它们并排放在一起；新的箭头对请画成一对。

### Code Workbench (signature)

代码工作台是这套设计语言里最有辨识度的组件，值得整体理解。

- **Structure:** 一条页头加三栏。页头回答“哪张画板、什么范围、什么语言、什么选项、做什么”；设计栏、编辑器、概览栏回答同一件事的三个侧面。
- **One selection:** 一条选中贯穿三栏。在设计图上点图层，代码里对应的行被标出、页签上出现计数、概览显示它的位置；鼠标停在代码行上，设计图上对应的图层被框出。重新生成代码（换了语言或样式）会把选中图层的行带回视野；画布重绘（比如窗口变了大小）后选中的图层还在。
- **Modes:** 「整页」有 HTML、Vue、React 三种目标，CSS 和 Tailwind 两种样式，文件页签是标记、样式、`tokens.css` 和组件映射；「图层」有十种语言——网页五种（CSS、Tailwind、HTML、Vue、React）和移动端五种（Objective-C、Swift、Android XML、Jetpack Compose、Flutter），页签是片段，选中的是编组时再加一个组件映射。单位（px、rem、vw、rpx）和布局（自动布局、绝对定位）对整页代码和网页片段生效；换行对所有代码生效。
- **Memory:** 目标、样式、图层的语言、单位、布局和换行记在浏览器本地，下次打开沿用。
- **Focus:** 面板重绘后，原来有焦点的控件按它的键被重新找到并保持焦点。
- **Motion:** 所有动效都是 120ms 的缓出，一共四处：文件页签的下划线从中间长出，页签的文字和底色渐变；代码行的底色（包括命中色带）渐变；芯片的箭头在展开时旋转 180°；概览浮层在 1179px 及以下滑入。设计栏浮层的开关是即时切换。系统开启“减少动态效果”时，标注页既有的全局规则会把所有过渡压到 0.01ms。

## Do's and Don'ts

### Do:

- **Do** 用 1px 发丝线分栏，让静止的界面保持全平；只有浮在内容上的层带阴影。
- **Do** 用蓝色标记“当前 / 选中 / 按下”：品牌蓝用于页签下划线和按下状态的图标，深品牌蓝用于实心主按钮、蓝描边按钮和蓝色文字。
- **Do** 把琥珀色留给“看这里”：命中行、命中计数、不为 0 的绝对定位统计、要留意的提醒。
- **Do** 界面字用 13px，说明字用 12px，强调靠 500 和 600 字重；会变的数字用等宽数字。
- **Do** 把按下、选中、展开、勾选写在 ARIA 属性上（`aria-pressed`、`aria-selected`、`aria-expanded`、`aria-checked`），让样式跟着属性走。
- **Do** 给每一个可点的东西补齐悬停、键盘焦点和禁用三种状态；焦点环用全站既有的那一圈，放进会裁剪的条里时改成向内缩 2px。
- **Do** 把浏览器默认的表面也上色：选区、光标、滚动条、下划线的偏移。
- **Do** 在窗口变窄时把侧栏变成由页头图标按钮开关的浮层，让编辑器始终占满剩余宽度。
- **Do** 用页面内联的 SVG 雪碧图做图标：图标按钮里 18px，箭头和对勾 16px，按钮内 14px。

### Don't:

- **Don't** 把设置拆成漂浮的工具条，或让每个文件各占一张滚动的卡片——这是被工作台替换掉的旧布局。
- **Don't** 用琥珀色做装饰，或让它表示“看这里”以外的任何含义。
- **Don't** 用品牌蓝做白底上的 13px 文字。
- **Don't** 让文字比灰蓝更浅，除非那是禁用态。
- **Don't** 在同一条边上同时用边框和阴影。
- **Don't** 用等宽字给标签、页签或按钮营造“技术感”。
- **Don't** 用 Unicode 字符或表情代替图标。
- **Don't** 把标注页页头的胶囊按钮带进工作区；工作区的按钮统一 6px 圆角。
- **Don't** 照抄上一张和下一张那一对箭头，它们大小不一，是已知问题。
