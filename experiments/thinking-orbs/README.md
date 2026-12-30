# 思考粒子球

可交互演示默认显示推理轨迹。前三种状态可直接切换，其余六种在「更多」列表中。滑杆覆盖 16–360 px，行内、头像和舞台预设分别为 20、48 和 304 px。

## 运行 React 演示

在 DesignHub 工作区运行以下命令。

```sh
./node_modules/.bin/vite experiments/thinking-orbs
```

打开终端输出的地址。独立使用时，将本目录中的文件复制到空目录，再运行以下命令。

```sh
npm init -y
npm install react react-dom
npm install --save-dev vite
npx vite
```

也可以使用需求中列出的依赖安装命令。

```sh
npm install react react-dom thinking-orbs@0.3.2 @base-ui/react@1.6.0 lucide-react@1.24.0
```

本实现只从 React 和 React DOM 导入演示所需的运行时。Canvas 绘制、样式、图标和控件都包含在本目录内。

## 在 React 项目中使用

将以下四个核心文件复制到同一目录。

- `ThinkingOrbs.tsx`
- `ThinkingOrbsEngine.js`
- `motion-runtime.ts`
- `ThinkingOrbsEngine.d.ts`

直接渲染组件即可打开完整演示。

```tsx
import { ThinkingOrbs } from "./ThinkingOrbs";

export default function App() {
  return <ThinkingOrbs />;
}
```

要在处理过程中显示行内指示器，将调用方的任务状态通过 `options.status` 传入。

```tsx
import { ThinkingOrbs } from "./ThinkingOrbs";
import type { ThinkingOrbStatus } from "./ThinkingOrbs";

export function ProcessingIndicator({ status }: { status: ThinkingOrbStatus }) {
  const label = {
    idle: "等待处理",
    running: "正在处理",
    success: "处理完成",
    error: "处理失败",
    interrupted: "处理已中断",
  }[status];

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <ThinkingOrbs options={{ variant: "orb", mode: "reason", size: 20, status }} />
      <span aria-hidden="true">{label}</span>
    </span>
  );
}
```

## 其他框架入口

各入口接收相同的 `options`，并通过各自框架的挂载、更新和销毁机制调用共享核心。

| 框架 | 入口 | 使用方式 |
| --- | --- | --- |
| Vue 3 | `ThinkingOrbs.vue` | 导入默认组件，使用 `<ThinkingOrbs :options="options" />` |
| Svelte 5 | `ThinkingOrbs.svelte` | 导入默认组件，使用 `<ThinkingOrbs {options} />` |
| Solid | `ThinkingOrbs.solid.tsx` | 在启用 Solid JSX 编译的项目中导入命名组件，使用 `<ThinkingOrbs options={options} />` |
| Preact | `ThinkingOrbs.preact.tsx` | 导入命名组件，使用 `<ThinkingOrbs options={options} />` |
| Vanilla | `ThinkingOrbsEngine.js` | 在宿主元素挂载后调用 `mountThinkingOrbs` |

Vanilla 示例可保存为与核心同目录的 `vanilla.html`，然后通过 Vite 打开。

```html
<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>思考粒子球</title>
  <div id="indicator"></div>
  <button id="finish" type="button">完成处理</button>
  <button id="remove" type="button">移除指示器</button>
  <script type="module">
    import { mountThinkingOrbs } from "./ThinkingOrbsEngine.js";

    const orb = mountThinkingOrbs(document.querySelector("#indicator"), {
      variant: "orb",
      size: 48,
      mode: "search",
      status: "running",
    });

    document.querySelector("#finish").addEventListener("click", () => {
      orb.update({ status: "success" });
    });
    document.querySelector("#remove").addEventListener("click", () => {
      orb.destroy();
    }, { once: true });
  </script>
</html>
```

## 配置

| 选项 | 值 |
| --- | --- |
| `variant` | `demo` 显示完整演示，`orb` 显示行内指示器。默认 `demo` |
| `mode` | `search` 搜索、`reason` 推理、`listen` 聆听、`read` 读取、`write` 撰写、`analyze` 分析、`generate` 生成、`sync` 同步、`wait` 等待。默认 `reason` |
| `status` | `idle`、`running`、`success`、`error`、`interrupted`。默认 `running` |
| `size` | Canvas 的目标直径，单位为 px。演示默认 304，行内默认 20。直径会随可用空间缩小 |
| `height` | 演示舞台高度，单位为 px，最小 96。默认桌面 450，窄屏 380 |
| `reducedMotion` | `true` 显示静态粒子，`false` 启用运动，省略时跟随系统设置 |
| `onModeChange`、`onSizeChange`、`onStatusChange` | 接收演示内交互引起的相应变化 |

框架入口只将发生变化的配置传给实例，交互期间选择的状态和尺寸会在其他配置更新时保留。Vanilla 的 `update` 接收部分配置。将 `height` 或 `reducedMotion` 显式设为 `undefined` 可恢复默认高度或系统偏好。

在「更多」列表中可用方向键、Home、End 和模式英文键名的前几个字母定位，Enter 或空格确认，Escape 取消。滑杆支持方向键和触屏拖动。「模拟成功」和「模拟错误」会在约 1.4 秒后反馈，可用「中断」立即停止。复制配置会写入当前的 `mode` 和 `size`，浏览器拒绝剪贴板访问时会给出失败提示。
