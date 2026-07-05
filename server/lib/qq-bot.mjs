import { json, readJson, text } from './http.mjs';

const STATE_KEYS = {
  settings: 'live2d_settings_v35',
  saves: 'live2d_saves_v35',
  quickSave: 'live2d_quicksave_v35',
  qqSave: 'live2d_qq_save_v1',
  qqSessions: 'live2d_qq_sessions_v1',
};

const MEMORY_SECTIONS = [
  ['selfProfile', '自身人物设定'],
  ['userProfile', '对话人设定'],
  ['profile', '其他人物档案'],
  ['preferences', '偏好与禁忌'],
  ['facts', '稳定事实'],
  ['relationships', '关系变化'],
  ['timeline', '剧情时间线'],
  ['openLoops', '待跟进事项'],
  ['pinned', '固定设定'],
];

const HELP_TEXT = [
  'ATRI QQ 指令：',
  '/atri help：查看帮助',
  '/atri status：查看最近存档与当前 QQ 会话状态',
  '/atri save [标题]：保存当前 QQ 对话到 QQ 专属存档',
  '/atri qsave [标题]：同 save，兼容旧快捷保存指令',
  '/atri talk on|off|status：当前 QQ 会话是否允许主动搭话',
  '/atri reset：清空当前 QQ 临时上下文',
].join('\n');

const QQ_SAVE_ID = 'qq-chat';
const DEFAULT_QQ_SAVE_TITLE = '[ATRI] QQ聊天存档';
const MINUTE = 60 * 1000;

function asArray(value) {
  return Array.isArray(value) ? value.map(String) : [];
}

function clampNumber(value, fallback, min, max) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return fallback;
  return Math.min(max, Math.max(min, numberValue));
}

function normalizeAutoSaveConfig(config = {}) {
  return {
    enabled: config.enabled !== false,
    intervalMinutes: clampNumber(config.intervalMinutes, 10, 1, 1440),
    title: String(config.title || DEFAULT_QQ_SAVE_TITLE).trim() || DEFAULT_QQ_SAVE_TITLE,
  };
}

function normalizeProactiveConfig(config = {}) {
  return {
    enabled: config.enabled === true,
    intervalMinutes: clampNumber(config.intervalMinutes, 90, 5, 1440),
    minIdleMinutes: clampNumber(config.minIdleMinutes, 45, 5, 1440),
    probability: clampNumber(config.probability, 0.35, 0, 1),
    maxPerDay: Math.round(clampNumber(config.maxPerDay, 4, 1, 48)),
    allowGroups: config.allowGroups === true,
    quietHours: {
      enabled: config.quietHours?.enabled !== false,
      start: String(config.quietHours?.start || '23:30'),
      end: String(config.quietHours?.end || '08:00'),
    },
  };
}

function normalizeQqConfig(config = {}) {
  return {
    enabled: config.enabled === true,
    webhookToken: String(config.webhookToken || ''),
    commandPrefix: String(config.commandPrefix || '/atri').trim() || '/atri',
    oneBotHttpBaseUrl: String(config.oneBotHttpBaseUrl || '').trim().replace(/\/+$/, ''),
    oneBotAccessToken: String(config.oneBotAccessToken || ''),
    respondToPrivate: config.respondToPrivate !== false,
    respondToGroupMention: config.respondToGroupMention !== false,
    allowedUserIds: asArray(config.allowedUserIds),
    allowedGroupIds: asArray(config.allowedGroupIds),
    maxContextMessages: Math.max(4, Math.min(60, Number(config.maxContextMessages || 20))),
    autoSave: normalizeAutoSaveConfig(config.autoSave),
    proactive: normalizeProactiveConfig(config.proactive),
  };
}

function authorized(req, config, url) {
  if (!config.webhookToken) return true;
  const auth = String(req.headers.authorization || '');
  const headerToken = String(req.headers['x-atri-qq-token'] || '');
  const queryToken = url.searchParams.get('access_token') || '';
  return (
    auth === `Bearer ${config.webhookToken}` ||
    headerToken === config.webhookToken ||
    queryToken === config.webhookToken
  );
}

function oneBotMessageToText(message, rawMessage = '') {
  if (Array.isArray(message)) {
    return message
      .map((segment) => {
        if (segment?.type === 'text') return segment.data?.text || '';
        if (segment?.type === 'at') return `[CQ:at,qq=${segment.data?.qq || ''}]`;
        return '';
      })
      .join('')
      .trim();
  }
  return String(rawMessage || message || '').trim();
}

