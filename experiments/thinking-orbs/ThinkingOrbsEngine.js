const MODES = [
  { id: "search", label: "搜索", progress: "搜索中", hint: "粒子沿球面扫过，像一束移动的探测波。" },
  { id: "reason", label: "推理", progress: "推理中", hint: "粒子沿交错的螺旋轨道汇聚。" },
  { id: "listen", label: "聆听", progress: "聆听中", hint: "环形波纹随脉冲向外扩散。" },
  { id: "read", label: "读取", progress: "读取中", hint: "平行的粒子带逐行扫描。" },
  { id: "write", label: "撰写", progress: "撰写中", hint: "相连的粒子流沿同一方向推进。" },
  { id: "analyze", label: "分析", progress: "分析中", hint: "粒子分成三层轨道，各自旋转。" },
  { id: "generate", label: "生成", progress: "生成中", hint: "粒子从中心向外生长，形成连续涟漪。" },
  { id: "sync", label: "同步", progress: "同步中", hint: "两组粒子交替靠近并穿过中心。" },
  { id: "wait", label: "等待", progress: "等待中", hint: "球面粒子保持低速旋转与呼吸。" },
];

const OUTCOMES = {
  idle: { label: "待命", hint: "等待任务开始。" },
  success: { label: "任务已完成", hint: "处理成功，可以开始下一次任务。" },
  error: { label: "任务出错", hint: "本次模拟处理失败，可以重试。" },
  interrupted: { label: "任务已中断", hint: "当前任务已停止。" },
};

const PRESETS = [
  { label: "行内", size: 20 },
  { label: "头像", size: 48 },
  { label: "舞台", size: 304 },
];
const MIN_SIZE = 16;
const MAX_SIZE = 360;
const DEFAULT_MODE = MODES[1];
const DEFAULT_SIZE = PRESETS[2].size;
const STATIC_TIME = 0.72;
const TWO_PI = Math.PI * 2;

