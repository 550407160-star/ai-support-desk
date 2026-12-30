import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createStore } from './db.js';
import { createCache } from './cache.js';
import { generateReply, KNOWLEDGE_BASE, analyzeEmotion, qualityCheck } from './rag.js';

const PORT = Number(process.env.PORT || 3001);
const store = await createStore();
const cache = await createCache();

const app = express();
app.use(express.json());
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const clients = new Set(); // { ws, role, name, conversationId }
const uid = (prefix) => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;

function send(ws, type, data) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, data }));
}

function broadcast(type, data, filter = () => true) {
  const payload = JSON.stringify({ type, data });
  for (const c of clients) {
    if (c.ws.readyState === 1 && filter(c)) c.ws.send(payload);
  }
}

async function snapshot() {
  const [conversations, tickets, agents, messages] = await Promise.all([
    store.listConversations(), store.listTickets(), cache.listAgents(),
    Promise.resolve(store.countMessages()),
  ]);
  const avgQuality = conversations.length
    ? Math.round(conversations.reduce((s, c) => s + c.quality_score, 0) / conversations.length)
    : 100;
  return { conversations, tickets, agents, stats: { messages, conversations: conversations.length, tickets: tickets.length, avgQuality, agents: agents.length } };
}

async function assignTicket(ticket) {
  const agent = await cache.leastLoadedAgent();
  const updated = await store.updateTicket(ticket.id, {
    status: agent ? 'assigned' : 'pending',
    assignee: agent ? agent.name : null,
    updated_at: Date.now(),
  });
  if (agent) {
    await cache.incrementHandled(agent.name);
    broadcast('ticket:assigned', updated, (c) => c.role === 'agent' && c.name === agent.name);
  }
  return updated;
}

async function handleCustomerMessage(c, text) {
  const now = Date.now();
  const conversationId = c.conversationId;
  await store.appendMessage({ conversationId, sender: c.name, role: 'customer', content: text, createdAt: now });
  const result = await generateReply(text);
  await store.appendMessage({
    conversationId, sender: 'AI 助手', role: 'assistant', content: result.content,
    source: result.sources.join(','), emotion: result.emotion, createdAt: Date.now(),
  });
  const conv = await store.getConversation(conversationId);
  const nextScore = Math.min(conv?.quality_score ?? 100, result.quality.score);
  await store.updateConversation(conversationId, {
    emotion: result.emotion, quality_score: nextScore, updated_at: Date.now(),
  });

  send(c.ws, 'message:new', {
    conversationId, sender: 'AI 助手', role: 'assistant', content: result.content,
    source: result.sources.join(','), emotion: result.emotion, confidence: result.confidence,
    engine: result.engine, createdAt: Date.now(),
  });
  send(c.ws, 'ai:meta', { emotion: result.emotion, quality: result.quality, needHuman: result.needHuman, confidence: result.confidence });

  let ticket = null;
  if (result.needHuman) {
    const existing = (await store.listTickets()).find(
      (t) => t.conversation_id === conversationId && t.status !== 'closed'
    );
    if (existing) {
      ticket = await store.updateTicket(existing.id, {
        alerts: JSON.stringify([...new Set([...(existing.alerts || []), ...result.quality.alerts])]),
        priority: result.ticket.priority === 'high' ? 'high' : existing.priority,
        updated_at: Date.now(),
      });
    } else {
      ticket = await store.createTicket({
        id: uid('TK'), conversationId, title: result.ticket.title, category: result.ticket.category,
        priority: result.ticket.priority, status: 'pending', assignee: null,
        alerts: result.quality.alerts, createdAt: now, updatedAt: now,
      });
      ticket = await assignTicket(ticket);
    }
  }
  broadcast('sync', await snapshot(), (x) => x.role === 'agent');
  if (ticket) broadcast('ticket:new', ticket, (x) => x.role === 'agent');
}

async function handleAgentMessage(c, payload) {
  const { conversationId, content } = payload;
  if (!content || !conversationId) return;
  const now = Date.now();
  await store.appendMessage({ conversationId, sender: c.name, role: 'agent', content, createdAt: now });
  await store.updateConversation(conversationId, { status: 'serving', updated_at: now });
  const msg = { conversationId, sender: c.name, role: 'agent', content, createdAt: now };
  broadcast('message:new', msg, (x) => x.role === 'customer' && x.conversationId === conversationId);
  broadcast('sync', await snapshot(), (x) => x.role === 'agent');
}

