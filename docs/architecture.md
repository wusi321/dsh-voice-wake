# 架构与内部协议

本文说明 `dsh-voice-wake` 的三层结构、Host 与 Python 服务之间的 JSONL 协议、HTTP API、数据布局和关键时序。只想安装使用的话看 [README](../README.md) 就够了。

## 1. 总览

```mermaid
flowchart TB
  subgraph Browser[DSH Web UI]
    S[设置页 语音唤醒<br/>client.js]
    O[会话输入区 overlay<br/>client.js]
  end

  subgraph Host[DSH Host / Node.js]
    R[/dsh-voice2 路由<br/>index.js/]
    P[venv + 模型准备]
    H[helper 生命周期]
  end

  subgraph Py[Python 语音服务]
    M[麦克风 16 kHz]
    V[Silero VAD]
    K[KWS zipformer]
    A[SenseVoice ASR]
    SP[CAM++ 声纹]
  end

  S -- HTTP GET/POST --> R
  O -- HTTP GET/POST --> R
  R --> H
  H -- spawn / stdin --> Py
  Py -- stdout JSONL --> H
  H -- status --> S
  H -- status --> O
  O -- session.prompt queue --> Session[当前 DSH 会话]
```

| 层 | 文件 | 职责 |
| --- | --- | --- |
| Host | `index.js` | 注册 `/dsh-voice2` 路由；准备 venv/模型；启动/停止 Python；汇总状态 |
| Client | `client.js` | 设置页标签；轮询状态；把新识别结果发送到当前会话 |
| 语音服务 | `voice/wake.py` | 麦克风采集、KWS、VAD、ASR、声纹、声纹录入 |
| 声明 | `cordis.patch.yml` | 把插件插入 DSH 插件树 |

## 2. Host 半（`index.js`）

### 2.1 配置与目录

```js
const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(config.dataDir || path.join(PACKAGE_DIR, 'data'));
const modelsDir = path.join(dataDir, 'models');
const venvDir = path.join(dataDir, 'venv');
const venvPython = path.join(venvDir, 'Scripts', 'python.exe');
const profilePath = path.join(dataDir, 'voiceprint.json');
const keywordsPath = path.join(dataDir, 'keywords.txt');
const statePath = path.join(dataDir, 'state.json');
const helperLog = path.join(dataDir, 'helper.log');
const wakeScript = path.join(PACKAGE_DIR, 'voice', 'wake.py');
```

| 配置键 | 作用 |
| --- | --- |
| `config.dataDir` | 覆盖数据根目录；`path.resolve` 后使用，建议绝对路径 |
| `config.python` | 创建 venv 时优先使用的基础 Python |

`dataDir` 会在插件加载时创建；`keywords.txt` 不存在时写入默认的两个唤醒词：

```text
D IY1 P S IY1 K HH AA1 R N AH0 S @deepseekharness
d à f éi y ú @大肥鱼
```

`state.json` 只保存 `{ "enabled": true/false }`。插件加载后如果 `enabled !== false`，延迟 400 ms 自动启动 helper。

### 2.2 就绪检查

| 检查 | 实现 | 结果 |
| --- | --- | --- |
| Python 环境 | `venvPython -c "import sherpa_onnx, numpy, sounddevice"` | `envReady` |
| 模型 | 检查 SenseVoice 的 `model.int8.onnx` + `tokens.txt`、`silero_vad.onnx`、`speaker/*.onnx`、KWS 的 `tokens/encoder/decoder/joiner` | `modelsReady` |

两者结果会缓存；安装/下载完成后会清空缓存重新检查。

### 2.3 环境安装

1. `findBasePython()` 依次尝试：
   - `config.python`
   - `~/.dsh/dsh-runtimes/*/dependencies/python/python.exe`
   - `python.exe` / `python`
2. 用 `python -m venv data/venv` 创建虚拟环境。
3. 用 venv 的 pip 从清华镜像安装：

```text
sherpa-onnx numpy sounddevice
-i https://pypi.tuna.tsinghua.edu.cn/simple
```

4. 安装完成后重新执行导入检查；失败则把错误写进 `status.error` 和日志。

### 2.4 模型下载

`MODEL_FILES` 定义了四个固定文件和期望字节数：

| 文件 | 期望大小 |
| --- | --- |
| `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/model.int8.onnx` | 239,233,841 |
| 同目录 `tokens.txt` | 315,894 |
| `silero_vad.onnx` | 643,854 |
| `speaker/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` | 28,281,164 |

