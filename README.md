# DSH Shortcutter · 0.1.51

DSH 桌面端的单键快捷插件（界面名称 **Shortcutter**）。通过**快捷模式**用左手键位切换区域、新建并直接输入、切换工具标签与全局页面，支持中文输入法下直接按键，不修改或替换宿主原有交互。界面跟随 DSH 实时切换中英文。

## 基本用法

- **快捷模式**：页面没有输入框聚焦时默认开启（左上角圆点标记当前区域）；点击输入框打字时自动退出，失焦后安静恢复。
- **回到快捷模式**：在对话、侧栏、全局页面、设置输入框或浏览器地址栏按 **Esc**；在终端与网页内容中按 **⌥ Esc**（可在插件页切换为 **⌃ Esc** 或录制自定义组合键）。
- **复制网址或文件路径**　在 macOS 按 **⇧ ⌘ C**，网页标签复制已打开的网址，文件浏览器与文件预览复制完整路径。空白页不会复制地址栏草稿。焦点在对话输入框时也可使用，键位可在 DSH 快捷键设置中修改。
- **进入内容**：按 **i** 或鼠标点击进入对话输入、终端、网页或页面首个输入框；用 **n c / n b / n t** 新建会话、浏览器或终端时自动进入输入。
- **查看与配置**：快捷模式下按 **?** 展开 / 收起键位面板；点击面板右上角 **⚙**（或按 `g e` 打开插件页 → **Shortcutter**）修改快捷键设置。
- **与 DSH Splits 互斥**：启用 DSH Splits 时，Shortcutter 会自动暂停（释放快捷键、界面与事件监听）；停用 Splits 后自动恢复，无需重启 DSH。

## 默认键位

| 键位 | 动作 |
| --- | --- |
| `s` | 展开 / 收起左侧栏 |
| `c` | 回到对话（右侧全屏时先恢复面板） |
| `r` / `R` | 展开或收起工具面板 / 放大或恢复面板 |
| `b` / `t` / `e` | 切换浏览器 / 终端 / 文件（已打开当前类型时再按一次收起面板） |
| `n c` / `n b` / `n t` | 新建会话 / 浏览器 / 终端，并直接聚焦输入区（地址栏提交有效网址后自动回到快捷模式） |
| `Tab` / `⇧ Tab` | 下一个 / 上一个右侧工具标签 |
| `g` + `1`..`9` | 按 `g` 时右侧标签浮现序号，再按数字直达对应工具标签 |
| `w` | 关闭当前工具标签，或关闭设置 / 插件 / 定时任务页面 |
| `i` | 进入当前内容输入 |
| `f` | 打开 Switcher 会话面板，未启用 Switcher 时优先打开 DSH 的会话搜索 |
| `g b` | 回到上一个仍可打开的会话。没有可用记录时停留在当前页 |
| `g e` / `g a` / `g s` | 打开插件 / 定时任务 / DSH 设置 |
| `⇧ ⌘ C` | 复制当前网页的网址或文件、目录的完整路径（macOS） |
| `?` | 展开 / 收起键位提示 |

启用 Switcher 0.1.14-dev.12 或更新版本后，快捷模式的 `f` 和 DSH 的 `⌘ K` 打开同一个面板。空搜索框中按 `Tab` 横向切换最近会话，按 `↓` 浏览推荐和历史，直接输入文字可搜索。

如果 Switcher 和 DSH 的搜索入口都不可用，Shortcutter 会打开内置的标题和工作区搜索。`f` 可以在插件设置中重新绑定。

> **macOS 提示**：若将回到快捷模式手动改为 `⌘ Esc` 且无响应，通常是 macOS“游戏叠层”占用了系统快捷键（可在 **系统设置 → 键盘 → 键盘快捷键… → 调度中心** 中关闭“游戏叠层”，或直接使用默认的 `⌥ Esc` / `⌃ Esc`）。

## 安装与卸载

在 DSH **插件** 页面添加 `git+https://github.com/bywangdong/dsh-shortcutter.git#main`，或通过桌面应用自带 CLI 安装：

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add 'git+https://github.com/bywangdong/dsh-shortcutter.git#main'
```

首次 Git 安装若提示 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，按提示将该包键写入对应 profile `pnpm-workspace.yaml` 的 `allowBuilds` 后重试；或使用本地预构建包免脚本安装：

```sh
npm run pack:local
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add ./dist/dsh-shortcutter-0.1.51.tgz --offline --ignore-scripts
```

卸载可在 DSH **插件** 页面操作，或运行：

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop remove dsh-shortcutter
```

## 开发验证

```sh
npm run build
npm test
DSH_PERF_TOOLCHAIN=/path/to/deepseek-harness npm run test:browser
npm run test:install
```
