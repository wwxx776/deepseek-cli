#!/usr/bin/env node
/* 一行命令问 AI · DeepSeek 命令行（无依赖，纯 node fetch）
 *
 * 例：
 *   node ai.js "用一句话解释量子纠缠"
 *   node ai.js --think "证明 √2 是无理数"
 *   cat log.txt | node ai.js -s "找异常并给修复建议"
 *   node ai.js -f a.txt -f b.txt "这两个文件有什么矛盾"
 *   node ai.js -j "hi"        # 输出完整 JSON（含 usage）
 *
 * key 来源优先级：环境变量 DEEPSEEK_API_KEY > ./.deepseek_key
 */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = process.env.DEEPSEEK_BASE || 'https://api.deepseek.com';
const KEY_FILES = [path.join(__dirname, '.deepseek_key'), path.join(require('os').homedir(), '.deepseek_key')];
const MODELS = { fast: 'deepseek-chat', think: 'deepseek-reasoner' };

/* ---------- 参数 ---------- */
function parseArgs(argv) {
  const o = { model: MODELS.fast, system: null, files: [], json: false, stream: true, maxTokens: 4096, timeout: 180000, reason: false, prompt: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const need = () => { const v = argv[++i]; if (v === undefined) die(`参数 ${a} 缺少值`); return v; };
    if (a === '-h' || a === '--help') { usage(); process.exit(0); }
    else if (a === '--fast') o.model = MODELS.fast;
    else if (a === '--think') o.model = MODELS.think;
    else if (a === '--reason') o.reason = true;
    else if (a === '-m' || a === '--model') o.model = need();
    else if (a === '-s' || a === '--system') o.system = need();
    else if (a === '-f' || a === '--file') o.files.push(need());
    else if (a === '-t' || a === '--max-tokens') o.maxTokens = parseInt(need(), 10);
    else if (a === '--timeout') o.timeout = Math.round(parseFloat(need()) * 1000);
    else if (a === '-j' || a === '--json') o.json = true;
    else if (a === '--no-stream') o.stream = false;
    else if (a.startsWith('-') && a !== '-') die(`未知参数 ${a}`);
    else o.prompt.push(a);
  }
  o.prompt = o.prompt.join(' ').trim();
  return o;
}

function usage() {
  process.stdout.write(`用法：node ${path.basename(__filename)} [选项] "问题"

选项：
  --fast            用 deepseek-chat（快，默认）
  --think           用 deepseek-reasoner（推理更强，更慢更贵）
  --reason          把思考过程打到 stderr（不污染管道输出）
  -m, --model M     指定模型名
  -s, --system T    系统提示词
  -f, --file P      把文件内容作为上下文（可重复）
  -t, --max-tokens N  最大输出 token（默认 4096）
  --timeout 秒      超时（默认 180）
  -j, --json        输出完整 JSON（含 usage）
  --no-stream       关闭流式

key：环境变量 DEEPSEEK_API_KEY，或本目录/家目录下的 .deepseek_key
输入：不给问题且接管道时，读 stdin 作为问题。
`);
}

function die(msg, code = 1) { process.stderr.write('✗ ' + msg + '\n'); process.exit(code); }

/* ---------- key ---------- */
function getKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  for (const f of KEY_FILES) {
    try {
      const k = fs.readFileSync(f, 'utf8').trim();
      if (k && !k.startsWith('#')) return k;
    } catch (_) {}
  }
  die(`找不到 API key。请设置环境变量 DEEPSEEK_API_KEY，或把 key 写进本目录的 .deepseek_key`);
}

/* ---------- stdin ---------- */
function readStdin() {
  return new Promise(resolve => {
    let d = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => d += c);
    process.stdin.on('end', () => resolve(d));
    process.stdin.on('error', () => resolve(d));
  });
}

/* ---------- 主流程 ---------- */
async function main() {
  const o = parseArgs(process.argv.slice(2));
  const key = getKey();

  let question = o.prompt;
  let piped = '';
  if (!process.stdin.isTTY) piped = (await readStdin()).trim();
  if (!question && piped) question = piped;
  if (!question) { usage(); die('没有给问题。', 2); }

  const parts = [];
  if (piped && o.prompt) parts.push('【标准输入】\n' + piped);
  for (const f of o.files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch (e) { die(`读不了文件 ${f}: ${e.message}`); }
    const MAX = 120000;
    parts.push(`【文件：${f}】\n${text.length > MAX ? text.slice(0, MAX) + `\n…（已截断，原 ${text.length} 字符）` : text}`);
  }
  if (parts.length) parts.push('【问题】\n' + question);
  const userContent = parts.length ? parts.join('\n\n') : question;

  const messages = [];
  if (o.system) messages.push({ role: 'system', content: o.system });
  messages.push({ role: 'user', content: userContent });

  const body = { model: o.model, messages, max_tokens: o.maxTokens, stream: o.stream };
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(BASE + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(o.timeout),
    });
  } catch (e) {
    die(e.name === 'TimeoutError' ? `超时（${o.timeout / 1000}s），网络或服务太慢` : `连不上 ${BASE}：${e.message}`);
  }

  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = j.error?.message || JSON.stringify(j); } catch (_) { detail = await res.text().catch(() => ''); }
    die(`HTTP ${res.status}：${detail.slice(0, 500)}`, 3);
  }

  /* --- 流式 --- */
  if (o.stream) {
    const dec = new TextDecoder();
    let buf = '', content = '', reasoning = '', usage = null, printedHead = false;
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch (_) { continue; }
        const d = j.choices?.[0]?.delta || {};
        if (d.reasoning_content) {
          reasoning += d.reasoning_content;
          if (o.reason) { if (!printedHead) { process.stderr.write('· 思考：\n'); printedHead = true; } process.stderr.write(d.reasoning_content); }
        }
        if (d.content) { content += d.content; if (!o.json) process.stdout.write(d.content); }
        if (j.usage) usage = j.usage;
      }
    }
    if (o.json) process.stdout.write(JSON.stringify({ model: o.model, content, reasoning: reasoning || undefined, usage, ms: Date.now() - t0 }, null, 2) + '\n');
    else {
      process.stdout.write('\n');
      process.stderr.write(`— ${o.model} · ${(Date.now() - t0) / 1000}s` +
        (usage ? ` · in ${usage.prompt_tokens} / out ${usage.completion_tokens} tokens` : '') + '\n');
    }
    return;
  }

  /* --- 非流式 --- */
  const j = await res.json();
  const msg = j.choices?.[0]?.message || {};
  if (o.reason && msg.reasoning_content) process.stderr.write('· 思考：\n' + msg.reasoning_content + '\n');
  if (o.json) process.stdout.write(JSON.stringify(j, null, 2) + '\n');
  else {
    process.stdout.write((msg.content || '') + '\n');
    process.stderr.write(`\n— ${j.model || o.model} · ${(Date.now() - t0) / 1000}s` +
      (j.usage ? ` · in ${j.usage.prompt_tokens} / out ${j.usage.completion_tokens} tokens` : '') + '\n');
  }
}

main().catch(e => die(e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e)));