KWS 模型是单独的 tar.bz2：

| 文件 | 期望大小 |
| --- | --- |
| `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2` | 32,885,699 |

下载实现要点：

- 目标文件已存在且字节数完全一致 → 跳过。
- 写 `.part` 临时文件；已有部分时发 `Range: bytes=N-` 续传。
- CDN 多给字节时先截断到期望大小；下载完成后再次校验字节数。
- 失败最多重试 3 次，每次间隔 1.5 秒。
- KWS 压缩包用 Windows 自带的 `tar.exe -xjf` 解压到 `models/`，然后删除压缩包。
- 只校验**字节数**，不做哈希校验；HTTPS 传输。

`setup` 同一时间只允许一个任务（`setup.running` 互斥），进度通过 `status.setup` 暴露给设置页。关掉设置页不会中止下载，因为任务在 Host 进程里。

### 2.5 helper 生命周期

```js
spawn(venvPython, [
  wakeScript,
  '--models', modelsDir,
  '--profile', profilePath,
  '--kws-keywords', keywordsPath,
  '--follow', '15',
], { cwd: PACKAGE_DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
```

- **启动前置条件**：`envReady()`、`modelsReady()`、`wake.py` 存在；缺一项直接设置 `status.error`，不启动。
- **stdout**：逐行 JSON 事件，Host 解析后更新状态。
- **stderr**：追加写入 `data/helper.log`。
- **停止**：向 stdin 写 `{"cmd":"quit"}`，1.2 秒后 `kill()` 兜底。
- **退出**：如果开关仍为启用，状态显示「语音服务已退出（code）」并记录日志；不会自动无限重启。
- **路由生命周期**：路由和 helper 都放在 `ctx.effect()` 里，插件禁用/卸载时注销路由并停止 helper，避免同一进程里重复注册 `duplicate prefix route`。

### 2.6 状态字段

`GET /dsh-voice2/status` 返回：

```jsonc
{
  "enabled": true,
  "running": true,
  "ready": true,
  "phase": "idle",              // starting | idle | listening | thinking | awake
  "device": "麦克风名称",
  "kws": true,
  "voiceprint": false,
  "level": 0.012,
  "error": "",
  "transcript": { "id": 1, "text": "把台灯打开", "at": 1760000000000 },
  "lastSent": { "id": 1, "sessionId": "...", "at": 1760000001000 },
  "wakeText": "deepseekharness",
  "enroll": null,
  "envReady": true,
  "modelsReady": true,
  "setup": { "running": false, "kind": "", "label": "完成", "done": 0, "total": 0, "log": [] },
  "dataDir": "D:\\dsh-voice-wake\\data",
  "modelsDir": "D:\\dsh-voice-wake\\data\\models",
  "log": ["…最近 8 条…"]
}
```

`phase` 的取值来自 Host 的事件映射：`ready` → `idle`，`wake` → `listening`，`command` → `thinking`，`state` 事件会写入 `idle/awake`。UI 把非 `listening/thinking` 都显示为「待命」。

## 3. Python 语音服务（`voice/wake.py`）

### 3.1 关键常量

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `SR` | 16000 | 采样率 |
| `FRAME` | 512 | 每帧样本数（32 ms，Silero VAD 窗口） |
| `MIN_SILENCE` | 0.35 s | 判定一句结束的静音长度 |
| `MIN_SPEECH` | 0.2 s | VAD 最短语音 |
| `MAX_SPEECH` | 12 s | 单句最长语音 |
| `HISTORY` | 15 s | 保留的原始音频，用于补句首 |
| `PREROLL` | 0.5 s | 每句前额外带的音频 |
| `KWS_CONFIRM` | 3 s | KWS 命中后等 ASR 确认的窗口 |
| `KWS_COOLDOWN` | 1.5 s | 两次 KWS 命中最小间隔 |
| `follow` | 15 s | 唤醒后的跟随窗口（由 Host `--follow` 传入） |

VAD 配置：Silero `threshold=0.5`，`min_silence_duration=0.35`，`min_speech_duration=0.2`，`max_speech_duration=12`，`window_size=512`。
ASR 配置：`OfflineRecognizer.from_sense_voice(..., use_itn=True, language="auto")`，默认 2 线程。
KWS 配置：`keywords_score=1.0`，`keywords_threshold=0.25`，`num_trailing_blanks=1`。

### 3.2 模型发现

`discover_models(explicit)` 的搜索顺序：

1. `--models` 显式目录
2. `%LOCALAPPDATA%\dsh-voice-wake\models`
3. `<插件目录>\data\models`

