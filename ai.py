#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一行命令问 AI · DeepSeek 命令行（纯标准库，Termux/Python 直接跑）

例：
  python ai.py "解释一下什么是熵"
  python ai.py --think "证明 √2 是无理数"
  cat log.txt | python ai.py "找异常"
  python ai.py -f a.txt "总结要点"
  python ai.py -j "hi"        # 输出完整 JSON

key：环境变量 DEEPSEEK_API_KEY 或 ./.deepseek_key
"""
import json
import os
import sys
import time
import urllib.request
import urllib.error

BASE = os.environ.get("DEEPSEEK_BASE", "https://api.deepseek.com")
KEY_FILES = [os.path.join(os.path.dirname(os.path.abspath(__file__)), ".deepseek_key"),
             os.path.expanduser("~/.deepseek_key")]
MODELS = {"fast": "deepseek-chat", "think": "deepseek-reasoner"}

USAGE = """用法：python ai.py [选项] "问题"

  --fast            deepseek-chat（快，默认）
  --think           deepseek-reasoner（推理更强）
  --reason          思考过程打到 stderr
  -m, --model M     指定模型
  -s, --system T    系统提示词
  -f, --file P      文件内容作为上下文（可重复）
  -t, --max-tokens N
  --timeout 秒      默认 180
  -j, --json        完整 JSON
  --no-stream       关闭流式

key：DEEPSEEK_API_KEY 或 ./.deepseek_key
无问题且接管道时，读 stdin 作为问题。
"""


def die(msg, code=1):
    sys.stderr.write("✗ %s\n" % msg)
    sys.exit(code)


def get_key():
    k = os.environ.get("DEEPSEEK_API_KEY")
    if k:
        return k.strip()
    for f in KEY_FILES:
        try:
            with open(f, encoding="utf-8") as fh:
                v = fh.read().strip()
            if v and not v.startswith("#"):
                return v
        except OSError:
            pass
    die("找不到 API key：设环境变量 DEEPSEEK_API_KEY，或写进 ./.deepseek_key")


def parse(argv):
    o = dict(model=MODELS["fast"], system=None, files=[], json=False,
             stream=True, max_tokens=4096, timeout=180, reason=False, prompt=[])
    i = 0
    while i < len(argv):
        a = argv[i]

        def need():
            nonlocal i
            i += 1
            if i >= len(argv):
                die("参数 %s 缺少值" % a)
            return argv[i]

        if a in ("-h", "--help"):
            print(USAGE)
            sys.exit(0)
        elif a == "--fast":
            o["model"] = MODELS["fast"]
        elif a == "--think":
            o["model"] = MODELS["think"]
        elif a == "--reason":
            o["reason"] = True
        elif a in ("-m", "--model"):
            o["model"] = need()
        elif a in ("-s", "--system"):
            o["system"] = need()
        elif a in ("-f", "--file"):
            o["files"].append(need())
        elif a in ("-t", "--max-tokens"):
            o["max_tokens"] = int(need())
        elif a == "--timeout":
            o["timeout"] = int(float(need()))
        elif a in ("-j", "--json"):
            o["json"] = True
        elif a == "--no-stream":
            o["stream"] = False
        elif a.startswith("-") and a != "-":
            die("未知参数 %s" % a)
        else:
            o["prompt"].append(a)
        i += 1
    o["prompt"] = " ".join(o["prompt"]).strip()
    return o


def main():
    o = parse(sys.argv[1:])
    key = get_key()

    piped = ""
    if not sys.stdin.isatty():
        piped = sys.stdin.read().strip()

    question = o["prompt"] or piped
    if not question:
        print(USAGE)
        die("没有给问题。", 2)

    parts = []
    if piped and o["prompt"]:
        parts.append("【标准输入】\n" + piped)
    for f in o["files"]:
        try:
            with open(f, encoding="utf-8", errors="replace") as fh:
                text = fh.read()
        except OSError as e:
            die("读不了文件 %s: %s" % (f, e))
        if len(text) > 120000:
            text = text[:120000] + "\n…（已截断，原 %d 字符）" % len(text)
        parts.append("【文件：%s】\n%s" % (f, text))
    if parts:
        parts.append("【问题】\n" + question)
    user_content = "\n\n".join(parts) if parts else question

    messages = []
    if o["system"]:
        messages.append({"role": "system", "content": o["system"]})
    messages.append({"role": "user", "content": user_content})

    body = json.dumps({"model": o["model"], "messages": messages,
                       "max_tokens": o["max_tokens"], "stream": o["stream"]}).encode()
    req = urllib.request.Request(BASE + "/chat/completions", data=body, method="POST",
                                 headers={"Content-Type": "application/json",
                                          "Authorization": "Bearer " + key})
    t0 = time.time()
    try:
        resp = urllib.request.urlopen(req, timeout=o["timeout"])
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode()).get("error", {}).get("message", "")
        except Exception:
            detail = ""
        die("HTTP %s：%s" % (e.code, (detail or e.reason)), 3)
    except Exception as e:
        die("连不上 %s：%s" % (BASE, e))

    if not o["stream"]:
        j = json.loads(resp.read().decode())
        msg = j["choices"][0]["message"]
        if o["reason"] and msg.get("reasoning_content"):
            sys.stderr.write("· 思考：\n%s\n" % msg["reasoning_content"])
        if o["json"]:
            print(json.dumps(j, ensure_ascii=False, indent=2))
        else:
            print(msg.get("content", ""))
            u = j.get("usage", {})
            sys.stderr.write("— %s · %.1fs · in %s / out %s tokens\n" % (
                j.get("model", o["model"]), time.time() - t0,
                u.get("prompt_tokens", "?"), u.get("completion_tokens", "?")))
        return

    content, reasoning, usage, head = [], [], None, False
    for raw in resp:
        line = raw.decode("utf-8", "replace").strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            continue
        try:
            j = json.loads(data)
        except ValueError:
            continue
        d = (j.get("choices") or [{}])[0].get("delta") or {}
        if d.get("reasoning_content"):
            reasoning.append(d["reasoning_content"])
            if o["reason"]:
                if not head:
                    sys.stderr.write("· 思考：\n")
                    head = True
                sys.stderr.write(d["reasoning_content"])
                sys.stderr.flush()
        if d.get("content"):
            content.append(d["content"])
            if not o["json"]:
                sys.stdout.write(d["content"])
                sys.stdout.flush()
        if j.get("usage"):
            usage = j["usage"]

    text = "".join(content)
    if o["json"]:
        print(json.dumps({"model": o["model"], "content": text,
                          "reasoning": "".join(reasoning) or None, "usage": usage,
                          "ms": int((time.time() - t0) * 1000)},
                         ensure_ascii=False, indent=2))
    else:
        sys.stdout.write("\n")
        sys.stderr.write("— %s · %.1fs%s\n" % (
            o["model"], time.time() - t0,
            " · in %s / out %s tokens" % (usage["prompt_tokens"], usage["completion_tokens"]) if usage else ""))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
