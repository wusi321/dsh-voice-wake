/**
 * DeepSeek Harness voice wake — Host half.
 *
 * Owns a self-contained local voice service (its own venv + models under
 * <package>/data), exposes a small HTTP API under /dsh-voice2 for the Web UI,
 * and pipes recognized commands to the Client half, which sends them into the
 * currently open session.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

export const inject = ['webServer'];

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const KWS_DIR = 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20';
const MODEL_FILES = [
  {
    name: `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/model.int8.onnx`,
    url: 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
    size: 239233841,
  },
  {
    name: `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tokens.txt`,
    url: 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt',
    size: 315894,
  },
  {
    name: 'silero_vad.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
    size: 643854,
  },
  {
    name: 'speaker/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    size: 28281164,
  },
];
const KWS_ARCHIVE = {
  url: 'https://ghproxy.net/https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2',
  size: 32885699,
};
const KEYWORDS = [
  'D IY1 P S IY1 K HH AA1 R N AH0 S @deepseekharness',
  'd à f éi y ú @大肥鱼',
].join('\n') + '\n';

export function apply(ctx, config = {}) {
  const dataDir = path.resolve(config.dataDir || path.join(PACKAGE_DIR, 'data'));
  const modelsDir = path.join(dataDir, 'models');
  const venvDir = path.join(dataDir, 'venv');
  const venvPython = path.join(venvDir, 'Scripts', 'python.exe');
  const profilePath = path.join(dataDir, 'voiceprint.json');
  const keywordsPath = path.join(dataDir, 'keywords.txt');
  const statePath = path.join(dataDir, 'state.json');
  const helperLog = path.join(dataDir, 'helper.log');
  const wakeScript = path.join(PACKAGE_DIR, 'voice', 'wake.py');

  fs.mkdirSync(modelsDir, { recursive: true });
  if (!fs.existsSync(keywordsPath)) fs.writeFileSync(keywordsPath, KEYWORDS, 'utf8');

  let state = { enabled: false };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(statePath, 'utf8')) }; } catch {}
  const saveState = () => { try { fs.writeFileSync(statePath, JSON.stringify(state, null, 2)); } catch {} };

  let helper = null;
  let helperReady = false;
  let seq = 0;
  let transcript = null;
  let lastSent = null;
  let wakeText = '';
  let phase = 'idle';
  let device = '';
  let kws = false;
  let voiceprint = false;
  let level = 0;
  let error = '';
  let enroll = null;
  let logs = [];
  let envCache = null;
  let modelsCache = null;
  let setup = { running: false, kind: '', label: '', done: 0, total: 0, log: [] };

  const log = (line) => {
    const text = String(line).trim();
    if (!text) return;
    logs.push(text);
    if (logs.length > 120) logs.splice(0, logs.length - 120);
  };

  const envReady = () => {
    if (envCache !== null) return envCache;
    try {
      const r = spawnSync(venvPython, ['-c', 'import sherpa_onnx, numpy, sounddevice'], { timeout: 15000, windowsHide: true });
      envCache = r.status === 0;
    } catch { envCache = false; }
    return envCache;
  };

  const modelsReady = () => {
    if (modelsCache !== null) return modelsCache;
    try {
      const entries = fs.readdirSync(modelsDir, { withFileTypes: true });
      const sense = entries.some(e => e.isDirectory() && e.name.startsWith('sherpa-onnx-sense-voice')
        && fs.existsSync(path.join(modelsDir, e.name, 'model.int8.onnx'))
        && fs.existsSync(path.join(modelsDir, e.name, 'tokens.txt')));
      const vad = fs.existsSync(path.join(modelsDir, 'silero_vad.onnx'));
      const speakerDir = path.join(modelsDir, 'speaker');
      const speaker = fs.existsSync(speakerDir) && fs.readdirSync(speakerDir).some(n => n.toLowerCase().endsWith('.onnx'));
      const kwsDir = path.join(modelsDir, KWS_DIR);
      const kwsOk = fs.existsSync(path.join(kwsDir, 'tokens.txt'))
        && fs.readdirSync(kwsDir).some(n => n.startsWith('encoder-') && n.endsWith('.onnx'))
        && fs.readdirSync(kwsDir).some(n => n.startsWith('decoder-') && n.endsWith('.onnx'))
        && fs.readdirSync(kwsDir).some(n => n.startsWith('joiner-') && n.endsWith('.onnx'));
      modelsCache = sense && vad && speaker && kwsOk;
    } catch { modelsCache = false; }
    return modelsCache;
  };

  const status = () => ({
    enabled: state.enabled !== false,
    running: !!helper,
    ready: helperReady,
    phase,
    device,
    kws,
    voiceprint,
    level,
    error,
    transcript,
    lastSent,
    wakeText,
    enroll,
    envReady: envReady(),
    modelsReady: modelsReady(),
    setup,
    dataDir,
    modelsDir,
    log: logs.slice(-8),
  });

  const findBasePython = () => {
    const candidates = [];
    if (config.python) candidates.push(config.python);
    const runtimeRoot = path.join(os.homedir(), '.dsh', 'dsh-runtimes');
    try {
      for (const name of fs.readdirSync(runtimeRoot)) {
        const p = path.join(runtimeRoot, name, 'dependencies', 'python', 'python.exe');
        if (fs.existsSync(p)) candidates.push(p);
      }
    } catch {}
    candidates.push('python.exe', 'python');
    for (const candidate of candidates) {
      try {
        const r = spawnSync(candidate, ['-c', 'import sys;print(sys.version)'], { timeout: 8000, windowsHide: true });
        if (r.status === 0) return candidate;
      } catch {}
    }
    return null;
  };

  const run = (command, args, label) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: PACKAGE_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const onLine = (line) => { log(`${label}: ${line}`); if (setup.running) setup.log = logs.slice(-6); };
    readline.createInterface({ input: child.stdout }).on('line', onLine);
    readline.createInterface({ input: child.stderr }).on('line', onLine);
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${label} 退出码 ${code}`)));
  });

  const download = async (url, dest, expected, label, attempt = 0) => {
    const part = `${dest}.part`;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest) && fs.statSync(dest).size === expected) return;
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    // 已经下满（或因为 CDN 多给 1 字节）时先截到目标大小，别再发 Range 找 416。
    if (have > expected) { try { fs.truncateSync(part, expected); } catch {} have = expected; }
    if (have === expected) { try { fs.renameSync(part, dest); return; } catch {} }
    try {
      const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
      const res = await fetch(url, { redirect: 'follow', headers });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
      const resumed = res.status === 206 && have > 0;
      if (!resumed) have = 0;
      const out = fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' });
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        have += value.length;
        setup.done += value.length;
        setup.label = label;
        if (!out.write(Buffer.from(value))) {
          await new Promise(resolve => out.once('drain', resolve));
        }
      }
      await new Promise((resolve, reject) => out.end(err => err ? reject(err) : resolve()));
      let got = fs.statSync(part).size;
      if (got > expected) { fs.truncateSync(part, expected); got = expected; }
      if (got !== expected) throw new Error(`下载不完整 ${got}/${expected}`);
      fs.renameSync(part, dest);
    } catch (e) {
      if (attempt < 2) {
        log(`下载失败，重试：${label}（${e.message}）`);
        await new Promise(r => setTimeout(r, 1500));
        return download(url, dest, expected, label, attempt + 1);
      }
      throw e;
    }
  };

  const setupEnv = async () => {
    if (!envReady()) {
      const base = findBasePython();
      if (!base) throw new Error('找不到 Python 3.10+：请安装 Python 或配置 plugin config.python');
      if (!fs.existsSync(venvPython)) {
        log(`创建虚拟环境：${venvDir}`);
        await run(base, ['-m', 'venv', venvDir], 'venv');
      }
      log('安装 sherpa-onnx / numpy / sounddevice（清华镜像）…');
      await run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '--timeout', '60',
        '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple', 'sherpa-onnx', 'numpy', 'sounddevice'], 'pip');
      envCache = null;
      if (!envReady()) throw new Error('依赖安装后仍无法导入 sherpa_onnx');
    }
  };

  const setupModels = async () => {
    const total = MODEL_FILES.reduce((n, f) => n + f.size, 0) + KWS_ARCHIVE.size;
    setup.total = total;
    setup.done = 0;
    for (const file of MODEL_FILES) {
      const dest = path.join(modelsDir, file.name);
      setup.label = `下载 ${file.name.split('/').pop()}`;
      setup.log = logs.slice(-6);
      await download(file.url, dest, file.size, setup.label);
    }
    if (!fs.existsSync(path.join(modelsDir, KWS_DIR, 'tokens.txt'))) {
      const archive = path.join(modelsDir, '.kws.tar.bz2');
      setup.label = '下载 KWS 模型（约 31 MB）';
      await download(KWS_ARCHIVE.url, archive, KWS_ARCHIVE.size, setup.label);
      setup.label = '解压 KWS 模型';
      const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      await run(fs.existsSync(tar) ? tar : 'tar.exe', ['-xjf', archive, '-C', modelsDir], 'tar');
      fs.rmSync(archive, { force: true });
    }
    modelsCache = null;
    if (!modelsReady()) throw new Error('模型解压后仍不完整');
  };

  const setupTask = async (target) => {
    if (setup.running) return;
    setup = { running: true, kind: target, label: '准备中…', done: 0, total: 0, log: [] };
    error = '';
    try {
      if (target === 'env' || target === 'all') await setupEnv();
      if (target === 'models' || target === 'all') await setupModels();
      setup = { ...setup, running: false, label: '完成' };
      modelsCache = null;
      log('准备完成');
    } catch (e) {
      setup = { ...setup, running: false, label: '失败' };
      error = String(e && e.message || e);
      log(`失败：${error}`);
    }
  };

  const writeHelper = (payload) => {
    if (!helper || !helper.stdin.writable) return;
    try { helper.stdin.write(JSON.stringify(payload) + '\n'); } catch {}
  };

  const stopHelper = () => {
    const child = helper;
    helper = null;
    helperReady = false;
    phase = 'idle';
    if (!child) return;
    try { child.stdin.write('{"cmd":"quit"}\n'); } catch {}
    setTimeout(() => { try { child.kill(); } catch {} }, 1200);
  };

  const startHelper = () => {
    if (helper) return;
    error = '';
    if (!envReady()) { error = '语音环境未安装：请先在插件页点「安装/修复语音环境」'; return; }
    if (!modelsReady()) { error = '语音模型未下载：请先在插件页点「下载语音模型」'; return; }
    if (!fs.existsSync(wakeScript)) { error = `缺少语音脚本：${wakeScript}`; return; }
    const args = [wakeScript, '--models', modelsDir, '--profile', profilePath, '--kws-keywords', keywordsPath, '--follow', '15'];
    log('启动语音服务');
    const child = spawn(venvPython, args, {
      cwd: PACKAGE_DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    helper = child;
    helperReady = false;
    phase = 'starting';
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let evt;
      try { evt = JSON.parse(line); } catch { return; }
      if (!evt || typeof evt !== 'object') return;
      if (evt.t === 'ready') {
        helperReady = true;
        phase = 'idle';
        device = evt.device || '';
        kws = !!evt.kws;
        voiceprint = !!evt.voiceprint;
        error = '';
        log(`语音服务就绪：${device}${kws ? ' · KWS' : ''}`);
      } else if (evt.t === 'state') {
        phase = evt.state || 'idle';
      } else if (evt.t === 'wake') {
        wakeText = evt.text || '';
        phase = 'listening';
        log(`听到唤醒词：${wakeText}`);
      } else if (evt.t === 'command') {
        const text = String(evt.text || '').trim();
        if (text) {
          transcript = { id: ++seq, text, at: Date.now() };
          phase = 'thinking';
          log(`识别：${text}`);
        }
      } else if (evt.t === 'enroll') {
        if (evt.state === 'done' || evt.state === 'cancelled' || evt.state === 'failed') {
          enroll = null;
          if (evt.state === 'done') log('声纹录入完成');
        } else {
          enroll = { state: evt.state, index: evt.index || 1, total: evt.total || 3, prompt: evt.prompt || '' };
        }
      } else if (evt.t === 'level') {
        level = Number(evt.rms) || 0;
      } else if (evt.t === 'warn') {
        error = String(evt.message || '');
        log(`提示：${error}`);
      } else if (evt.t === 'error') {
        error = String(evt.message || '');
        log(`错误：${error}`);
      }
    });
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      try { fs.appendFileSync(helperLog, line + '\n'); } catch {}
    });
    child.on('exit', (code) => {
      if (helper === child) {
        helper = null;
        helperReady = false;
        phase = 'idle';
        if (state.enabled !== false) {
          error = `语音服务已退出（${code}）；请重新开启开关或查看日志`;
          log(error);
        }
      }
    });
    child.on('error', (e) => { error = String(e && e.message || e); log(`启动失败：${error}`); helper = null; });
  };

  const respond = (res, code, payload) => {
    res.statusCode = code;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(payload));
  };

  const readJson = (req) => new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 1_000_000) body = body.slice(-1_000_000); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });

  const route = async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '');
    try {
      if (req.method === 'GET' && (pathname === '/dsh-voice2' || pathname === '/dsh-voice2/status')) {
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/enable') {
        const body = await readJson(req);
        state.enabled = !!body.enabled;
        saveState();
        if (state.enabled) startHelper(); else stopHelper();
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/setup') {
        const body = await readJson(req);
        const target = ['env', 'models', 'all'].includes(body.target) ? body.target : 'all';
        setupTask(target);
        return respond(res, 200, { started: true, target });
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/enroll') {
        if (!helper) { error = '语音服务未启动'; return respond(res, 200, status()); }
        writeHelper({ cmd: 'enroll' });
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/enroll/cancel') {
        writeHelper({ cmd: 'cancel-enroll' });
        enroll = null;
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/forget') {
        try { fs.rmSync(profilePath, { force: true }); } catch {}
        writeHelper({ cmd: 'reload' });
        voiceprint = false;
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/ack') {
        const body = await readJson(req);
        lastSent = { id: body.id, sessionId: body.sessionId, at: Date.now() };
        return respond(res, 200, status());
      }
      if (req.method === 'POST' && pathname === '/dsh-voice2/test') {
        // 不经过麦克风的测试入口：模拟一条识别结果，走同一条自动发送链路。
        const body = await readJson(req);
        const text = String(body.text || '语音唤醒测试').trim();
        if (text) transcript = { id: ++seq, text, at: Date.now() };
        return respond(res, 200, status());
      }
      return respond(res, 404, { error: 'unknown route' });
    } catch (e) {
      return respond(res, 500, { error: String(e && e.message || e) });
    }
  };

  // 路由和子进程都由插件上下文持有：禁用/卸载时才会真正注销路由，
  // 否则同一个进程里重新启用会遇到 duplicate prefix route。
  ctx.effect(() => {
    const dispose = ctx.webServer.register({ kind: 'prefix', path: '/dsh-voice2', handler: route });
    if (state.enabled !== false) setTimeout(() => { if (state.enabled !== false) startHelper(); }, 400);
    return () => {
      stopHelper();
      dispose();
    };
  });
  log(`数据目录：${dataDir}`);
}
