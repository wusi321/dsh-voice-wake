# 排错手册

先看设置页的「状态 / 引擎 / 环境 / 模型」四行和底部日志，再按下面的症状定位。大部分问题都能在 `data\helper.log` 里找到原因。

## 0. 先收集信息

```powershell
cd D:\dsh-voice-wake

# Python 服务日志（stderr）
Get-Content .\data\helper.log -Tail 100

# 环境是否可导入
.\data\venv\Scripts\python.exe -c "import sherpa_onnx, numpy, sounddevice; print('ok')"

# 输入设备列表
.\data\venv\Scripts\python.exe .\voice\wake.py --devices

# 模型文件
Get-ChildItem .\data\models -Recurse -File |
  Select-Object FullName, Length
```

如果还能打开 DSH 的 Web UI，也可以在浏览器开发者工具里看 `GET /dsh-voice2/status` 的返回，`error`、`setup`、`log` 字段通常已经说明了问题。

---

## 环境与依赖

### 点了「安装/修复语音环境」后失败

常见原因和对应处理：

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `找不到 Python 3.10+：请安装 Python 或配置 plugin config.python` | PATH 里没有 Python，DSH 运行时也没找到 | 安装 Python 3.11/3.12，或在 profile patch 里配 `python` |
| `venv 退出码 1` | 基础 Python 不可用、路径含特殊字符、磁盘权限 | 换一个 Python；把插件放到 ASCII 路径；检查磁盘空间 |
| `pip 退出码 1` | 网络/代理/镜像不可达、wheel 不兼容 | 手动进 venv 安装，见下 |
| `依赖安装后仍无法导入 sherpa_onnx` | wheel 安装不完整、Python 版本过新 | 删 `data\venv`，换 Python 3.11 重试 |
| `HTTP 404` / 下载超时 | 镜像或代理问题 | 换网络、设代理，或手动下载 |

### 手动安装依赖

```powershell
# 先确认 venv 存在
Test-Path .\data\venv\Scripts\python.exe

# 升级 pip 并安装
.\data\venv\Scripts\python.exe -m pip install --upgrade pip
.\data\venv\Scripts\python.exe -m pip install `
  -i https://pypi.tuna.tsinghua.edu.cn/simple `
  --timeout 60 `
  sherpa-onnx numpy sounddevice

# 验证
.\data\venv\Scripts\python.exe -c "import sherpa_onnx, numpy, sounddevice; print('ok')"
```

如果 `data\venv` 不存在，用基础 Python 手动创建：

```powershell
python -m venv .\data\venv
.\data\venv\Scripts\python.exe -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple sherpa-onnx numpy sounddevice
```

装好后在设置页关掉再打开开关，Host 会重新检查环境。

### pip 报 SSL / 证书 / 代理错误

- 检查系统时间是否正确；
- 如果公司网络有代理，先设 `HTTP_PROXY` / `HTTPS_PROXY` 再重试；
- 换用清华镜像或官方 PyPI：

```powershell
.\data\venv\Scripts\python.exe -m pip install sherpa-onnx numpy sounddevice
```

### 删掉 venv 重来

```powershell
# 先关掉设置页开关
Remove-Item .\data\venv -Recurse -Force
```

然后在设置页点「安装/修复语音环境」。

---

## Python 相关

### 提示找不到 Python 3.10+

Host 的查找顺序：

1. `config.python`
2. `~/.dsh/dsh-runtimes/*/dependencies/python/python.exe`
3. PATH 中的 `python.exe` / `python`

处理：

```powershell
python --version
where.exe python
```

