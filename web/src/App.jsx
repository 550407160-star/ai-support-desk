import React, { useEffect, useRef, useState } from 'react';

const QUICK = ['怎么申请退款？', '物流三天没动了', '发票怎么开', '我要投诉客服态度差'];

function useSocket(role, onMessage) {
  const wsRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const nameRef = useRef(role === 'agent' ? `坐席${Math.floor(Math.random() * 90 + 10)}` : `访客${Math.floor(Math.random() * 900 + 100)}`);
  const cbRef = useRef(onMessage);
  cbRef.current = onMessage;

  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws?role=${role}&name=${encodeURIComponent(nameRef.current)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;
    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onmessage = (e) => {
      try { cbRef.current(JSON.parse(e.data)); } catch {}
    };
    return () => { ws.close(); wsRef.current = null; };
  }, [role]);

  const send = (obj) => {
    if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify(obj));
  };
  return { connected, send, name: nameRef.current };
}

const EMOTION = { negative: ['负面', 'danger'], positive: ['正面', 'ok'], neutral: ['中性', 'muted'] };

function CustomerView() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [meta, setMeta] = useState(null);
  const [cid, setCid] = useState('');
  const bottom = useRef(null);

  const { connected, send, name } = useSocket('customer', ({ type, data }) => {
    if (type === 'hello') { setCid(data.conversationId); setMessages(data.history || []); }
    if (type === 'message:new') setMessages((prev) => [...prev, { ...data, id: Math.random() }]);
    if (type === 'ai:meta') setMeta(data);
    if (type === 'error') alert(data.message);
  });

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const submit = (text) => {
    const t = String(text || input).trim();
    if (!t) return;
    setMessages((prev) => [...prev, { role: 'customer', sender: name, content: t, createdAt: Date.now(), id: Math.random() }]);
    setInput('');
    send({ type: 'chat', content: t });
  };

  return (
    <div className="customer-layout">
      <div className="chat-panel">
        <div className="panel-head">
          <div>
            <strong>智能客服对话</strong>
            <span className="sub">会话 {cid || '连接中'} · {connected ? 'WebSocket 已连接' : '重连中'}</span>
          </div>
          {meta && <div className="meta-row">
            <span className={`tag ${EMOTION[meta.emotion]?.[1] || 'muted'}`}>情绪：{EMOTION[meta.emotion]?.[0]}</span>
            <span className="tag muted">质检 {meta.quality?.score} 分</span>
            {meta.needHuman && <span className="tag warn">已转人工</span>}
          </div>}
        </div>
        <div className="messages">
          {messages.map((m, i) => (
            <div key={m.id || i} className={`bubble ${m.role === 'customer' ? 'mine' : m.role === 'agent' ? 'human' : 'ai'}`}>
              <div className="who">{m.sender} <span className="time">{m.createdAt ? new Date(m.createdAt).toLocaleTimeString() : ''}</span></div>
              <div className="text">{m.content}</div>
              {(m.source || m.emotion || m.confidence) && (
                <div className="bubble-meta">
                  {m.source && <span className="tag muted">来源 {m.source}</span>}
                  {m.confidence != null && <span className="tag muted">置信度 {Math.round(m.confidence * 100)}%</span>}
                  {m.emotion && <span className={`tag ${EMOTION[m.emotion]?.[1] || 'muted'}`}>{EMOTION[m.emotion]?.[0]}</span>}
                </div>
              )}
            </div>
          ))}
          <div ref={bottom} />
        </div>
        <div className="quick-row">
          {QUICK.map((q) => <button key={q} className="chip" onClick={() => submit(q)}>{q}</button>)}
        </div>
        <form className="input-row" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="输入问题，体验 AI 智能回复与自动工单..." />
          <button type="submit" className="primary">发送</button>
        </form>
      </div>
      <div className="side-card">
        <h3>岗位能力对应</h3>
        <ul className="feature-list">
          <li><b>实时会话</b>：WebSocket 双向推送，AI 回复秒级到达</li>
          <li><b>智能回复</b>：RAG 知识库检索 +「先检索后回答」，带来源引用</li>
          <li><b>情绪识别</b>：负面情绪自动标红并触发人工介入</li>
          <li><b>会话质检</b>：敏感词 / 低置信度 / 回复质量实时打分</li>
          <li><b>工单分配</b>：自动建单，按坐席最小负载分配</li>
        </ul>
        <h3>知识库覆盖</h3>
        <p className="hint">退款、物流、账号、发票、会员、支付、投诉、人工转接</p>
      </div>
    </div>
  );
}

