// 智能回复（RAG 检索 + 可选 LLM 改写）、情绪识别、会话质检、工单分类

export const KNOWLEDGE_BASE = [
  { id: 'KB-01', category: '退款', tags: ['退款', '退货', '退钱', '7天无理由', '售后'],
    answer: '支持 7 天无理由退款：进入「我的订单 → 申请售后 → 退款」，填写原因后提交；审核通过后 1–3 个工作日原路退回。若超过 7 天，可提供商品问题凭证申请售后退款。' },
  { id: 'KB-02', category: '物流', tags: ['物流', '快递', '发货', '运单', '没收到', '配送'],
    answer: '订单付款后 48 小时内发货；「我的订单 → 查看物流」可查实时运单。若物流停滞超过 72 小时，可提交物流异常工单，我们会联系承运商加急核实。' },
  { id: 'KB-03', category: '账号', tags: ['账号', '登录', '密码', '验证码', '封号', '实名'],
    answer: '登录异常可先通过「短信验证码 / 找回密码」重置；若提示账号受限，请提交实名信息与申诉说明，人工客服将在 24 小时内复核。' },
  { id: 'KB-04', category: '发票', tags: ['发票', '开票', '报销', '税号'],
    answer: '在「订单详情 → 申请开票」填写抬头与税号，电子发票将在 24 小时内发送到预留邮箱；已开错发票可申请红冲后重开。' },
  { id: 'KB-05', category: '会员', tags: ['会员', '续费', '自动续费', '权益', '取消订阅'],
    answer: '在「设置 → 会员中心 → 管理自动续费」可关闭续费；关闭后当前周期权益仍可使用至到期日，已支付费用不支持提前退还。' },
  { id: 'KB-06', category: '支付', tags: ['支付', '扣款', '重复扣费', '订单', '优惠券'],
    answer: '出现重复扣款请先核对「订单列表」是否生成两笔订单；未生成订单的扣款一般会在 1–5 个工作日自动原路退回，超时可提交支付异常工单核查流水。' },
  { id: 'KB-07', category: '投诉', tags: ['投诉', '态度', '差评', '曝光', '举报', '消协'],
    answer: '非常抱歉给您带来不好的体验。已为您升级为高优先级投诉工单，人工主管将在 2 小时内联系您并跟进处理进度。' },
  { id: 'KB-08', category: '人工', tags: ['人工', '转人工', '客服', '坐席'],
    answer: '正在为您转接在线人工坐席，当前排队较少，请稍候；您也可以留下联系方式，我们会主动回电。' },
];

const NEGATIVE = ['生气', '愤怒', '投诉', '垃圾', '太差', '差评', '失望', '骗', '坑', '恶心', '态度', '曝光', '消协', '举报', '无语', '烦', '离谱', '拖', '没收到', '不行'];
const POSITIVE = ['谢谢', '感谢', '满意', '赞', '好评', '解决了', '快', '清楚', '不错'];
const SENSITIVE = ['曝光', '消协', '起诉', '律师', '媒体', '举报', '威胁', '投诉到底', '诈骗'];

function bigrams(text) {
  const s = String(text || '').toLowerCase().replace(/\s+/g, '');
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  for (const ch of s) out.add(ch);
  return out;
}

export function analyzeEmotion(text) {
  const s = String(text || '');
  let neg = 0;
  let pos = 0;
  for (const w of NEGATIVE) if (s.includes(w)) neg += 1;
  for (const w of POSITIVE) if (s.includes(w)) pos += 1;
  if (neg >= 2 || (neg >= 1 && pos === 0)) return 'negative';
  if (pos > neg) return 'positive';
  return 'neutral';
}

export function retrieve(text, topK = 2) {
  const q = bigrams(text);
  const s = String(text || '').toLowerCase();
  return KNOWLEDGE_BASE.map((doc) => {
    const d = bigrams(doc.tags.join(' ') + ' ' + doc.category + ' ' + doc.answer);
    let overlap = 0;
    for (const g of q) if (d.has(g)) overlap += 1;
    let tagHit = 0;
    for (const tag of doc.tags) if (s.includes(tag.toLowerCase())) tagHit += 1;
    const score = overlap / Math.max(q.size, 1) + tagHit * 0.45;
    return { ...doc, score: Number(score.toFixed(3)), tagHit };
  }).sort((a, b) => b.score - a.score).slice(0, topK);
}

export function classifyTicket(text, emotion) {
  const hits = retrieve(text, 1)[0];
  const category = hits && hits.tagHit > 0 ? hits.category : (emotion === 'negative' ? '投诉' : '咨询');
  const sensitive = SENSITIVE.filter((w) => String(text).includes(w));
  const priority = emotion === 'negative' || sensitive.length ? 'high' : 'normal';
  return { category, priority, sensitive };
}

export function qualityCheck(userText, reply, emotion, sensitive) {
  const alerts = [];
  let score = 100;
  if (sensitive.length) {
    alerts.push(`敏感词命中：${sensitive.join('、')}`);
    score -= 25;
  }
  if (emotion === 'negative') {
    alerts.push('负面情绪识别：建议人工介入安抚');
    score -= 15;
  }
  if (!reply || reply.confidence < 0.35) {
    alerts.push('知识库低置信度：需人工核实回复');
    score -= 20;
  }
  if (/不知道|无法回答|不清楚/.test(reply?.content || '')) {
    alerts.push('回复质量告警：未给出可执行方案');
    score -= 10;
  }
  return { score: Math.max(0, score), alerts };
}

async function callLlmIfConfigured(question, hits) {
  const key = process.env.LLM_API_KEY;
  const base = process.env.LLM_BASE_URL;
  const model = process.env.LLM_MODEL || 'glm-4-flash';
  if (!key || !base) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const context = hits.map((h) => `[${h.id}] ${h.answer}`).join('\n');
    const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: '你是智能客服助手。只能依据给定知识库回答，先检索后回答，不编造信息；语气简洁友好，不确定时建议转人工。' },
          { role: 'user', content: `知识库：\n${context}\n\n用户问题：${question}` },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

export async function generateReply(userText) {
  const hits = retrieve(userText, 2);
  const best = hits[0];
  const confidence = Math.min(1, Number((best.score * 1.35).toFixed(2)));
  const emotion = analyzeEmotion(userText);
  const { category, priority, sensitive } = classifyTicket(userText, emotion);
  const llmAnswer = confidence >= 0.35 ? await callLlmIfConfigured(userText, hits) : null;
  const needHuman = confidence < 0.35 || emotion === 'negative' || sensitive.length > 0 || /人工|转人工/.test(userText);
  const content = llmAnswer || (confidence >= 0.35
    ? `${best.answer}${needHuman ? '\n\n（已为您同步转接人工坐席复核）' : ''}`
    : '抱歉，知识库暂未匹配到该问题的标准答案。已为您创建工单并转接人工坐席，请稍候。');
  const qc = qualityCheck(userText, content, emotion, sensitive);
  return {
    content,
    confidence,
    sources: confidence >= 0.35 ? hits.filter((h) => h.score > 0.05).map((h) => h.id) : [],
    emotion,
    quality: qc,
    needHuman,
    ticket: { category, priority, sensitive, title: String(userText).slice(0, 40) },
    engine: llmAnswer ? 'rag+llm' : 'rag',
  };
}
