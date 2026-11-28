# deepseek-cli

一行命令问 AI —— 对 DeepSeek API 的极简命令行封装。零依赖，Node 18+ 直接用；另附一个 Python 标准库版本。

```sh
node ai.js "用一句话解释量子纠缠"
node ai.js --think "证明 √2 是无理数"
cat log.txt | node ai.js -s "找异常并给修复建议"
node ai.js -f a.txt -f b.txt -j "这两个文件有什么矛盾"
```

## 安装

方式一：克隆即用（需要 node 18+）

```sh
git clone https://github.com/<你的用户名>/deepseek-cli.git
cd deepseek-cli
export DEEPSEEK_API_KEY=sk-xxxx        # 或在目录里放 .deepseek_key
node ai.js "你好"
```

方式二：挂到 PATH 上（可选）

```sh
chmod +x ai.sh
ln -s "$PWD/ai.sh" ~/.local/bin/ai     # 然后就能 ai "你好"
```

Python 版（只用标准库，无需 pip）：

```sh
python3 ai.py "解释一下什么是熵"
```

## 配置 API Key

按优先级：

1. 环境变量 `DEEPSEEK_API_KEY`
2. 当前目录下的 `.deepseek_key`（一行，只放 key）
3. 家目录下的 `~/.deepseek_key`

`.deepseek_key` 已写进 `.gitignore`，**不会被提交**。Key 只在你本机，别贴到 issue、聊天记录或截图里。

可选：`DEEPSEEK_BASE` 改接口地址（默认 `https://api.deepseek.com`，兼容任何 OpenAI 风格端点）。

## 选项

| 选项 | 说明 |
| --- | --- |
| `--fast` / `--think` | `deepseek-chat`（默认，快） / `deepseek-reasoner`（更强） |
| `-m, --model M` | 指定模型名 |
| `-s, --system T` | 系统提示词 |
| `-f, --file P` | 文件内容作为上下文，可重复 |
| `-t, --max-tokens N` | 最大输出 token，默认 4096 |
| `--timeout 秒` | 超时，默认 180 |
| `-j, --json` | 输出完整 JSON（含 usage） |
| `--reason` | 思考过程打到 stderr，不污染管道 |
| `--no-stream` | 关闭流式输出 |

不给问题、且 stdin 接了管道时，读 stdin 当问题；两者都有时按「标准输入 + 文件 + 问题」拼成一条消息。

## 文件

- `ai.js` —— 主实现，node 原生 fetch
- `ai.py` —— Python 版，纯标准库
- `ai.sh` —— 把 `ai` 变成命令的小包装

## 注意

- 这不是常驻服务，没有 HTTP 端口；它是「打完就跑」的命令行工具。
- 想让它变成别人能调的在线 API，得另找托管（Render / Railway / Fly.io / Cloudflare Workers 等），并补上鉴权与限流——别把自己的 key 塞进服务端代码。

## License

MIT