每个目录里：

| 模型 | 查找规则 |
| --- | --- |
| SenseVoice | `sherpa-onnx-sense-voice*` 或 `sense-voice*`，优先 `model.int8.onnx`，否则 `model.onnx` |
| 声纹 | `speaker/*.onnx`，或文件名含 `campplus` 的 onnx |
| VAD | `silero_vad.onnx` / `silero-vad.onnx` |
| KWS | `sherpa-onnx-kws-*`，优先带 `en.phone`/英文 tokens 的、`chunk-8`、int8 变体 |

KWS 的三件套必须能配对：`encoder-*.onnx` → 同 stem 的 `decoder-*.onnx` + `joiner-*.onnx`；decoder/joiner 允许 int8/非 int8 回退。

### 3.3 关键词过滤

`sanitize_keywords()` 在构造 `KeywordSpotter` **之前**过滤 `keywords.txt`：

- 跳过空行和 `#` 注释；
- 取 `@` 之前的部分，按空格拆 token；
- 只保留所有 token 都存在于模型 `tokens.txt` 的行；
- 写出 `keywords.valid.txt`，返回有效行数。

这样做是因为 sherpa-onnx 在关键词编码失败时会在 C++ 层直接退出，Python 的 `try/except` 接不住。有效行为 0 时 KWS 加载失败，会回退到「每句都跑 ASR」并给出 `warn`。

### 3.4 主循环与时序

```mermaid
sequenceDiagram
  participant Mic as 麦克风
  participant VAD as Silero VAD
  participant KWS as KWS
  participant ASR as SenseVoice
  participant VP as 声纹
  participant Host as index.js
  participant UI as client.js

  Mic->>VAD: 32 ms 帧
  Mic->>KWS: 同一帧
  KWS-->>Host: wake 事件（命中）
  VAD-->>ASR: 一句完整语音
  ASR-->>VP: 文本
  VP-->>Host: command 事件（通过）
  Host-->>UI: status.transcript
  UI->>Host: POST /ack
  UI->>UI: session.prompt(queue)
```

`feed(frame)` 每帧做这些事：

1. 计算 RMS，约每 0.5 秒发一次 `level`；连续 15 秒没有超过 `0.004` 的声音会发一次麦克风警告。
2. 如果 KWS 可用且不在录声纹，把帧喂给 KWS；命中则 `on_kws()`。
3. 把帧喂给 VAD，并从 15 秒环形历史里取「VAD 起点 − preroll」到「VAD 终点」的音频。
4. 对每个完成的语音段调用 `handle_segment()`。
5. 如果处于 `awake` 且超过 `awake_until`，回到 `idle`；KWS 仍未确认则撤回。

### 3.5 一句话的判定逻辑

`handle_segment(samples)`：

1. 小于 0.35 秒直接丢弃。
2. 如果没有 KWS，或者正在录声纹/跟随窗口/KWS 待确认，则继续；否则只把 ≤3 秒的片段存为 `kws_retro`，等 KWS 命中后补确认，不跑 ASR。
3. 录声纹中 → `handle_enroll()`。
4. 否则跑 ASR，得到文本。
5. 用正则 `split_wake()` 判断是否包含唤醒词：
   - 英文兼容 `deep seek harness`、`deepseek-harness`、`deep sick harness` 等变体；
   - 中文兼容「大飞鱼 / 大菲鱼 / 大非鱼」等；
   - 允许前面有「嗯、啊、那个、然后」等填充词。
6. 如果 KWS 已命中但 ASR 没复述出名字：
   - 已录声纹 → 打开跟随窗口，这一句不发送；
   - 未录声纹 → 保守撤回，避免电视/环境声被当成命令。
7. 如果 ASR 复述出唤醒词 → 计算唤醒词后的命令：
   - 有命令 → 先做声纹校验，通过则 `command` 事件；
   - 没有命令 → 只打开跟随窗口。
8. 跟随窗口内的普通句子 → 声纹校验通过后 `normalize()`，过滤停止词，再 `deliver()`。

`normalize()` 会去掉标点、把连续空白压成一个空格；英文命令保留词间空格。

### 3.6 声纹

