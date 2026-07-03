const MEMORY_RECALL_SECTIONS = [
  ['selfProfile', '角色画像', 1.25],
  ['userProfile', '玩家画像', 1.45],
  ['profile', '人物设定', 1.15],
  ['preferences', '偏好', 1.5],
  ['facts', '事实', 1.1],
  ['relationships', '关系', 1.45],
  ['timeline', '事件', 1.25],
  ['openLoops', '待跟进', 1.6],
  ['pinned', '固定设定', 1.4],
];

const RECALL_STOPWORDS = new Set([
  'the', 'and', 'for', 'you', 'are', 'this', 'that', 'with', 'from', 'have', 'not',
  '系统', '玩家', '当前', '回复', '记忆', '日记', '聊天', '对话', '内容', '功能',
  '今天', '一点', '这个', '那个', '可以', '需要', '要求', '现在', '之前', '之后',
  '时候', '已经', '还是', '我们', '你们', '他们', '她们', '进行', '一下', '没有',
  '如果', '因为', '所以', '但是', '然后', '或者', '自己', '什么', '怎么',
]);

function compactRecallText(text, maxLength = 120) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value;
}

function tokenizeRecallText(text) {
  const normalized = String(text || '').toLowerCase();
  const tokens = new Set();

  for (const token of normalized.match(/[a-z0-9_]{2,}/g) || []) {
    if (!RECALL_STOPWORDS.has(token)) tokens.add(token);
  }

  for (const phrase of normalized.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    for (let index = 0; index < phrase.length - 1; index += 1) {
      const token = phrase.slice(index, index + 2);
      if (!RECALL_STOPWORDS.has(token)) tokens.add(token);
    }
  }

  return tokens;
}

function scoreRecallCandidate(queryTokens, text, weight = 1, recency = 0) {
  if (!queryTokens.size || !text) return 0;
  const candidateText = String(text || '').toLowerCase();
  const candidateTokens = tokenizeRecallText(candidateText);
  let score = recency;

  for (const token of queryTokens) {
    if (candidateTokens.has(token) || candidateText.includes(token)) {
      score += token.length >= 4 ? 2 : 1;
    }
  }

  return score * weight;
}

function pushCandidate(candidates, candidate) {
  const text = compactRecallText(candidate.text);
  if (!text) return;
  candidates.push({ ...candidate, text, searchText: candidate.searchText || text });
}

function collectMemoryCandidates(memoryBook, memorySummary) {
  const candidates = [];
  const book = memoryBook && typeof memoryBook === 'object' ? memoryBook : {};
  const summarySource = typeof memoryBook === 'string' ? memoryBook : book.summary || memorySummary;
  const summary = compactRecallText(summarySource, 180);

  if (summary) {
    pushCandidate(candidates, {
      source: '长期记忆/摘要',
      text: summary,
      weight: 1.15,
    });
  }

  for (const [key, label, weight] of MEMORY_RECALL_SECTIONS) {
    const items = Array.isArray(book[key]) ? book[key] : [];
    for (const item of items) {
      pushCandidate(candidates, {
        source: `长期记忆/${label}`,
        text: item,
        weight,
      });
    }
  }

  return candidates;
}

function collectDiaryCandidates(entries, sessionId) {
  return (entries || [])
    .filter(entry => !sessionId || !entry.sessionId || entry.sessionId === sessionId)
    .slice(0, 120)
    .flatMap((entry, index) => {
      const diaryText = compactRecallText(entry.diaryText, 150);
      const turnText = (entry.turns || [])
        .slice(-8)
        .map(turn => `${turn.userText || ''} ${turn.assistantText || ''}`)
        .join(' ');
      const userText = compactRecallText(entry.userText, 90);
      const assistantText = compactRecallText(entry.assistantText, 90);
      const searchText = [diaryText, turnText, userText, assistantText].filter(Boolean).join(' ');
      if (!searchText) return [];

      return [{
        source: `日记/${entry.day || entry.time || '过去'}`,
        text: diaryText || userText || assistantText,
        searchText,
        weight: 1.1,
        recency: Math.max(0, 1 - index / 60) * 0.6,
      }];
    });
}

export function buildRelevantRecallContext({
  query,
  memoryBook,
  memorySummary,
  diaryEntries,
  sessionId,
  maxItems = 7,
}) {
  const queryTokens = tokenizeRecallText(query);
  if (!queryTokens.size) return '';
  const minimumScore = queryTokens.size <= 2 ? 1.45 : 1.3;

  const scored = [
    ...collectMemoryCandidates(memoryBook, memorySummary),
    ...collectDiaryCandidates(diaryEntries, sessionId),
  ]
    .map(candidate => ({
      ...candidate,
      score: scoreRecallCandidate(
        queryTokens,
        candidate.searchText,
        candidate.weight,
        candidate.recency,
      ),
    }))
    .filter(candidate => candidate.score >= minimumScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxItems);

  const seen = new Set();
  return scored
    .map(candidate => {
      const key = candidate.text.toLowerCase();
      if (seen.has(key)) return '';
      seen.add(key);
      return `- [${candidate.source}] ${candidate.text}`;
    })
    .filter(Boolean)
    .join('\n');
}