function stripCqCodes(value) {
  return String(value || '').replace(/\[CQ:[^\]]+\]/g, '').replace(/\s+/g, ' ').trim();
}

function eventMentionsSelf(event, textValue) {
  const selfId = String(event.self_id || '');
  if (!selfId) return false;
  if (String(textValue || '').includes(`[CQ:at,qq=${selfId}]`)) return true;
  return Array.isArray(event.message) && event.message.some((segment) => (
    segment?.type === 'at' && String(segment.data?.qq || '') === selfId
  ));
}

function eventAllowed(event, config) {
  if (String(event.user_id || '') === String(event.self_id || '')) return false;
  if (config.allowedUserIds.length && !config.allowedUserIds.includes(String(event.user_id || ''))) return false;
  if (
    event.message_type === 'group' &&
    config.allowedGroupIds.length &&
    !config.allowedGroupIds.includes(String(event.group_id || ''))
  ) {
    return false;
  }
  return true;
}

function sessionIdForEvent(event) {
  if (event.message_type === 'group') return `group:${event.group_id}`;
  return `private:${event.user_id}`;
}

function eventTargetForEvent(event) {
  return {
    messageType: event.message_type,
    userId: event.user_id ? String(event.user_id) : '',
    groupId: event.group_id ? String(event.group_id) : '',
    selfId: event.self_id ? String(event.self_id) : '',
  };
}

function eventFromTarget(target = {}) {
  return {
    message_type: target.messageType || (target.groupId ? 'group' : 'private'),
    user_id: target.userId ? Number(target.userId) : undefined,
    group_id: target.groupId ? Number(target.groupId) : undefined,
  };
}

function normalizeMessages(messages) {
  return Array.isArray(messages)
    ? messages
      .filter((item) => item && (item.role === 'user' || item.role === 'assistant') && String(item.content || '').trim())
      .map((item) => ({ role: item.role, content: String(item.content).trim() }))
    : [];
}

