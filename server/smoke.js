// 端到端自测：坐席上线 → 客户提问 → AI 回复 + 自动建单分配 → 坐席人工回复 → 标记解决
import WebSocket from 'ws';

const BASE = 'ws://127.0.0.1:3001/ws';
const connect = (qs) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${BASE}?${qs}`);
  ws.once('open', () => resolve(ws));
  ws.once('error', reject);
});
const wait = (ws, type, timeout = 5000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { ws.off('message', h); reject(new Error(`timeout: ${type}`)); }, timeout);
  const h = (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === type) { clearTimeout(timer); ws.off('message', h); resolve(m.data); }
  };
  ws.on('message', h);
});

const agent = await connect('role=agent&name=坐席A');
const helloAgent = await wait(agent, 'hello');
const customer = await connect('role=customer&name=测试访客');
const helloCustomer = await wait(customer, 'hello');

const gotReply = wait(customer, 'message:new');
const gotTicket = wait(agent, 'ticket:new');
customer.send(JSON.stringify({ type: 'chat', content: '我要投诉客服态度太差，还要曝光' }));
const reply = await gotReply;
const ticket = await gotTicket;

const gotHuman = wait(customer, 'message:new');
agent.send(JSON.stringify({ type: 'chat', conversationId: helloCustomer.conversationId, content: '您好，我是人工坐席，已受理您的投诉并升级处理。' }));
const human = await gotHuman;

const gotResolved = wait(agent, 'ticket:resolved');
agent.send(JSON.stringify({ type: 'ticket:resolve', ticketId: ticket.id }));
await gotResolved;

console.log(JSON.stringify({
  agent: helloAgent.name,
  conversation: helloCustomer.conversationId,
  aiReply: reply.content.slice(0, 40) + '...',
  ticketId: ticket.id, category: ticket.category, priority: ticket.priority,
  assignee: ticket.assignee, alerts: ticket.alerts,
  humanReply: human.content,
  passed: !!(reply.content && ticket.assignee === '坐席A' && human.role === 'agent'),
}, null, 2));
customer.close(); agent.close();
