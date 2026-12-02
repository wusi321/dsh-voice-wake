# 配置与调优

本文覆盖 `dsh-voice-wake` 的可配置项、关键词写法、手动模型布局和高级运行参数。安装步骤见 [README](../README.md)，排错见 [troubleshooting.md](troubleshooting.md)。

## 1. Host 配置

插件在 `package.json` 里没有单独的配置 schema，配置通过 DSH 的 profile patch 层传入。默认值在 `index.js` 的 `apply(ctx, config)` 里读取。

### 1.1 可配置项

| 键 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `dataDir` | string | `<插件目录>\data` | venv、模型、声纹、状态、日志的根目录 |
| `python` | string | 自动查找 | 创建 venv 用的基础 Python 解释器路径 |

### 1.2 在 profile 里覆盖

编辑 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`（Web profile 对应 `web`）：

```yaml
# 顶层是 YAML 数组
- id: dsh-voice-wake
  config:
    dataDir: 'D:\dsh-voice-data'
    python: 'C:\Python311\python.exe'
```

修改后**完全退出并重启 DSH**，Host 只在插件加载时读配置。

注意：

- `dataDir` 会被 `path.resolve()` 处理；相对路径相对于 DSH 进程的工作目录，建议写绝对路径。
- 换 `dataDir` 不会自动迁移旧数据；需要把旧的 `venv`、`models` 等复制过去，或重新点「安装/下载」。
- `python` 必须是基础解释器，不是 venv 里的 `python.exe`；Host 会用它在 `dataDir` 下创建 venv。

## 2. 唤醒词与关键词

### 2.1 默认关键词

首次加载时，Host 会在 `data\keywords.txt` 写入：

```text
D IY1 P S IY1 K HH AA1 R N AH0 S @deepseekharness
d à f éi y ú @大肥鱼
```

- 前半部分是模型 `tokens.txt` 里的 token（英文是 CMU 音素，中文是带声调的拼音）；
- `@` 后面是标签，KWS 命中时会作为 `wake` 事件的 `text`；
- 一行一个关键词。

### 2.2 修改关键词

1. 用 UTF-8 编辑器打开 `data\keywords.txt`；
2. 按上面的格式增删行；
3. 在设置页关掉再打开开关（让 Python 服务重新加载），或重启 DSH；
4. 看 `data\keywords.valid.txt`：这是过滤后的实际结果；
5. 如果 `valid.txt` 为空，说明所有 token 都不在模型词表里，KWS 会加载失败并回退到「每句都跑 ASR」。

限制：

- token 必须存在于 `data\models\sherpa-onnx-kws-*\tokens.txt`；不能直接写任意汉字或英文单词。
- 当前 ASR 复核只认 `deepseekharness` / `大肥鱼` 及少量变体。改 KWS 关键词只改了声学门控；如果换成完全不同的词，还需要改 `voice/wake.py` 里的 `WAKE_RE` / `NAME_RE` 才能完成「ASR 确认」。
- 不建议把关键词写得太短（如单个音节），误唤醒会明显增加。

### 2.3 误唤醒/不灵敏

| 需求 | 做法 |
| --- | --- |
| 更灵敏 | 降低 `DSH_VOICE_KWS_THRESHOLD`（默认 0.25），或重新录入更清晰的关键词 |
| 更保守 | 提高 `DSH_VOICE_KWS_THRESHOLD`，或减少关键词行数 |
| 环境声误触发 | 录声纹；或提高 threshold；或关闭 KWS 改用识别唤醒（不推荐） |
| 完全关闭 KWS | 设置 `DSH_VOICE_KWS=0`；每句都会跑 ASR，CPU 占用更高 |

## 3. 跟随窗口与阈值

### 3.1 跟随窗口

Host 启动 helper 时固定传 `--follow 15`：

```js
// index.js
const args = [wakeScript, '--models', modelsDir, '--profile', profilePath,
  '--kws-keywords', keywordsPath, '--follow', '15'];