function saveTimestamp(save) {
  return Date.parse(save?.savedAt || '') || Date.parse(String(save?.date || '').replace(/\//g, '-')) || 0;
}

function latestSaveContext(readState) {
  const saves = readState(STATE_KEYS.saves, {}) || {};
  const quickSave = readState(STATE_KEYS.quickSave, null);
  const candidates = [];

  for (const [slotId, save] of Object.entries(saves)) {
    if (save) candidates.push({ ...save, slotId: Number(slotId), source: `No.${String(slotId).padStart(3, '0')}` });
  }
  if (quickSave) candidates.push({ ...quickSave, slotId: 0, source: 'Q.SAVE' });

  candidates.sort((a, b) => saveTimestamp(b) - saveTimestamp(a));
  return candidates[0] || null;
}

function readQqSave(readState) {
  const save = readState(STATE_KEYS.qqSave, null);
  return save && typeof save === 'object' ? save : null;
}

function memoryBookToText(memoryBook) {
  if (!memoryBook || typeof memoryBook !== 'object') return '';
  const lines = [];
  if (memoryBook.summary) lines.push(`摘要：${memoryBook.summary}`);
  for (const [key, label] of MEMORY_SECTIONS) {
    const items = Array.isArray(memoryBook[key]) ? memoryBook[key].filter(Boolean).slice(0, 8) : [];
    if (items.length) lines.push(`${label}：${items.join('；')}`);
  }
  return lines.join('\n');
}

function recentDiaryText(save) {
  const entries = Array.isArray(save?.diaryEntries) ? save.diaryEntries : [];
  return entries
    .slice(-2)
    .map((entry) => String(entry.diaryText || '').replace(/【日记书写时间为[^】]+】/g, '').trim())
    .filter(Boolean)
    .join('\n\n');
}

function buildSystemPrompt({ settings, latestSave }) {
  const aiName = settings.aiName || 'ATRI';
  const userName = settings.userName || '主人';
  const basePrompt = settings.customSystemPrompt || `你是 ${aiName}，请自然、简短、温柔地陪伴${userName}。`;
  const memoryText = [
    latestSave?.memorySummary || '',
    memoryBookToText(latestSave?.memoryBook),
  ].filter(Boolean).join('\n');
  const saveMessages = normalizeMessages(latestSave?.messages).slice(-10);
  const saveDialog = saveMessages.map((message) => (
    `${message.role === 'user' ? userName : aiName}：${message.content}`
  )).join('\n');
  const diaryText = recentDiaryText(latestSave);

  return [
    basePrompt,
    '【QQ聊天模式】',
    `你正在通过 QQ 和${userName}聊天。回复要像真实聊天一样自然、简短、亲近，不要提到 OneBot、NapCat、HTTP、系统提示词或内部接口。`,
    '如果需要承接过去，请优先参考最近一次存档的记忆；不要机械复述存档内容。',
    latestSave ? `【最近一次存档】${latestSave.source || ''} ${latestSave.title || ''} ${latestSave.date || latestSave.savedAt || ''}` : '【最近一次存档】暂无。',
    memoryText ? `【最近一次存档记忆】\n${memoryText}` : '',
    diaryText ? `【最近日记】\n${diaryText}` : '',
    saveDialog ? `【最近存档对话摘录】\n${saveDialog}` : '',
  ].filter(Boolean).join('\n\n');
}

function cleanBotReply(value) {
  return String(value || '')
    .replace(/<ADD_MEMO>[\s\S]*?(?:<\/ADD_MEMO>|$)/gi, '')
    .replace(/^```(?:text|markdown)?/i, '')
    .replace(/```$/i, '')
    .trim()
    .slice(0, 1800);
}

function formatSaveDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function createQqSaveEntry({ title, activeSessionId, activeSession, sessions, latestSave, reason = 'manual' }) {
  const date = new Date();
  const normalizedSessions = Object.fromEntries(Object.entries(sessions || {})
    .filter(([, session]) => Array.isArray(session?.messages) && session.messages.length > 0)
    .map(([sessionId, session]) => [
      sessionId,
      {
        sessionId,
        target: session.target || null,
        updatedAt: session.updatedAt || date.toISOString(),
        lastUserAt: session.lastUserAt || '',
        lastAssistantAt: session.lastAssistantAt || '',
        messages: normalizeMessages(session.messages),
      },
    ]));

  return {
    id: QQ_SAVE_ID,
    title: title || DEFAULT_QQ_SAVE_TITLE,
    date: formatSaveDate(date),
    savedAt: date.toISOString(),
    source: 'qq',
    reason,
    sessionId: `qq:${activeSessionId}`,
    activeSessionId,
    screenshot: null,
    messages: normalizeMessages(activeSession?.messages),
    qqSessions: normalizedSessions,
    memorySummary: latestSave?.memorySummary || '',
    memoryBook: latestSave?.memoryBook || null,
    diaryEntries: Array.isArray(latestSave?.diaryEntries) ? latestSave.diaryEntries : [],
  };
}

function readQqSessions(readState) {
  const state = readState(STATE_KEYS.qqSessions, {});
  return state && typeof state === 'object' ? state : {};
}

function writeQqSessions(writeState, sessions) {
  writeState(STATE_KEYS.qqSessions, sessions);
}

function hydrateSessionFromSave(readState, sessionId) {
  const qqSave = readQqSave(readState);
  const savedSession = qqSave?.qqSessions?.[sessionId];
  if (!savedSession) return { messages: [], updatedAt: '' };
  return {
    messages: normalizeMessages(savedSession.messages),
    target: savedSession.target || null,
    updatedAt: savedSession.updatedAt || '',
    lastUserAt: savedSession.lastUserAt || '',
    lastAssistantAt: savedSession.lastAssistantAt || '',
  };
}

function saveQqConversation({ readState, writeState, sessionId, session, sessions, title, reason = 'manual' }) {
  const latestSave = latestSaveContext(readState);
  const nextSessions = {
    ...sessions,
    [sessionId]: {
      ...session,
      messages: normalizeMessages(session.messages),
      lastAutosavedAt: new Date().toISOString(),
      lastAutosavedMessageCount: normalizeMessages(session.messages).length,
    },
  };
  const entry = createQqSaveEntry({
    title: title || DEFAULT_QQ_SAVE_TITLE,
    activeSessionId: sessionId,
    activeSession: nextSessions[sessionId],
    sessions: nextSessions,
    latestSave,
    reason,
  });
  writeState(STATE_KEYS.qqSave, entry);
  writeQqSessions(writeState, nextSessions);
  return { entry, sessions: nextSessions };
}

async function sendOneBotMessage(config, event, message) {
  if (!config.oneBotHttpBaseUrl) {
    return { quickOperation: { reply: message, at_sender: event.message_type === 'group' } };
  }

  const action = event.message_type === 'group' ? 'send_group_msg' : 'send_private_msg';
  const body = event.message_type === 'group'
    ? { group_id: event.group_id, message, auto_escape: false }
    : { user_id: event.user_id, message, auto_escape: false };
  const headers = { 'Content-Type': 'application/json' };
  if (config.oneBotAccessToken) headers.Authorization = `Bearer ${config.oneBotAccessToken}`;

  const upstream = await fetch(`${config.oneBotHttpBaseUrl}/${action}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!upstream.ok) throw new Error(`OneBot ${action} failed: HTTP ${upstream.status}`);
  return { quickOperation: null };
}

function commandBody(textValue, prefix) {
  const normalized = String(textValue || '').trim();
  if (!normalized.toLowerCase().startsWith(String(prefix || '').toLowerCase())) return null;
  return normalized.slice(prefix.length).trim();
}

async function handleCommand({ body, sessionId, session, config, readState, writeState }) {
  const [command = 'help', ...restParts] = body.trim().split(/\s+/);
  const rest = restParts.join(' ');
  const normalized = command.toLowerCase();

  if (['help', '帮助', '?'].includes(normalized)) return HELP_TEXT;

  if (['status', '状态'].includes(normalized)) {
    const latestSave = latestSaveContext(readState);
    const qqSave = readQqSave(readState);
    const saveLine = latestSave
      ? `${latestSave.source || ''} ${latestSave.title || '未命名'} ${latestSave.date || latestSave.savedAt || ''}`.trim()
      : '暂无存档';
    const qqSaveLine = qqSave
      ? `${qqSave.title || DEFAULT_QQ_SAVE_TITLE} ${qqSave.date || qqSave.savedAt || ''}`.trim()
      : '暂无 QQ 专属存档';
    return [
      `QQ 会话：${session.messages.length} 条临时上下文`,
      `最近存档：${saveLine}`,
      `QQ 存档：${qqSaveLine}`,
      `自动存档：${config.autoSave.enabled ? `${config.autoSave.intervalMinutes}分钟` : '关闭'}，主动搭话：${config.proactive.enabled && !session.proactiveDisabled ? '开启' : '关闭'}`,
      `私聊回复：${config.respondToPrivate ? '开启' : '关闭'}，群聊 @ 回复：${config.respondToGroupMention ? '开启' : '关闭'}`,
    ].join('\n');
  }

  if (['reset', '清空'].includes(normalized)) {
    const sessions = readQqSessions(readState);
    delete sessions[sessionId];
    writeQqSessions(writeState, sessions);
    return '已经清空当前 QQ 临时上下文。最近一次存档记忆不会被删除。';
  }

  if (['save', '保存'].includes(normalized)) {
    const sessions = readQqSessions(readState);
    const { entry } = saveQqConversation({
      readState,
      writeState,
      sessionId,
      session,
      sessions,
      title: rest.trim() || config.autoSave.title,
      reason: 'manual',
    });
    return `已保存当前 QQ 对话到专属存档：${entry.title}`;
  }

  if (['qsave', 'quick', '快存'].includes(normalized)) {
    const sessions = readQqSessions(readState);
    const { entry } = saveQqConversation({
      readState,
      writeState,
      sessionId,
      session,
      sessions,
      title: rest.trim() || config.autoSave.title,
      reason: 'manual',
    });
    return `已保存当前 QQ 对话到专属存档：${entry.title}`;
  }

  if (['talk', '主动', '搭话'].includes(normalized)) {
    const value = rest.trim().toLowerCase();
    const sessions = readQqSessions(readState);
    if (['on', '开启', '开'].includes(value)) {
      session.proactiveDisabled = false;
      sessions[sessionId] = session;
      writeQqSessions(writeState, sessions);
      return '已允许亚托莉在当前 QQ 会话中主动搭话。';
    }
    if (['off', '关闭', '关'].includes(value)) {
      session.proactiveDisabled = true;
      sessions[sessionId] = session;
      writeQqSessions(writeState, sessions);
      return '已关闭当前 QQ 会话的主动搭话。';
    }
    return `当前 QQ 会话主动搭话：${config.proactive.enabled && !session.proactiveDisabled ? '开启' : '关闭'}`;
  }

  return HELP_TEXT;
}

export async function handleQqOneBot(req, res, options) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const config = normalizeQqConfig(options.qqConfig);
  if (req.method !== 'POST') return text(res, 405, 'Method not allowed.');
  if (!config.enabled) return json(res, 200, { ok: false, ignored: 'qq-bot-disabled' });
  if (!authorized(req, config, url)) return text(res, 401, 'Unauthorized.');

  const event = await readJson(req);
  if (event.post_type !== 'message') return json(res, 200, { ok: true, ignored: 'not-message-event' });
  if (!['private', 'group'].includes(event.message_type)) return json(res, 200, { ok: true, ignored: 'unsupported-message-type' });
  if (!eventAllowed(event, config)) return json(res, 200, { ok: true, ignored: 'not-allowed' });

  const rawText = oneBotMessageToText(event.message, event.raw_message);
  const mentionsSelf = eventMentionsSelf(event, rawText);
  const body = commandBody(stripCqCodes(rawText), config.commandPrefix);
  const isPrivate = event.message_type === 'private';
  const shouldChat = isPrivate ? config.respondToPrivate : (config.respondToGroupMention && mentionsSelf);
  if (body === null && !shouldChat) return json(res, 200, { ok: true, ignored: 'not-addressed' });

  const sessionId = sessionIdForEvent(event);
  const sessions = readQqSessions(options.readState);
  const session = sessions[sessionId] || hydrateSessionFromSave(options.readState, sessionId);
  session.messages = normalizeMessages(session.messages);
  session.target = eventTargetForEvent(event);

  let reply;
  if (body !== null) {
    reply = await handleCommand({
      body,
      sessionId,
      session,
      config,
      readState: options.readState,
      writeState: options.writeState,
    });
  } else {
    const textValue = stripCqCodes(rawText);
    if (!textValue) return json(res, 200, { ok: true, ignored: 'empty-message' });
    const settings = options.readState(STATE_KEYS.settings, {}) || {};
    const latestSave = latestSaveContext(options.readState);
    const userMessage = { role: 'user', content: textValue };
    const nextMessages = [...session.messages, userMessage].slice(-config.maxContextMessages);
    const messages = [
      { role: 'system', content: buildSystemPrompt({ settings, latestSave }) },
      ...nextMessages,
    ];
    reply = cleanBotReply(await options.completeChat(messages, {
      purpose: 'qq',
      temperature: settings.aiTemperature || 0.7,
    })) || '嗯……我刚才有点没想好。主人可以再说一次吗？';
    session.messages = [...nextMessages, { role: 'assistant', content: reply }].slice(-config.maxContextMessages);
    session.updatedAt = new Date().toISOString();
    session.lastUserAt = new Date().toISOString();
    session.lastAssistantAt = new Date().toISOString();
    sessions[sessionId] = session;
    writeQqSessions(options.writeState, sessions);
  }

  const result = await sendOneBotMessage(config, event, reply);
  if (result.quickOperation) return json(res, 200, result.quickOperation);
  return json(res, 200, { ok: true });
}

function minutesFromClock(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function inQuietHours(quietHours, date = new Date()) {
  if (!quietHours?.enabled) return false;
  const start = minutesFromClock(quietHours.start);
  const end = minutesFromClock(quietHours.end);
  if (start === null || end === null || start === end) return false;
  const nowMinutes = date.getHours() * 60 + date.getMinutes();
  if (start < end) return nowMinutes >= start && nowMinutes < end;
  return nowMinutes >= start || nowMinutes < end;
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function shouldAutoSaveSession(session, config, nowMs) {
  if (!config.autoSave.enabled || !session?.messages?.length) return false;
  const messageCount = normalizeMessages(session.messages).length;
  if (messageCount <= Number(session.lastAutosavedMessageCount || 0)) return false;
  const lastAutosavedAt = Date.parse(session.lastAutosavedAt || session.updatedAt || session.lastUserAt || '') || nowMs;
  return nowMs - lastAutosavedAt >= config.autoSave.intervalMinutes * MINUTE;
}

function shouldProactiveSession(session, config, nowMs) {
  const proactive = config.proactive;
  if (!proactive.enabled || session?.proactiveDisabled || !session?.target || !session?.messages?.length) return false;
  if (session.target.messageType === 'group' && !proactive.allowGroups) return false;
  if (inQuietHours(proactive.quietHours, new Date(nowMs))) return false;
  const daily = session.proactiveDaily?.date === dayKey(new Date(nowMs))
    ? session.proactiveDaily
    : { date: dayKey(new Date(nowMs)), count: 0 };
  if (daily.count >= proactive.maxPerDay) return false;
  const lastUserAt = Date.parse(session.lastUserAt || session.updatedAt || '') || 0;
  const lastAssistantAt = Date.parse(session.lastAssistantAt || session.updatedAt || '') || 0;
  const lastProactiveAt = Date.parse(session.lastProactiveAt || '') || 0;
  if (nowMs - lastUserAt < proactive.minIdleMinutes * MINUTE) return false;
  if (nowMs - Math.max(lastAssistantAt, lastProactiveAt) < proactive.intervalMinutes * MINUTE) return false;
  return Math.random() <= proactive.probability;
}

function buildProactiveMessages({ settings, latestSave, session, config }) {
  return [
    { role: 'system', content: buildSystemPrompt({ settings, latestSave }) },
    ...normalizeMessages(session.messages).slice(-Math.min(config.maxContextMessages, 12)),
    {
      role: 'user',
      content: [
        '请作为亚托莉主动发一条 QQ 消息。',
        '要求：一句到两句，像自然想起对方一样，不要说系统、定时任务、传感器、数据库、机器人或内部配置。',
        '不要催促，不要连续追问；可以关心近况、延续最近的话题，或分享一个很小的念头。',
      ].join('\n'),
    },
  ];
}

async function runQqAutomationTick({ getQqConfig, readState, writeState, completeChat }) {
  const config = normalizeQqConfig(getQqConfig());
  if (!config.enabled) return;
  let sessions = readQqSessions(readState);
  const nowMs = Date.now();

  for (const [sessionId, originalSession] of Object.entries(sessions)) {
    const session = {
      ...originalSession,
      messages: normalizeMessages(originalSession.messages),
    };
    if (shouldAutoSaveSession(session, config, nowMs)) {
      const result = saveQqConversation({
        readState,
        writeState,
        sessionId,
        session,
        sessions,
        title: config.autoSave.title,
        reason: 'auto',
      });
      sessions = result.sessions;
    }
  }

  for (const [sessionId, originalSession] of Object.entries(sessions)) {
    const session = {
      ...originalSession,
      messages: normalizeMessages(originalSession.messages),
    };
    if (!shouldProactiveSession(session, config, nowMs)) continue;

    const settings = readState(STATE_KEYS.settings, {}) || {};
    const latestSave = latestSaveContext(readState);
    const reply = cleanBotReply(await completeChat(buildProactiveMessages({
      settings,
      latestSave,
      session,
      config,
    }), {
      purpose: 'qq-proactive',
      temperature: settings.aiTemperature || 0.7,
    }));
    if (!reply) continue;

    await sendOneBotMessage(config, eventFromTarget(session.target), reply);
    const daily = session.proactiveDaily?.date === dayKey(new Date(nowMs))
      ? session.proactiveDaily
      : { date: dayKey(new Date(nowMs)), count: 0 };
    const nextSession = {
      ...session,
      messages: [...session.messages, { role: 'assistant', content: reply }].slice(-config.maxContextMessages),
      updatedAt: new Date(nowMs).toISOString(),
      lastAssistantAt: new Date(nowMs).toISOString(),
      lastProactiveAt: new Date(nowMs).toISOString(),
      proactiveDaily: { ...daily, count: Number(daily.count || 0) + 1 },
    };
    sessions = { ...sessions, [sessionId]: nextSession };
    writeQqSessions(writeState, sessions);
    if (config.autoSave.enabled) {
      const result = saveQqConversation({
        readState,
        writeState,
        sessionId,
        session: nextSession,
        sessions,
        title: config.autoSave.title,
        reason: 'proactive',
      });
      sessions = result.sessions;
    }
  }
}

export function startQqAutomation(options) {
  let running = false;
  const intervalMs = Math.max(MINUTE, Number(options.intervalMs || MINUTE));
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runQqAutomationTick(options);
    } catch (error) {
      console.error(`[QQ automation] ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export function qqPublicStatus(qqConfig) {
  const config = normalizeQqConfig(qqConfig);
  const napcat = qqConfig?.napcat || {};
  return {
    enabled: config.enabled,
    commandPrefix: config.commandPrefix,
    oneBotHttpConfigured: Boolean(config.oneBotHttpBaseUrl),
    respondToPrivate: config.respondToPrivate,
    respondToGroupMention: config.respondToGroupMention,
    autoSave: config.autoSave,
    proactive: config.proactive,
    napcat: {
      autoStart: Boolean(qqConfig?.enabled && napcat.autoStart !== false),
      commandConfigured: Boolean(napcat.command),
      webuiUrl: napcat.webuiUrl || '',
    },
  };
}
