# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 和 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.1.2] - 2026-12-02

### 新增

- 完整的 `README.md`：功能、环境要求、安装、首次配置、使用、设置页、隐私、模型来源和 FAQ。
- `docs/architecture.md`：三层结构、JSONL 事件协议、HTTP API、数据布局和时序。
- `docs/configuration.md`：Host 配置、关键词写法、高级参数、手动模型布局和重置方法。
- `docs/troubleshooting.md`：按症状分类的排错手册。
- `CONTRIBUTING.md`、`SECURITY.md` 和本变更日志。
- 设置页截图 `img/settings.png`。

### 变更

- `package.json` 补充 repository、homepage、bugs、license、keywords 等元数据，版本号升到 `0.1.2`。
- 清理 Python/客户端里遗留的内部项目名，统一为 `dsh-voice-wake` / DSH。
- KWS 相关环境变量新增 `DSH_VOICE_*` 命名，同时保留旧 `DAOZAI_VOICE_*` 兼容。

### 移除

- 不再把 `data/`（模型、venv、关键词、声纹、状态、日志）纳入 Git。
- 不再跟踪 `data/probe_kws.py`、`data/keywords-test.txt`、`data/keywords.valid.txt` 等本地调试文件。
- 重写本地初始提交并清理旧对象，仓库中不再包含任何 ONNX 模型或测试音频。

### 说明

- 模型仍在首次使用时由设置页下载，见 [README 的模型说明](README.md#模型与许可)。
- 仓库体积从约 214 MB 降到约 600 KB；clone 后按「首次配置」补齐即可。

## [0.1.1] - 未记录

### 新增

- 首个可用版本：KWS 唤醒、SenseVoice 本地识别、Silero VAD 切句、CAM++ 声纹、设置页、自动发送到当前会话。