function AgentView() {
  const [snap, setSnap] = useState({ conversations: [], tickets: [], agents: [], stats: {} });
  const [selected, setSelected] = useState('');
  const [history, setHistory] = useState([]);
  const [reply, setReply] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [name, setName] = useState('');

  const { connected, send, name: agentName } = useSocket('agent', ({ type, data }) => {
    if (type === 'hello') { setName(data.name); setSnap({ conversations: data.conversations, tickets: data.tickets, agents: data.agents, stats: data.stats }); }
    if (type === 'sync') setSnap(data);
    if (type === 'message:new' && data.conversationId === selected) setHistory((prev) => [...prev, data]);
  });

  useEffect(() => {
    if (!selected) return;
    fetch(`/api/conversations/${selected}/messages`).then((r) => r.json()).then(setHistory).catch(() => {});
  }, [selected]);

  const current = snap.conversations.find((c) => c.id === selected);
  const lastCustomer = [...history].reverse().find((m) => m.role === 'customer');

  const askSuggestion = async () => {
    if (!lastCustomer) return;
    const r = await fetch(`/api/suggest?q=${encodeURIComponent(lastCustomer.content)}`);
    const d = await r.json();
    setSuggestion(d.content || '');
  };

  return (
    <div className="agent-layout">
      <aside className="col">
        <div className="col-title">实时会话 <span className="count">{snap.conversations?.length || 0}</span></div>
        <div className="list">
          {(snap.conversations || []).map((c) => (
            <button key={c.id} className={`list-item ${selected === c.id ? 'active' : ''}`} onClick={() => setSelected(c.id)}>
              <div className="row"><b>{c.customer_name}</b><span className={`tag ${EMOTION[c.emotion]?.[1] || 'muted'}`}>{EMOTION[c.emotion]?.[0]}</span></div>
              <div className="sub">{c.id} · 质检 {c.quality_score} · {c.status}</div>
            </button>
          ))}
        </div>
        <div className="col-title">在线坐席 <span className="count">{snap.agents?.length || 0}</span></div>
        <div className="list compact">
          {(snap.agents || []).map((a) => <div key={a.name} className="list-item static"><span>{a.name}</span><span className="tag muted">已分配 {a.handled}</span></div>)}
        </div>
      </aside>

      <main className="col chat-col">
        <div className="col-title">会话处理 {selected ? `· ${selected}` : '· 请选择左侧会话'} <span className={`dot ${connected ? 'on' : ''}`} /></div>
        <div className="messages">
          {history.map((m, i) => (
            <div key={m.id || i} className={`bubble ${m.role === 'agent' ? 'mine' : m.role === 'customer' ? 'human' : 'ai'}`}>
              <div className="who">{m.sender}</div>
              <div className="text">{m.content}</div>
              {m.source && <div className="bubble-meta"><span className="tag muted">来源 {m.source}</span></div>}
            </div>
          ))}
          {!history.length && <div className="empty">客户发来消息后，会话与 AI 建议会实时出现在这里</div>}
        </div>
        {suggestion && <div className="suggest"><b>AI 建议草稿</b><p>{suggestion}</p><button className="chip" onClick={() => { setReply(suggestion); setSuggestion(''); }}>采纳到输入框</button></div>}
        <div className="input-row">
          <button className="chip" onClick={askSuggestion} disabled={!lastCustomer}>AI 生成回复草稿</button>
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="以人工坐席身份回复..." disabled={!selected}
            onKeyDown={(e) => { if (e.key === 'Enter' && reply.trim() && selected) { send({ type: 'chat', conversationId: selected, content: reply.trim() }); setHistory((p) => [...p, { role: 'agent', sender: agentName, content: reply.trim(), createdAt: Date.now() }]); setReply(''); } }} />
          <button className="primary" disabled={!selected || !reply.trim()} onClick={() => { send({ type: 'chat', conversationId: selected, content: reply.trim() }); setHistory((p) => [...p, { role: 'agent', sender: agentName, content: reply.trim(), createdAt: Date.now() }]); setReply(''); }}>回复</button>
        </div>
      </main>

      <aside className="col">
        <div className="col-title">工单队列 <span className="count">{(snap.tickets || []).filter((t) => t.status !== 'closed').length}</span></div>
        <div className="list">
          {(snap.tickets || []).map((t) => (
            <div key={t.id} className="ticket">
              <div className="row"><b>{t.category}</b><span className={`tag ${t.priority === 'high' ? 'danger' : 'muted'}`}>{t.priority === 'high' ? '高优' : '普通'}</span></div>
              <div className="title">{t.title}</div>
              <div className="sub">{t.id} · {t.assignee || '待分配'} · {t.status}</div>
              {t.alerts?.length > 0 && <div className="alerts">{t.alerts.map((a, i) => <span key={i} className="tag warn">{a}</span>)}</div>}
              {t.status !== 'closed' && <button className="chip" onClick={() => send({ type: 'ticket:resolve', ticketId: t.id })}>标记已解决</button>}
            </div>
          ))}
          {!snap.tickets?.length && <div className="empty">暂无工单</div>}
        </div>
      </aside>
    </div>
  );
}