- 模型：CAM++，`SpeakerEmbeddingExtractor`，CPU，1 线程。
- 录入：三句提示语，每句嵌入至少 0.8 秒；不足会发 `short`，让用户重读。
- 完成：对 3 个向量的均值做归一化；用留一法算自相似度，阈值 `clip(min_self - 0.10, 0.30, 0.45)`。
- 加载：阈值上限压到 0.45；兼容旧 profile。
- 比对：对命令音频前 6 秒做嵌入，取「与均值」和「与每个录入向量」的最大余弦相似度；≥ 阈值通过。
- 未录声纹时 `voice_ok()` 直接返回 `true`（谁都能唤醒）。
- 声纹不符会发 `warn`，这句话不发送，但不会关闭整个跟随窗口。

### 3.7 事件协议（stdout）

每行一个 JSON，UTF-8，`ensure_ascii=False`。

| `t` | 字段 | 何时发 |
| --- | --- | --- |
| `ready` | `asr`, `speaker`, `voiceprint`, `threshold`, `kws`, `device` | 麦克风打开、模型加载完成后 |
| `state` | `state`: `idle` / `awake` | 状态切换 |
| `level` | `rms` | 约每 0.5 秒 |
| `wake` | `text`, `source` | KWS 命中或 ASR 确认唤醒 |
| `command` | `text` | 一条可发送的命令 |
| `heard` | `text`, `sec`, `note` | 仅 `--debug` |
| `enroll` | `state`: `prompt` / `done` / `short` / `cancelled` / `failed`, `index`, `total`, `prompt`, `threshold` | 声纹录入过程 |
| `warn` | `message` | 可恢复的提示 |
| `error` | `message` | 错误（KWS 失败、麦克风打不开等） |

### 3.8 命令协议（stdin）

| 命令 | 作用 |
| --- | --- |
| `{"cmd":"enroll"}` | 开始三句声纹录入 |
| `{"cmd":"cancel-enroll"}` / `{"cmd":"cancel"}` | 取消录入 |
| `{"cmd":"reload"}` | 重新加载声纹文件，发新的 `ready` |
| `{"cmd":"follow","seconds":15}` | 续上/关闭跟随窗口；Host 当前没有使用 |
| `{"cmd":"quit"}` | 退出 |

stdin 关闭（父进程消失）时，服务会自己退出。

### 3.9 独立模式

`main()` 支持绕过 Host 单独运行：

- `--wav file.wav`：用 16 kHz 单声道 wav 代替麦克风，跑完退出；
- `--devices`：列出输入设备；
- `--enroll`：仅提示去设置页录入（命令行录入已不再使用）；
- `--no-kws`：关闭 KWS，每句都跑 ASR；
- `--debug`：输出 `heard` 事件。

这些参数主要用于排错，Host 只传 `--models`、`--profile`、`--kws-keywords`、`--follow`。

## 4. Client 半（`client.js`）

### 4.1 两个插槽

| 插槽 | id | 作用 |
| --- | --- | --- |
| `settings.plugins.tab` | `dsh-voice` | 在「内置插件」里增加「语音唤醒」标签 |
| `conversation.input.overlay` | `dsh-voice-send` | 每个会话挂一个不可见的发送器 |

### 4.2 设置页

- 每 1.2 秒 `GET /dsh-voice2/status`。
- 开关 → `POST /enable`。
- 按钮 → `/setup`、`/enroll`、`/enroll/cancel`、`/forget`、`/test`。
- 进度条读取 `status.setup.done / total`。
- UI 只用 DSH 的 CSS 变量（`--dsw-alias-*`）取色，跟随主题。

### 4.3 自动发送器

```js
const status = await getStatus();
if (!primed) { lastSent = status.transcript?.id ?? 0; primed = true; return; }
if (!status.enabled || !status.running || !status.transcript) return;
if (status.transcript.id <= lastSent) return;
lastSent = status.transcript.id;
const binding = ctx.sessions.binding(sessionId);
if (!binding) return;
await binding.session.prompt([{ type: 'text', text: status.transcript.text }], 'queue');
await post('/ack', { id: status.transcript.id, sessionId });
```

要点：

- 每 700 ms 轮询一次。
- 首次挂载只「记下当前 id」，不重放旧结果。
- 同一 id 只发送一次（`lastSent` 在客户端闭包里）。
- `'queue'` 模式：会话忙时排队，不打断正在生成的回答。
- 没有绑定会话时这条结果会被跳过（id 已经推进）。
- 发送成功后 POST `/ack`，Host 记录 `lastSent` 供设置页显示。

## 5. HTTP API

所有接口都在 DSH Web 服务的 `/dsh-voice2` 前缀下，JSON 请求/响应，无额外鉴权。

