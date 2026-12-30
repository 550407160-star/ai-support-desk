// WebSocket 高并发消息压测：模拟 N 个客户并发连接，各发 M 条消息，统计吞吐与 P95 延迟
import WebSocket from 'ws';

const URL = process.env.WS_URL || 'ws://127.0.0.1:3001/ws?role=customer';
const CLIENTS = Number(process.env.CLIENTS || 20);
const MESSAGES = Number(process.env.MESSAGES || 5);
const SAMPLE = ['怎么申请退款？', '物流三天没动了', '我要投诉客服态度差', '发票怎么开', '会员怎么取消自动续费'];

const latencies = [];
let ok = 0;
let fail = 0;

function runClient(i) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL);
    let sent = 0;
    let done = false;
    const timer = setTimeout(() => { fail += MESSAGES - sent; finish(); }, 20000);
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve();
    }
    function chain() {
      if (sent >= MESSAGES) { finish(); return; }
      const start = Date.now();
      ws.send(JSON.stringify({ type: 'chat', content: SAMPLE[(i + sent) % SAMPLE.length] }));
      const handler = (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.type === 'message:new' && msg.data.role === 'assistant') {
          latencies.push(Date.now() - start);
          ok += 1;
          sent += 1;
          ws.off('message', handler);
          chain();
        }
      };
      ws.on('message', handler);
    }
    ws.on('open', chain);
    ws.on('error', () => { fail += MESSAGES - sent; finish(); });
  });
}

const t0 = Date.now();
await Promise.all(Array.from({ length: CLIENTS }, (_, i) => runClient(i)));
const elapsed = (Date.now() - t0) / 1000;
latencies.sort((a, b) => a - b);
const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
const avg = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
console.log(JSON.stringify({
  clients: CLIENTS, messagesPerClient: MESSAGES, total: CLIENTS * MESSAGES,
  success: ok, failed: fail, elapsedSec: Number(elapsed.toFixed(2)),
  throughputMsgPerSec: Number((ok / elapsed).toFixed(1)),
  avgLatencyMs: avg, p95LatencyMs: p95,
}, null, 2));
