# 贡献指南

感谢你愿意改进 `dsh-voice-wake`。这个项目很小，改动尽量保持“本地、可解释、可回滚”。

## 开发环境

- Windows 10/11 x64
- DSH（支持 `webServer` / 客户端 `slots` 的版本）
- Python 3.10–3.12（推荐 3.11/3.12）
- 可选：`pnpm`（只用于把插件 link 到 DSH profile）

插件本身没有 npm 依赖，也没有构建步骤：

- `index.js`：ESM，由 DSH Host 加载；
- `client.js`：由 DSH 的 `window.__ModuleLoader__` 加载；
- `voice/wake.py`：由插件自己的 venv 运行。

## 目录约定

| 路径 | 说明 |
| --- | --- |
| `index.js` | Host：路由、环境/模型准备、helper 生命周期 |
| `client.js` | Client：设置页 + 会话发送 overlay |
| `voice/wake.py` | Python：KWS / VAD / ASR / 声纹 |
| `docs/` | 架构、配置、排错 |
| `img/` | 文档截图 |
| `data/` | 运行时生成，**不要提交** |

## 不要提交的文件

以下内容已经在 `.gitignore` 里，提交前请再次确认：

- `data/` 整个目录（模型、venv、关键词、声纹、状态、日志）
- `*.onnx`、`*.wav`、`*.tar.bz2`、`*.part`
- `voice/__pycache__/`
- 任何 `voiceprint.json`、`helper.log`

检查：

```powershell
git status --short
git ls-files | Select-String 'data/|\.onnx$|\.wav$|\.tar\.bz2$'
```

第二条应该没有输出（除了文档里提到这些扩展名的情况）。

## 本地开发

### 1. link 到 DSH

```powershell
cd "$env:USERPROFILE\.dsh\profiles\desktop"
pnpm add "link:D:\path\to\dsh-voice-wake"
```

并把 `@local/dsh-voice-wake` 加入该 profile 的 `dsh.profile.bundles`，然后完全退出并重启 DSH。

### 2. 改代码

- 修改 `index.js` / `client.js` / `voice/wake.py`；
- 不需要编译；
- 改了 Host 代码需要重启 DSH；只改 Python 可以关掉再打开设置页开关，让 helper 重新加载。

### 3. 准备测试数据

首次需要：

1. 在设置页点「安装/修复语音环境」；
2. 点「下载语音模型」；
3. 打开开关，确认状态为「待命」。

## 提交前检查

```powershell
node --check index.js
node --check client.js
python -m py_compile voice/wake.py
```

如果有 venv，建议再跑一次导入检查：

```powershell
.\data\venv\Scripts\python.exe -c "import sherpa_onnx, numpy, sounddevice; print('ok')"
```

### 手工回归清单

- [ ] 设置页能打开，状态/引擎/环境/模型四行正常；
- [ ] 开关能启动/停止 helper；
- [ ] 「测试发送」能把文本发进当前会话；
- [ ] 说唤醒词能进入「在听你说…」；
- [ ] 说一句命令能识别并发送；
- [ ] 15 秒内追问不需要重新唤醒；
- [ ] 录声纹三句能完成，之后命令会做声纹校验；
- [ ] 「忘掉我的声音」后回到无校验状态；
- [ ] 关闭开关后 helper 退出，重新打开能恢复；
- [ ] 没有把 `data/` 或模型加进 Git。

如果改动涉及安装/下载，请额外测试“删掉 `data/venv` 或 `data/models` 后重新准备”。

## 代码风格

- JavaScript：2 空格缩进，单引号，保持现有文件的风格；
- Python：4 空格缩进，类型标注尽量保留；
- 注释和 UI 文案用中文；日志要能让人看懂下一步该做什么；
- 不要引入新的前端依赖；`client.js` 只依赖 DSH 注入的 React；
- 不要默认写死用户路径；需要路径时用 `config.dataDir` / `config.python`。

## 提交与 PR

- 一个 PR 只做一件事；文档和功能可以分开；
- 提交信息用简短的祈使句，例如：
  - `docs: add architecture and troubleshooting`
  - `fix: keep helper alive when setup is running`
  - `feat: expose follow window in status`
- PR 描述写清楚：改了什么、为什么、怎么验证、有没有影响数据/模型；
- 涉及 UI 的改动附截图；
- 涉及识别效果的改动附测试音频的描述（不要提交音频文件）。

## 文档

- 用户文档以中文为主，保持 `README.md` 是唯一入口；
- 架构/协议变化同步更新 `docs/architecture.md`；
- 新配置项同步更新 `docs/configuration.md` 和 README 的配置表；
- 新故障模式同步更新 `docs/troubleshooting.md`。

## License

提交贡献即表示同意以 [Apache-2.0](LICENSE) 授权。