function DashboardView() {
  const [snap, setSnap] = useState({ conversations: [], tickets: [], agents: [], stats: {} });
  const [health, setHealth] = useState(null);
  const [kb, setKb] = useState([]);
  useEffect(() => {
    const load = () => {
      fetch('/api/snapshot').then((r) => r.json()).then(setSnap).catch(() => {});
      fetch('/api/health').then((r) => r.json()).then(setHealth).catch(() => {});
    };
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { fetch('/api/knowledge').then((r) => r.json()).then(setKb).catch(() => {}); }, []);
  const s = snap.stats || {};
  return (
    <div className="dash">
      <div className="cards">
        <div className="card"><div className="sub">累计消息</div><div className="num">{s.messages ?? 0}</div></div>
        <div className="card"><div className="sub">实时会话</div><div className="num">{s.conversations ?? 0}</div></div>
        <div className="card"><div className="sub">工单总数</div><div className="num">{s.tickets ?? 0}</div></div>
        <div className="card"><div className="sub">平均质检分</div><div className="num">{s.avgQuality ?? 100}</div></div>
        <div className="card"><div className="sub">在线坐席</div><div className="num">{s.agents ?? 0}</div></div>
      </div>
      <div className="dash-grid">
        <div className="panel-box">
          <h3>存储与缓存适配</h3>
          <p>关系型数据库：<code>{health?.store || '-'}</code>（支持 MySQL / SQLite 双驱动）</p>
          <p>缓存：<code>{health?.cache || '-'}</code>（支持 Redis / 内存双实现）</p>
          <p>WebSocket 在线连接：<code>{health?.clients ?? 0}</code></p>
          <h3>知识库条目</h3>
          {kb.map((k) => <div key={k.id} className="kb-item"><span className="tag muted">{k.id}</span> <b>{k.category}</b> · {k.tags.join(' / ')}</div>)}
        </div>
        <div className="panel-box">
          <h3>最近工单与质检告警</h3>
          {(snap.tickets || []).slice(0, 8).map((t) => (
            <div key={t.id} className="kb-item"><b>{t.category}</b> · {t.title} <span className="tag muted">{t.assignee || '待分配'}</span></div>
          ))}
          {!snap.tickets?.length && <div className="empty">暂无工单</div>}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState('customer');
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo">AI</span><div><b>智能客服全栈平台</b><small>WebSocket 实时会话 · RAG 智能回复 · 工单分配 · 会话质检</small></div></div>
        <nav>
          <button className={tab === 'customer' ? 'active' : ''} onClick={() => setTab('customer')}>用户端</button>
          <button className={tab === 'agent' ? 'active' : ''} onClick={() => setTab('agent')}>坐席工作台</button>
          <button className={tab === 'dash' ? 'active' : ''} onClick={() => setTab('dash')}>监控看板</button>
        </nav>
      </header>
      <div className="content">
        {tab === 'customer' && <CustomerView />}
        {tab === 'agent' && <AgentView />}
        {tab === 'dash' && <DashboardView />}
      </div>
    </div>
  );
}