```

要改时长，编辑这一行（例如 `30`），然后重启 DSH。当前没有 UI 配置项。

`wake.py` 还支持通过 stdin 发 `{"cmd":"follow","seconds":30}` 续窗口，但 Host 目前没有使用；这是留给二次开发的扩展点。

### 3.2 KWS 阈值

`wake.py` 的默认值：

```text
keywords_score     1.0     （DSH_VOICE_KWS_SCORE）
keywords_threshold 0.25    （DSH_VOICE_KWS_THRESHOLD）
```

Host 没有把这两个值做成配置项，但 Node 的 `spawn` 默认继承进程环境变量，所以可以在系统里设置后重启 DSH：

```powershell
[Environment]::SetEnvironmentVariable('DSH_VOICE_KWS_THRESHOLD', '0.35', 'User')
```

兼容旧变量名：`DAOZAI_VOICE_KWS`、`DAOZAI_VOICE_KWS_SCORE`、`DAOZAI_VOICE_KWS_THRESHOLD`。

### 3.3 其他常量

这些是 `voice/wake.py` 顶部的常量，改完需要重启 helper：

| 常量 | 默认 | 作用 |
| --- | --- | --- |
| `PREROLL` | 0.5 s | 每句前补的音频，防止句首被 VAD 切掉 |
| `MIN_SILENCE` | 0.35 s | 判定一句结束的静音长度 |
| `MAX_SPEECH` | 12 s | 单句最长时长 |
| `KWS_CONFIRM` | 3 s | KWS 命中后等 ASR 确认的窗口 |
| `KWS_COOLDOWN` | 1.5 s | 两次 KWS 命中的最小间隔 |
| `FRAME` | 512 | 32 ms 帧长，Silero VAD 要求 |

## 4. 高级运行参数（`voice/wake.py`）

Host 只传四个参数；下面这些用于手动运行或排错。

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--models` | 自动查找 | 模型根目录 |
| `--speaker-model` | 自动查找 | CAM++ 声纹模型路径 |
| `--profile` | `%LOCALAPPDATA%\dsh-voice-wake\voiceprint.json` | 声纹文件；Host 会显式传 `data\voiceprint.json` |
| `--device` | 系统默认 | 输入设备编号，用 `--devices` 查看 |
| `--follow` | 15 | 唤醒后跟随窗口秒数 |
| `--preroll` | 0.5 | 句首补的秒数 |
| `--threads` | 2 | ASR 线程数 |
| `--loose` | 关 | 兼容旧参数；当前唤醒词固定，实际效果有限 |
| `--kws` / `--no-kws` | 开 | 是否用 KWS 门控 |
| `--kws-model` | 自动查找 | KWS 模型目录 |
| `--kws-keywords` / `--keywords` | 自动 | 关键词文件路径 |
| `--kws-score` | 1.0 | KWS `keywords_score` |
| `--kws-threshold` | 0.25 | KWS `keywords_threshold` |
| `--debug` | 关 | 输出 `heard` 事件和更多诊断 |
| `--quiet-mic-warning` | 关 | 不提示「麦克风一直没有声音」 |
| `--wav` | — | 用 wav 代替麦克风 |
| `--devices` | — | 列出输入设备 |
| `--enroll` | — | 仅提示去设置页录入 |

示例：

```powershell
# 指定设备、放宽跟随窗口、开调试
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models `
  --profile .\data\voiceprint.json `
  --kws-keywords .\data\keywords.txt `
  --device 2 --follow 30 --debug
```

## 5. 手动安装模型

自动下载失败时，可以按下面的布局手动放置。Host 的 `modelsReady()` 会做存在性检查；设置页的「下载语音模型」也会跳过已存在且大小正确的文件。

### 5.1 目录结构

```text
data\models\
├─ sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17\
│  ├─ model.int8.onnx        # 239,233,841 字节
│  └─ tokens.txt             #     315,894 字节
├─ sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20\
│  ├─ tokens.txt
│  ├─ encoder-*.onnx
│  ├─ decoder-*.onnx
│  ├─ joiner-*.onnx
│  ├─ en.phone
│  └─ test_wavs\
├─ silero_vad.onnx           #     643,854 字节
└─ speaker\
   └─ 3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx  # 28,281,164 字节
```

### 5.2 下载地址

| 文件 | 地址 |
| --- | --- |
| SenseVoice `model.int8.onnx` | `https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx` |
| SenseVoice `tokens.txt` | `https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt` |
| `silero_vad.onnx` | `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx` |
| CAM++ | `https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` |
| KWS tar.bz2 | `https://ghproxy.net/https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2` |

KWS 也可以直接从 GitHub 下载：

```text
https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2
```

解压：

```powershell
tar -xjf .\sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2 -C .\data\models
```

没有 `tar.exe` 时用 7-Zip 解压，保持顶层目录名不变。

### 5.3 校验

```powershell
Get-Item .\data\models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17\model.int8.onnx |
  Select-Object Length
Get-Item .\data\models\silero_vad.onnx | Select-Object Length
Get-ChildItem .\data\models\speaker
```

大小不一致时，Host 会认为文件不存在并重新下载；手动放置时请尽量精确。

## 6. 重置与修复

| 想重置 | 操作 |
| --- | --- |
| Python 环境 | 关开关 → 删除 `data\venv` → 点「安装/修复语音环境」 |
| 模型 | 关开关 → 删除 `data\models` → 点「下载语音模型」 |
| 声纹 | 设置页「忘掉我的声音」，或删除 `data\voiceprint.json` |
| 开关状态 | 删除 `data\state.json`（下次默认关闭） |
| 日志 | 删除 `data\helper.log` |
| 全部 | 关开关 → 删除整个 `data` 目录 → 重新准备 |

## 7. 多 profile / 多实例

- 同一个插件包可以被多个 DSH profile link；每个 profile 都会启动自己的 helper。
- 默认 `dataDir` 指向同一个插件目录下的 `data`，多个实例会争抢同一个麦克风和同一份 venv/模型。
- 需要同时运行多个实例时，给每个 profile 配置不同的 `dataDir`，或只在一个 profile 里启用语音。

## 8. 性能建议

- 模型是 int8 量化版，CPU 推理；低端机器上首次加载会慢几秒，之后常驻内存。
- ASR 默认 2 线程；CPU 核心多可以改 `--threads`，但会和其他应用抢资源。
- 空闲时只跑 KWS（每 32 ms 一帧），CPU 占用明显低于持续 ASR。
- 麦克风离人近、环境噪声低，识别和声纹都会更稳。
- 模型和 venv 建议放在 SSD；机械盘首次加载会明显更慢。
