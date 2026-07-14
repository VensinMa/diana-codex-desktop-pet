# 嘉然 Diana Codex Desktop Pet

Windows 透明置顶 Live2D 桌面宠物。完整使用 `mawenxin.cn` 网页上的 Diana Cubism 4 模型、4096 纹理、物理与动作配置，并额外接入 Codex 任务生命周期监控。

1.3.1 修复切换 Codex 会话或项目后，任务卡仍停留在上一会话的问题。当前任务现在跟随 Codex 的前台会话，并在切换后自动更新标题、进度和状态。任务卡优先显示公开可见的具体任务说明，支持 1–5 行文本；任务卡和状态气泡均可分别调整水平、垂直位置。

1.3.0 新增设置窗口整体缩放、界面字体大小、浅色/深色/跟随系统主题和自定义主题色；桌面任务标题与可见进度字号可分别调整。宠物大小现在只缩放 Live2D 与透明窗口，不再缩放任务卡。

## 功能

- 复刻网页嘉然：原模型、原物理、入场“抱阿草”、9 组随机点击动作与原对话文案
- 模型内其他动作可从右键菜单的“互动动作”中直接选择
- 高 DPI 渲染，在 Windows 显示缩放和放大宠物时保持清晰
- 全局鼠标跟随；鼠标离开宠物窗口后，眼睛、头部和身体仍会跟随
- 按实际 Live2D 像素透明度穿透鼠标，角色周围透明区域不会挡住桌面点击
- 长按左键 0.32 秒拖动；右键提供互动、探头隐藏、设置、打开 Codex 和退出
- 探头隐藏到最近的屏幕边缘，再次点击露出的角色即可恢复
- 设置宠物大小、鼠标跟随、网页原版互动、置顶、状态气泡、对话气泡和开机启动
- 系统托盘图标单击打开 Codex
- 聚合多个 Codex 任务，显示 `Running`、`Needs input`、`Ready`、`Blocked`、`Idle`
- 宠物浮层实时显示 Codex 任务标题、公开进度说明、当前工具和完成状态
- 设置内置完整控制台：任务历史、模型、推理强度、耗时和活动状态
- 额度窗口显示剩余百分比、窗口时长、重置时间、Credits 与数据新鲜度
- Token 支持今日、本月、累计聚合以及趋势图
- 模型详情显示输入、缓存命中、未命中、输出、推理输出和缓存命中率
- 工具页统计调用次数；Codex 未提供可靠的单工具 Token 拆分，因此不会伪造该项
- 可登记本地重置卡名称和到期时间；若未来 Codex 返回服务端重置项也会自动展示
- 只读取 `~/.codex` 中任务与计数元数据，不上传提示词、对话正文、认证信息或隐藏推理
- 只监听 `127.0.0.1:37241`，hooks 不发送对话文本

## 开发与构建

```powershell
npm install
npm start
npm run build
```

## Codex 监控

`hooks/codex_hook.ps1` 将 Codex 生命周期事件发送到本机宠物：

- `SessionStart` → `Idle`
- `UserPromptSubmit` / `PreToolUse` / 正常 `PostToolUse` → `Running`
- `PermissionRequest` → `Needs input`
- `Stop` → `Ready`
- 失败的 `PostToolUse` / `Stop` → `Blocked`

宠物未运行时 hook 会静默退出，绝不阻塞 Codex。部署时需将脚本复制到 `%LOCALAPPDATA%\DianaCodexPet\hooks`，并在 `~/.codex/hooks.json` 注册；首次使用可能需要在 Codex 中审核并信任 hook。

## 本地接口

- `GET /api/state`：当前 Codex 状态与活动任务
- `POST /api/event`：接收本机 hook 事件
- `GET /api/settings`：当前宠物设置
- `GET /api/usage`：任务、额度、Token、模型和工具统计

项目未对 Diana/嘉然角色资产授予再许可；公开分发前请确认相关模型、纹理与角色形象的授权范围。