如果 `python` 打开的是 Microsoft Store 的别名，而不是真的解释器，安装 [Python 3.11](https://www.python.org/downloads/windows/) 并勾选 “Add python.exe to PATH”，或在 `cordis.patch.yml` 里指定：

```yaml
- id: dsh-voice-wake
  config:
    python: 'C:\Users\你的用户名\AppData\Local\Programs\Python\Python311\python.exe'
```

### Python 3.13 装不上 sherpa-onnx

部分版本没有对应的 wheel。推荐使用 **3.11 或 3.12**；不要用 3.13 预览版。

### 路径含中文/空格

插件本身可以在中文路径下运行（当前开发目录就是），但如果遇到 venv 或 pip 异常，优先把插件移动到 `D:\dsh-voice-wake` 这类纯 ASCII 路径再试。

---

## 模型下载

### 提示「语音模型未下载」/「模型解压后仍不完整」

`modelsReady()` 要求四项都存在：

- SenseVoice：`model.int8.onnx` + `tokens.txt`
- `silero_vad.onnx`
- `speaker\*.onnx`（CAM++）
- KWS：`tokens.txt` + `encoder-*.onnx` + `decoder-*.onnx` + `joiner-*.onnx`

检查：

```powershell
Get-ChildItem .\data\models -Recurse -File |
  Select-Object FullName, Length
```

缺哪个补哪个；也可以删掉整个 `data\models` 重新下载。

### 下载卡住 / 反复重试

- 代码会写 `.part` 并用 HTTP Range 续传；网络中断后会从断点继续。
- 如果 `.part` 已损坏，删除对应 `.part` 再点「下载语音模型」。
- 下载源：SenseVoice 走 `hf-mirror.com`；KWS 走 `ghproxy.net`；VAD/CAM++ 走 GitHub Releases。任意一个被网络拦截都会卡住。
- 代理环境：先确认浏览器能打开对应 URL，再重试。

### 手动下载

按 [configuration.md 的手动安装模型](configuration.md#5-手动安装模型) 放置文件。最常见的坑：

- SenseVoice 目录名必须是 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`（或能被 `sherpa-onnx-sense-voice*` 匹配）；
- KWS 解压后必须保留顶层目录 `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20`；
- 文件名不要改；Host 用固定文件名检查；
- 大小不一致会被当成未下载。

### 没有 `tar.exe`

Windows 10 1803+ 自带 `tar.exe`。如果确实没有：

1. 用 7-Zip 解压 `sherpa-onnx-kws-*.tar.bz2`；
2. 把解压出的 `sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20` 整个目录放到 `data\models\` 下；
3. 确认里面有 `tokens.txt`、`encoder-*`、`decoder-*`、`joiner-*`。

### 为什么模型不在 Git 仓库里

`model.int8.onnx` 约 228 MB，超过 GitHub 单文件 100 MB 限制；模型和 venv 也会让 clone 变得很慢。仓库已经用 `.gitignore` 排除了 `data/`、`*.onnx`、`*.wav`、`*.tar.bz2`。clone 下来只有几 MB 是正常的。

### 磁盘空间不足

首次准备大约需要 400–500 MB；下载过程中 `.part` 和压缩包还会额外占用一点。确保 `data` 所在盘至少有 1 GB 空闲。

---

## 麦克风

### 打不开麦克风

错误类似：

```text
打不开麦克风：Error opening InputStream: ...
```

处理顺序：

1. Windows 设置 → 隐私和安全性 → 麦克风 → 允许桌面应用访问麦克风；
2. 确认没有被其他软件独占（Teams、OBS、录音软件、其他语音助手）；
3. 换一个默认输入设备；
4. 用 `--devices` 看设备编号，手动指定 `--device`；
5. USB 麦克风重新插拔；
6. 确认设备支持 16 kHz 单声道；不支持时在 Windows 声音设置里把默认格式改成 16 kHz / 48 kHz。

### 状态是「待命」，但一直没声音

- 看设置页状态行的设备名是不是你正在用的麦克风；
- 说话时 `status.level` 应该有变化；如果一直是 0，说明系统没收到音频；
- 检查麦克风静音键、硬件增益、Windows 输入音量；
- 连续 15 秒没声音会提示「麦克风一直没有声音：检查是否被静音，或换一个输入设备」。

### 声音很小 / 识别不准

- 麦克风离嘴 20–50 cm，避免风扇/键盘直吹；
- 关闭 Windows 的「音频增强」；
- 用阵列麦克风时不要离太远；
- 在安静环境重新录声纹；
- 单句控制在 12 秒内。

### 列出设备

```powershell
.\data\venv\Scripts\python.exe .\voice\wake.py --devices
```

输出示例：

```text
[0] 麦克风阵列 (Realtek Audio)  (Windows WASAPI)
[1] USB Microphone  (Windows WASAPI)
```

手动指定：

```powershell
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models --device 1 --debug
```

---

## 唤醒与识别

### 喊了唤醒词没反应

按顺序排查：

1. **看状态**：是否「待命」；如果是「未启动」/「异常」，先解决环境/模型。
2. **看 level**：说话时数值是否变化；不变就是麦克风问题。
3. **发音**：英文读 *deep seek harness*，中文读 *dà féi yú*；不要吞音。
4. **距离/噪声**：KWS 对远场和电视声比较保守，靠近一点再试。
5. **关键词**：看 `data\keywords.valid.txt` 是否有两行；为空说明 token 不匹配。
6. **模型**：状态行「引擎」是否显示 `KWS 声学门控`；如果显示「识别唤醒」，说明 KWS 回退/未加载。
7. **阈值**：默认 `0.25`；如果环境噪声大，可以试 `0.35`；如果太迟钝，试 `0.2`。
8. **换一句**：先说唤醒词，停顿半秒，再说命令。

### 引擎显示「识别唤醒」而不是 KWS

说明 `Kws` 没加载成功。看日志里的：

```text
没有找到 KWS 模型，已回退到识别唤醒（可在设置里重新下载语音模型）
KWS 加载失败：...；已回退到识别唤醒
```

处理：

- 确认 KWS 目录和文件齐全；
- 看 `keywords.valid.txt` 是否为空；
- 删掉 `data\models\sherpa-onnx-kws-*` 重新下载；
- 临时用 `--no-kws` 对比，确认问题只在 KWS。

### 误唤醒（没喊也触发）

- 提高 `DSH_VOICE_KWS_THRESHOLD`（例如 0.35）；
- 减少关键词行数，不要用太短的词；
- 录声纹，让命令必须是你本人；
- 远离电视/音箱；
- 关闭 KWS（`DSH_VOICE_KWS=0`）并不能解决误识别，只是改成每句都 ASR，通常更差。

### 识别出来了，但没有发送

检查：

- 是不是停止词（「停 / 不用了 / 算了…」），这些会被忽略；
- 是否提示「声纹不符」；是的话重新录入或忘掉声纹；
- 是否在 15 秒跟随窗口之外；超时后需要重新唤醒；
- KWS 命中但 ASR 没复述出唤醒词，且没录声纹时，会保守撤回；
- 当前页面是否绑定了会话（见[发送链路](#发送链路)）。

### 识别文字不对

- 靠近麦克风、降低噪声；
- SenseVoice 对中英混说还可以，但专有名词/代码标识符容易错；
- 单句太长会被 VAD 切开，建议一句话一个意图；
- 识别结果会直接发送，不会先让你确认；说清楚再停。

### 想看到每一句的识别结果

用 `--debug` 手动运行：

```powershell
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models `
  --profile .\data\voiceprint.json `
  --kws-keywords .\data\keywords.txt `
  --debug
```

会额外输出 `{"t":"heard","text":"..."}`。

---

## 声纹

### 一直提示「声纹不符」

```text
声纹不符（command）：这句话没有发送；可重新录入或忘掉声纹
```

处理：

1. 在安静环境、用同一个麦克风重新录入；
2. 三句话都要读完整（每句 ≥ 1 秒），不要耳语；
3. 说话距离和平时一致；
4. 仍然误拒就点「忘掉我的声音」，先用无音色校验模式；
5. 声纹阈值是自动算的（0.30–0.45），不能手动调；录得太短/太轻会导致阈值不合适。

### 录入时提示「太短」/ `short`

每句至少 0.8 秒有效语音。按提示把整句读完，不要只读几个字。

### 「录入声音」按钮是灰的

需要语音服务正在运行（开关打开、状态待命）。先解决环境/模型/麦克风。

### 录入失败 `failed`

有效嵌入少于 2 个（三句里有两句太短/没识别到）。重新录入，确保每句都完整。

### 想彻底删除声纹

设置页「忘掉我的声音」，或：

```powershell
Remove-Item .\data\voiceprint.json -Force
```

然后关掉再打开开关。声纹文件是生物特征数据，不要提交到 Git 或发给别人。

---

## 插件与界面

### 设置里没有「语音唤醒」标签

1. 确认插件已加入 profile 的 `dsh.profile.bundles`；
2. 确认 `package.json` 的 dependencies 里有 `@local/dsh-voice-wake`；
3. 在 profile 目录执行 `pnpm install`；
4. **完全退出** DSH 再启动（插件层只在启动时加载）；
5. 看 DSH 启动日志里有没有插件加载错误。

### `/dsh-voice2` 返回 404

- 插件没有加载，或加载失败；
- 检查 profile bundle、link 路径是否存在；
- 重启 DSH；
- 如果之前热重载过，重启可以清掉旧路由状态。

### 报 `duplicate prefix route`

通常是旧版本没有在卸载时注销路由，或同一进程里重复启用。当前版本用 `ctx.effect()` 管理路由生命周期；遇到时完全重启 DSH 即可。

### 语音服务反复退出

看 `data\helper.log` 和设置页错误：

| 退出码 | 可能原因 |
| --- | --- |
| 3 | 缺少 `sherpa_onnx` |
| 4 | 找不到 ASR/VAD 模型 |
| 5 | 缺少 `sounddevice`；麦克风打不开时会持续重试并报错，不会立刻退出 |
| 其他 | Python 异常；看 stderr |

处理：重新安装环境/模型；确认 `wake.py` 路径存在；手动运行看完整 traceback。

### 设置页一直显示「正在读取语音服务状态…」

- DSH Web 服务不可达；刷新页面；
- 插件 Host 没有加载；看 DSH 日志；
- 浏览器控制台有网络错误时，先确认 DSH 本身正常。

---

## 发送链路

### 识别结果出现在设置页，但没进会话

发送器挂在会话输入区的 overlay 上，需要：

1. 当前打开了一个已绑定的会话；
2. 页面没有停在设置页（设置页只显示状态，不负责发送）；
3. 会话绑定的 `sessionId` 存在；
4. 客户端轮询正常（每 700 ms）。

如果当前没有会话，这条结果会被跳过，不会补发。回到会话页面再说一遍即可。

### 发送到了错误的会话

发送目标是**当前打开的会话**。多开窗口/切换会话时，以发送器所在页面的 `sessionId` 为准。需要严格区分时，一次只开一个会话。

### 发送会打断回答吗

不会。使用 `session.prompt(..., 'queue')`，会话忙时排队。

### 点「测试发送」有反应，说话却没有

说明 HTTP 和发送链路正常，问题在麦克风/唤醒/识别。按[麦克风](#麦克风)和[唤醒与识别](#唤醒与识别)排查。

### `lastSent` 一直不更新

- 客户端没有成功 POST `/ack`；
- 当前页面没有会话绑定；
- 浏览器控制台看 `/dsh-voice2/ack` 是否 200；
- 刷新页面后重新试。

---

## 日志与诊断

### `helper.log`

Python 服务的 stderr 都在这里：

```powershell
Get-Content .\data\helper.log -Tail 100
```

如果文件不存在，说明 helper 从未成功启动，或 `dataDir` 被改到了别处。

### 手动运行完整链路

```powershell
cd D:\dsh-voice-wake
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models `
  --profile .\data\voiceprint.json `
  --kws-keywords .\data\keywords.txt `
  --follow 15 --debug
```

正常会先输出 `ready`，然后说话时输出 `level`、`wake`、`command`。如果这一步就失败，问题在 Python/模型/麦克风，不在 DSH 客户端。

### 用 wav 复现

```powershell
.\data\venv\Scripts\python.exe .\voice\wake.py `
  --models .\data\models --wav .\test.wav --debug
```

wav 必须是 16 kHz、单声道、16-bit PCM。KWS 模型目录的 `test_wavs` 可以直接试。

### 状态接口

在 DSH Web 页面同源下访问：

```text
http://127.0.0.1:<DSH端口>/dsh-voice2/status
```

重点看 `error`、`envReady`、`modelsReady`、`phase`、`device`、`kws`、`voiceprint`、`setup`、`log`。

---

## 完全重置

```powershell
# 1. 在设置页关掉开关
# 2. 退出 DSH
# 3. 删除运行时数据（会丢掉声纹、模型、venv）
Remove-Item .\data -Recurse -Force

# 4. 重新启动 DSH
# 5. 设置页重新「安装/修复语音环境」→「下载语音模型」→ 打开开关
```

只想清模型或环境时，按 [configuration.md 的重置表](configuration.md#6-重置与修复) 局部删除即可。

---

## 仍然不行

提 Issue 时请附上：

- Windows 版本（`winver`）；
- DSH 版本；
- `python --version` 和 `where.exe python`；
- 设置页截图（状态、引擎、环境、模型、错误）；
- `data\helper.log` 最后 100 行；
- 你做过哪些操作、是否能稳定复现；
- 如果是识别问题，附一句实际说的和识别出的文本（不要附声纹文件）。

仓库：<https://github.com/wusi321/dsh-voice-wake/issues>
