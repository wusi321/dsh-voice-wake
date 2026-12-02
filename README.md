# dsh-voice-wake

> 给 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 用的 **Windows 本地语音唤醒输入插件**：喊一声「deepseekharness」或「大肥鱼」，说完话，识别结果自动发进当前会话。

[![license](https://img.shields.io/github/license/wusi321/dsh-voice-wake)](LICENSE)
[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4)](#环境要求)
[![version](https://img.shields.io/badge/version-0.1.2-orange)](package.json)
[![DSH](https://img.shields.io/badge/DSH-Web%20plugin-4d8dff)](https://github.com/deepseek-ai/deepseek-harness)

<img src="img/settings.png" alt="DSH 设置 → 内置插件 → 语音唤醒" width="720">

<sub>界面示意，具体文案以当前版本为准。</sub>

---

## 目录

- [它是什么](#它是什么)
- [功能](#功能)
- [工作流程](#工作流程)
- [环境要求](#环境要求)
- [安装](#安装)
- [首次配置](#3-首次配置)
- [使用](#使用)
- [设置页说明](#设置页说明)
- [配置](#配置)
- [数据与隐私](#数据与隐私)
- [模型与许可](#模型与许可)
- [为什么仓库里没有模型](#为什么仓库里没有模型)
- [常见问题](#常见问题)
- [项目结构](#项目结构)
- [开发与调试](#开发与调试)
- [卸载](#卸载)
- [English](#english)
- [更新日志](#更新日志)
- [License](#license)

## 它是什么

`dsh-voice-wake` 是 DSH 的一个纯本地语音输入插件。它在后台启动一个独立的 Python 语音服务，用麦克风做关键词唤醒（KWS）、静音切句、语音识别（ASR），可选地做声纹校验，然后把识别出的文字交给 DSH 客户端，由客户端发送到**当前打开的会话**。

它不依赖第三方语音 API，也不会上传音频。模型和推理都在本机，只有最终识别出的文字会进入会话，之后是否发给模型服务由 DSH 的正常会话流程决定。

适合这些场景：

- 手不方便离开键盘/鼠标，想直接说一句话让 DSH 去执行；
- 长会话里想用语音追加需求，不想每次切窗口打字；
- 希望语音能力完全本地、可离线运行，不把麦克风音频交给云端。

## 功能

- **两个唤醒词**：「deepseekharness」（读作 *deep seek harness*）和「大肥鱼」。
- **KWS 声学门控**：没听到唤醒词时只跑关键词检测，不跑 ASR；空闲时 CPU 占用更低。
- **本地语音识别**：SenseVoiceSmall（中/英/日/韩/粤），16 kHz 单声道，带标点和逆文本规整。
- **Silero VAD 切句**：自动判断一句话何时结束；每句前补 0.5 秒，减少句首被切掉。
- **15 秒跟随窗口**：唤醒后 15 秒内可以连续追问，不用重复喊唤醒词。
- **可选声纹**：录三句话后，只有你的声音能触发命令；也可随时「忘掉我的声音」。
- **自动发送**：识别结果按队列送进当前会话，不打断正在生成的回答。
- **一键准备环境**：设置页里安装独立 venv、安装依赖、下载模型，带进度和日志。
- **完全独立**：自带 venv 和模型目录，不依赖其他语音插件或全局 Python 包。
- **无云端、无密钥**：插件本身不读取任何 API Key，也不发起语音上传。

## 工作流程

```mermaid
flowchart LR
  A[麦克风 16 kHz] --> B[Silero VAD 切句]
  B --> C{KWS 命中唤醒词?}
  C -- 否 --> D[跳过，不跑 ASR]
  C -- 是 --> E[SenseVoice 本地识别]
  E --> F{声纹通过?}
  F -- 否 --> G[设置页提示，不发送]
  F -- 是 --> H[command 事件到 DSH Host]
  H --> I[client.js 发送到当前会话]
```

1. 浏览器里的设置页打开开关后，DSH Host 启动 `voice/wake.py`。
2. Python 服务持续读取麦克风；VAD 把语音切成一句一句。
3. 每一句先过 KWS。没命中唤醒词就丢弃，不跑 ASR。
4. 命中后，用 SenseVoice 识别这一句，并检查是否真的包含唤醒词。
5. 如果录了声纹，再校验这句话是不是你本人说的。
6. 识别文本通过 stdout JSON 事件交给 Host；客户端轮询到新的 `transcript` 后调用 `session.prompt(..., 'queue')`，发进当前会话。

更细的模块划分、HTTP API、事件协议和时序见 [docs/architecture.md](docs/architecture.md)。

## 环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | **Windows 10 / 11 x64**（目前只验证了 Windows） |
| DSH | 桌面版或带 Web UI 的 DSH，需要支持 `webServer` 与客户端 `slots` |
| Python | **3.10 – 3.12**，推荐 3.11 或 3.12 |
| 麦克风 | 系统默认输入设备即可；建议 16 kHz 支持的麦克风/阵列麦克风 |
| 磁盘 | 首次准备约 **400–500 MB**（venv 约 120 MB + 模型约 300 MB） |
| 网络 | 仅首次安装依赖和下载模型时需要 |
| 内存 | 建议 8 GB 以上；模型常驻内存，空闲时也会占用数百 MB |

说明：

- 插件会在 `data/` 下创建自己的 Python venv，不污染全局 Python。
- 查找 Python 的顺序：`config.python` → `~/.dsh/dsh-runtimes/*/dependencies/python/python.exe`（DSH 自带运行时）→ PATH 里的 `python.exe` / `python`。
- 没有 Python 也能先装插件；点「安装/修复语音环境」时会提示先装 Python。
- 插件本身没有 npm 依赖，不需要构建。

## 安装

### 1. 获取源码

```powershell
git clone https://github.com/wusi321/dsh-voice-wake.git D:\dsh-voice-wake
```

仓库里**不包含**模型和 venv，克隆下来不到 1 MB；首次使用在设置页里下载。

### 2. 挂到 DSH

DSH 按 profile 加载插件。桌面版的 `desktop` profile 由 Electron 管理，推荐优先用 DSH 插件管理器里的「从本地目录安装」入口（不同版本入口名称可能略有不同）；如果没有该入口，可以手动 link。

**方式 A：DSH 插件管理器（推荐，若你的版本支持）**

1. 打开 DSH 设置 → 插件 / 内置插件。
2. 选择「从本地安装」或「安装本地插件」，选中 `D:\dsh-voice-wake`。
3. 安装完成后完全退出 DSH，再重新启动。

**方式 B：手动 link 到 desktop profile（已验证）**

编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`：

```jsonc
{
  "dependencies": {
    // …其他依赖…
    "@local/dsh-voice-wake": "link:D:\\dsh-voice-wake"
  },
  "dsh": {
    "profile": {
      "bundles": [
        // …其他 bundle…
        "@local/dsh-voice-wake"
      ]
    }
  }
}
```

然后在 profile 目录安装并重启：

```powershell
cd "$env:USERPROFILE\.dsh\profiles\desktop"
pnpm install
```

如果 `pnpm` 不在 PATH：先用 `npm install -g pnpm` 安装，或改用 DSH 插件管理器。装好后**完全退出 DSH**（不是只关窗口）再启动，插件层只在进程启动时加载。

**Web / CLI profile**

如果你用的是 `dsh web` 的 `web` profile，可以直接用 CLI 安装本地目录：

```powershell
dsh plugin --profile web add link:D:\dsh-voice-wake
```

> `desktop` profile 由 Electron 应用独占管理，`dsh plugin --profile desktop ...` 会被拒绝，这是 DSH 的保护机制，不是插件问题。

### 3. 首次配置

重启 DSH 后：

1. 打开 **设置 → 内置插件 → 语音唤醒**。
2. 点 **「安装/修复语音环境」**：创建 `data\venv`，从清华 PyPI 镜像安装 `sherpa-onnx`、`numpy`、`sounddevice`。约 1–3 分钟。
3. 点 **「下载语音模型」**：下载 SenseVoice、KWS、Silero VAD、CAM++ 声纹模型，约 300 MB。可以关掉设置页，下载会在后台继续。
4. 打开右上角开关。状态应变为「待命」，并显示麦克风设备名。
5. 如果 Windows 弹出麦克风权限，选择允许；也可以在 **设置 → 隐私和安全性 → 麦克风** 里确认「允许桌面应用访问麦克风」。
6. 点 **「测试发送」**，确认当前会话收到一条「语音唤醒测试」。

两次准备都完成后，`data` 目录大致是：

```text
data\
├─ venv\                 # 独立 Python 环境
├─ models\               # SenseVoice / KWS / VAD / CAM++
├─ keywords.txt          # KWS 关键词（可改）
├─ keywords.valid.txt    # 过滤后实际加载的关键词
├─ state.json            # 开关状态
├─ voiceprint.json       # 声纹（录过才有）
└─ helper.log            # Python 服务的 stderr
```

## 使用

### 唤醒词

| 唤醒词 | 读法 | 说明 |
| --- | --- | --- |
| `deepseekharness` | *deep seek harness* | 英文，KWS 用 phone 序列匹配 |
| `大肥鱼` | *dà féi yú* | 中文，兼容「大飞鱼 / 大菲鱼」等识别变体 |

### 一次完整交互

1. 说「deepseekharness」或「大肥鱼」。
2. 设置页状态变成「在听你说…」，随后进入 15 秒跟随窗口。
3. 说出命令，例如「帮我把这个函数的错误处理补上」。
4. VAD 判断句子结束后，本地识别并自动发送到当前会话。
5. 15 秒内可以继续说下一句，不需要再次唤醒。

也可以一口气说：

> 「deepseekharness，帮我看一下这个报错。」

KWS 命中后，ASR 只要在这一句里复述出唤醒词，就会把唤醒词后面的内容当命令发送。

### 跟随窗口

- 默认 **15 秒**。每发送一条命令会重新计时。
- 窗口内说的每一句都会单独做声纹校验（如果录了声纹）。
- 超时后回到「待命」，需要重新喊唤醒词。
- 当前版本没有在 UI 里暴露时长；要改可以编辑 `index.js` 里的 `--follow 15`，重启 DSH 后生效。手动运行 helper 改 `--follow` 只用于调试，不会改变插件行为。

### 不会发送的内容

以下短句会被当作「停止/结束」忽略，不会发进会话：

```text
停 / 停下 / 停一下 / 别说了 / 不用了 / 算了 / 好了 / 可以了 / 嗯 / 啊 / 哦
```

### 声纹（可选）

- 点「录入声音」，按提示读三句话，每句约 1 秒以上。
- 录入完成后，命令会先做 CAM++ 声纹比对；不匹配时设置页会提示「声纹不符」，这句话不会发送。
- 声纹只校验**命令**，不校验单独的唤醒词，避免刚唤醒就因为唤醒词太短被误拒。
- 「忘掉我的声音」会删除 `voiceprint.json` 并立即重新加载，之后回到「谁都能唤醒」的状态。
- 声纹是生物特征数据，只保存在本机 `data\voiceprint.json`，不会上传。

### 发送行为

- 识别结果通过 DSH 的 `session.prompt(..., 'queue')` 进入当前会话，按队列发送，不打断正在生成的回答。
- 只有当前打开的、已绑定会话的页面会发送；没有会话绑定时会跳过这条识别结果。
- 页面刷新后不会重放旧识别结果。

## 设置页说明

| 区域 | 说明 |
| --- | --- |
| 右上角开关 | 启用/停用语音服务；状态会持久化到 `data\state.json`，下次启动自动恢复 |
| 唤醒词 | 显示当前固定的两个唤醒词和跟随窗口说明 |
| 状态 | 已关闭 / 未启动 / 待命 / 在听你说… / 已识别，发送中 / 异常，并显示设备名 |
| 引擎 | `KWS 声学门控` 表示 KWS 已加载；`已录声纹` 表示声纹已就绪 |
| 环境 | 独立 venv 是否就绪 |
| 模型 | 本地模型是否齐全 |
| 最近识别 | 最近一条识别文本和编号 |
| 已发送到当前会话 | 客户端 ack 后显示的消息编号 |
| 录入声纹 | 显示第几句、要读的提示语、取消按钮 |
| 准备进度 | 安装依赖/下载模型时的进度条和当前步骤 |
| 日志 | 最近几条运行日志（Host 内存日志，不是完整文件） |
| 数据目录 | 当前实际使用的数据目录 |

| 按钮 | 作用 |
| --- | --- |
| 安装/修复语音环境 | 创建/复用 venv，安装 `sherpa-onnx`、`numpy`、`sounddevice` |
| 下载语音模型 | 下载并校验模型；支持断点续传，失败自动重试 |
| 录入声音 | 进入三句声纹录入；需要语音服务正在运行 |
| 测试发送 | 不经过麦克风，模拟一条识别结果，验证「识别 → 发送」链路 |
| 忘掉我的声音 | 删除声纹文件并重新加载 |

## 配置

插件支持两个 Host 配置项，在 profile 的 patch 层里按插件 id 覆盖：

```yaml
# %USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml
- id: dsh-voice-wake
  config:
    dataDir: 'D:\dsh-voice-data'
    python: 'C:\Python311\python.exe'
```

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `dataDir` | `<插件目录>\data` | venv、模型、声纹、状态、日志的根目录；建议写绝对路径 |
| `python` | 自动查找 | 用来创建 venv 的基础 Python 解释器；需要能 `import sys` 且版本 ≥ 3.10 |

修改后需要完全退出并重启 DSH。更完整的可调参数（关键词、KWS 阈值、设备、跟随窗口、环境变量、手动模型布局）见 [docs/configuration.md](docs/configuration.md)。

## 数据与隐私

**本地处理**

- 麦克风音频只进入本机 Python 进程，不经过 DSH Web 服务，也不上传。
- ASR、KWS、VAD、声纹推理全部在本机 CPU 上完成。
- 插件不收集遥测，不读取 API Key，不访问除模型/依赖下载之外的网络地址。

**会离开本机的内容**

- 识别出的**文字**会进入当前 DSH 会话。之后 DSH 是否会把它发给模型服务，取决于你的 DSH 会话配置和所用模型，这部分是 DSH 的正常行为，不是本插件额外上传。
- 首次准备环境时，会访问清华 PyPI 镜像、hf-mirror、GitHub Releases/ghproxy 下载依赖和模型。

**本地数据**

| 文件/目录 | 内容 | 是否敏感 |
| --- | --- | --- |
| `data\venv` | 独立 Python 环境 | 否 |
| `data\models` | ONNX 模型 | 否 |
| `data\keywords.txt` | KWS 关键词 | 否 |
| `data\state.json` | 开关状态 | 否 |
| `data\voiceprint.json` | 声纹向量 | **是**，生物特征 |
| `data\helper.log` | Python 服务的 stderr | 可能含设备名/错误信息 |

**接口安全**

DSH Host 在本地 Web 服务上注册了 `/dsh-voice2` 前缀路由，没有额外的鉴权。它只适合在本机使用；不要把 DSH 的 Web 端口暴露到局域网或公网。插件卸载/禁用时会注销路由并停止 helper。

删除数据：先在设置页关闭开关，再删除整个 `data` 目录即可；声纹也可以先点「忘掉我的声音」。

## 模型与许可

| 用途 | 模型 | 体积 | 来源 |
| --- | --- | --- | --- |
| 语音识别 | SenseVoiceSmall int8（中英日韩粤） | ≈228 MB | [hf-mirror](https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) |
| 唤醒词 KWS | sherpa-onnx KWS zipformer zh-en 3M（2025-12-20） | ≈31 MB（tar.bz2） | [k2-fsa releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models) |
| 静音检测 | `silero_vad.onnx` | ≈0.6 MB | [sherpa-onnx asr-models](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) |
| 声纹 | 3D-Speaker CAM++（zh/en 16k） | ≈27 MB | [sherpa-onnx speaker models](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models) |

- 推理框架：[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0）。
- SenseVoice 代码仓库：[QwenAudio/SenseVoice](https://github.com/QwenAudio/SenseVoice)（MIT）；模型权重的许可以模型卡为准。
- Silero VAD：[snakers4/silero-vad](https://github.com/snakers4/silero-vad)（MIT）。
- CAM++：[modelscope/3D-Speaker](https://github.com/modelscope/3D-Speaker)（Apache-2.0）。
- 本仓库代码：Apache-2.0，见 [LICENSE](LICENSE)。

模型由各自的上游发布，下载和使用前请阅读对应模型页的许可条款；商用场景请自行确认模型权重许可。

## 为什么仓库里没有模型

- GitHub 单文件限制 100 MB，而 `model.int8.onnx` 就有约 228 MB，直接提交会被拒绝。
- 模型和 venv 体积大（400 MB+），会让 clone 和 CI 变得非常慢。
- 模型有独立的版本和许可，不适合跟插件代码绑在一个仓库里。
- 本仓库的 `.gitignore` 已忽略 `/data/`、`*.onnx`、`*.wav`、`*.tar.bz2` 等运行时文件，正常开发不会再误提交。

如果 clone 下来发现仓库不到 1 MB，这是**正确**的；在设置页点「下载语音模型」即可补齐。

## 常见问题

| 现象 | 先看 |
| --- | --- |
| 提示「语音环境未安装」/ pip 安装失败 | [排错：环境](docs/troubleshooting.md#环境与依赖) |
| 提示「语音模型未下载」/ 下载卡住 | [排错：模型](docs/troubleshooting.md#模型下载) |
| 提示「找不到 Python 3.10+」 | [排错：Python](docs/troubleshooting.md#python-相关) |
| 打不开麦克风 / 一直没声音 | [排错：麦克风](docs/troubleshooting.md#麦克风) |
| 喊了唤醒词没反应 | [排错：唤醒与识别](docs/troubleshooting.md#唤醒与识别) |
| 提示「声纹不符」 | [排错：声纹](docs/troubleshooting.md#声纹) |
| 设置页没有「语音唤醒」标签 | [排错：插件加载](docs/troubleshooting.md#插件与界面) |
| 识别了但没发进会话 | [排错：发送链路](docs/troubleshooting.md#发送链路) |

快速自查：

```powershell
# 看 Python 服务日志
Get-Content .\data\helper.log -Tail 50

# 列出输入设备
.\data\venv\Scripts\python.exe .\voice\wake.py --devices

# 手动跑一段测试音频
.\data\venv\Scripts\python.exe .\voice\wake.py --models .\data\models --wav .\test.wav --debug
```

## 项目结构

```text
dsh-voice-wake/
├─ index.js              # Host 半：HTTP 路由、venv/模型准备、helper 生命周期
├─ client.js             # Client 半：设置页标签 + 会话发送 overlay
├─ cordis.patch.yml      # 插件插入声明
├─ voice/
│  └─ wake.py            # Python 语音服务：麦克风/KWS/VAD/ASR/声纹
├─ locale/
│  ├─ zh.json
│  └─ en.json
├─ img/
│  └─ settings.png       # 设置页截图
├─ docs/
│  ├─ architecture.md    # 模块、API、事件协议、时序
│  ├─ configuration.md   # 配置、关键词、高级参数
│  └─ troubleshooting.md # 排错手册
├─ CHANGELOG.md
├─ CONTRIBUTING.md
├─ SECURITY.md
├─ README.md
├─ LICENSE
└─ data/                 # 运行时生成，已 gitignore
```

## 开发与调试

插件不需要构建：`index.js` 是 ESM，`client.js` 由 DSH 的 `window.__ModuleLoader__` 加载。改完后在 DSH 里禁用/启用插件或重启即可。

**单独运行 Python 服务**

```powershell
# 用插件自己的 venv
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models `
  --profile .\data\voiceprint.json `
  --kws-keywords .\data\keywords.txt `
  --follow 15 --debug
```

**用 wav 代替麦克风**

```powershell
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models --wav .\test.wav --debug
```

wav 需要 16 kHz、单声道、16-bit PCM。KWS 模型目录里的 `test_wavs` 可以直接试。

**其他常用参数**

```text
--devices                列出输入设备编号
--device 2               指定输入设备
--no-kws                 关掉 KWS，每句都跑 ASR（兼容模式）
--kws-threshold 0.25     降低阈值更灵敏，升高更保守
--kws-score 1.0          KWS keywords_score
--preroll 0.5            每句前补的秒数
--threads 2              ASR 线程数
--quiet-mic-warning      不提示「麦克风一直没有声音」
--enroll                 仅提示去设置页录入（命令行录入已不再使用）
```

**语法检查**

```powershell
node --check index.js
node --check client.js
python -m py_compile voice/wake.py
```

提交前请确认没有把 `data/`、模型或测试音频加进 Git。开发说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 卸载

1. 在设置页关掉开关。
2. 从 DSH 插件管理器卸载；或手动从 profile 的 `package.json` 删除 `@local/dsh-voice-wake`，从 `dsh.profile.bundles` 删除同名项，然后在 profile 目录执行 `pnpm install`。
3. 完全退出并重启 DSH。
4. 按需删除插件目录下的 `data/`（venv、模型、声纹、日志）和插件源码目录。

## English

`dsh-voice-wake` is a **Windows-only local voice input plugin for DeepSeek Harness**. Say “deepseekharness” or “大肥鱼”, speak your command, and the locally transcribed text is queued into the active DSH session.

It uses sherpa-onnx with a Zipformer KWS model for wake-word gating, Silero VAD for segmentation, SenseVoiceSmall for multilingual ASR, and an optional CAM++ speaker-embedding check. Audio never leaves the machine; only the recognized text enters the session. Models (~300 MB) and the Python venv are downloaded on first setup and are **intentionally not committed** to this repository. See [docs/architecture.md](docs/architecture.md) for internals.

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## License

[Apache-2.0](LICENSE) © wusi321

## 致谢

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)：KWS、VAD、ASR、声纹推理
- [SenseVoice](https://github.com/QwenAudio/SenseVoice)：多语种语音识别
- [Silero VAD](https://github.com/snakers4/silero-vad)：语音活动检测
- [3D-Speaker](https://github.com/modelscope/3D-Speaker)：CAM++ 声纹模型
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：插件宿主与 UI
