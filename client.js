/**
 * DeepSeek Harness voice wake — Client half.
 *
 * Adds a Plugins settings tab (enable, setup, model download, voice enrollment)
 * and a session-scoped invisible sender that posts each recognized command into
 * the currently open session through ctx.sessions.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-voice-wake',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useState, useCallback } = React;

    const API = '/dsh-voice2';
    const WAKE_WORDS = ['deepseekharness', '大肥鱼'];

    async function getStatus() {
      const res = await fetch(`${API}/status`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }

    async function post(path, body) {
      const res = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }

    const t = (name, fallback) => `var(${name}, ${fallback})`;
    const C = {
      text: t('--dsw-alias-label-primary', '#e8e8ea'),
      sub: t('--dsw-alias-label-secondary', '#9a9aa2'),
      border: t('--dsw-alias-border-l1', '#34343a'),
      card: t('--dsw-alias-bg-layer-1', '#1c1c20'),
      soft: t('--dsw-alias-bg-layer-2', '#25252a'),
      brand: t('--dsw-alias-brand-primary', '#4d8dff'),
      ok: t('--dsw-alias-state-success-primary', '#3fb950'),
      bad: t('--dsw-alias-state-error-primary', '#f85149'),
      warn: t('--dsw-alias-state-warn-primary', '#d29922'),
    };

    function Button(props) {
      return h('button', {
        type: 'button',
        disabled: props.disabled,
        onClick: props.onClick,
        style: {
          padding: '5px 11px', borderRadius: 7, border: `1px solid ${C.border}`,
          background: 'transparent', color: props.danger ? C.bad : C.text,
          fontSize: 12, cursor: props.disabled ? 'default' : 'pointer',
          opacity: props.disabled ? 0.45 : 1,
        },
      }, props.children);
    }

    function Switch(props) {
      const on = !!props.checked;
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': on,
        'aria-label': '语音唤醒',
        onClick: props.onChange,
        style: {
          width: 42, height: 24, borderRadius: 12, border: 'none', padding: 0,
          background: on ? C.brand : C.soft, position: 'relative', cursor: 'pointer',
          transition: 'background .15s ease', flex: 'none',
        },
      }, h('span', {
        style: {
          position: 'absolute', top: 3, left: on ? 21 : 3,
          width: 18, height: 18, borderRadius: 9, background: '#fff',
          transition: 'left .15s ease', boxShadow: '0 1px 2px rgba(0,0,0,.25)',
        },
      }));
    }

    function VoiceSettings() {
      const [status, setStatus] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);

      const refresh = useCallback(async () => {
        try {
          const next = await getStatus();
          setStatus(next);
          setError('');
        } catch (e) {
          setError(String((e && e.message) || e));
        }
      }, []);

      useEffect(() => {
        let alive = true;
        const tick = async () => { if (alive) await refresh(); };
        tick();
        const timer = setInterval(tick, 1200);
        return () => { alive = false; clearInterval(timer); };
      }, [refresh]);

      const act = async (fn) => {
        setBusy(true);
        try { const next = await fn(); if (next) setStatus(next); }
        catch (e) { setError(String((e && e.message) || e)); }
        finally { setBusy(false); }
      };

      if (!status) {
        return h('div', { style: { padding: 18, color: C.sub, fontSize: 12 } },
          error || '正在读取语音服务状态…');
      }

      const setup = status.setup || {};
      const running = !!status.running;
      const enabled = !!status.enabled;
      const percent = setup.total > 0 ? Math.min(100, Math.round((setup.done / setup.total) * 100)) : 0;
      const phaseText = !enabled ? '已关闭'
        : status.error ? '异常'
        : running ? (status.phase === 'listening' ? '在听你说…' : status.phase === 'thinking' ? '已识别，发送中' : '待命')
        : '未启动';

      const row = (label, child) => h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 30 } },
        h('span', { style: { fontSize: 13, color: C.text } }, label), child);

      const chip = (text) => h('span', {
        key: text,
        style: { padding: '2px 8px', borderRadius: 999, background: C.soft, color: C.text, fontSize: 11.5, fontFamily: 'ui-monospace,Consolas,monospace' },
      }, text);

      return h('div', { style: { padding: '4px 2px 24px', maxWidth: 680 } },
        h('div', { style: { border: `1px solid ${C.border}`, borderRadius: 12, background: C.card, overflow: 'hidden' } },
          h('div', { style: { padding: '14px 16px', borderBottom: `1px solid ${C.border}` } },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
              h('div', null,
                h('div', { style: { fontSize: 14.5, fontWeight: 600, color: C.text } }, '语音唤醒'),
                h('div', { style: { marginTop: 3, fontSize: 12, color: C.sub } },
                  '喊一声就开始说话，识别后自动发送到当前会话。音频与模型都在本机。')),
              h(Switch, {
                checked: enabled,
                onChange: () => act(async () => post('/enable', { enabled: !enabled })),
              }))),
          h('div', { style: { padding: '6px 16px 14px' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0 6px', flexWrap: 'wrap' } },
              h('span', { style: { fontSize: 12, color: C.sub } }, '唤醒词'),
              ...WAKE_WORDS.map(chip),
              h('span', { style: { fontSize: 11.5, color: C.sub, marginLeft: 4 } }, '唤醒后 15 秒内可继续追问')),
            row('状态', h('span', { style: { fontSize: 12.5, color: status.error ? C.bad : running ? C.ok : C.sub } },
              `${phaseText}${status.device ? ` · ${status.device}` : ''}`)),
            row('引擎', h('span', { style: { fontSize: 12, color: C.sub } },
              `${status.kws ? 'KWS 声学门控' : '识别唤醒'}${status.voiceprint ? ' · 已录声纹' : ''}`)),
            row('环境', h('span', { style: { fontSize: 12, color: status.envReady ? C.ok : C.warn } },
              status.envReady ? '就绪' : '未安装（独立 venv）')),
            row('模型', h('span', { style: { fontSize: 12, color: status.modelsReady ? C.ok : C.warn } },
              status.modelsReady ? '就绪（独立模型，本地推理）' : '未下载（约 300 MB）')),
            status.transcript && h('div', { style: { marginTop: 6, padding: '8px 10px', borderRadius: 8, background: C.soft } },
              h('div', { style: { fontSize: 11, color: C.sub, marginBottom: 3 } }, `最近识别 · #${status.transcript.id}`),
              h('div', { style: { fontSize: 13, color: C.text, lineHeight: 1.45 } }, status.transcript.text)),
            status.lastSent && h('div', { style: { marginTop: 6, fontSize: 11.5, color: C.ok } },
              `已发送到当前会话 · #${status.lastSent.id}`),
            status.enroll && h('div', { style: { marginTop: 8, padding: '9px 11px', borderRadius: 8, border: `1px solid ${C.brand}`, background: 'transparent' } },
              h('div', { style: { fontSize: 12, color: C.sub } }, `录入声纹 ${status.enroll.index}/${status.enroll.total}`),
              h('div', { style: { marginTop: 3, fontSize: 13.5, color: C.text } }, status.enroll.prompt || '请读这句话'),
              h('div', { style: { marginTop: 7, display: 'flex', gap: 8 } },
                h(Button, { onClick: () => act(async () => post('/enroll/cancel')) }, '取消录入'))),
            setup.running && h('div', { style: { marginTop: 10 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: C.sub, marginBottom: 4 } },
                h('span', null, setup.label || '准备中…'),
                setup.total > 0 ? h('span', null, `${percent}%`) : null),
              h('div', { style: { height: 6, borderRadius: 3, background: C.soft, overflow: 'hidden' } },
                h('div', { style: { height: '100%', width: `${percent}%`, background: C.brand, transition: 'width .2s ease' } }))),
            status.error && h('div', { style: { marginTop: 8, fontSize: 12, color: C.bad, lineHeight: 1.45 } }, status.error),
            h('div', { style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h(Button, { disabled: busy || setup.running, onClick: () => act(async () => { await post('/setup', { target: 'env' }); return null; }) }, '安装/修复语音环境'),
              h(Button, { disabled: busy || setup.running, onClick: () => act(async () => { await post('/setup', { target: 'models' }); return null; }) }, '下载语音模型'),
              h(Button, { disabled: busy || setup.running || !running, onClick: () => act(async () => post('/enroll')) }, '录入声音'),
              h(Button, { disabled: busy, onClick: () => act(async () => post('/test', { text: '语音唤醒测试' })) }, '测试发送'),
              h(Button, { disabled: busy || !running, danger: true, onClick: () => act(async () => post('/forget')) }, '忘掉我的声音')),
            status.log && status.log.length > 0 && h('div', { style: { marginTop: 12, paddingTop: 10, borderTop: `1px dashed ${C.border}` } },
              ...status.log.slice(-3).map((line, i) => h('div', {
                key: i,
                style: { fontSize: 11, color: C.sub, lineHeight: 1.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
              }, line))),
            h('div', { style: { marginTop: 10, fontSize: 11, color: C.sub, lineHeight: 1.5 } },
              `数据目录：${status.dataDir}`))));
    }

    function makeSender(ctx) {
      let lastSent = 0;
      let primed = false;
      return function VoiceSender(props) {
        const sessionId = props && props.sessionId;
        useEffect(() => {
          let alive = true;
          const tick = async () => {
            if (!alive) return;
            try {
              const status = await getStatus();
              if (!primed) { lastSent = status.transcript ? status.transcript.id : 0; primed = true; return; }
              if (!status.enabled || !status.running || !status.transcript) return;
              if (status.transcript.id <= lastSent) return;
              lastSent = status.transcript.id;
              if (!sessionId) return;
              const binding = ctx.sessions.binding(sessionId);
              if (!binding) return;
              await binding.session.prompt([{ type: 'text', text: status.transcript.text }], 'queue');
              await post('/ack', { id: status.transcript.id, sessionId });
            } catch {}
          };
          const timer = setInterval(tick, 700);
          tick();
          return () => { alive = false; clearInterval(timer); };
        }, [sessionId]);
        return null;
      };
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        ctx.slots.inject('settings.plugins.tab', () => ctx.slots.register({
          name: 'settings.plugins.tab', id: 'dsh-voice', order: 20, label: '语音唤醒',
        }, VoiceSettings));
        const VoiceSender = makeSender(ctx);
        ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
          name: 'conversation.input.overlay', id: 'dsh-voice-send', order: 20,
        }, VoiceSender));
      },
    };
  },
});