const STYLES = `
.to-root {
  --to-ink: #1c1830;
  --to-muted: #625c73;
  --to-line: #eae7f0;
  --to-accent: #6038cc;
  --to-accent-soft: #eee8fb;
  color: var(--to-ink);
  font: 400 14px/1.5 "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  -webkit-text-size-adjust: 100%;
  min-inline-size: 0;
}
.to-root *, .to-root *::before, .to-root *::after { box-sizing: border-box; }
.to-root [hidden] { display: none !important; }
.to-demo { background: #fff; padding: clamp(28px, 4.7vw, 66px) clamp(16px, 5vw, 64px) 28px; }
.to-layout { max-inline-size: 1120px; margin-inline: auto; }
.to-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px 20px; }
.to-heading { min-inline-size: 0; }
.to-title {
  display: flex; align-items: center; gap: 12px; margin: 0;
  font-size: clamp(25px, 3.35vw, 44px); font-weight: 650; letter-spacing: -0.055em; line-height: 1.17;
}
.to-title svg { color: var(--to-accent); flex: none; width: .84em; height: .84em; }
.to-intro { color: var(--to-muted); margin: 12px 0 0; font-size: clamp(13px, 1.3vw, 15px); }
.to-stage {
  display: grid; grid-template-rows: minmax(0, 1fr) auto; justify-items: center;
  block-size: var(--to-height, 450px); min-block-size: 0; background: #fff;
}
.to-visual {
  display: grid; place-items: center; container-type: size; inline-size: 100%; min-block-size: 0;
}
.to-disc { position: relative; inline-size: var(--to-size, 304px); max-inline-size: 100%; aspect-ratio: 1; }
.to-visual .to-disc { inline-size: min(var(--to-size, 304px), 100cqi, 100cqb); }
.to-canvas { position: absolute; display: block; inset: 0; width: 100%; height: 100%; }
.to-fallback {
  border-radius: 50%; background: radial-gradient(circle at 40% 35%, #efdeff 6%, #a681e8 44%, #6d49c5 68%, #eee8fb 72%);
}
.to-status { text-align: center; padding: 3px 8px 26px; min-inline-size: 0; }
.to-status-name {
  display: inline-flex; align-items: center; gap: 7px; color: var(--to-ink); font-weight: 650; font-size: 14px;
}
.to-status-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: #7853da; }
.to-status[data-status="success"] .to-status-dot { background: #26815c; }
.to-status[data-status="error"] .to-status-dot { background: #c13c58; }
.to-status[data-status="idle"] .to-status-dot, .to-status[data-status="interrupted"] .to-status-dot { background: #8a819b; }
.to-hint { display: block; margin-top: 4px; color: var(--to-muted); font-size: 13px; overflow-wrap: anywhere; }
.to-controls {
  display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between;
  gap: 20px clamp(18px, 3vw, 42px); border-top: 1px solid var(--to-line); padding-top: 22px;
}
.to-group { display: grid; gap: 8px; min-inline-size: 0; max-inline-size: 100%; }
.to-group-name { color: var(--to-muted); font-size: 12px; font-weight: 650; letter-spacing: .04em; }
.to-mode-group { flex: 0 1 auto; }
.to-range-group { flex: 1 1 180px; max-inline-size: 285px; }
.to-preset-group { flex: 0 1 auto; }
.to-segments {
  display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 3px;
  border: 1px solid var(--to-line); border-radius: 11px; background: #f8f7fa;
}
.to-root button {
  appearance: none; font: inherit; color: inherit; cursor: pointer; touch-action: manipulation;
}
.to-segments button {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-block-size: 38px;
  padding: 4px clamp(9px, 1.06vw, 16px); border: 1px solid transparent; border-radius: 7px;
  background: transparent; white-space: nowrap; font-weight: 550;
}
.to-segments button:is(:hover, [aria-expanded="true"]) { background: #f0edf5; }
.to-segments button:is([aria-pressed="true"], [data-selected="true"]) {
  color: #532bb8; background: #fff; border-color: #e8defa; box-shadow: 0 1px 2px #29115312;
}
.to-root :is(button, input):focus-visible {
  outline: 2px solid #7545dc; outline-offset: 3px; position: relative; z-index: 1;
}
.to-more { position: relative; }
.to-more svg, .to-button svg { width: 15px; height: 15px; flex: none; }
.to-list {
  position: absolute; z-index: 3; inset: auto 0 calc(100% + 8px) auto; inline-size: 160px;
  max-block-size: min(288px, 60vh); overflow: auto; overscroll-behavior: contain; padding: 5px; margin: 0;
  border: 1px solid #e5dfec; border-radius: 11px; background: #fff;
  box-shadow: 0 10px 30px #2412381c, 0 2px 6px #2412380a; list-style: none;
}
.to-list[data-side="below"] { inset: calc(100% + 8px) 0 auto auto; }
.to-list [role="option"] {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-block-size: 39px; padding: 5px 9px; border-radius: 6px; cursor: pointer; touch-action: manipulation;
}
.to-list [data-active="true"] { outline: 1px solid #e5d8fa; outline-offset: -1px; background: #f5f0fc; }
.to-list [aria-selected="true"] { color: #532bb8; font-weight: 650; }
.to-list svg { visibility: hidden; }
.to-list [aria-selected="true"] svg { visibility: visible; }
.to-range-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.to-value { color: #5931bd; font: 600 12px/1.5 Menlo, Consolas, monospace; white-space: nowrap; }
.to-range {
  appearance: none; display: block; inline-size: 100%; min-inline-size: 0; block-size: 46px;
  background: transparent; margin: 0; cursor: pointer;
}
.to-range::-webkit-slider-runnable-track {
  height: 4px; border-radius: 2px;
  background: linear-gradient(to right, #7852d9 var(--to-fill), #e9e5f0 var(--to-fill));
}
.to-range::-moz-range-track {
  height: 4px; border-radius: 2px;
  background: linear-gradient(to right, #7852d9 var(--to-fill), #e9e5f0 var(--to-fill));
}
.to-range::-webkit-slider-thumb {
  appearance: none; width: 17px; height: 17px; margin-top: -6.5px; border: 2px solid #fff;
  border-radius: 50%; background: #7549da; box-shadow: 0 0 0 1px #7549da, 0 2px 5px #46248b26;
}
.to-range::-moz-range-thumb {
  width: 13px; height: 13px; border: 2px solid #fff; border-radius: 50%;
  background: #7549da; box-shadow: 0 0 0 1px #7549da, 0 2px 5px #46248b26;
}
.to-action-row { margin-top: 21px; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.to-action-row .to-group-name { margin-inline-end: 5px; }
.to-root .to-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-block-size: 38px;
  padding: 5px 11px; border: 1px solid transparent; border-radius: 8px;
  background: #fff; color: #50495f; font-size: 13px; font-weight: 550;
}
.to-root .to-copy { border-color: var(--to-line); white-space: nowrap; }
.to-root .to-button:not([aria-disabled="true"]):hover { background: #f6f3fa; color: #532bb8; }
.to-root .to-button[aria-disabled="true"] { color: #797384; cursor: default; }
.to-root .to-button[data-feedback="success"] { color: #1d704d; }
.to-root .to-button[data-feedback="error"] { color: #a92e46; }
.to-inline { display: inline-grid; max-inline-size: 100%; vertical-align: middle; }
.to-sr {
  position: absolute; inline-size: 1px; block-size: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0;
}
@media (max-width: 600px) {
  .to-stage { block-size: var(--to-height, 380px); }
  .to-status { padding-bottom: 22px; }
  .to-range-group { flex: 1 1 100%; max-inline-size: none; }
  .to-controls { gap: 14px 16px; padding-top: 17px; }
  .to-segments button { min-block-size: 42px; }
  .to-root .to-button { min-block-size: 42px; }
  .to-action-row { margin-top: 13px; }
}
`;

const ICONS = {
  mark: '<circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="4.1" ry="8.5" transform="rotate(32 12 12)"/><path d="M4 14.2c4.2-3 10.1-4.9 15.8-4.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  warning: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4m0 3v1"/>',
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
}