wss.on('connection', async (ws, req) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const role = url.searchParams.get('role') || 'customer';
  const name = url.searchParams.get('name') || (role === 'agent' ? `坐席${Math.floor(Math.random() * 90 + 10)}` : `访客${Math.floor(Math.random() * 900 + 100)}`);
  let conversationId = url.searchParams.get('conversationId');
  const client = { ws, role, name, conversationId };
  clients.add(client);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  if (role === 'customer') {
    if (!conversationId || !store.getConversation(conversationId)) {
      conversationId = uid('CV');
      await store.createConversation(conversationId, name, Date.now());
      client.conversationId = conversationId;
    }
    const history = await store.getMessages(conversationId);
    send(ws, 'hello', { role, name, conversationId, history });
  } else {
    await cache.joinAgent(name);
    send(ws, 'hello', { role, name, ...(await snapshot()) });
    broadcast('sync', await snapshot(), (x) => x.role === 'agent');
  }

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ping') { send(ws, 'pong', {}); return; }
      if (msg.type === 'chat') {
        const text = String(msg.content || '').trim();
        if (!text) return;
        if (!(await cache.rateLimit(`${role}:${name}`, 40, 10000))) {
          send(ws, 'error', { message: '消息过于频繁，请稍后再试' });
          return;
        }
        if (role === 'customer') await handleCustomerMessage(client, text);
        else await handleAgentMessage(client, msg);
      }
      if (msg.type === 'ticket:resolve' && role === 'agent') {
        const t = await store.updateTicket(msg.ticketId, { status: 'closed', updated_at: Date.now() });
        broadcast('sync', await snapshot(), (x) => x.role === 'agent');
        send(ws, 'ticket:resolved', t);
      }
      if (msg.type === 'ticket:assign' && role === 'agent') {
        const t = await store.updateTicket(msg.ticketId, { status: 'assigned', assignee: msg.assignee, updated_at: Date.now() });
        await cache.incrementHandled(msg.assignee);
        broadcast('sync', await snapshot(), (x) => x.role === 'agent');
        send(ws, 'ticket:assigned', t);
      }
      if (msg.type === 'agent:leave' && role === 'agent') {
        await cache.leaveAgent(name);
        broadcast('sync', await snapshot(), (x) => x.role === 'agent');
      }
    } catch (err) {
      console.error('[ws]', err);
      send(ws, 'error', { message: err.message });
    }
  });

  ws.on('close', async () => {
    clients.delete(client);
    if (role === 'agent') {
      await cache.leaveAgent(name);
      broadcast('sync', await snapshot(), (x) => x.role === 'agent');
    }
  });
});

const heartbeat = setInterval(() => {
  for (const c of clients) {
    if (!c.ws.isAlive) { c.ws.terminate(); continue; }
    c.ws.isAlive = false;
    c.ws.ping();
  }
}, 30000);

// REST API
app.get('/api/health', (req, res) => res.json({ ok: true, store: store.driver, cache: cache.driver, clients: clients.size }));
app.get('/api/snapshot', async (req, res) => res.json(await snapshot()));
app.get('/api/knowledge', (req, res) => res.json(KNOWLEDGE_BASE));
app.get('/api/suggest', async (req, res) => {
  const q = String(req.query.q || '');
  const r = await generateReply(q);
  res.json({ content: r.content, sources: r.sources, confidence: r.confidence, emotion: r.emotion, quality: r.quality });
});
app.get('/api/conversations', async (req, res) => res.json(await store.listConversations()));
app.get('/api/conversations/:id/messages', async (req, res) => res.json(await store.getMessages(req.params.id)));
app.get('/api/tickets', async (req, res) => res.json(await store.listTickets()));
app.get('/api/agents', async (req, res) => res.json(await cache.listAgents()));
app.post('/api/agents/join', async (req, res) => res.json(await cache.joinAgent(String(req.body.name || '坐席'))));
app.post('/api/agents/leave', async (req, res) => res.json(await cache.leaveAgent(String(req.body.name || ''))));

const dist = fileURLToPath(new URL('../web/dist', import.meta.url));
if (process.env.SERVE_WEB === '1') {
  app.use(express.static(dist));
  app.use((req, res) => res.sendFile(`${dist}/index.html`));
}

server.listen(PORT, () => {
  console.log(`[server] AI Support Desk listening on http://localhost:${PORT} (ws: /ws)`);
});

process.on('SIGINT', () => { clearInterval(heartbeat); server.close(); process.exit(0); });
