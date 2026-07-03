# Data

此目录分为“可公开提交”和“仅本机保存”两类。

## 已提交

- `assets/`：当前背景、BGM、标题图和 Live2D 模型。
- `bootstrap/assets.json`：首次启动时写入数据库的素材索引与默认界面设置。
- `config/app.json`：不含密钥的主机、AI 模型名和 TTS 基础配置。
- `config/*.example`：本机配置模板。

## 不提交

- `config/secret.env`：大模型 API 地址和 Key。
- `database/`：对话、存档、长期记忆和本机状态。
- `tts/`：Bert-VITS2 音色权重与缓存。
- `backups/`：导入前自动生成的本机备份。

新机器克隆仓库后，首次启动会根据 `bootstrap/assets.json` 自动注册已提交的素材。填写 `config/secret.env` 后即可连接大模型。