const demoMarkup = () => `
  <style>${STYLES}</style>
  <div class="to-layout">
    <header class="to-header">
      <div class="to-heading">
        <h1 class="to-title">${icon("mark")}<span>思考粒子球</span></h1>
        <p class="to-intro">观察 AI 工作时的粒子轨迹，试试行内和头像尺寸。</p>
      </div>
      <button class="to-button to-copy" type="button">${icon("copy")}<span>复制配置</span></button>
      <span class="to-sr to-copy-announcement" role="status"></span>
    </header>
    <div class="to-stage">
      <div class="to-visual">
        <div class="to-disc"><canvas class="to-canvas" aria-hidden="true"></canvas></div>
      </div>
      <div class="to-status" role="status" aria-atomic="true">
        <span class="to-status-name"><i class="to-status-dot" aria-hidden="true"></i><span class="to-status-text"></span></span>
        <span class="to-hint"></span>
      </div>
    </div>
    <div class="to-controls">
      <div class="to-group to-mode-group">
        <span class="to-group-name" id="MODE_LABEL">工作状态</span>
        <div class="to-segments" role="group" aria-labelledby="MODE_LABEL">
          ${MODES.slice(0, 3).map(({ id, label }) => `<button type="button" data-mode="${id}" aria-pressed="false">${label}</button>`).join("")}
          <div class="to-more">
            <button type="button" role="combobox" aria-label="更多工作状态" aria-expanded="false" aria-controls="MODE_LIST"><span>更多</span>${icon("down")}</button>
            <ul class="to-list" id="MODE_LIST" role="listbox" aria-label="更多工作状态" hidden>
              ${MODES.slice(3).map(({ id, label }) => `<li id="MODE_LIST-${id}" role="option" aria-selected="false" data-mode="${id}">${label}${icon("check")}</li>`).join("")}
            </ul>
          </div>
        </div>
      </div>
      <div class="to-group to-range-group">
        <div class="to-range-label">
          <label class="to-group-name" for="SIZE_INPUT">粒子球尺寸</label>
          <span class="to-value" aria-hidden="true"></span>
        </div>
        <input class="to-range" id="SIZE_INPUT" type="range" min="${MIN_SIZE}" max="${MAX_SIZE}" step="1" value="${DEFAULT_SIZE}">
      </div>
      <div class="to-group to-preset-group">
        <span class="to-group-name" id="PRESET_LABEL">尺寸预设</span>
        <div class="to-segments" role="group" aria-labelledby="PRESET_LABEL">
          ${PRESETS.map(({ label, size }) => `<button type="button" data-size="${size}" aria-pressed="false">${label}</button>`).join("")}
        </div>
      </div>
    </div>
    <div class="to-action-row" role="group" aria-labelledby="FLOW_LABEL">
      <span class="to-group-name" id="FLOW_LABEL">流程演示</span>
      <button class="to-button" type="button" data-outcome="success">模拟成功</button>
      <button class="to-button" type="button" data-outcome="error">模拟错误</button>
      <button class="to-button" type="button" data-outcome="interrupted" aria-disabled="true">中断</button>
    </div>
  </div>
  <span class="to-sr to-inline-status" role="status" aria-atomic="true" hidden></span>
`;

