# dsh-chat-delete

为 **DeepSeek Harness (DSH)** 添加原生**永久删除会话**功能的插件。

## 功能特性

- **原生侧边栏右键 / `…` 菜单入口**：在每个会话（含未归档和已归档会话）菜单的「归档会话」下方直接新增红色危险样式的 **「删除会话」** 选项，使用 DSH 原生垃圾桶图标与原生 Toast 提示。
- **会话顶部标题栏菜单入口**：在当前对话的标题栏菜单中也提供「删除会话」（可在设置中开关）。
- **原生二次确认弹窗**：复用 DSH 原生 `Modal` / `Button` 组件，删除前自动检测该会话是否有关联子 Agent / 侧边会话以及正在运行的任务，给出明确提示。
- **活跃会话安全释放写锁**：直接调用 DSH 内置的 `workspaceRegistry.deleteSession` 永久删除本地 JSONL 会话目录并清理工作区、归档、置顶与检索索引；在删除当前已打开或活跃的会话时，自动通过 Cordis 生命周期安全释放 Agent 写锁并清空当前会话视图，避免 `SessionAlreadyOwnedError` 占用报错。
- **批量清理管理面板**：在「插件 → 我的 → dsh-chat-delete → 设置」中可按「已归档 / 未归档 / 全部」筛选会话，支持多选批量删除以及「一键清空全部已归档会话」。

## 安装

在 DeepSeek Harness 中打开 **插件 → 添加插件**，输入以下任一标识即可安装：

- npm 包名：`dsh-chat-delete`
- GitHub 仓库：`github:luo751/dsh-chat-delete`

## 开发与测试

```bash
npm install
npm run typecheck
npm test
```