| 方法 | 路径 | 请求体 | 说明 |
| --- | --- | --- | --- |
| GET | `/dsh-voice2` 或 `/dsh-voice2/status` | — | 返回状态 |
| POST | `/dsh-voice2/enable` | `{ "enabled": true }` | 持久化开关，启动/停止 helper |
| POST | `/dsh-voice2/setup` | `{ "target": "env" \| "models" \| "all" }` | 启动后台准备任务，立即返回 `{started:true,target}` |
| POST | `/dsh-voice2/enroll` | — | 开始声纹录入；helper 未启动时返回当前状态 |
| POST | `/dsh-voice2/enroll/cancel` | — | 取消录入 |
| POST | `/dsh-voice2/forget` | — | 删除 `voiceprint.json`，发 `reload` |
| POST | `/dsh-voice2/ack` | `{ "id": 1, "sessionId": "..." }` | 记录客户端已发送 |
| POST | `/dsh-voice2/test` | `{ "text": "语音唤醒测试" }` | 不经过麦克风，模拟一条识别结果 |

- 未知路由返回 `404 {"error":"unknown route"}`。
- 路由内部异常返回 `500 {"error":"..."}`。
- `setup` 是异步的：先返回 `started`，进度靠轮询 `status.setup`。

## 6. 数据布局

```text
<dataDir>/
├─ venv/
│  ├─ Scripts/python.exe          # Host 使用的解释器
│  └─ Lib/site-packages/          # sherpa-onnx, numpy, sounddevice
├─ models/
│  ├─ sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/
│  │  ├─ model.int8.onnx
│  │  └─ tokens.txt
│  ├─ sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20/
│  │  ├─ tokens.txt
│  │  ├─ encoder-*.onnx
│  │  ├─ decoder-*.onnx
│  │  ├─ joiner-*.onnx
│  │  ├─ en.phone
│  │  └─ test_wavs/
│  ├─ silero_vad.onnx
│  └─ speaker/
│     └─ 3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
├─ keywords.txt                   # 默认关键词，可编辑
├─ keywords.valid.txt             # 每次加载时生成
├─ voiceprint.json                # 录过声纹才有
├─ state.json                     # {"enabled":true}
└─ helper.log                     # Python stderr
```

## 7. 生命周期

```mermaid
sequenceDiagram
  participant App as DSH 启动
  participant Host as index.js
  participant Py as wake.py
  participant UI as 设置页

  App->>Host: 加载插件
  Host->>Host: 注册 /dsh-voice2
  Host->>Host: 读 state.json
  alt enabled
    Host->>Py: spawn（400 ms 后）
    Py-->>Host: ready
  end
  UI->>Host: GET status（轮询）
  UI->>Host: POST enable true
  Host->>Py: spawn
  Py-->>Host: ready {device,kws,voiceprint}
  Py-->>Host: wake / command
  Host-->>UI: status.transcript
  UI->>Host: ack
  UI->>UI: session.prompt(queue)
  UI->>Host: POST enable false
  Host->>Py: quit + kill
  Host->>Host: 注销路由（插件卸载时）
```

## 8. 已知限制

- **仅 Windows**：venv 路径、`LOCALAPPDATA`、`tar.exe` 都按 Windows 实现；其他平台未适配。
- **默认输入设备**：设置页不能选设备；需要 `--device` 手动运行 helper。
- **固定唤醒词**：UI 不提供改词；高级用户可以改 `keywords.txt`，但 ASR 仍需能复述出唤醒词才会确认。
- **非流式识别**：一句话结束后才发送，没有逐字上屏。
- **单句上限 12 秒**：超过会被 VAD 切开。
- **单实例**：一个 DSH 进程一个 helper，麦克风被占用时另一个实例会打不开。
- **无鉴权**：本地 HTTP 接口，不要暴露到不可信网络。
- **自动发送**：识别错误也会直接进会话；声纹只能降低「别人说话被误发」的概率，不能纠正识别错误。
- **下载校验**：只校验字节数，不校验哈希；如需更强校验，请自行核对上游文件。

## 9. 扩展点

- 在 `index.js` 的 `route()` 里加接口（例如设备选择、跟随窗口设置）。
- 在 `client.js` 的 `VoiceSettings` 里加 UI；状态字段已经通过 `status()` 暴露。
- 在 `wake.py` 的 `Engine` 里替换 ASR/KWS 模型，或调整 VAD 常量。
- 通过 `config.dataDir` 把运行时数据移到其他盘，避免插件目录过大。

改完后按 [CONTRIBUTING.md](../CONTRIBUTING.md) 的检查清单自测。