function seed(index, offset) {
  const value = Math.sin(index * 12.9898 + offset * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function makeParticles() {
  const points = [];
  const surfaceCount = 1370;
  for (let i = 0; i < surfaceCount; i += 1) {
    points.push({
      latitude: Math.asin(1 - (2 * (i + 0.5)) / surfaceCount),
      longitude: i * 2.399963229728653 % TWO_PI,
      phase: seed(i, 1),
      energy: seed(i, 2),
      band: i % 3,
      ribbon: false,
    });
  }
  for (let band = 0; band < 6; band += 1) {
    for (let slot = 0; slot < 120; slot += 1) {
      const i = band * 120 + slot;
      const longitude = (slot + seed(i, 3)) / 120 * TWO_PI;
      points.push({
        latitude: (band - 2.5) * 0.34 + (seed(i, 4) - 0.5) * 0.16,
        longitude,
        phase: seed(i, 5),
        energy: seed(i, 6),
        band: band % 3,
        ribbon: true,
        track: band,
      });
    }
  }
  return points;
}

let sharedParticles;
const PALETTES = {
  search: ["#382f9e", "#4853c7", "#647cdb", "#8698e8", "#a1b4ec"],
  reason: ["#301477", "#5730b4", "#7852d7", "#9b72e9", "#bd9be9"],
  listen: ["#45318a", "#6e43ad", "#9963ca", "#b985da", "#d5a5e1"],
  read: ["#263486", "#3d4fac", "#6071cc", "#8294df", "#a6adee"],
  write: ["#47248c", "#7345b1", "#9b5bcc", "#b57ada", "#d4a0e6"],
  analyze: ["#2e3d88", "#4c55ae", "#6e70d3", "#8c90e0", "#b0abea"],
  generate: ["#4d2186", "#7335a3", "#9854c0", "#c378cd", "#df9bda"],
  sync: ["#28338d", "#3e54a8", "#5377c8", "#6a95d6", "#9bbbe6"],
  wait: ["#50378a", "#6d59aa", "#8878c1", "#a798d5", "#c1b4e2"],
};
const OUTCOME_PALETTES = {
  success: ["#185c46", "#278060", "#439879", "#66ae90", "#a3cab0"],
  error: ["#882b49", "#ad3855", "#c3576c", "#da7b8a", "#e5a7ac"],
  interrupted: ["#514867", "#685b84", "#8679a0", "#a599b7", "#c2b8ce"],
};

function trace(point, mode, time, position) {
  let latitude = point.latitude;
  let longitude = point.longitude;
  let radius = 0.98 + (point.phase - 0.5) * 0.10;
  let light = 0;
  const wave = point.phase * TWO_PI;

  switch (mode) {
    case "search": {
      longitude += time * 0.46;
      const sweep = Math.max(0, Math.cos(longitude - time * 1.7 + latitude * 1.8)) ** 10;
      radius += sweep * 0.12;
      latitude += 0.042 * Math.sin(longitude * 3 - time * 1.9);
      light = sweep * 0.35;
      break;
    }
    case "reason": {
      if (point.ribbon) {
        const progress = longitude / TWO_PI;
        const startAngle = point.band * TWO_PI / 3 + (point.track >= 3 ? 0.22 : 0);
        longitude = progress * TWO_PI * 2.15 + startAngle + time * 0.41;
        latitude = (progress - 0.5) * 2.82 + 0.09 * Math.sin(longitude * 2 - time) + (point.phase - 0.5) * 0.11;
        radius += 0.036 * Math.sin(longitude * 2 - latitude * 7);
        light = 0.62;
      } else {
        longitude += time * 0.31 + latitude * 0.76 + 0.075 * Math.sin(time * 1.5 + wave);
        latitude += 0.11 * Math.sin(longitude * 2 + point.latitude * 2.3 - time * 1.05);
        radius += 0.05 * Math.cos(longitude * 3 + latitude * 7 - time * 1.3);
      }
      break;
    }
    case "listen": {
      const pulse = Math.sin(latitude * 13 - time * 4.3 + Math.sin(longitude * 2) * 0.55);
      radius += 0.082 * pulse + 0.05 * Math.sin(time * 2.5);
      longitude += time * 0.16;
      light = pulse * 0.19;
      break;
    }
    case "read": {
      const scan = Math.max(0, Math.cos(latitude * 6 - time * 2.6)) ** 12;
      latitude = latitude * 0.22 + Math.round(latitude * 6) / 6 * 0.78;
      longitude += time * 0.32;
      radius += scan * 0.09;
      light = scan * 0.31;
      break;
    }
    case "write":
      longitude += time * (0.36 + 0.15 * Math.cos(latitude));
      latitude += 0.26 * Math.sin(longitude * 2 + point.band - time * 2.0);
      radius += 0.08 * Math.sin(longitude * 3 - time * 2.35 + latitude * 6);
      break;
    case "analyze":
      latitude = (point.band - 1) * 0.45 + latitude * 0.38;
      longitude += time * (point.band === 1 ? -0.73 : 0.57);
      radius += (point.band - 1) * 0.07 + 0.05 * Math.sin(longitude * 4);
      light = 0.13 * Math.cos(longitude * 4);
      break;
    case "generate": {
      const growth = 0.5 - 0.5 * Math.cos(time * 3.0 - point.phase * 4 - latitude * 2);
      radius *= 0.72 + growth * 0.34;
      longitude += time * 0.43 + growth * 0.35;
      light = growth * 0.24;
      break;
    }
    case "sync":
      longitude += time * (point.band === 0 ? -0.62 : 0.58);
      latitude += Math.sin(time * 2.4 + (point.band === 0 ? 0 : Math.PI)) * 0.26;
      radius *= 0.94 + 0.12 * Math.sin(time * 2.4 + point.band * 2.09);
      break;
    case "wait":
      longitude += time * 0.17;
      radius += Math.sin(time * 1.8 + point.latitude) * 0.05;
      light = 0.10 * Math.sin(time * 1.35 + wave);
      break;
  }

  const equator = radius * Math.cos(latitude);
  position.x = equator * Math.cos(longitude);
  position.y = radius * Math.sin(latitude);
  position.z = equator * Math.sin(longitude);
  position.light = light;
}

function drawOutcome(context, status, centerX, centerY, diameter, ink) {
  const unit = diameter * 0.14;
  context.beginPath();
  if (status === "success") {
    context.moveTo(centerX - unit * 0.85, centerY);
    context.lineTo(centerX - unit * 0.24, centerY + unit * 0.56);
    context.lineTo(centerX + unit * 0.91, centerY - unit * 0.68);
  } else if (status === "error") {
    context.moveTo(centerX - unit * 0.58, centerY - unit * 0.58);
    context.lineTo(centerX + unit * 0.58, centerY + unit * 0.58);
    context.moveTo(centerX + unit * 0.58, centerY - unit * 0.58);
    context.lineTo(centerX - unit * 0.58, centerY + unit * 0.58);
  } else {
    context.moveTo(centerX - unit * 0.72, centerY);
    context.lineTo(centerX + unit * 0.72, centerY);
  }
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = Math.max(2.5, diameter * 0.036);
  context.strokeStyle = "#fff";
  context.stroke();
  context.lineWidth = Math.max(1.25, diameter * 0.015);
  context.strokeStyle = ink;
  context.stroke();
}

function drawCompactTrail(context, centerX, centerY, radius, palette, time) {
  const headAngle = time * 1.15;
  const tilt = -0.58;
  const sinTilt = Math.sin(tilt);
  const cosTilt = Math.cos(tilt);
  const count = 16;
  for (let i = count - 1; i >= 0; i -= 1) {
    const angle = headAngle - i * 0.13;
    const strength = 1 - i / count;
    const depth = (Math.sin(angle) + 1) / 2;
    const x = Math.cos(angle) * radius * 0.99;
    const y = Math.sin(angle) * radius * 0.58;
    const cx = centerX + x * cosTilt - y * sinTilt;
    const cy = centerY + x * sinTilt + y * cosTilt;
    const dot = Math.max(0.45, radius * (0.045 + strength * 0.10));
    context.globalAlpha = (0.17 + strength * 0.83) * (0.64 + depth * 0.36);
    context.fillStyle = i < 5 ? palette[1] : palette[2];
    context.beginPath();
    context.arc(cx, cy, dot, 0, TWO_PI);
    context.fill();
    if (i === 0) {
      context.fillStyle = palette[4];
      context.beginPath();
      context.arc(cx - dot * 0.15, cy - dot * 0.15, dot * 0.54, 0, TWO_PI);
      context.fill();
    }
  }
  context.globalAlpha = 1;
}

function createPainter(context) {
  const particles = sharedParticles ??= makeParticles();
  const position = { x: 0, y: 0, z: 0, light: 0 };
  const shapes = Array.from({ length: 30 }, () => []);
  const tilt = -0.35;
  const sinTilt = Math.sin(tilt);
  const cosTilt = Math.cos(tilt);

  return function paint(width, height, density, mode, status, time) {
    const diameter = Math.min(width, height);
    const compact = diameter < 36;
    const motionTime = compact ? STATIC_TIME + (time - STATIC_TIME) * 2.2 : time;
    const centerX = width / 2;
    const centerY = height / 2;
    const palette = OUTCOME_PALETTES[status] ?? PALETTES[mode];
    const radius = diameter * 0.419;
    const pointCount = compact ? 125 : diameter < 65 ? 490 : particles.length;

    context.setTransform(density.x, 0, 0, density.y, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalAlpha = 1;
    const halo = context.createRadialGradient(centerX - radius * 0.19, centerY - radius * 0.22, 0, centerX, centerY, radius * 1.17);
    halo.addColorStop(0, compact ? `${palette[4]}5c` : `${palette[4]}35`);
    halo.addColorStop(0.70, `${palette[3]}1d`);
    halo.addColorStop(1, `${palette[3]}00`);
    context.fillStyle = halo;
    context.fillRect(0, 0, width, height);

    for (const shape of shapes) shape.length = 0;
    for (let i = 0; i < pointCount; i += 1) {
      const point = particles[Math.floor(i * particles.length / pointCount)];
      trace(point, mode, motionTime, position);
      const perspective = 3.65 / (3.65 - position.z);
      const x = centerX + (position.x * cosTilt - position.y * sinTilt) * radius * perspective;
      const y = centerY - (position.x * sinTilt + position.y * cosTilt) * radius * perspective;
      const depth = (position.z + 1.12) * 0.45;
      const sheen = Math.sin(point.latitude * 7 + point.longitude * 2 + motionTime * 0.8);
      const spiral = mode === "reason" && point.ribbon;
      const tone = Math.round(2.0 + sheen * 1.45 - depth * (spiral ? 2.15 : 0.85) + point.energy);
      const opacity = depth * 2.5 + point.energy * 1.65 + position.light + (point.ribbon ? 0.65 : 0);
      const color = Math.max(0, Math.min(4, tone));
      const alpha = Math.max(0, Math.min(5, Math.floor(opacity)));
      const baseDot = compact ? 0.32 + point.energy * 0.32 : Math.max(0.34, diameter * (0.00155 + point.energy * 0.00305));
      const dot = baseDot * (0.77 + depth * 0.48)
        * (spiral ? 1.15 : 1);
      shapes[color * 6 + alpha].push(x, y, dot);
    }

    for (let color = 4; color >= 0; color -= 1) {
      context.fillStyle = palette[color];
      for (let opacity = 0; opacity < 6; opacity += 1) {
        const shape = shapes[color * 6 + opacity];
        if (shape.length === 0) continue;
        context.globalAlpha = 0.16 + opacity * 0.15;
        context.beginPath();
        for (let i = 0; i < shape.length; i += 3) {
          const x = shape[i];
          const y = shape[i + 1];
          const r = shape[i + 2];
          context.moveTo(x + r, y);
          context.arc(x, y, r, 0, TWO_PI);
        }
        context.fill();
      }
    }
    context.globalAlpha = 1;
    if (compact && status === "running") {
      drawCompactTrail(context, centerX, centerY, radius, palette, motionTime);
    }
    if (OUTCOME_PALETTES[status]) {
      drawOutcome(context, status, centerX, centerY, diameter, palette[0]);
    }
  };
}

export function mountThinkingOrbCanvas(canvas, options = {}) {
  const document = canvas.ownerDocument;
  const window = document.defaultView;
  const context = window?.CanvasRenderingContext2D ? canvas.getContext("2d") : null;
  if (!context) {
    const noop = () => undefined;
    return { supported: false, update: noop, destroy: noop };
  }

  const paint = createPainter(context);
  const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const events = new window.AbortController();
  const { signal } = events;

  let mode = "reason";
  let status = "running";
  let motionOverride;
  let width = 0;
  let height = 0;
  let density = { x: 1, y: 1 };
  let frame = null;
  let lastFrame = null;
  let time = STATIC_TIME;
  let inView = true;
  let destroyed = false;

  function isMoving() {
    return width > 0 && height > 0 && inView && !document.hidden && status === "running"
      && !(motionOverride ?? preference?.matches);
  }

  function stopFrame() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    lastFrame = null;
  }

  function draw() {
    if (width <= 0 || height <= 0) return;
    const moment = (motionOverride ?? preference?.matches) ? STATIC_TIME : time;
    paint(width, height, density, mode, status, moment);
  }

  function tick(now) {
    frame = null;
    if (destroyed || !isMoving()) {
      lastFrame = null;
      return;
    }
    if (lastFrame !== null) time += Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    draw();
    frame = window.requestAnimationFrame(tick);
  }

  function reconcileMotion() {
    if (destroyed) return;
    draw();
    if (isMoving()) {
      if (frame === null) frame = window.requestAnimationFrame(tick);
    } else {
      stopFrame();
    }
  }

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(2.5, window.devicePixelRatio || 1);
    width = rect.width;
    height = rect.height;
    const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    density = { x: width ? pixelWidth / width : 1, y: height ? pixelHeight / height : 1 };
    reconcileMotion();
  }

  function update(patch = {}) {
    if (destroyed) return;
    if (Object.hasOwn(PALETTES, patch.mode)) mode = patch.mode;
    if (patch.status === "running" || Object.hasOwn(OUTCOMES, patch.status)) status = patch.status;
    if (Object.hasOwn(patch, "reducedMotion")) motionOverride = patch.reducedMotion;
    resize();
  }

  window.addEventListener("resize", resize, { signal });
  document.addEventListener("visibilitychange", reconcileMotion, { signal });
  preference?.addEventListener("change", reconcileMotion, { signal });

  const resizeObserver = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
  const intersectionObserver = window.IntersectionObserver
    ? new window.IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting;
        reconcileMotion();
      })
    : null;
  resizeObserver?.observe(canvas);
  intersectionObserver?.observe(canvas);
  update(options);

  return {
    supported: true,
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopFrame();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      events.abort();
    },
  };
}

let nextId = 0;

function findMode(id) {
  return MODES.find((mode) => mode.id === id);
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

export function mountThinkingOrbs(host, options = {}) {
  const document = host.ownerDocument;
  const window = document.defaultView;
  if (!window) throw new Error("ThinkingOrbs requires a mounted browser document.");

  const root = document.createElement("section");
  root.className = "to-root";
  root.lang = "zh-CN";
  const prefix = `thinking-orbs-${++nextId}`;
  root.innerHTML = demoMarkup()
    .replaceAll("MODE_LABEL", `${prefix}-modes`)
    .replaceAll("MODE_LIST", `${prefix}-list`)
    .replaceAll("SIZE_INPUT", `${prefix}-size`)
    .replaceAll("PRESET_LABEL", `${prefix}-presets`)
    .replaceAll("FLOW_LABEL", `${prefix}-flow`);

  const query = (selector) => root.querySelector(selector);
  const visual = query(".to-visual");
  const disc = query(".to-disc");
  const canvas = query(".to-canvas");
  const layout = query(".to-layout");
  const combo = query('[role="combobox"]');
  const list = query(".to-list");
  const listOptions = Array.from(list.children);
  const modeButtons = root.querySelectorAll("button[data-mode]");
  const presetButtons = root.querySelectorAll("button[data-size]");
  const range = query(".to-range");
  const sizeValue = query(".to-value");
  const stageStatus = query(".to-status");
  const stageName = query(".to-status-text");
  const stageHint = query(".to-hint");
  const inlineStatus = query(".to-inline-status");
  const interruptButton = query('[data-outcome="interrupted"]');
  const copyButton = query(".to-copy");
  const copyAnnouncement = query(".to-copy-announcement");

  const events = new window.AbortController();
  const listen = (node, type, handler) => node.addEventListener(type, handler, { signal: events.signal });

  let mode = DEFAULT_MODE;
  let size = options.variant === "orb" ? PRESETS[0].size : DEFAULT_SIZE;
  let status = "running";
  let variant = "demo";
  let onModeChange;
  let onSizeChange;
  let onStatusChange;
  let destroyed = false;
  let activeOption = -1;
  let typed = "";
  let lastTypedAt = 0;
  let runTimer = null;
  let copyTimer = null;
  let copyAttempt = 0;

  function renderModes() {
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode.id));
    }
    let longModeSelected = false;
    for (const option of listOptions) {
      const selected = option.dataset.mode === mode.id;
      option.setAttribute("aria-selected", String(selected));
      longModeSelected ||= selected;
    }
    combo.dataset.selected = String(longModeSelected);
    combo.setAttribute("aria-label", longModeSelected ? `更多工作状态，当前为${mode.label}` : "更多工作状态");
    setText(combo.firstElementChild, longModeSelected ? mode.label : "更多");
  }

  function renderSize() {
    disc.style.setProperty("--to-size", `${size}px`);
    range.value = String(size);
    range.style.setProperty("--to-fill", `${(size - MIN_SIZE) / (MAX_SIZE - MIN_SIZE) * 100}%`);
    range.setAttribute("aria-valuetext", `${size} 像素`);
    setText(sizeValue, `${size} px`);
    for (const button of presetButtons) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.size) === size));
    }
  }

  function renderStatus() {
    const label = status === "running" ? mode.progress : OUTCOMES[status].label;
    const hint = status === "running" ? mode.hint : OUTCOMES[status].hint;
    const compact = variant === "orb";
    stageStatus.dataset.status = status;
    setText(stageName, label);
    setText(stageHint, hint);
    inlineStatus.hidden = !compact;
    if (compact) setText(inlineStatus, label);
    interruptButton.setAttribute("aria-disabled", String(runTimer === null));
  }

  function renderVariant() {
    const compact = variant === "orb";
    root.classList.toggle("to-inline", compact);
    root.classList.toggle("to-demo", !compact);
    if (compact) {
      closeList();
      inlineStatus.before(disc);
    } else {
      visual.append(disc);
    }
    layout.hidden = compact;
  }

  function clearRun() {
    if (runTimer !== null) window.clearTimeout(runTimer);
    runTimer = null;
  }

  function setStatus(next, notify) {
    const changed = status !== next;
    status = next;
    renderStatus();
    orb.update({ mode: mode.id, status });
    if (changed && notify) onStatusChange?.(status);
  }

  function chooseMode(id) {
    const next = findMode(id);
    if (!next) return;
    const changed = mode !== next;
    mode = next;
    clearRun();
    renderModes();
    setStatus("running", true);
    if (changed && !destroyed) onModeChange?.(mode.id);
  }

  function chooseSize(value) {
    if (value === size) return;
    size = value;
    renderSize();
    orb.update();
    onSizeChange?.(size);
  }

  function setActive(index, ensureVisible = true) {
    activeOption = index;
    for (const [optionIndex, option] of listOptions.entries()) {
      option.dataset.active = String(optionIndex === index);
    }
    const entry = listOptions[index];
    combo.setAttribute("aria-activedescendant", entry.id);
    if (!ensureVisible) return;
    const top = entry.offsetTop;
    const bottom = top + entry.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function placeList() {
    const bounds = combo.getBoundingClientRect();
    const above = bounds.top - 16;
    const below = window.innerHeight - bounds.bottom - 16;
    const preferred = Math.min(288, window.innerHeight * 0.6);
    const useBelow = above < preferred && below > above;
    list.dataset.side = useBelow ? "below" : "above";
    list.style.maxBlockSize = `${Math.max(0, Math.min(preferred, useBelow ? below : above))}px`;
  }

  function openList(fallback = 0) {
    placeList();
    list.hidden = false;
    combo.setAttribute("aria-expanded", "true");
    const selected = listOptions.findIndex((entry) => entry.dataset.mode === mode.id);
    setActive(selected < 0 ? fallback : selected);
  }

  function closeList() {
    list.hidden = true;
    combo.setAttribute("aria-expanded", "false");
    combo.removeAttribute("aria-activedescendant");
    activeOption = -1;
    typed = "";
    lastTypedAt = 0;
  }

  function commitOption(option) {
    closeList();
    combo.focus({ preventScroll: true });
    chooseMode(option.dataset.mode);
  }

  function menuKeydown(event) {
    if (event.key === "Tab" || event.key === "Escape") {
      if (!list.hidden) {
        closeList();
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
        }
      }
      return;
    }
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      if (list.hidden) openList();
      else commitOption(listOptions[activeOption]);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const lastIndex = listOptions.length - 1;
      if (event.key === "Home" || event.key === "End") {
        if (list.hidden) openList();
        setActive(event.key === "Home" ? 0 : lastIndex);
      } else if (list.hidden) {
        openList(event.key === "ArrowUp" ? lastIndex : 0);
      } else {
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setActive(Math.max(0, Math.min(lastIndex, activeOption + direction)));
      }
      return;
    }
    if (event.isComposing || event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    const now = window.performance.now();
    const character = event.key.toLowerCase();
    const prefixText = now - lastTypedAt < 600 ? typed + character : character;
    const match = (prefix) => listOptions.findIndex(
      (option) => option.textContent.startsWith(prefix) || option.dataset.mode.startsWith(prefix),
    );
    let found = match(prefixText);
    typed = prefixText;
    if (found < 0 && prefixText !== character) {
      typed = character;
      found = match(typed);
    }
    lastTypedAt = now;
    if (found >= 0) {
      event.preventDefault();
      if (list.hidden) openList();
      setActive(found);
    }
  }

  function outsideMenu(event) {
    if (!list.hidden && !combo.contains(event.target) && !list.contains(event.target)) closeList();
  }

  function simulate(outcome) {
    if (outcome === "interrupted") {
      if (runTimer === null) return;
      clearRun();
      setStatus("interrupted", true);
      return;
    }
    clearRun();
    runTimer = window.setTimeout(() => {
      runTimer = null;
      setStatus(outcome, true);
    }, 1400);
    setStatus("running", true);
  }

  function copyFeedback(kind, label, glyph, announcement) {
    copyButton.dataset.feedback = kind;
    copyButton.innerHTML = `${icon(glyph)}<span>${label}</span>`;
    setText(copyAnnouncement, announcement);
  }

  async function copyConfiguration() {
    const attempt = ++copyAttempt;
    if (copyTimer !== null) window.clearTimeout(copyTimer);
    copyTimer = null;
    copyFeedback("pending", "正在复制", "copy", "");
    const configuration = JSON.stringify({ mode: mode.id, size }, null, 2);
    let copied = false;
    try {
      await window.navigator.clipboard.writeText(configuration);
      copied = true;
    } catch {
      // Clipboard support and permission depend on the embedding environment.
    }
    if (destroyed || attempt !== copyAttempt) return;
    if (copied) copyFeedback("success", "已复制", "check", "粒子球配置已复制到剪贴板。");
    else copyFeedback("error", "复制失败", "warning", "无法访问剪贴板。点击复制配置可重试。");
    copyTimer = window.setTimeout(() => {
      copyTimer = null;
      copyFeedback("", "复制配置", "copy", "");
    }, copied ? 2400 : 4200);
  }

  function update(patch = {}) {
    if (destroyed) return;
    if (Object.hasOwn(patch, "onModeChange")) onModeChange = patch.onModeChange;
    if (Object.hasOwn(patch, "onSizeChange")) onSizeChange = patch.onSizeChange;
    if (Object.hasOwn(patch, "onStatusChange")) onStatusChange = patch.onStatusChange;
    if (Object.hasOwn(patch, "height")) {
      if (Number.isFinite(patch.height)) root.style.setProperty("--to-height", `${Math.max(96, patch.height)}px`);
      else root.style.removeProperty("--to-height");
    }
    if (Object.hasOwn(patch, "variant")) variant = patch.variant === "orb" ? "orb" : "demo";
    if (patch.mode !== undefined) mode = findMode(patch.mode) ?? mode;
    if (Number.isFinite(patch.size)) size = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(patch.size)));
    if (patch.status === "running" || Object.hasOwn(OUTCOMES, patch.status)) {
      clearRun();
      status = patch.status;
    }
    if (!root.classList.contains(variant === "orb" ? "to-inline" : "to-demo")) {
      renderVariant();
    }
    renderModes();
    renderSize();
    renderStatus();
    const motion = Object.hasOwn(patch, "reducedMotion") ? { reducedMotion: patch.reducedMotion } : {};
    orb.update({ mode: mode.id, status, ...motion });
    if (!list.hidden) placeList();
  }

  listen(root, "click", (event) => {
    const target = event.target.closest("button, [role=option]");
    if (!target) return;
    if (target === combo) {
      if (list.hidden) openList();
      else closeList();
    } else if (target.matches('[role="option"]')) {
      commitOption(target);
    } else if (target.dataset.mode) {
      chooseMode(target.dataset.mode);
    } else if (target.dataset.size) {
      chooseSize(Number(target.dataset.size));
    } else if (target.dataset.outcome) {
      simulate(target.dataset.outcome);
    } else if (target === copyButton) {
      void copyConfiguration();
    }
  });
  listen(range, "input", () => chooseSize(range.valueAsNumber));
  listen(combo, "keydown", menuKeydown);
  listen(list, "pointerover", (event) => {
    const option = event.target.closest('[role="option"]');
    if (option && event.pointerType === "mouse") setActive(listOptions.indexOf(option), false);
  });
  listen(document, "pointerdown", outsideMenu);
  listen(document, "focusin", outsideMenu);
  listen(window, "resize", () => {
    if (!list.hidden) placeList();
  });

  host.append(root);
  const orb = mountThinkingOrbCanvas(canvas, options);
  disc.classList.toggle("to-fallback", !orb.supported);
  update(options);

  return {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      orb.destroy();
      clearRun();
      if (copyTimer !== null) window.clearTimeout(copyTimer);
      events.abort();
      root.remove();
    },
  };
}
