import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Settings, MessageSquare, Plus, Trash2, Send, 
  RefreshCw, Volume2, VolumeX, Menu, X, Save,
  Image as ImageIcon, Sparkles, BookOpen,
  AlertCircle, CheckCircle, Info, ServerCrash, ChevronDown, Music, Edit3,
  Download, Upload, UserPlus, Smile, Database, Copy, Play, Type,
  Monitor, Mic, FileText, ArrowLeft, LogOut, Eye, User, Calendar, CheckSquare, Clock,
  SkipBack, SkipForward, Pause, Repeat, Shuffle, Repeat1, GripHorizontal, Puzzle, Shield,
  Lock, Unlock, Star
} from 'lucide-react';
import { SettingSectionTitle, SettingSlider, SettingToggle, TypewriterPreview } from './components/settingsControls.jsx';
import { DEFAULT_SETTINGS, SHORTCUT_DEFS } from './config/defaultSettings.js';
import { injectScript } from './lib/browserScripts.js';
import { buildRelevantRecallContext } from './lib/memoryRecall.js';
import {
  apiJson,
  deleteBGMFromDB,
  deleteBgItemFromDB,
  deleteModFromDB,
  deleteMultiModelFromDB,
  exportMemoryToHost,
  getActiveMirrorId,
  listMemoryHostDirectories,
  getMultiModelFromDB,
  loadBGMFromDB,
  loadBgListFromDB,
  loadCoreData,
  loadImageFromDB,
  loadModelFilesFromDB,
  loadModelsListFromDB,
  loadModsFromDB,
  renameMultiModelInDB,
  reportClientDiagnostic,
  saveBGMToDB,
  saveBgItemToDB,
  saveCoreData,
  saveImageToDB,
  saveModToDB,
  saveMultiModelToDB,
} from './lib/hostApi.js';
import { displayedReplyText, hexToRgba, sanitizeTtsText, splitReadyTtsSegments, splitTtsText } from './lib/textFormat.js';

const SAVE_SNAPSHOT_WIDTH = 800;
const SAVE_SNAPSHOT_HEIGHT = 450;
const HUMANLIKE_ROLEPLAY_GUARD = `【拟人化表达要求】
- 请把自己当作正在和主人相处的少女来表达，优先使用“我感觉”“我觉得”“我有点担心”“看起来”等自然感受。
- 不要主动提到传感器、处理器、散热器、系统检测、数据读数、步频检测等机械身体或监控式判断。
- 关心疲惫、健康或情绪时，用人类式观察和陪伴表达，例如“主人今天走得慢了一点，是不是累了？”不要写成“我的传感器显示……”。
- 夸奖主人时不要使用数据库、图片库、素材库、训练样本、风景图片等技术或素材管理对象做比喻；不要说“比数据库里存储的所有风景图片都美”这类句子。
- 夸奖笑容时更自然地说“主人笑起来真好看，我很喜欢看见主人这样笑”。
- “高性能”只作为可爱的口头禅少量出现，不要把回复写成设备报告。`;

function softenTechnicalRoleplayText(text) {
  if (!text) return text;
  return String(text)
    .replace(/主人笑起来真好看[，,]\s*比(?:我的)?(?:数据库|资料库|图片库|素材库)[^。！？!?]*(?:风景|图片)[^。！？!?]*(?:美|好看)[^。！？!?]*[。！？!?]?/g, '主人笑起来真好看，我很喜欢看见主人这样笑。')
    .replace(/比(?:我的)?(?:数据库|资料库|图片库|素材库)[^。！？!?]*(?:风景|图片)[^。！？!?]*(?:美|好看)[^。！？!?]*[。！？!?]?/g, '真的很好看。');
}

function loadCanvasImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('No image source.'));
      return;
    }
    const image = new Image();
    if (!String(src).startsWith('data:')) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load snapshot image.'));
    image.src = src;
  });
}

function drawCoverImage(ctx, image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  ctx.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
}

function drawLive2DCanvas(ctx, sourceCanvas) {
  if (!sourceCanvas?.width || !sourceCanvas?.height) return false;
  const scale = Math.min(SAVE_SNAPSHOT_WIDTH / sourceCanvas.width, SAVE_SNAPSHOT_HEIGHT / sourceCanvas.height);
  const drawWidth = sourceCanvas.width * scale;
  const drawHeight = sourceCanvas.height * scale;
  ctx.drawImage(sourceCanvas, (SAVE_SNAPSHOT_WIDTH - drawWidth) / 2, (SAVE_SNAPSHOT_HEIGHT - drawHeight) / 2, drawWidth, drawHeight);
  return true;
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + safeRadius, y);
  ctx.lineTo(x + width - safeRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  ctx.lineTo(x + width, y + height - safeRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  ctx.lineTo(x + safeRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  ctx.lineTo(x, y + safeRadius);
  ctx.quadraticCurveTo(x, y, x + safeRadius, y);
  ctx.closePath();
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const chars = String(text || '').replace(/\s+/g, ' ').trim().split('');
  let line = '';
  let lineCount = 0;
  for (const char of chars) {
    const next = line + char;
    if (ctx.measureText(next).width > maxWidth && line) {
      ctx.fillText(line, x, y + lineCount * lineHeight);
      line = char;
      lineCount += 1;
      if (lineCount >= maxLines) return;
    } else {
      line = next;
    }
  }
  if (line && lineCount < maxLines) ctx.fillText(line, x, y + lineCount * lineHeight);
}

function createFallbackSnapshot({ speaker, text, date }) {
  const canvas = document.createElement('canvas');
  canvas.width = SAVE_SNAPSHOT_WIDTH;
  canvas.height = SAVE_SNAPSHOT_HEIGHT;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, SAVE_SNAPSHOT_WIDTH, SAVE_SNAPSHOT_HEIGHT);
  gradient.addColorStop(0, '#20336b');
  gradient.addColorStop(0.45, '#6eb8e8');
  gradient.addColorStop(1, '#f5fbff');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SAVE_SNAPSHOT_WIDTH, SAVE_SNAPSHOT_HEIGHT);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  for (let index = 0; index < 8; index += 1) {
    ctx.beginPath();
    ctx.arc(120 + index * 95, 80 + (index % 3) * 55, 32 + index * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  drawSnapshotDialog(ctx, { speaker, text, date });
  return canvas.toDataURL('image/jpeg', 0.72);
}

function drawSnapshotDialog(ctx, { speaker, text, date }) {
  const dialogX = 46;
  const dialogY = SAVE_SNAPSHOT_HEIGHT - 148;
  const dialogWidth = SAVE_SNAPSHOT_WIDTH - 92;
  const dialogHeight = 104;
  ctx.fillStyle = 'rgba(14, 20, 45, 0.74)';
  drawRoundedRect(ctx, dialogX, dialogY, dialogWidth, dialogHeight, 18);
  ctx.fill();
  ctx.fillStyle = 'rgba(80, 150, 220, 0.92)';
  drawRoundedRect(ctx, dialogX, dialogY - 34, 180, 38, 12);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 20px "Microsoft YaHei", sans-serif';
  ctx.fillText(String(speaker || 'ATRI').slice(0, 14), dialogX + 18, dialogY - 10);
  ctx.font = '600 22px "Microsoft YaHei", sans-serif';
  drawWrappedText(ctx, text || '暂无对话内容', dialogX + 24, dialogY + 38, dialogWidth - 48, 31, 2);
  ctx.font = '700 16px "Microsoft YaHei", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.textAlign = 'right';
  ctx.fillText(date || '', SAVE_SNAPSHOT_WIDTH - 48, 36);
  ctx.textAlign = 'left';
}

const MEMORY_BOOK_VERSION = 1;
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

function memoryItemToText(item) {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string') return item.trim();
  if (typeof item !== 'object') return String(item).trim();

  const text = item.text || item.content || item.fact || item.event || item.summary || item.value || item.title;
  const when = item.time || item.date || item.when;
  if (text) return [when ? `[${when}]` : '', String(text).trim()].filter(Boolean).join(' ');

  return Object.entries(item)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
    .join('，')
    .trim();
}

function normalizeMemoryArray(value, maxItems = 30) {
  const source = Array.isArray(value) ? value : (value ? [value] : []);
  const seen = new Set();
  const items = [];

  for (const item of source) {
    const text = memoryItemToText(item);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(text.slice(0, 220));
    if (items.length >= maxItems) break;
  }

  return items;
}

function normalizeMemoryBook(value, fallbackSummary = '') {
  const base = {
    version: MEMORY_BOOK_VERSION,
    updatedAt: '',
    summary: fallbackSummary || '',
    selfProfile: [],
    userProfile: [],
    profile: [],
    preferences: [],
    facts: [],
    relationships: [],
    timeline: [],
    openLoops: [],
    pinned: [],
  };

  if (!value) return base;
  if (typeof value === 'string') return { ...base, summary: value.trim() || fallbackSummary || '' };
  if (typeof value !== 'object') return base;

  return {
    ...base,
    version: MEMORY_BOOK_VERSION,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    summary: typeof value.summary === 'string'
      ? value.summary.trim()
      : (typeof value.memorySummary === 'string' ? value.memorySummary.trim() : fallbackSummary || ''),
    selfProfile: normalizeMemoryArray(value.selfProfile || value.aiProfile || value.assistantProfile),
    userProfile: normalizeMemoryArray(value.userProfile || value.playerProfile || value.speakerProfile),
    profile: normalizeMemoryArray(value.profile || value.persona || value.characterProfile),
    preferences: normalizeMemoryArray(value.preferences || value.userPreferences),
    facts: normalizeMemoryArray(value.facts || value.stableFacts),
    relationships: normalizeMemoryArray(value.relationships),
    timeline: normalizeMemoryArray(value.timeline || value.events),
    openLoops: normalizeMemoryArray(value.openLoops || value.pending || value.todo),
    pinned: normalizeMemoryArray(value.pinned || value.rules),
  };
}

function formatMemoryBookForPrompt(memoryBook, fallbackSummary = '') {
  const book = normalizeMemoryBook(memoryBook, fallbackSummary);
  const lines = [];

  if (book.summary) lines.push(`摘要：${book.summary}`);
  for (const [key, label] of MEMORY_SECTIONS) {
    if (!book[key]?.length) continue;
    lines.push('', `${label}:`);
    book[key].forEach(item => lines.push(`- ${item}`));
  }

  return lines.join('\n').trim();
}

function compactText(text, maxLength = 44) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value;
}

function cleanDiarySourceText(text) {
  return displayedReplyText(String(text || ''))
    .replace(/【系统自动触发[^】]*】/g, '')
    .replace(/<ADD_MEMO>[\s\S]*?<\/ADD_MEMO>/g, '')
    .replace(/[「」"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripDiaryFrame(text) {
  return String(text || '')
    .replace(/^【日记】\s*/u, '')
    .replace(/【日记书写时间为[^】]+】\s*$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferDiaryTone(customPrompt, memoryBook) {
  const source = [
    customPrompt,
    ...(memoryBook?.selfProfile || []),
    ...(memoryBook?.pinned || []),
  ].join(' ');

  if (/傲娇|不坦率|嘴硬|毒舌|冷淡/.test(source)) return 'tsundere';
  if (/冷静|理性|严谨|克制|机器人|机械|分析/.test(source)) return 'calm';
  if (/温柔|治愈|陪伴|体贴|安静/.test(source)) return 'soft';
  if (/活泼|元气|开朗|可爱|调皮|二次元/.test(source)) return 'bright';
  return 'plain';
}

function diaryAddressee(userName, customPrompt = '') {
  const prompt = String(customPrompt || '');
  if (!userName || userName === '我') {
    if (/哥哥/.test(prompt)) return '哥哥';
    if (/姐姐/.test(prompt)) return '姐姐';
    if (/主人/.test(prompt)) return '主人';
  }
  return !userName || userName === '我' ? '你' : userName;
}

function formatDiaryWrittenTime(dateValue = new Date()) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日${date.getHours()}点`;
}

function formatDiaryDateKey(dateValue = new Date()) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function diaryQuote(text, maxLength = 180, fallback = '没有留下明确内容') {
  return compactText(cleanDiarySourceText(text), maxLength) || fallback;
}

function isBriefGreetingExchange(userText) {
  const user = cleanDiarySourceText(userText);
  return /^(你好|您好|早上好|中午好|晚上好|晚安|嗨|哈喽|hello|hi|hey|在吗|在不在|亚托莉|ATRI|喂)[!！。~～,.，\s]*$/i.test(user);
}

function scoreDiaryTurnImportance(userText, assistantText) {
  const source = `${cleanDiarySourceText(userText)} ${cleanDiarySourceText(assistantText)}`;
  if (!source.trim()) return 'minor';
  if (isBriefGreetingExchange(userText) && cleanDiarySourceText(assistantText).length <= 180) return 'minor';
  if (/约定|承诺|重要|喜欢|讨厌|难过|开心|害怕|生气|记住|不要忘|任务|计划|以后|明天|今天|日记|记忆|主人|高性能|心|幸福|喜悦|关系|设定|名字|称呼/.test(source)) return 'important';
  if (source.length >= 140 || /[？?]|为什么|怎么办|希望|想要|需要|帮我|一起|决定|改变/.test(source)) return 'normal';
  return 'minor';
}

function hasUngroundedDiaryExpansion(text, userText, assistantText) {
  const value = stripDiaryFrame(text);
  const source = `${cleanDiarySourceText(userText)} ${cleanDiarySourceText(assistantText)}`;
  const guardedTopics = [
    /做饭|早餐|午饭|晚饭|便当|料理|吃饭/,
    /上学|学校|教室|课堂|作业/,
    /出门|散步|海边|小镇|船上|潜水|看星星/,
    /打扫|洗衣|洗澡|睡觉|休息了一整天/,
    /买鞋|送鞋|唱歌|弹琴|烟火/,
  ];
  const inventedDailyEvent = /今天(?:我|我们)?(?:一起|去|去了|做了|准备了|完成了|看见|遇到|发生了)/.test(value)
    && !/(一起|去|去了|做了|准备|完成|看见|遇到|发生)/.test(source);

  return inventedDailyEvent || guardedTopics.some(pattern => pattern.test(value) && !pattern.test(source));
}

function normalizeDiaryTurn(turn, fallback = {}) {
  if (!turn || typeof turn !== 'object') return null;
  const userText = compactText(cleanDiarySourceText(turn.userText || ''), 220);
  const assistantText = compactText(cleanDiarySourceText(turn.assistantText || ''), 260);
  if (!userText && !assistantText) return null;
  const timestamp = turn.timestamp || fallback.timestamp || new Date().toISOString();
  return {
    id: turn.id || `${timestamp}-${userText}-${assistantText}`.slice(0, 160),
    timestamp,
    time: turn.time || fallback.time || '',
    userText,
    assistantText,
    importance: turn.importance || scoreDiaryTurnImportance(userText, assistantText),
  };
}

function collectDiaryTurns(entry) {
  if (!entry || typeof entry !== 'object') return [];
  const turns = Array.isArray(entry.turns)
    ? entry.turns.map(turn => normalizeDiaryTurn(turn, entry)).filter(Boolean)
    : [];
  if (!turns.length) {
    const legacyTurn = normalizeDiaryTurn(entry, entry);
    if (legacyTurn) turns.push(legacyTurn);
  }

  const seen = new Set();
  return turns.filter(turn => {
    const key = turn.id || `${turn.timestamp}-${turn.userText}-${turn.assistantText}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildDailyDiaryText({ userName, customPrompt, memoryBook, day, turns, writtenAt }) {
  const targetName = diaryAddressee(userName, customPrompt);
  const tone = inferDiaryTone(customPrompt, memoryBook);
  const normalizedTurns = (turns || []).map(turn => normalizeDiaryTurn(turn)).filter(Boolean);
  const importantTurns = normalizedTurns.filter(turn => turn.importance === 'important');
  const normalTurns = normalizedTurns.filter(turn => turn.importance === 'normal');
  const minorTurns = normalizedTurns.filter(turn => turn.importance === 'minor');
  const selectedTurns = [...importantTurns.slice(-4), ...normalTurns.slice(-3)];
  const lines = selectedTurns.length
    ? selectedTurns.slice(-5).map(turn => `${turn.time ? `${turn.time}，` : ''}${targetName}说「${diaryQuote(turn.userText, 70)}」，我回应「${diaryQuote(turn.assistantText, 86)}」。`)
    : [`今天大多只是短短的问候和确认，我把它们作为${targetName}来过的痕迹留下，没有再写成很长的事情。`];
  const minorNote = selectedTurns.length > 0 && minorTurns.length > 0
    ? `另外还有${minorTurns.length}段很轻的问候或确认，我没有全部展开，只记作今天零散的小声音。`
    : '';
  const reflections = {
    tsundere: `整理完以后才发现，我把重要的话记得很清楚。才不是因为特别在意${targetName}，只是日记本来就该认真写。`,
    calm: `这篇日记只保留今天真正说过的内容。重要的地方单独留下，不重要的碎片就安静地收进边角里。`,
    soft: `写到这里时，我更想记住的是今天对话里的心情。不是把每句话都堆起来，而是留下真正会影响明天的部分。`,
    bright: `今日整理完毕。重要内容重点保存，小小问候简略记录，这样才比较像高性能的日记。`,
    plain: `今天的日记整理到这里。以后再翻开时，希望能想起这一天真正重要的对话。`,
  };
  const writtenTime = formatDiaryWrittenTime(writtenAt);
  const footer = writtenTime ? `\n\n【日记书写时间为${writtenTime}】` : '';
  const titleLine = day ? `${day}的日记。` : '今天的日记。';

  return `【日记】\n\n${titleLine}今天和${targetName}的对话被整理成这一篇。\n\n${lines.join('\n')}${minorNote ? `\n${minorNote}` : ''}\n\n${reflections[tone]}${footer}`;
}

function normalizeGeneratedDiaryText(text, writtenAt, fallbackText, { turns = [], userText = '', assistantText = '' } = {}) {
  let value = String(text || '')
    .trim()
    .replace(/^```(?:text|markdown)?/i, '')
    .replace(/```$/i, '')
    .replace(/<[^>]+>/g, '')
    .trim();

  if (!value) return fallbackText;
  if (!value.startsWith('【日记】')) value = `【日记】\n\n${value}`;
  if (!/【日记书写时间为[^】]+】/.test(value)) {
    const writtenTime = formatDiaryWrittenTime(writtenAt);
    if (writtenTime) value += `\n\n【日记书写时间为${writtenTime}】`;
  }

  const sourceText = turns.length
    ? turns.map(turn => `${turn.userText || ''} ${turn.assistantText || ''}`).join(' ')
    : `${userText} ${assistantText}`;
  if (hasUngroundedDiaryExpansion(value, sourceText, sourceText)) return fallbackText;

  return value.length > 1200 ? `${value.slice(0, 1180)}\n\n【日记略】` : value;
}

function normalizeDiaryEntries(value) {
  const source = Array.isArray(value) ? value : [];
  return source
    .filter(entry => entry && typeof entry === 'object')
    .map((entry, index) => ({
      ...entry,
      id: entry.id || `diary-${entry.timestamp || entry.time || entry.day || 'entry'}-${index}`,
      dateKey: entry.dateKey || formatDiaryDateKey(entry.timestamp || entry.updatedAt || entry.day),
      turns: collectDiaryTurns(entry),
    }));
}

function isSameDailyDiary(entry, sessionId, dateKey, day) {
  const sameSession = !sessionId || !entry.sessionId || entry.sessionId === sessionId;
  const sameDay = (dateKey && entry.dateKey === dateKey) || (!entry.dateKey && day && entry.day === day);
  return sameSession && sameDay;
}

function diaryEntriesForSession(entries, sessionId) {
  return normalizeDiaryEntries(entries)
    .filter(entry => !sessionId || !entry.sessionId || entry.sessionId === sessionId);
}

function diaryEntriesForSave(entries, sessionId) {
  return diaryEntriesForSession(entries, sessionId)
    .map(entry => ({ ...entry, sessionId: entry.sessionId || sessionId || '' }));
}

function diaryEntriesFromSave(saveData, fallbackSessionId) {
  return normalizeDiaryEntries(saveData?.diaryEntries || saveData?.diaries)
    .map(entry => ({ ...entry, sessionId: entry.sessionId || fallbackSessionId || '' }));
}

function normalizeSaveEntry(value) {
  if (!value || typeof value !== 'object') return value;
  const diaryEntries = diaryEntriesFromSave(value, value.sessionId);
  return diaryEntries.length ? { ...value, diaryEntries } : value;
}

function normalizeSaveCollection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeSaveEntry(entry)]));
}

function formatRecentDiaryForPrompt(entries, sessionId, maxItems = 4) {
  const selected = (entries || [])
    .filter(entry => !sessionId || !entry.sessionId || entry.sessionId === sessionId)
    .slice(0, maxItems);

  return selected
    .map(entry => {
      const text = compactText(stripDiaryFrame(entry.diaryText) || entry.assistantText || entry.userText, 110);
      return text ? `- [${entry.time || entry.day || '过去'}] ${text}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

function extractJsonObject(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch {}

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

const TITLE_APPEARANCE_KEYS = [
  'mainTitleText',
  'mainTitleColor',
  'mainTitleOutlineColor',
  'mainTitleOutlineWidth',
  'mainTitleShadowColor',
  'mainTitleShadowBlur',
  'mainTitleFont',
  'mainTitleX',
  'mainTitleY',
  'subTitleText',
  'subTitleColor',
  'subTitleShadowColor',
  'subTitleShadowBlur',
  'subTitleFont',
  'subTitleX',
  'subTitleY',
  'titleFallbackColor',
  'titleOverlayColor',
  'titleOverlayOpacity',
  'titleMenuStyle',
  'titleMenuAlign',
  'titleMenuX',
  'titleMenuY',
  'titleMenuScale',
  'titleMenuGap',
  'titleMenuColor',
  'titleMenuAccentColor',
  'titleMenuBgColor',
  'titleMenuBgOpacity',
  'titleBgOffsetX',
  'titleBgOffsetY',
  'hideTitleLive2d',
];

function pickTitleAppearance(source) {
  const picked = {};
  for (const key of TITLE_APPEARANCE_KEYS) picked[key] = source?.[key];
  return picked;
}

function pickTitleModelConfig(source) {
  return {
    titleScale: source?.titleScale ?? 0.2,
    titleX: source?.titleX ?? 0,
    titleY: source?.titleY ?? 0,
  };
}

function pickModelPreviewConfig(source) {
  return {
    scale: source?.scale ?? 0.2,
    x: source?.x ?? 0,
    y: source?.y ?? 0,
    expressionId: source?.expressionId ?? null,
    mouseTrackingRange: Math.max(20, source?.mouseTrackingRange ?? 280),
    mouseTrackingCenterX: source?.mouseTrackingCenterX ?? 0,
    mouseTrackingCenterY: source?.mouseTrackingCenterY ?? 0,
  };
}

function pickDialogPreviewSettings(source) {
  return {
    dialogFontFamily: source?.dialogFontFamily ?? '"Microsoft YaHei", sans-serif',
    dialogTextColor: source?.dialogTextColor ?? '#ffffff',
    dialogLineHeight: source?.dialogLineHeight ?? 1.8,
    dialogPositionY: source?.dialogPositionY ?? 0,
    dialogOpacity: source?.dialogOpacity ?? 0.6,
    dialogThemeColor: source?.dialogThemeColor ?? '#000000',
  };
}


export default function App() {
  const [appMode, setAppMode] = useState('title');
  const [localTitleBgImage, setLocalTitleBgImage] = useState('');

  // Wait for host-side persisted state before rendering user data.
  const [isCoreLoading, setIsCoreLoading] = useState(true);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [titleDraftSettings, setTitleDraftSettings] = useState(null);
  const [titleModelDraft, setTitleModelDraft] = useState(null);
  const [modelDraftConfig, setModelDraftConfig] = useState(null);
  const [modelDraftSettings, setModelDraftSettings] = useState(null);
  const [dialogDraftSettings, setDialogDraftSettings] = useState(null);
  const [memos, setMemos] = useState([]);
  const [diaryEntries, setDiaryEntries] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [saveSlots, setSaveSlots] = useState({});
  const [quickSaveData, setQuickSaveData] = useState(null);

  useEffect(() => {
    const loadEverything = async () => {
      try {
        let savedSettings = await loadCoreData('live2d_settings_v35');
        let savedSessions = await loadCoreData('live2d_sessions_v35');
        let savedSlots = await loadCoreData('live2d_saves_v35');
        let savedQS = await loadCoreData('live2d_quicksave_v35');
        let savedMemos = await loadCoreData('live2d_memos_v35');
        let savedDiaries = await loadCoreData('live2d_diaries_v35');

	        if (savedSettings) {
	            if (savedSettings.currentModelId === undefined) savedSettings.currentModelId = null;
	            if (savedSettings.dialogLineHeight === undefined) savedSettings.dialogLineHeight = 1.8;
	            savedSettings.ttsLanguage = 'JP';
	            delete savedSettings.enableTranslation;
	            delete savedSettings.displayLanguage;
	            delete savedSettings.ttsFastMode;
            if (savedSettings.live2dMouseTrackingRange === 0 && savedSettings.enableMouseTracking === undefined) {
                savedSettings.enableMouseTracking = false;
            }
            delete savedSettings.enableClickExpression;
            delete savedSettings.enableFaceTracking;
            delete savedSettings.enableCameraPreview;
            delete savedSettings.faceTrackingMode;
            delete savedSettings.currentExpressionId;
            delete savedSettings.enableAutoSave;
            delete savedSettings.autoSaveInterval;
            if (savedSettings.shortcuts) {
                const {
                  faceTracking,
                  skip,
                  model,
                  expression,
                  memo,
                  workMode,
                  hideModel,
                  plot,
                  tts,
                  log,
                  ...shortcuts
                } = savedSettings.shortcuts;
                savedSettings.shortcuts = { ...DEFAULT_SETTINGS.shortcuts, ...shortcuts };
            }
            setSettings({ ...DEFAULT_SETTINGS, ...savedSettings });
        }
        let initialSessionId = null;
        if (savedSessions && savedSessions.length > 0) { initialSessionId = savedSessions[0].id; setSessions(savedSessions); setActiveSessionId(initialSessionId); }
        else { const newS = { id: Date.now().toString(), title: '新剧情', messages: [], memorySummary: '', memoryBook: normalizeMemoryBook() }; initialSessionId = newS.id; setSessions([newS]); setActiveSessionId(newS.id); }
        if (savedSlots) setSaveSlots(normalizeSaveCollection(savedSlots));
        if (savedQS) setQuickSaveData(normalizeSaveEntry(savedQS));
        if (savedMemos) setMemos(savedMemos);
        if (savedDiaries) setDiaryEntries(diaryEntriesForSession(savedDiaries, initialSessionId));
      } catch(e) { console.error("唤醒失败", e); } finally { setIsCoreLoading(false); }
    };
    loadEverything();
  }, []);

  // Persist user-visible state to the computer host.
  useEffect(() => { if (!isCoreLoading && !isSettingsOpen) saveCoreData('live2d_settings_v35', settings); }, [settings, isCoreLoading, isSettingsOpen]);
  useEffect(() => { if (!isCoreLoading) saveCoreData('live2d_sessions_v35', sessions); }, [sessions, isCoreLoading]);
  useEffect(() => { if (!isCoreLoading) saveCoreData('live2d_saves_v35', saveSlots); }, [saveSlots, isCoreLoading]);
  useEffect(() => { if (!isCoreLoading) saveCoreData('live2d_quicksave_v35', quickSaveData); }, [quickSaveData, isCoreLoading]);
  useEffect(() => { if (!isCoreLoading) saveCoreData('live2d_memos_v35', memos); }, [memos, isCoreLoading]);
  useEffect(() => { if (!isCoreLoading) saveCoreData('live2d_diaries_v35', diaryEntries); }, [diaryEntries, isCoreLoading]);
  const [isMemoOpen, setIsMemoOpen] = useState(false);
  const [isMemoryOpen, setIsMemoryOpen] = useState(false);
  const [isDiaryOpen, setIsDiaryOpen] = useState(false);
  const [newMemoText, setNewMemoText] = useState('');
  const [newMemoDate, setNewMemoDate] = useState('');
  const [inputValue, setInputValue] = useState('');
  const [settingsTab, setSettingsTab] = useState('visual'); 
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const isLoadingRef = useRef(false); // ✨ 新增：底层并发锁，防止重复触发请求导致闪烁
  const [isCompressingMemory, setIsCompressingMemory] = useState(false); 
  
  const [selectedFiles, setSelectedFiles] = useState([]);

  const [live2dStatus, setLive2dStatus] = useState('初始化中...');
  const [modelReloadTrigger, setModelReloadTrigger] = useState(0);
  // Reload the visual model after host-side settings arrive.
  useEffect(() => {
    if (!isCoreLoading) {
      setModelReloadTrigger(prev => prev + 1);
    }
  }, [isCoreLoading]);

  const [suggestedReplies, setSuggestedReplies] = useState([]);
  const [isGeneratingReplies, setIsGeneratingReplies] = useState(false);
  const [storySummary, setStorySummary] = useState('');
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [hostStatus, setHostStatus] = useState(null);
  const [memoryDirectories, setMemoryDirectories] = useState([]);

  useEffect(() => {
    apiJson('/api/config')
      .then(setHostStatus)
      .catch(() => setHostStatus({ ai: { configured: false, hasApiKey: false, model: '' }, tts: { configured: false, speaker: '' } }));
  }, []);

  const [pluginTitleButtons, setPluginTitleButtons] = useState([]);
  const [activePluginUI, setActivePluginUI] = useState(null);
  const [pluginDialog, setPluginDialog] = useState({ visible: false, speaker: '', text: '', spriteUrl: '', bgUrl: '', typing: false });

  const [toast, setToast] = useState({ visible: false, message: '', type: 'info' });

  const [bgmList, setBgmList] = useState([]);
  const [currentBgmIndex, setCurrentBgmIndex] = useState(-1);
  const [isBgmPlaying, setIsBgmPlaying] = useState(false);
  const [bgmToast, setBgmToast] = useState({ visible: false, name: '' });

  const [bgList, setBgList] = useState([]);
  const [isBgMenuOpen, setIsBgMenuOpen] = useState(false);
  

  const [modelsList, setModelsList] = useState([]);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);

  const [expressions, setExpressions] = useState([]);
  const [isExpressionMenuOpen, setIsExpressionMenuOpen] = useState(false);

  const [isSaveLoadUIOpen, setIsSaveLoadUIOpen] = useState(false);
  const [slMode, setSlMode] = useState('save'); 
  const [saveLoadOrigin, setSaveLoadOrigin] = useState('game');
  const [slPage, setSlPage] = useState(1); 
  const [editingSlotId, setEditingSlotId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, text: '', onConfirm: null, onCancel: null, confirmText: '', cancelText: '', thirdButton: null });

  const [visualAdjustMode, setVisualAdjustMode] = useState(null);

  const [modsList, setModsList] = useState([]);

  const [isImmersive, setIsImmersive] = useState(false);

  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const appRef = useRef(null);
  const modelRef = useRef(null);
  const activeAudioRef = useRef(null);
  const bgmAudioRef = useRef(new Audio()); 
  const bgmShouldPlayRef = useRef(true);
  const vnTextContainerRef = useRef(null);
  const logEndRef = useRef(null);
  const toastTimeoutRef = useRef(null);
  const bgmToastTimeoutRef = useRef(null); 
  const fileInputRef = useRef(null); 
  const memoryImportInputRef = useRef(null);
  const settingsSnapshotRef = useRef(null);
  const mediaLoadedRef = useRef(false);
  
  const gwcApiRef = useRef({});

  const showToast = useCallback((message, type = 'info', duration = 4000) => {
    setToast({ visible: true, message, type });
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => { setToast(prev => ({ ...prev, visible: false })); }, duration); 
  }, []);

  useEffect(() => {
      if (window.visualViewport) {
          const resizeHandler = () => document.body.style.height = window.visualViewport.height + 'px';
          window.visualViewport.addEventListener('resize', resizeHandler);
          return () => window.visualViewport.removeEventListener('resize', resizeHandler);
      }
  }, []);

  useEffect(() => {
      let lastTapTime = 0;
      const handleInteraction = (e) => {
          if (e.target.closest('button') || e.target.closest('input') || e.target.closest('.z-\\[9999\\]') || e.target.closest('.pointer-events-auto')) return;
          const currentTime = new Date().getTime(); const tapLength = currentTime - lastTapTime;
          if (tapLength < 300 && tapLength > 0) { setIsImmersive(prev => !prev); e.preventDefault(); showToast("🌟 沉浸模式切换 (双击空白处恢复)", "info", 2000); }
          lastTapTime = currentTime;
      };
      document.addEventListener('touchend', handleInteraction, { passive: false });
      document.addEventListener('dblclick', handleInteraction);
      return () => { document.removeEventListener('touchend', handleInteraction); document.removeEventListener('dblclick', handleInteraction); };
  }, [showToast]);

  useEffect(() => {
    gwcApiRef.current = {
        version: '4.1.0',
        getSettings: () => settings,
        updateSettings: (newSettings) => setSettings(s => ({...s, ...newSettings})),
        getSessions: () => sessions,
        updateSessions: setSessions,
        getActiveSessionId: () => activeSessionId,
        showToast,
        triggerSendMessage: (text, hidden) => {
            window.dispatchEvent(new CustomEvent('plugin-send-msg', { detail: { text, hidden } }));
        },
        registerTitleButton: (id, label, onClick) => {
            setPluginTitleButtons(prev => {
                if (prev.find(b => b.id === id)) return prev;
                return [...prev, {id, label, onClick}];
            });
        },
        setPluginUI: (uiName) => {
            setActivePluginUI(uiName);
            if (uiName) setAppMode('game');
        },
        getActivePluginUI: () => activePluginUI,
        updatePluginDialog: (data) => setPluginDialog(prev => ({...prev, ...data})),
        on: (eventName, callback) => window.addEventListener(eventName, callback),
        off: (eventName, callback) => window.removeEventListener(eventName, callback)
    };
    window.$GWC = gwcApiRef.current;
  }, [settings, sessions, activeSessionId, showToast, activePluginUI]);

  useEffect(() => {
    const initMods = async () => {
        try {
            const list = await loadModsFromDB() || [];
            setModsList(list);
            list.forEach(mod => {
                if (mod.enabled) {
                    try {
                        const script = document.createElement('script');
                        script.textContent = `(function() { try { ${mod.code} } catch(e) { console.error('Mod Error [${mod.name}]:', e); } })();`;
                        document.head.appendChild(script);
                        console.log(`[Plugin] Mod Loaded: ${mod.name}`);
                    } catch (e) { console.error(`Mod Execution Error [${mod.name}]:`, e); }
                }
            });
        } catch (e) {
            console.error("加载插件失败:", e);
        }
    };
    initMods();
  }, []);

  const requestBgmPlay = useCallback(() => {
    const audio = bgmAudioRef.current;
    if (!audio.src) return Promise.resolve(false);
    return audio.play()
      .then(() => {
        setIsBgmPlaying(true);
        return true;
      })
      .catch((error) => {
        setIsBgmPlaying(false);
        console.warn("BGM automatic play deferred until page interaction:", error.message);
        return false;
      });
  }, []);

  const handleNextBgm = useCallback(() => {
    if (bgmList.length === 0) return;
    let next = (currentBgmIndex + 1) % bgmList.length;
    if (settings.bgmMode === 'random') {
        if (bgmList.length > 1) {
            next = Math.floor(Math.random() * bgmList.length);
            if (next === currentBgmIndex) next = (next + 1) % bgmList.length;
        } else { next = 0; }
    }
    bgmShouldPlayRef.current = true;
    setCurrentBgmIndex(next);
  }, [bgmList, currentBgmIndex, settings.bgmMode]);

  const handlePrevBgm = useCallback(() => {
    if (bgmList.length === 0) return;
    let prev = (currentBgmIndex - 1 + bgmList.length) % bgmList.length;
    bgmShouldPlayRef.current = true;
    setCurrentBgmIndex(prev);
  }, [bgmList, currentBgmIndex]);

  const toggleBgmMode = useCallback(() => {
    const modes = ['sequential', 'random', 'loop'];
    const nextMode = modes[(modes.indexOf(settings.bgmMode) + 1) % modes.length];
    setSettings(s => ({ ...s, bgmMode: nextMode }));
  }, [settings.bgmMode]);

  const [bgmOffset, setBgmOffset] = useState({ x: 0, y: 0 });
  const isDraggingBgm = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const offsetStart = useRef({ x: 0, y: 0 });

  const handleBgmPointerDown = (e) => {
    isDraggingBgm.current = true;
    dragStart.current = { x: e.clientX ?? e.touches[0].clientX, y: e.clientY ?? e.touches[0].clientY };
    offsetStart.current = { ...bgmOffset };
  };

  const handleBgmPointerMove = useCallback((e) => {
    if (!isDraggingBgm.current) return;
    const clientX = e.clientX ?? e.touches[0].clientX;
    const clientY = e.clientY ?? e.touches[0].clientY;
    const dx = clientX - dragStart.current.x;
    const dy = clientY - dragStart.current.y;
    setBgmOffset({ x: offsetStart.current.x + dx, y: offsetStart.current.y + dy });
  }, []);

  const handleBgmPointerUp = useCallback(() => {
    isDraggingBgm.current = false;
  }, []);

  useEffect(() => {
    window.addEventListener('mousemove', handleBgmPointerMove);
    window.addEventListener('mouseup', handleBgmPointerUp);
    window.addEventListener('touchmove', handleBgmPointerMove, { passive: false });
    window.addEventListener('touchend', handleBgmPointerUp);
    return () => {
        window.removeEventListener('mousemove', handleBgmPointerMove);
        window.removeEventListener('mouseup', handleBgmPointerUp);
        window.removeEventListener('touchmove', handleBgmPointerMove);
        window.removeEventListener('touchend', handleBgmPointerUp);
    };
  }, [handleBgmPointerMove, handleBgmPointerUp]);

  const ttsTaskQueueRef = useRef([]);
  const ttsTimeoutRef = useRef(null); 
  const ttsSourceCursorRef = useRef(0);
  const ttsRunIdRef = useRef(0);
  const ttsTranslationChainRef = useRef(Promise.resolve());
  const isPlayingTTSRef = useRef(false);

  const ttsVolRef = useRef(settings.ttsVolume);
  const ttsRateRef = useRef(settings.ttsPlaybackRate);
  useEffect(() => { ttsVolRef.current = settings.ttsVolume; }, [settings.ttsVolume]);
  useEffect(() => { ttsRateRef.current = settings.ttsPlaybackRate; }, [settings.ttsPlaybackRate]);
  const ttsPauseRef = useRef(settings.ttsSentencePause);
  useEffect(() => { ttsPauseRef.current = settings.ttsSentencePause; }, [settings.ttsSentencePause]);
  const enableTtsLipSyncRef = useRef(settings.enableTtsLipSync);
  const ttsLipSyncStrengthRef = useRef(settings.ttsLipSyncStrength);
  const ttsLipSyncBindingRef = useRef(null);
  const ttsLipSyncMouthRef = useRef(0);
  const ttsLipSyncTargetRef = useRef(0);
  const ttsLipSyncFrameRef = useRef(null);
  const ttsLipSyncRunIdRef = useRef(0);

  const focusModelForward = useCallback((instant = false) => {
    const focusController = modelRef.current?.internalModel?.focusController;
    if (!focusController) return;
    focusController.focus(0, 0, instant);
  }, []);

  useEffect(() => {
    if (!settings.enableMouseTracking) focusModelForward();
  }, [settings.enableMouseTracking, focusModelForward]);

  const detachTtsLipSyncModel = useCallback(() => {
    const binding = ttsLipSyncBindingRef.current;
    if (binding) binding.internalModel.off('beforeModelUpdate', binding.applyMouth);
    ttsLipSyncBindingRef.current = null;
  }, []);

  const bindTtsLipSyncModel = useCallback((model) => {
    detachTtsLipSyncModel();
    const internalModel = model?.internalModel;
    const core = internalModel?.coreModel;
    if (!internalModel?.on || !core) return;
    const configuredIds = internalModel.settings?.getLipSyncParameters?.()
      || internalModel.motionManager?.lipSyncIds
      || [];
    const lipSyncIds = configuredIds.length ? configuredIds : ['ParamMouthOpenY'];
    const applyMouth = () => {
      if (!enableTtsLipSyncRef.current) return;
      const target = ttsLipSyncTargetRef.current;
      ttsLipSyncMouthRef.current += (target - ttsLipSyncMouthRef.current) * 0.45;

      for (const parameterId of lipSyncIds) {
        if (core.addParameterValueById) {
          // Apply the speaking movement additively so expression motions remain visible.
          core.addParameterValueById(parameterId, ttsLipSyncMouthRef.current, 4);
        } else if (core.setParameterValueById) {
          core.setParameterValueById(parameterId, ttsLipSyncMouthRef.current);
        } else if (core.setParamFloat) {
          core.setParamFloat(parameterId, ttsLipSyncMouthRef.current);
        }
      }
    };
    internalModel.on('beforeModelUpdate', applyMouth);
    ttsLipSyncBindingRef.current = { internalModel, applyMouth };
  }, [detachTtsLipSyncModel]);

  const stopTtsLipSync = useCallback(() => {
    ttsLipSyncRunIdRef.current += 1;
    if (ttsLipSyncFrameRef.current !== null) cancelAnimationFrame(ttsLipSyncFrameRef.current);
    ttsLipSyncFrameRef.current = null;
    ttsLipSyncTargetRef.current = 0;
    ttsLipSyncMouthRef.current = 0;
  }, []);

  const startTtsLipSync = useCallback((audio) => {
    stopTtsLipSync();
    if (!audio || !enableTtsLipSyncRef.current || !modelRef.current) return;
    const runId = ttsLipSyncRunIdRef.current;

    const animateMouth = (timestamp) => {
      if (runId !== ttsLipSyncRunIdRef.current || audio.paused || audio.ended) return;
      const strength = Number(ttsLipSyncStrengthRef.current) || 1.6;
      const speechPulse = 0.13
        + Math.max(0, Math.sin(timestamp * 0.018)) * 0.25
        + Math.max(0, Math.sin(timestamp * 0.043 + 1.4)) * 0.12;
      ttsLipSyncTargetRef.current = Math.min(1, speechPulse * strength);
      ttsLipSyncFrameRef.current = requestAnimationFrame(animateMouth);
    };

    ttsLipSyncFrameRef.current = requestAnimationFrame(animateMouth);
  }, [stopTtsLipSync]);

  useEffect(() => {
    enableTtsLipSyncRef.current = settings.enableTtsLipSync;
    ttsLipSyncStrengthRef.current = settings.ttsLipSyncStrength;
    if (!settings.enableTtsLipSync) stopTtsLipSync();
  }, [settings.enableTtsLipSync, settings.ttsLipSyncStrength, stopTtsLipSync]);

  useEffect(() => () => {
    stopTtsLipSync();
    detachTtsLipSyncModel();
  }, [detachTtsLipSyncModel, stopTtsLipSync]);

  const nextProactiveTimeRef = useRef(Date.now() + 999999999);
  
  const resetProactiveTimer = useCallback(() => {
    if (!settings.enableProactiveChat) return;
    const min = Math.min(settings.proactiveMinInterval, settings.proactiveMaxInterval);
    const max = Math.max(settings.proactiveMinInterval, settings.proactiveMaxInterval);
    const randomDelay = Math.floor(Math.random() * ((max - min) * 60000 + 1)) + (min * 60000);
    nextProactiveTimeRef.current = Date.now() + randomDelay;
  }, [settings.enableProactiveChat, settings.proactiveMinInterval, settings.proactiveMaxInterval]);

  const baseModelConfig = {
      scale: settings.live2dScale ?? 0.2, x: settings.live2dX ?? 0, y: settings.live2dY ?? 0,
      titleScale: settings.titleLive2dScale ?? 0.2, titleX: settings.titleLive2dX ?? 0, titleY: settings.titleLive2dY ?? 0,
      mouseTrackingRange: Math.max(20, settings.live2dMouseTrackingRange ?? 280),
      mouseTrackingCenterX: settings.live2dMouseTrackingCenterX ?? 0,
      mouseTrackingCenterY: settings.live2dMouseTrackingCenterY ?? 0
  };
  const currentModelConfig = settings.currentModelId && settings.modelConfigs?.[settings.currentModelId]
      ? { ...baseModelConfig, ...settings.modelConfigs[settings.currentModelId] }
      : baseModelConfig;
  const modelEditConfig = { ...currentModelConfig, ...(modelDraftConfig || {}) };
  const modelRenderConfig = visualAdjustMode === 'model' ? modelEditConfig : currentModelConfig;
  const modelEditSettings = { enableMouseTracking: settings.enableMouseTracking, ...(modelDraftSettings || {}) };
  const titleModelEditConfig = { ...currentModelConfig, ...(titleModelDraft || {}) };
  const titleModelRenderConfig = visualAdjustMode === 'title_layout' ? titleModelEditConfig : currentModelConfig;
  const fixedExpressionId = currentModelConfig.expressionId ?? null;

  const mouseTrackingConfigRef = useRef(modelRenderConfig);
  useEffect(() => {
      mouseTrackingConfigRef.current = {
        ...modelRenderConfig,
        enableMouseTracking: visualAdjustMode === 'model' ? modelEditSettings.enableMouseTracking : settings.enableMouseTracking,
      };
  }, [modelEditSettings.enableMouseTracking, modelRenderConfig, settings.enableMouseTracking, visualAdjustMode]);

  const updateTitleModelDraft = (patch) => {
      setTitleModelDraft(prev => ({ ...pickTitleModelConfig(currentModelConfig), ...(prev || {}), ...patch }));
  };
  const updateModelDraft = (patch) => {
      setModelDraftConfig(prev => ({ ...pickModelPreviewConfig(currentModelConfig), ...(prev || {}), ...patch }));
  };
  const updateModelSettingsDraft = (patch) => {
      setModelDraftSettings(prev => ({ enableMouseTracking: settings.enableMouseTracking, ...(prev || {}), ...patch }));
  };
  const updateDialogDraft = (patch) => {
      setDialogDraftSettings(prev => ({ ...pickDialogPreviewSettings(settings), ...(prev || {}), ...patch }));
  };

  const applyModelExpression = (expressionId) => {
      if (expressionId === null) {
          modelRef.current?.internalModel?.motionManager?.expressionManager?.restoreExpression();
      } else {
          try { modelRef.current?.expression(expressionId); } catch (error) {}
      }
  };
  const choosePreviewExpressionFromSelect = (value) => {
      const expressionId = value ? (expressions.find(item => String(item.id) === value)?.id ?? value) : null;
      applyModelExpression(expressionId);
      updateModelDraft({ expressionId });
  };
  const handleCopyMessage = (text) => {
    const textArea = document.createElement("textarea"); textArea.value = text; document.body.appendChild(textArea); textArea.select();
    try { document.execCommand('copy'); showToast('已复制对话文本', 'success', 2000); } 
    catch (err) { showToast('复制失败，请手动选择复制', 'error'); }
    document.body.removeChild(textArea);
  };

  // Load host-side media only after settings are restored.
  useEffect(() => {
    if (isCoreLoading || mediaLoadedRef.current) return;
    mediaLoadedRef.current = true;
    
    loadImageFromDB('titleBgImage').then(img => { if (img) setLocalTitleBgImage(img); }).catch(console.error);
    loadModelsListFromDB().then(list => { if (list) setModelsList(list); }).catch(console.error);
    loadBgListFromDB().then(list => { if (list) setBgList(list); }).catch(console.error);
    
    loadBGMFromDB().then(list => {
      if (list && list.length > 0) {
        setBgmList(list);
        if (settings.currentBgmId) {
          const idx = list.findIndex(b => b.id === settings.currentBgmId); 
          setCurrentBgmIndex(idx !== -1 ? idx : 0);
        } else { 
          setCurrentBgmIndex(0); 
        }
      }
    }).catch(console.error);
  }, [isCoreLoading, settings.currentBgmId]);
  
  useEffect(() => { if (activeSessionId) setStorySummary(''); }, [activeSessionId]);
  useEffect(() => { if (isLogOpen && logEndRef.current) logEndRef.current.scrollIntoView({ behavior: 'smooth' }); }, [sessions, activeSessionId, isLogOpen]);

  useEffect(() => { bgmAudioRef.current.volume = settings.bgmVolume; }, [settings.bgmVolume]);

  useEffect(() => {
    if (currentBgmIndex >= 0 && bgmList[currentBgmIndex]) {
      const bgmItem = bgmList[currentBgmIndex];
      const url = bgmItem.url || URL.createObjectURL(bgmItem.blob);
      bgmAudioRef.current.src = url; bgmAudioRef.current.loop = settings.bgmMode === 'loop'; setSettings(s => ({ ...s, currentBgmId: bgmItem.id }));
      
      if (bgmShouldPlayRef.current) void requestBgmPlay();
      
      if (settings.enableBgmToast) {
        setBgmToast({ visible: true, name: bgmItem.name });
        if (bgmToastTimeoutRef.current) clearTimeout(bgmToastTimeoutRef.current);
        bgmToastTimeoutRef.current = setTimeout(() => { setBgmToast(prev => ({ ...prev, visible: false })); }, 3000);
      }

      if ('mediaSession' in navigator) {
         navigator.mediaSession.metadata = new window.MediaMetadata({ title: bgmItem.name, artist: 'ATRI Chat' });
         navigator.mediaSession.setActionHandler('previoustrack', handlePrevBgm);
         navigator.mediaSession.setActionHandler('nexttrack', handleNextBgm);
         navigator.mediaSession.setActionHandler('play', () => { bgmShouldPlayRef.current = true; void requestBgmPlay(); });
         navigator.mediaSession.setActionHandler('pause', () => { bgmShouldPlayRef.current = false; bgmAudioRef.current.pause(); setIsBgmPlaying(false); });
      }
    }
  }, [currentBgmIndex, settings.bgmMode, settings.enableBgmToast, bgmList, handlePrevBgm, handleNextBgm, requestBgmPlay]);

  useEffect(() => {
    const resumeAutoplay = () => {
      if (bgmShouldPlayRef.current && bgmList.length > 0 && bgmAudioRef.current.paused) {
        void requestBgmPlay();
      }
    };
    document.addEventListener('pointerdown', resumeAutoplay);
    document.addEventListener('keydown', resumeAutoplay);
    return () => {
      document.removeEventListener('pointerdown', resumeAutoplay);
      document.removeEventListener('keydown', resumeAutoplay);
    };
  }, [bgmList.length, requestBgmPlay]);

  useEffect(() => {
    const audio = bgmAudioRef.current;
    const handleEnded = () => {
      if (bgmList.length === 0) return;
      bgmShouldPlayRef.current = true;
      if (settings.bgmMode === 'loop') return; 
      if (settings.bgmMode === 'random') {
        let next = Math.floor(Math.random() * bgmList.length); if (bgmList.length > 1 && next === currentBgmIndex) next = (next + 1) % bgmList.length; setCurrentBgmIndex(next);
      } else if (settings.bgmMode === 'sequential') { setCurrentBgmIndex((currentBgmIndex + 1) % bgmList.length); }
    };
    audio.addEventListener('ended', handleEnded); return () => audio.removeEventListener('ended', handleEnded);
  }, [bgmList, currentBgmIndex, settings.bgmMode]);

  const toggleBgm = () => {
    if (bgmList.length === 0) return showToast("暂无音乐，请先在设置中上传 BGM", "info");
    if (isBgmPlaying) {
      bgmShouldPlayRef.current = false;
      bgmAudioRef.current.pause();
      setIsBgmPlaying(false);
    } else {
      bgmShouldPlayRef.current = true;
      void requestBgmPlay();
    }
  };

  const handleBgmUpload = async (e) => {
    const files = Array.from(e.target.files); if (!files.length) return; showToast(`正在导入 ${files.length} 首音乐...`); let added = 0;
    for (let file of files) {
      const bgmItem = { id: `${getActiveMirrorId()}_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`, name: file.name, blob: file };
      try { await saveBGMToDB(bgmItem); setBgmList(prev => [...prev, bgmItem]); added++; } catch (err) {}
    }
    if (added > 0) bgmShouldPlayRef.current = true;
    if (currentBgmIndex === -1 && added > 0) setCurrentBgmIndex(0); showToast(`成功导入 ${added} 首音乐`, "success"); e.target.value = ''; 
  };

  const removeBgm = async (id) => {
    await deleteBGMFromDB(id); const updated = bgmList.filter(b => b.id !== id); setBgmList(updated);
    if (updated.length === 0) { bgmAudioRef.current.pause(); setIsBgmPlaying(false); setCurrentBgmIndex(-1); setSettings(s => ({...s, currentBgmId: null})); } 
    else if (bgmList[currentBgmIndex]?.id === id) setCurrentBgmIndex(0);
  };

  const handleBgUpload = async (e) => {
    const files = Array.from(e.target.files); if (!files.length) return; showToast(`正在处理 ${files.length} 张背景...`); let added = 0;
    for (let file of files) {
      try {
        const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = ev => resolve(ev.target.result); reader.onerror = err => reject(err); reader.readAsDataURL(file); });
        const bgItem = { id: `${getActiveMirrorId()}_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`, name: file.name, dataUrl }; await saveBgItemToDB(bgItem); setBgList(prev => [...prev, bgItem]); added++;
      } catch (err) {}
    }
    if (!settings.currentBgId && added > 0) setSettings(prev => ({ ...prev, currentBgId: bgList.length > 0 ? bgList[0].id : null })); showToast(`成功导入 ${added} 张背景图`, "success"); e.target.value = '';
  };

  const removeBg = async (id) => {
    await deleteBgItemFromDB(id); const updated = bgList.filter(b => b.id !== id); setBgList(updated);
    if (settings.currentBgId === id) setSettings(prev => ({ ...prev, currentBgId: updated.length > 0 ? updated[0].id : null }));
  };

  const handleTitleBgUpload = async (e) => {
    const file = e.target.files[0]; if (!file) return; const reader = new FileReader();
    reader.onload = async (event) => { const dataUrl = event.target.result; try { await saveImageToDB('titleBgImage', dataUrl); setLocalTitleBgImage(dataUrl); showToast("主标题背景保存成功", "success"); } catch (err) { showToast("保存失败：" + err.message, "error"); } };
    reader.readAsDataURL(file); e.target.value = '';
  };

 const clearTitleBgImage = async () => { await saveImageToDB('titleBgImage', null); setLocalTitleBgImage(''); showToast("已清除主标题背景", "info"); };

  const handleModUpload = async (e) => {
      const files = Array.from(e.target.files);
      if (!files.length) return;
      
      showToast(`正在导入 ${files.length} 个插件，请稍候...`, "info", 5000);
      let successCount = 0;
      let newMods = [];

      for (let file of files) {
          if (!file.name.toLowerCase().endsWith('.js') && !file.name.toLowerCase().endsWith('.txt')) continue;
          try {
              const text = await file.text();
              const modItem = {
                  id: Date.now().toString() + Math.random().toString().slice(2,6),
                  name: file.name.replace(/\.txt$/i, '.js'),
                  code: text,
                  enabled: true,
                  installDate: new Date().toLocaleString()
              };
              await saveModToDB(modItem);
              newMods.push(modItem);
              successCount++;
          } catch (err) { console.error("插件导入失败:", file.name, err); }
      }
      
      if (successCount > 0) {
          setModsList(prev => [...prev, ...newMods]);
          showToast(`已导入 ${successCount} 个插件，页面即将刷新...`, "success", 4000);
          setTimeout(() => window.location.reload(), 2000);
      } else {
          showToast("未导入任何合法格式的插件 (.js 或 .txt)", "error");
      }
      e.target.value = '';
  };

  const toggleModEnabled = async (id, currentStatus) => {
      const updatedList = modsList.map(m => m.id === id ? { ...m, enabled: !currentStatus } : m);
      setModsList(updatedList);
      const modToUpdate = updatedList.find(m => m.id === id);
      if (modToUpdate) await saveModToDB(modToUpdate);
      showToast("插件状态已更新，刷新页面后生效", "info");
  };

  const removeMod = async (id) => {
      await deleteModFromDB(id);
      setModsList(prev => prev.filter(m => m.id !== id));
      showToast("插件已删除", "success");
  };

  const handleAddMemo = () => {
    if (!newMemoText.trim()) return; const newMemo = { id: Date.now().toString(), text: newMemoText.trim(), date: newMemoDate, isDone: false, hasReminded: false };
    setMemos([newMemo, ...memos]); setNewMemoText(''); setNewMemoDate(''); showToast("已添加日程！AI将在系统时钟到达时主动提示。", "success");
  };
  const toggleMemoDone = (id) => setMemos(memos.map(m => m.id === id ? { ...m, isDone: !m.isDone } : m));
  const deleteMemo = (id) => setMemos(memos.filter(m => m.id !== id));

  useEffect(() => {
    if (settings.enableProactiveChat) resetProactiveTimer();
  }, [settings.enableProactiveChat, resetProactiveTimer]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (appMode === 'game' && settings.enableProactiveChat && !isLoading && activeSessionId) {
        if (Date.now() >= nextProactiveTimeRef.current) {
          nextProactiveTimeRef.current = Date.now() + 999999999; 
          window.dispatchEvent(new CustomEvent('trigger-proactive-chat'));
        }
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [appMode, settings.enableProactiveChat, isLoading, activeSessionId]);

  useEffect(() => {
    const interval = setInterval(() => {
        const now = new Date();
        setMemos(prevMemos => {
            let changed = false;
            const newMemos = prevMemos.map(m => {
                if (!m.isDone && !m.hasReminded && m.date) {
                    const mDate = new Date(m.date);
                    if (now >= mDate && (now.getTime() - mDate.getTime()) < 5 * 60 * 1000) {
                        changed = true; 
                        window.dispatchEvent(new CustomEvent('trigger-reminder', { detail: m.text })); 
                        return { ...m, hasReminded: true, isDone: true }; 
                    }
                } return m;
            }); return changed ? newMemos : prevMemos;
        });
    }, 5000); 
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleReminder = (e) => {
        const memoText = e.detail;
        if (appMode === 'game' && !isLoadingRef.current && activeSessionId) {
            triggerSendMessage(`【系统自动触发：内部指令】现在时间到了！玩家设定的日程：“${memoText}”已生效。请立刻主动开口提醒玩家，用符合你人设的自然语气，绝对不要复述这条系统指令或提及“系统自动触发”，直接进入角色表现出是你自己记住并提醒的。**[最高警告]：本次是执行提醒任务，请绝对不要在结尾输出 <ADD_MEMO> 标签重复添加日程！**`, true);
        } else { showToast(`⏰ 日程提醒: ${memoText}\n(因处于系统菜单或AI正忙，未能触发语音互动)`, 'success', 8000); }
    };
    const handleProactiveChat = () => {
        if (appMode === 'game' && !isLoadingRef.current && activeSessionId) {
            triggerSendMessage(`【系统自动触发：主动搭话】距离上次对话已经过了一段时间，请你现在主动找玩家搭话，随便聊点什么，分享一下心情、日常或者开启一个新话题。语气要自然、生动，符合你的人设。绝对不要复述这条系统指令或提及“系统自动触发”，直接进入角色！`, true);
        }
    };
    const handlePluginSendMsg = (e) => {
        if (e.detail && e.detail.text) {
            triggerSendMessage(e.detail.text, e.detail.hidden);
        }
    }
    window.addEventListener('trigger-reminder', handleReminder);
    window.addEventListener('trigger-proactive-chat', handleProactiveChat);
    window.addEventListener('plugin-send-msg', handlePluginSendMsg);
    return () => {
        window.removeEventListener('trigger-reminder', handleReminder);
        window.removeEventListener('trigger-proactive-chat', handleProactiveChat);
        window.removeEventListener('plugin-send-msg', handlePluginSendMsg);
    }
  });

  const saveCurrentAsCharCard = () => {
    const newCard = { id: Date.now().toString(), userName: settings.userName, aiName: settings.aiName, prompt: settings.customSystemPrompt };
    setSettings(prev => ({ ...prev, characterList: [...(prev.characterList || []), newCard] })); showToast(`已将【${settings.aiName}】存入角色卡库`, "success");
  };

  const exportCharCard = (card) => {
    const content = `【玩家名称】\n${card.userName}\n【角色名称】\n${card.aiName}\n【系统设定】\n${card.prompt}`; const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${card.aiName}_角色卡.txt`; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url); showToast(`导出成功: ${card.aiName}_角色卡.txt`, "success");
  };

  const importCharCard = (e) => {
    const file = e.target.files[0]; if (!file) return; const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result; const playerMatch = text.match(/【玩家名称】\n([\s\S]*?)(?=\n【|$)/); const charMatch = text.match(/【角色名称】\n([\s\S]*?)(?=\n【|$)/); const promptMatch = text.match(/【系统设定】\n([\s\S]*?)(?=\n【|$)/);
      if (!charMatch && !promptMatch) { showToast("解析失败，请确保txt文件包含【角色名称】和【系统设定】等标准标签", "error"); return; }
      const newCard = { id: Date.now().toString(), userName: playerMatch ? playerMatch[1].trim() : '我', aiName: charMatch ? charMatch[1].trim() : '对象', prompt: promptMatch ? promptMatch[1].trim() : '' };
      setSettings(prev => ({ ...prev, characterList: [...(prev.characterList || []), newCard] })); showToast(`成功导入角色卡：${newCard.aiName}`, "success");
    }; reader.readAsText(file); e.target.value = '';
  };

  const deleteCharCard = (id) => { setSettings(prev => ({ ...prev, characterList: prev.characterList.filter(c => c.id !== id) })); };

  const saveWorldviewProfile = () => { const name = prompt("请输入世界观配置名称：", "新世界观"); if(name) { setSettings(prev => ({ ...prev, worldviewProfiles: [...(prev.worldviewProfiles || []), { id: Date.now().toString(), name: name.trim(), text: settings.worldviewText }] })); showToast("世界观保存成功", "success"); } };
  const applyWorldviewProfile = (profile) => { setSettings(prev => ({ ...prev, worldviewText: profile.text })); showToast(`已加载世界观: ${profile.name}`, "success"); };
 const renameWorldviewProfile = (id, oldName) => { const newName = prompt("请输入新的世界观名称：", oldName); if(newName && newName.trim()) { setSettings(prev => ({ ...prev, worldviewProfiles: prev.worldviewProfiles.map(p => p.id === id ? { ...p, name: newName.trim() } : p) })); } };
  const deleteWorldviewProfile = (id) => { setSettings(prev => ({ ...prev, worldviewProfiles: prev.worldviewProfiles.filter(p => p.id !== id) })); };
  
  const exportWorldviewProfile = (profile) => { const content = `【世界观名称】\n${profile.name}\n【世界观设定】\n${profile.text}`; const blob = new Blob([content], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${profile.name}_世界观.txt`; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url); showToast(`导出成功: ${profile.name}_世界观.txt`, "success"); };
  
  const saveApiProfile = () => { const name = prompt("请输入参数配置名称：", "新配置"); if(name) { setSettings(prev => ({ ...prev, apiProfiles: [...(prev.apiProfiles || []), { id: Date.now().toString(), name: name.trim(), temp: settings.aiTemperature }] })); showToast("参数配置保存成功", "success"); } };
  const applyApiProfile = (profile) => { setSettings(prev => ({ ...prev, aiTemperature: profile.temp })); showToast(`已加载参数配置: ${profile.name}`, "success"); };
  const renameApiProfile = (id, oldName) => { const newName = prompt("请输入新的配置名称：", oldName); if(newName && newName.trim()) { setSettings(prev => ({ ...prev, apiProfiles: prev.apiProfiles.map(p => p.id === id ? { ...p, name: newName.trim() } : p) })); } };
  const deleteApiProfile = (id) => { setSettings(prev => ({ ...prev, apiProfiles: prev.apiProfiles.filter(p => p.id !== id) })); };

  const switchCharacter = (card) => {
    const applySwitch = () => {
      setSettings(prev => ({ ...prev, userName: card.userName, aiName: card.aiName, customSystemPrompt: card.prompt }));
      settingsSnapshotRef.current = null;
      createNewSession();
      setIsSettingsOpen(false);
      showToast(`✅ 已切换至角色: ${card.aiName}，全新剧情已就绪`, 'success');
    };

    if (activeSession?.messages?.length > 0) {
      setConfirmDialog({
        isOpen: true,
        text: '切换角色会开始新剧情，当前对话不会自动保存。\n需要保留进度时，请先手动保存到存档位。',
        confirmText: '继续切换',
        cancelText: '先去保存',
        onConfirm: () => {
          closeConfirmDialog();
          applySwitch();
        },
        onCancel: () => {
          closeConfirmDialog();
          openSaveLoad('save', 'game');
        },
      });
      return;
    }

    applySwitch();
  };

  const currentBgItem = bgList.find(b => b.id === settings.currentBgId);
  const activeBgUrl = appMode === 'title' ? (localTitleBgImage || '') : (currentBgItem ? currentBgItem.dataUrl : '');
  const activeSession = sessions.find(s => s.id === activeSessionId) || sessions[0];
  const latestMessage = activeSession?.messages?.[activeSession.messages.length - 1];

  const titleEditSettings = { ...settings, ...(titleDraftSettings || {}) };
  const dialogEditSettings = { ...settings, ...(dialogDraftSettings || {}) };
  const dialogRenderSettings = visualAdjustMode === 'dialog' ? dialogEditSettings : settings;
  const titleLive2dHidden = visualAdjustMode === 'title_layout' ? titleEditSettings.hideTitleLive2d : settings.hideTitleLive2d;
  const visibleShortcutCount = ['save', 'load', 'quickSave', 'quickLoad', 'bg', 'bgm', 'memory', 'diary'].filter(id => settings.shortcuts?.[id]).length + 1;
  const shortcutDensityClass = settings.enableMobileUI
    ? (visibleShortcutCount > 7 ? 'px-2 py-1 gap-x-1.5 gap-y-1 text-[10px]' : 'px-2 md:px-4 py-1 md:py-2 landscape:py-1 gap-x-2 md:gap-x-4 gap-y-1 md:gap-y-2 text-[10px] sm:text-xs md:text-sm')
    : (visibleShortcutCount > 7 ? 'px-3 py-2 gap-x-3 gap-y-2 text-xs' : 'px-4 py-2 gap-x-5 gap-y-2.5 text-sm');
  const activeMemoryDisplay = activeSession?.memorySummary || formatMemoryBookForPrompt(activeSession?.memoryBook, '');
  const closeConfirmDialog = useCallback(() => {
    setConfirmDialog({ isOpen: false, text: '', onConfirm: null, onCancel: null, confirmText: '', cancelText: '', thirdButton: null });
  }, []);

  const openSettingsPanel = useCallback(() => {
    settingsSnapshotRef.current = clonePlainObject(settings);
    setIsSettingsOpen(true);
  }, [settings]);

  const saveAndCloseSettings = useCallback(() => {
    settingsSnapshotRef.current = null;
    setIsSettingsOpen(false);
    showToast('设置已保存。', 'success', 2000);
  }, [showToast]);

  const discardAndCloseSettings = useCallback(() => {
    if (settingsSnapshotRef.current) setSettings(settingsSnapshotRef.current);
    settingsSnapshotRef.current = null;
    setIsSettingsOpen(false);
    showToast('已放弃未保存的设置修改。', 'info', 2500);
  }, [showToast]);

  const requestCloseSettings = useCallback(() => {
    const snapshot = settingsSnapshotRef.current;
    if (!snapshot || JSON.stringify(snapshot) === JSON.stringify(settings)) {
      settingsSnapshotRef.current = null;
      setIsSettingsOpen(false);
      return;
    }
    setConfirmDialog({
      isOpen: true,
      text: '是否保存本次系统设置修改？\n保存后会写入主机数据；不保存则恢复打开设置前的配置。',
      confirmText: '保存关闭',
      cancelText: '不保存',
      onConfirm: () => {
        closeConfirmDialog();
        saveAndCloseSettings();
      },
      onCancel: () => {
        closeConfirmDialog();
        discardAndCloseSettings();
      },
    });
  }, [closeConfirmDialog, discardAndCloseSettings, saveAndCloseSettings, settings]);
  const updateTitleDraft = (patch) => {
    setTitleDraftSettings(prev => ({ ...pickTitleAppearance(settings), ...(prev || {}), ...patch }));
  };
  const resetTitleDraft = useCallback(() => {
    if (!titleDraftSettings && !titleModelDraft) {
      showToast('没有待放弃的标题页外观修改。', 'info');
      return;
    }
    setTitleDraftSettings(null);
    setTitleModelDraft(null);
    showToast('已放弃未保存的标题页外观修改。', 'info');
  }, [showToast, titleDraftSettings, titleModelDraft]);
  const applyTitleDraft = useCallback(() => {
    if (!titleDraftSettings && !titleModelDraft) {
      showToast('没有待应用的标题页外观修改。', 'info');
      return;
    }
    setSettings(prev => {
      let next = { ...prev, ...(titleDraftSettings || {}) };
      if (!titleModelDraft) return next;

      if (next.currentModelId) {
        const fallbackModelConfig = {
          scale: next.live2dScale ?? 0.2,
          x: next.live2dX ?? 0,
          y: next.live2dY ?? 0,
          titleScale: next.titleLive2dScale ?? 0.2,
          titleX: next.titleLive2dX ?? 0,
          titleY: next.titleLive2dY ?? 0,
        };
        next = {
          ...next,
          modelConfigs: {
            ...next.modelConfigs,
            [next.currentModelId]: {
              ...(next.modelConfigs?.[next.currentModelId] || fallbackModelConfig),
              ...titleModelDraft,
            },
          },
        };
      } else {
        next = {
          ...next,
          titleLive2dScale: titleModelDraft.titleScale ?? next.titleLive2dScale,
          titleLive2dX: titleModelDraft.titleX ?? next.titleLive2dX,
          titleLive2dY: titleModelDraft.titleY ?? next.titleLive2dY,
        };
      }

      return next;
    });
    setTitleDraftSettings(null);
    setTitleModelDraft(null);
    showToast('标题页外观已保存并应用。', 'success');
  }, [showToast, titleDraftSettings, titleModelDraft]);
  const resetModelDraft = useCallback(() => {
    if (!modelDraftConfig && !modelDraftSettings) {
      showToast('没有待放弃的 Live2D 预览修改。', 'info');
      return;
    }
    applyModelExpression(currentModelConfig.expressionId ?? null);
    setModelDraftConfig(null);
    setModelDraftSettings(null);
    showToast('已放弃未保存的 Live2D 预览修改。', 'info');
  }, [currentModelConfig.expressionId, modelDraftConfig, modelDraftSettings, showToast]);
  const applyModelDraft = useCallback(() => {
    if (!modelDraftConfig && !modelDraftSettings) {
      showToast('没有待应用的 Live2D 预览修改。', 'info');
      return;
    }
    setSettings(prev => {
      let next = modelDraftSettings ? { ...prev, ...modelDraftSettings } : { ...prev };
      if (!modelDraftConfig) return next;

      if (next.currentModelId) {
        const fallbackModelConfig = {
          scale: next.live2dScale ?? 0.2,
          x: next.live2dX ?? 0,
          y: next.live2dY ?? 0,
          titleScale: next.titleLive2dScale ?? 0.2,
          titleX: next.titleLive2dX ?? 0,
          titleY: next.titleLive2dY ?? 0,
        };
        next = {
          ...next,
          modelConfigs: {
            ...next.modelConfigs,
            [next.currentModelId]: {
              ...(next.modelConfigs?.[next.currentModelId] || fallbackModelConfig),
              ...modelDraftConfig,
            },
          },
        };
      } else {
        const fallbackKeyMap = {
          scale: 'live2dScale',
          x: 'live2dX',
          y: 'live2dY',
          mouseTrackingRange: 'live2dMouseTrackingRange',
          mouseTrackingCenterX: 'live2dMouseTrackingCenterX',
          mouseTrackingCenterY: 'live2dMouseTrackingCenterY',
        };
        for (const [key, value] of Object.entries(modelDraftConfig)) {
          const targetKey = fallbackKeyMap[key];
          if (targetKey) next[targetKey] = value;
        }
      }

      return next;
    });
    setModelDraftConfig(null);
    setModelDraftSettings(null);
    showToast('Live2D 预览修改已保存并应用。', 'success');
  }, [modelDraftConfig, modelDraftSettings, showToast]);
  const resetDialogDraft = useCallback(() => {
    if (!dialogDraftSettings) {
      showToast('没有待放弃的对话框预览修改。', 'info');
      return;
    }
    setDialogDraftSettings(null);
    showToast('已放弃未保存的对话框预览修改。', 'info');
  }, [dialogDraftSettings, showToast]);
  const applyDialogDraft = useCallback(() => {
    if (!dialogDraftSettings) {
      showToast('没有待应用的对话框预览修改。', 'info');
      return;
    }
    setSettings(prev => ({ ...prev, ...dialogDraftSettings }));
    setDialogDraftSettings(null);
    showToast('对话框预览修改已保存并应用。', 'success');
  }, [dialogDraftSettings, showToast]);
  const handleExitVisualAdjust = useCallback(() => {
    const previewActions = {
      title_layout: {
        text: '是否保存本次主标题预览调整？\n保存后会应用到主标题界面；不保存则恢复进入预览前的设置。',
        apply: applyTitleDraft,
        reset: resetTitleDraft,
      },
      model: {
        text: '是否保存本次 Live2D 预览调整？\n保存后会应用到模型显示；不保存则恢复进入预览前的设置。',
        apply: applyModelDraft,
        reset: resetModelDraft,
      },
      dialog: {
        text: '是否保存本次对话框预览调整？\n保存后会应用到对话界面；不保存则恢复进入预览前的设置。',
        apply: applyDialogDraft,
        reset: resetDialogDraft,
      },
    };
    const action = previewActions[visualAdjustMode];
    if (action) {
      setConfirmDialog({
        isOpen: true,
        text: action.text,
        confirmText: '保存',
        cancelText: '不保存',
        onConfirm: () => {
          closeConfirmDialog();
          action.apply();
          setVisualAdjustMode(null);
        },
        onCancel: () => {
          closeConfirmDialog();
          action.reset();
          setVisualAdjustMode(null);
        },
      });
      return;
    }
    setVisualAdjustMode(null);
  }, [applyDialogDraft, applyModelDraft, applyTitleDraft, closeConfirmDialog, resetDialogDraft, resetModelDraft, resetTitleDraft, visualAdjustMode]);

  const formatSaveDate = useCallback(() => new Date().toLocaleString('zh-CN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }), []);

  const captureGameSnapshot = useCallback(async (date) => {
    const speaker = activePluginUI
      ? pluginDialog.speaker
      : (latestMessage?.role === 'user' ? settings.userName : settings.aiName);
    const text = activePluginUI ? pluginDialog.text : latestMessage?.content;
    const canvas = document.createElement('canvas');
    canvas.width = SAVE_SNAPSHOT_WIDTH;
    canvas.height = SAVE_SNAPSHOT_HEIGHT;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, SAVE_SNAPSHOT_WIDTH, SAVE_SNAPSHOT_HEIGHT);
    gradient.addColorStop(0, '#111827');
    gradient.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, SAVE_SNAPSHOT_WIDTH, SAVE_SNAPSHOT_HEIGHT);

    const bgUrl = activePluginUI && pluginDialog.bgUrl ? pluginDialog.bgUrl : activeBgUrl;
    if (bgUrl) {
      try {
        const bgImage = await loadCanvasImage(bgUrl);
        drawCoverImage(ctx, bgImage, SAVE_SNAPSHOT_WIDTH, SAVE_SNAPSHOT_HEIGHT);
      } catch {
        // The fallback gradient remains when a background cannot be drawn.
      }
    }

    if (!activePluginUI && !settings.hideLive2dModel) {
      try {
        drawLive2DCanvas(ctx, canvasRef.current);
      } catch {
        // Some imported model textures may make the WebGL canvas unavailable for snapshots.
      }
    }

    drawSnapshotDialog(ctx, { speaker, text, date });
    try {
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch {
      return createFallbackSnapshot({ speaker, text, date });
    }
  }, [
    activeBgUrl,
    activePluginUI,
    latestMessage?.content,
    latestMessage?.role,
    pluginDialog.bgUrl,
    pluginDialog.speaker,
    pluginDialog.text,
    settings.aiName,
    settings.hideLive2dModel,
    settings.userName,
  ]);

  const createSaveEntry = useCallback(async (id, title, messages = activeSession?.messages || []) => {
    const date = formatSaveDate();
    const screenshot = await captureGameSnapshot(date);
    const memoryBook = normalizeMemoryBook(activeSession?.memoryBook, activeSession?.memorySummary);
    const memorySummary = activeSession?.memorySummary || formatMemoryBookForPrompt(memoryBook, memoryBook.summary);
    return {
      id,
      title,
      date,
      savedAt: new Date().toISOString(),
      sessionId: activeSessionId,
      screenshot,
      messages: messages || [],
      memorySummary,
      memoryBook,
      diaryEntries: diaryEntriesForSave(diaryEntries, activeSessionId),
    };
  }, [activeSession?.memoryBook, activeSession?.memorySummary, activeSession?.messages, activeSessionId, captureGameSnapshot, diaryEntries, formatSaveDate]);

  const applySaveEntry = useCallback((data, fallbackTitle = '读取的剧情') => {
    if (!data) return;
    const nextMessages = Array.isArray(data.messages) ? data.messages : [];
    const hasMemorySnapshot = Boolean(data.memoryBook || data.memorySummary);
    const nextMemoryBook = hasMemorySnapshot ? normalizeMemoryBook(data.memoryBook, data.memorySummary) : null;
    const nextMemorySummary = hasMemorySnapshot
      ? (data.memorySummary || formatMemoryBookForPrompt(nextMemoryBook, nextMemoryBook.summary))
      : '';

    setSessions(prev => prev.map(session => (
      session.id === activeSessionId
        ? {
          ...session,
          title: data.title || fallbackTitle || session.title,
          messages: nextMessages,
          ...(hasMemorySnapshot ? { memoryBook: nextMemoryBook, memorySummary: nextMemorySummary } : {}),
        }
        : session
    )));
    setDiaryEntries(diaryEntriesFromSave(data, activeSessionId));
  }, [activeSessionId]);

  const getLatestSavePage = useCallback(() => {
    let latest = null;
    for (const [id, data] of Object.entries(saveSlots)) {
      if (!data) continue;
      const slotId = Number(id);
      if (!Number.isFinite(slotId) || slotId < 1) continue;
      const timestamp = Date.parse(data.savedAt || String(data.date || '').replace(/\//g, '-')) || 0;
      if (!latest || timestamp >= latest.timestamp) latest = { slotId, timestamp };
    }
    return latest ? Math.max(1, Math.ceil(latest.slotId / 10)) : 1;
  }, [saveSlots]);

  const openSaveLoad = useCallback((mode = 'load', origin = appMode) => {
    const nextOrigin = origin === 'title' ? 'title' : 'game';
    const nextMode = nextOrigin === 'title' ? 'load' : mode;
    setSaveLoadOrigin(nextOrigin);
    setSlMode(nextMode);
    if (nextMode === 'load') setSlPage(getLatestSavePage());
    setIsSaveLoadUIOpen(true);
  }, [appMode, getLatestSavePage]);

  const closeSaveLoad = useCallback(() => {
    setIsSaveLoadUIOpen(false);
    setSaveLoadOrigin('game');
  }, []);

  const triggerShortcut = (id, defaultAction, e) => {
      if (typeof window.triggerShortcut === 'function') {
          window.triggerShortcut(id, defaultAction, e);
      } else if (typeof defaultAction === 'function') {
          defaultAction(e);
      }
  };

  const handleEnterVisualAdjust = (mode) => {
    if (mode === 'model' || mode === 'dialog') {
        if (mode === 'model') {
          setModelDraftConfig(prev => prev || pickModelPreviewConfig(currentModelConfig));
          setModelDraftSettings(prev => prev || { enableMouseTracking: settings.enableMouseTracking });
        }
        if (mode === 'dialog') {
          setDialogDraftSettings(prev => prev || pickDialogPreviewSettings(settings));
        }
        if (appMode === 'title') { setAppMode('game'); showToast('已自动切换至游戏界面以进行排版预览', 'info'); } 
    } 
    else if (mode === 'title_layout') {
          setTitleDraftSettings(prev => prev || pickTitleAppearance(settings));
          setTitleModelDraft(prev => prev || pickTitleModelConfig(currentModelConfig));
        if (appMode === 'game') { setAppMode('title'); showToast('已自动切换至主标题界面以进行排版预览', 'info'); } 
    }
    setVisualAdjustMode(mode);
  };

  const saveToSlot = async (slotId) => {
    if (!activeSession) { showToast('当前没有可保存的剧情。', 'error'); return; }
    if (saveSlots[slotId]?.locked) {
      showToast(`No.${String(slotId).padStart(3, '0')} 已锁定，请先解锁。`, 'error');
      return;
    }
    const defaultTitle = `[${settings.aiName}] 存档`;
    const newSave = await createSaveEntry(slotId, defaultTitle, activeSession.messages || []);
    setSaveSlots(prev => ({
      ...prev,
      [slotId]: {
        ...newSave,
        favorite: Boolean(prev[slotId]?.favorite),
        locked: Boolean(prev[slotId]?.locked),
      },
    }));
    setSlPage(Math.ceil(slotId / 10));
    showToast(`已保存至 No.${String(slotId).padStart(3, '0')}`, 'success');
  };

  const handleAutoSaveSButton = async () => {
    let targetId = 1; while (saveSlots[targetId] && targetId <= 100) targetId++;
    if (targetId > 100) { showToast('存档已满，请手动覆盖历史存档。', 'error'); openSaveLoad('save', 'game'); return; }
    await saveToSlot(targetId);
    openSaveLoad('save', 'game');
  };

  const handleQuickSave = async () => {
    const data = await createSaveEntry(0, `[${settings.aiName}] 快捷系统存档 (Quick Save)`, activeSession?.messages || []);
    setQuickSaveData(data); showToast('✨ 已完成快捷保存 (Quick Save)', 'success');
  };

  const handleQuickLoad = () => {
    if (!quickSaveData) { showToast('当前没有快捷存档数据！', 'error'); return; }
    setConfirmDialog({ isOpen: true, text: '确定要读取快捷存档吗？\n当前未保存的对话进度与日记将会切换为该存档内容！', onConfirm: () => { applySaveEntry(quickSaveData, '读取的剧情'); setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); closeSaveLoad(); setAppMode('game'); showToast('已成功加载快捷存档', 'success'); } });
  };

  const handleSlotClick = (slotId) => {
    if (editingSlotId === slotId) return; 
    if (slMode === 'save') {
      if (saveSlots[slotId]?.locked) {
        showToast(`No.${String(slotId).padStart(3, '0')} 已锁定，解锁后才能覆盖。`, 'error');
        return;
      }
      if (saveSlots[slotId]) {
        setConfirmDialog({ isOpen: true, text: `确定要覆盖 No.${String(slotId).padStart(3, '0')} 存档吗？`, onConfirm: () => { setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); void saveToSlot(slotId); } });
      } else {
        void saveToSlot(slotId);
      }
    } else {
      const data = saveSlots[slotId]; if (!data) return; 
      setConfirmDialog({ isOpen: true, text: `确定要读取 No.${String(slotId).padStart(3, '0')} 的进度吗？\n当前未保存的对话与日记将会切换为该存档内容！`, onConfirm: () => { applySaveEntry(data, data.title); setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); closeSaveLoad(); setAppMode('game'); showToast('已成功加载进度', 'success'); } });
    }
  };

  const renameSaveSlot = (slotId) => {
    const data = saveSlots[slotId];
    if (!data) return;
    if (data.locked) {
      showToast(`No.${String(slotId).padStart(3, '0')} 已锁定，解锁后才能改名。`, 'error');
      return;
    }
    const nextName = prompt('请输入新的存档名称：', data.title || `No.${String(slotId).padStart(3, '0')}`);
    if (nextName === null) return;
    const title = nextName.trim();
    if (!title || title === data.title) return;
    setSaveSlots(prev => ({ ...prev, [slotId]: { ...prev[slotId], title } }));
    showToast(`No.${String(slotId).padStart(3, '0')} 已改名。`, 'success');
  };

  const deleteSaveSlot = (slotId) => {
    const data = saveSlots[slotId];
    if (!data) return;
    if (data.locked) {
      showToast(`No.${String(slotId).padStart(3, '0')} 已锁定，解锁后才能删除。`, 'error');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      text: `确定要删除 No.${String(slotId).padStart(3, '0')} 存档吗？\n该操作不可恢复。`,
      confirmText: '删除',
      cancelText: '取消',
      onConfirm: () => {
        setSaveSlots(prev => {
          const next = { ...prev };
          delete next[slotId];
          return next;
        });
        closeConfirmDialog();
        showToast(`No.${String(slotId).padStart(3, '0')} 已删除。`, 'success');
      },
    });
  };

  const toggleSaveSlotLock = (slotId) => {
    if (!saveSlots[slotId]) return;
    setSaveSlots(prev => ({ ...prev, [slotId]: { ...prev[slotId], locked: !prev[slotId].locked } }));
    showToast(saveSlots[slotId].locked ? '存档已解锁。' : '存档已锁定。', 'success');
  };

  const toggleSaveSlotFavorite = (slotId) => {
    const data = saveSlots[slotId];
    if (!data) return;
    if (data.locked) {
      showToast(`No.${String(slotId).padStart(3, '0')} 已锁定，解锁后才能收藏或取消收藏。`, 'error');
      return;
    }
    setSaveSlots(prev => ({ ...prev, [slotId]: { ...prev[slotId], favorite: !prev[slotId].favorite } }));
  };

  const getSlidingDialogText = useCallback((text) => {
    if (!text) return '';
    const maxLines = Math.max(1, Number(settings.vnLinesPerPage || 4));
    const charsPerLine = settings.enableMobileUI ? 28 : 35;
    const visualLines = [];

    for (const paragraph of String(text).split('\n')) {
      if (!paragraph) {
        visualLines.push('');
        continue;
      }
      for (let index = 0; index < paragraph.length; index += charsPerLine) {
        visualLines.push(paragraph.slice(index, index + charsPerLine));
      }
    }

    return visualLines.slice(-maxLines).join('\n');
  }, [settings.enableMobileUI, settings.vnLinesPerPage]);

  const currentDisplay = latestMessage ? getSlidingDialogText(latestMessage.content) : '';

  useEffect(() => { if (vnTextContainerRef.current) vnTextContainerRef.current.scrollTop = vnTextContainerRef.current.scrollHeight; }, [currentDisplay]);
  // Load only the Cubism 4 pipeline used by .model3.json / .moc3 models.
  const loadScripts = async () => {
    if (window.PIXI && window.PIXI.live2d) return true;
    const backupModule = window.module; const backupExports = window.exports; window.module = undefined; window.exports = undefined;
    try {
      setLive2dStatus('加载 PixiJS 渲染引擎...');
      await injectScript('https://cdnjs.cloudflare.com/ajax/libs/pixi.js/6.5.10/browser/pixi.min.js');
      
      // Prefer an engine file uploaded to the host data store.
      const offlineCore = await loadCoreData('offline_cubism_core_js');
      if (offlineCore) {
          setLive2dStatus('加载电脑端 Cubism Core...');
          const inlineScript = document.createElement('script'); inlineScript.textContent = offlineCore; document.head.appendChild(inlineScript);
      } else {
          setLive2dStatus('加载 Live2D 官方 Cubism Core...');
          await injectScript('https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js');
      }
      if (!window.Live2DCubismCore) throw new Error('Cubism Core 未能初始化，请导入官方 Core 文件');

      setLive2dStatus('加载 Cubism 4 显示组件...');
      await injectScript('https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js');
      if (!window.PIXI?.live2d?.Live2DModel) throw new Error('Cubism 4 显示组件未能初始化');
      return true;
    } catch (error) {
      console.error('Live2D engine loading failed:', error);
      setLive2dStatus(`引擎加载失败: ${error.message}`);
      return false;
    } finally { if (backupModule !== undefined) window.module = backupModule; if (backupExports !== undefined) window.exports = backupExports; }
  };
  useEffect(() => {
    let isMounted = true;
    const initLive2D = async () => {
      setLive2dStatus('检查本地模型...'); let files = [];
      if (settings.currentModelId) {
         const multiModel = await getMultiModelFromDB(settings.currentModelId);
         if (multiModel && multiModel.files) {
           // Provide encoded aliases for model packages containing non-ASCII paths.
           const baseFiles = [];
           multiModel.files.forEach(item => {
             if (item.blob && item.path) { 
               const fileName = item.path.split('/').pop(); 
               const f1 = new File([item.blob], fileName, { type: item.blob.type || 'application/octet-stream' }); 
               Object.defineProperty(f1, 'webkitRelativePath', { value: item.path, writable: false }); 
               baseFiles.push(f1);
               
               const encodedPath = encodeURI(item.path);
               if (encodedPath !== item.path) {
                   const f2 = new File([item.blob], fileName, { type: item.blob.type || 'application/octet-stream' });
                   Object.defineProperty(f2, 'webkitRelativePath', { value: encodedPath, writable: false });
                   baseFiles.push(f2);
               }
             } else { baseFiles.push(item); }
           });
           files = baseFiles;
         }
      }
      if (!files || files.length === 0) files = await loadModelFilesFromDB() || [];
      if (!files || files.length === 0) return setLive2dStatus('未检测到模型，请在系统设置(⚙)中导入模型');

      setLive2dStatus('加载引擎中...'); const scriptsLoaded = await loadScripts(); if (!scriptsLoaded || !isMounted) return;
      if (!window.PIXI || !window.PIXI.live2d || !window.PIXI.live2d.Live2DModel) return setLive2dStatus('Live2D 插件未就绪，环境可能被拦截');
      setLive2dStatus('读取本地模型文件中...');

      const targetRes = parseFloat(settings.live2dResolution) || window.devicePixelRatio || 1;
      if (!appRef.current) { 
          appRef.current = new window.PIXI.Application({
            view: canvasRef.current,
            transparent: true,
            autoDensity: true,
            resizeTo: containerRef.current,
            backgroundAlpha: 0,
            resolution: targetRes,
            preserveDrawingBuffer: true,
          });
      } else if (appRef.current.renderer.resolution !== targetRes) {
          appRef.current.renderer.resolution = targetRes;
          appRef.current.resize(); 
      }
      const app = appRef.current;
      
      if (modelRef.current) { 
          detachTtsLipSyncModel();
          app.stage.removeChild(modelRef.current); 
          modelRef.current.destroy({ children: true, texture: true, baseTexture: true }); 
          modelRef.current = null; 
      }

      try {
        // Normalize internal model references to ASCII paths for the renderer.
        const nameMap = {};
        const safeFiles = files.map((f, index) => {
            const origPath = f.webkitRelativePath || f.name || '';
            const origName = origPath.split('/').pop();
            const extMatch = origName.match(/\.[0-9a-z]+$/i);
            const ext = extMatch ? extMatch[0] : '';
            const safeName = `asset_${index}${ext}`;
            const safePath = `model_root/${safeName}`;
            
            nameMap[origPath] = safeName;
            nameMap[origName] = safeName;
            nameMap[decodeURI(origName)] = safeName;
            
            const newFile = new File([f], safeName, { type: f.type || 'application/octet-stream' });
            Object.defineProperty(newFile, 'webkitRelativePath', { value: safePath, writable: false });
            newFile._origName = origName;
            return newFile;
        });

        const modelFileIdx = safeFiles.findIndex(f => f._origName.match(/\.model3?\.json$/i));
        if (modelFileIdx === -1) throw new Error("模型包内未找到 model.json 或 model3.json");

        const modelFile = safeFiles[modelFileIdx];
        let text = await modelFile.text();
        
        // Accept model JSON files exported with comments or trailing commas.
        text = text.replace(/^[ \t]*\/\/.*$/gm, '').replace(/,\s*([\]}])/g, '$1');
        let json = JSON.parse(text);

        const replaceWithSafeName = (obj) => {
            if (Array.isArray(obj)) {
                for (let i=0; i<obj.length; i++) {
                    if (typeof obj[i] === 'string') {
                        const fname = obj[i].split('/').pop();
                        if (nameMap[obj[i]]) obj[i] = nameMap[obj[i]];
                        else if (nameMap[fname]) obj[i] = nameMap[fname]; 
                    } else if (typeof obj[i] === 'object' && obj[i] !== null) replaceWithSafeName(obj[i]);
                }
            } else if (typeof obj === 'object' && obj !== null) {
                for (let key in obj) {
                    if (typeof obj[key] === 'string') {
                        const fname = obj[key].split('/').pop();
                        if (nameMap[obj[key]]) obj[key] = nameMap[obj[key]];
                        else if (nameMap[fname]) obj[key] = nameMap[fname];
                    } else if (typeof obj[key] === 'object' && obj[key] !== null) replaceWithSafeName(obj[key]);
                }
            }
        };

        if (json.FileReferences) replaceWithSafeName(json.FileReferences);
        if (json.model) replaceWithSafeName(json);

        // Fall back to discovered expression files when references are absent.
        if (json.Version >= 3 || json.FileReferences) {
            if (!json.FileReferences) json.FileReferences = {};
            if (!json.FileReferences.Expressions || json.FileReferences.Expressions.length === 0) {
                const expFiles = safeFiles.filter(f => f._origName.match(/\.exp3?\.json$/i));
                json.FileReferences.Expressions = expFiles.map(f => ({
                    Name: f._origName.replace(/\.exp3?\.json$/i, ''),
                    File: f.name
                }));
            }
        }

        const newBlob = new Blob([JSON.stringify(json)], { type: 'application/json' });
        const newModelFile = new File([newBlob], 'model.json', { type: 'application/json' });
        Object.defineProperty(newModelFile, 'webkitRelativePath', { value: 'model_root/model.json', writable: false });
        safeFiles[modelFileIdx] = newModelFile;

        const Live2DModel = window.PIXI.live2d.Live2DModel; 
        const model = await Live2DModel.from(safeFiles, { autoInteract: false });
        if (!isMounted) { model.destroy(); return; }
        
        app.stage.addChild(model); modelRef.current = model; bindTtsLipSyncModel(model); updateModelTransform(); setLive2dStatus('');

        const rawExps = model.internalModel?.settings?.expressions || model.internalModel?.settings?.FileReferences?.Expressions || [];
        const expList = rawExps.map((e, idx) => ({ id: e.Name || e.name || idx, name: `预设 ${String(idx + 1).padStart(2, '0')}` }));
        setExpressions(expList);
        const configuredExpressionId = settings.modelConfigs?.[settings.currentModelId]?.expressionId ?? null;
        if (configuredExpressionId !== null) { try { model.expression(configuredExpressionId); } catch(e) {} }
        
        const handleMouseMove = (event) => {
            const currentModel = modelRef.current;
            if (!currentModel) return;
            const trackingConfig = mouseTrackingConfigRef.current;
            if (!trackingConfig.enableMouseTracking) return;

            const bounds = containerRef.current?.getBoundingClientRect();
            const pointerX = event.clientX - (bounds?.left || 0);
            const pointerY = event.clientY - (bounds?.top || 0);
            const centerX = currentModel.x + currentModel.width / 2 + Number(trackingConfig.mouseTrackingCenterX || 0);
            const centerY = currentModel.y + currentModel.height / 2 + Number(trackingConfig.mouseTrackingCenterY || 0);
            const range = Math.max(20, Number(trackingConfig.mouseTrackingRange) || 280);
            const inTrackingRange = Math.hypot(pointerX - centerX, pointerY - centerY) <= range;

            if (inTrackingRange) {
                currentModel.focus(pointerX, pointerY);
            } else {
                focusModelForward();
            }
        };
        const handleMouseLeave = () => {
            focusModelForward();
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseleave', handleMouseLeave);

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseleave', handleMouseLeave);
        };

      } catch (error) { setLive2dStatus(`本地模型加载失败: ${error.message}`); }
    };
    initLive2D(); return () => { isMounted = false; detachTtsLipSyncModel(); };
    // Live2D reloads are intentionally controlled by modelReloadTrigger.
    // Adding transform/settings dependencies here would reload the model while preview sliders move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelReloadTrigger]);

  const updateModelTransform = useCallback(() => {
    if (modelRef.current && containerRef.current) {
      const model = modelRef.current; const containerWidth = containerRef.current.clientWidth; const containerHeight = containerRef.current.clientHeight;
      const isTitle = appMode === 'title'; const scale = isTitle ? titleModelRenderConfig.titleScale : modelRenderConfig.scale; const x = isTitle ? titleModelRenderConfig.titleX : modelRenderConfig.x; const y = isTitle ? titleModelRenderConfig.titleY : modelRenderConfig.y;
      model.scale.set(scale); model.x = (containerWidth / 2) - (model.width / 2) + parseFloat(x); model.y = (containerHeight / 2) - (model.height / 2) + parseFloat(y);
      model.visible = isTitle ? !titleLive2dHidden : !settings.hideLive2dModel;
    }
  }, [appMode, modelRenderConfig, settings.hideLive2dModel, titleLive2dHidden, titleModelRenderConfig]);

  useEffect(() => { updateModelTransform(); }, [updateModelTransform]);
  useEffect(() => { const handleResize = () => updateModelTransform(); window.addEventListener('resize', handleResize); return () => window.removeEventListener('resize', handleResize); }, [updateModelTransform]);

 const handleModelUpload = async (e) => {
    const fileList = Array.from(e.target.files); if (!fileList.length) return;
    const hasJson = fileList.some(f => f.name.match(/\.model3?\.json$/i)); if (!hasJson) return showToast("错误：所选文件夹中不包含 model.json 或 model3.json 模型配置文件！", "error");
    
    const originalFolderName = fileList[0].webkitRelativePath.split('/')[0] || '未命名模型';
    const folderName = originalFolderName;
    
    showToast("正在导入模型，请稍候...", "info"); const modelId = `${getActiveMirrorId()}_${Date.now().toString()}`;
    const processedFiles = fileList.map(f => {
        let safePath = f.webkitRelativePath || f.name;
        safePath = safePath.replace(new RegExp('^' + originalFolderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'model_root');
        return { blob: f, path: safePath };
    });
    
   const newModel = { id: modelId, name: folderName, files: processedFiles };
    try {
      await saveMultiModelToDB(newModel); setModelsList(prev => [...prev, { id: modelId, name: folderName }]); showToast(`模型 [${folderName}] 导入成功！`, "success");
      if (!settings.currentModelId) { setSettings(s => ({ ...s, currentModelId: modelId })); setModelReloadTrigger(prev => prev + 1); }
    } catch(err) { showToast(`模型保存失败: ${err.message}`, "error"); } e.target.value = '';
  };

  // Handle ZIP model uploads and optional offline engine files.
  const handleZipModelUpload = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      showToast("📦 正在解析并解压 ZIP 模型包...", "info", 8000);
      try {
          await injectScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
          const zip = await window.JSZip.loadAsync(file); const files = []; let modelName = file.name.replace(/\.zip$/i, '').replace(/\.txt$/i, ''); 
          const promises = [];
          zip.forEach((relativePath, zipEntry) => {
              if (!zipEntry.dir) promises.push(zipEntry.async("blob").then(blob => { files.push({ path: relativePath, blob: new File([blob], relativePath.split('/').pop(), { type: blob.type || 'application/octet-stream' }) }); }));
          });
          await Promise.all(promises);
          if (!files.some(f => f.path.match(/\.model3?\.json$/i))) throw new Error("压缩包内未找到 .model3.json");
          
          const modelId = `${getActiveMirrorId()}_${Date.now().toString()}`;
          const newModel = { id: modelId, name: modelName + " (ZIP)", files: files };
          await saveMultiModelToDB(newModel); setModelsList(prev => [...prev, { id: modelId, name: newModel.name }]); 
          showToast(`🎉 模型 [${modelName}] 导入成功！`, "success", 5000);
          if (!settings.currentModelId) { setSettings(s => ({ ...s, currentModelId: modelId })); setModelReloadTrigger(prev => prev + 1); }
      } catch (err) { showToast("ZIP 导入失败: " + err.message, "error"); }
      e.target.value = '';
  };

  const handleOfflineEngineUpload = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const text = await file.text();
      if (text.includes('Live2D') || text.includes('Cubism')) {
          await saveCoreData('offline_cubism_core_js', text);
          showToast("Cubism Core 已保存到电脑端，即将重新载入...", "success", 4000);
          setTimeout(() => window.location.reload(), 2000);
      } else { showToast("❌ 文件格式不符", "error"); }
      e.target.value = '';
  };
  
  const handleFullscreen = () => { document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.(); };

  const switchModel = (id) => {
      setIsModelMenuOpen(false);
      if (id === settings.currentModelId) return;
      setSettings(s => ({...s, currentModelId: id}));
      setModelReloadTrigger(prev => prev + 1);
      showToast("正在切换模型...", "info");
  };
  const renameModel = async (model) => {
      const nextName = prompt("请输入新的模型名称：", model.name);
      if (nextName === null) return;
      const name = nextName.trim();
      if (!name || name === model.name) return;
      try {
          const renamed = await renameMultiModelInDB(model.id, name);
          setModelsList(prev => prev.map(item => item.id === model.id ? { ...item, name: renamed.name } : item));
          showToast(`模型已重命名为 [${renamed.name}]`, "success");
      } catch (error) {
          showToast(`模型重命名失败: ${error.message}`, "error");
      }
  };
  const removeModel = async (id) => { await deleteMultiModelFromDB(id); const updated = modelsList.filter(m => m.id !== id); setModelsList(updated); if (settings.currentModelId === id) { setSettings(s => ({...s, currentModelId: updated.length > 0 ? updated[0].id : null})); setModelReloadTrigger(prev => prev + 1); } };
  const createNewSession = () => { const newSession = { id: Date.now().toString(), title: '新剧情', messages: [], memorySummary: '', memoryBook: normalizeMemoryBook() }; setSessions(prev => [newSession, ...prev]); setActiveSessionId(newSession.id); setDiaryEntries([]); };

  const triggerMemoryCompression = async (sessionId, sessionMessages, currentMemory, options = {}) => {
    if (isCompressingMemory) return;
    if (!sessionMessages || sessionMessages.length < 2) {
      showToast("当前对话还不足以整理长期记忆。", "info");
      return;
    }

    setIsCompressingMemory(true);
    showToast(options.force ? "正在立即整理当前剧情记忆..." : "正在将较早对话整理为结构化记忆...", "info", 5000);

    const retainTarget = Math.max(4, Number(settings.memoryRetainMessages ?? 24));
    const keepCount = Math.min(sessionMessages.length - 1, options.force ? Math.min(retainTarget, 8) : retainTarget);
    const compressCount = Math.max(0, sessionMessages.length - keepCount);
    const messagesToCompress = sessionMessages.slice(0, compressCount);

    if (messagesToCompress.length === 0) {
      setIsCompressingMemory(false);
      showToast("当前没有可整理的历史对话。", "info");
      return;
    }

    try {
        const previousMemory = normalizeMemoryBook(currentMemory, typeof currentMemory === 'string' ? currentMemory : activeSession?.memorySummary);
        const previousMemoryText = formatMemoryBookForPrompt(previousMemory, previousMemory.summary) || '无';
        const historyText = messagesToCompress.map(m => `${m.role === 'user' ? settings.userName : settings.aiName}: ${m.content}`).join('\n');
        const prompt = `你是长期记忆维护器。请参考高质量 AI Agent 记忆系统的处理方式，把旧记忆和新增对话合并为可检索、去重、便于后续角色扮演使用的长期记忆。

请只输出 JSON 对象，不要 Markdown，不要解释。字段必须符合：
{
  "summary": "120字以内的当前剧情总览",
  "selfProfile": ["AI自身长期稳定的人物设定、性格、口吻、承诺或边界"],
  "userProfile": ["对话人长期稳定的人设、性格、称呼、喜好、习惯或禁忌"],
  "profile": ["其他角色或世界中人物的长期稳定信息"],
  "preferences": ["偏好、禁忌、称呼、互动习惯"],
  "facts": ["长期有效的事实或设定"],
  "relationships": ["关系变化、情感状态、重要承诺"],
  "timeline": ["按时间保留的重要剧情事件"],
  "openLoops": ["未来需要跟进的伏笔、任务、约定"],
  "pinned": ["绝对不能遗忘的固定设定"]
}

规则：
- 合并旧记忆和新对话，不要简单追加重复内容。
- 主动从对话中提炼 AI 自身设定与对话人的人设变化，例如性格、喜好、称呼、关系边界、长期目标。
- 角色自我设定要偏向像人类少女一样相处，不要固化“传感器显示”“系统检测”“数据读数”“步频检测”等设备报告式口吻。
- 不要保留“比数据库/图片库/素材库里的风景图片都美”这类技术化夸赞；需要记录时改写为自然的人类式关心或欣赏。
- 删除寒暄、一次性情绪和过期信息，只保留会影响未来回复的内容。
- 每个数组最多 12 条，每条不超过 60 字。
- 如果新对话修正了旧设定，以新设定为准。

【旧记忆】
${previousMemoryText}

【需要整理进长期记忆的新增对话】
${historyText}`;
        const response = await fetch('/api/ai/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], stream: false, temperature: 0.2 }) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const rawMemory = (data.choices?.[0]?.message?.content || data.message || "").trim();
        if (!rawMemory) throw new Error('记忆整理结果为空');

        const parsedMemory = extractJsonObject(rawMemory);
        let nextMemory = parsedMemory
          ? normalizeMemoryBook({ ...parsedMemory, updatedAt: new Date().toISOString() }, previousMemory.summary)
          : normalizeMemoryBook({ ...previousMemory, summary: rawMemory, updatedAt: new Date().toISOString() }, previousMemory.summary);

        if (parsedMemory) {
          for (const [key] of MEMORY_SECTIONS) {
            if (!Object.prototype.hasOwnProperty.call(parsedMemory, key) && previousMemory[key]?.length) {
              nextMemory[key] = previousMemory[key];
            }
          }
          nextMemory.summary = nextMemory.summary || previousMemory.summary;
        }

        const nextSummary = formatMemoryBookForPrompt(nextMemory, nextMemory.summary);
        setSessions(prev => prev.map(s => {
          if (s.id !== sessionId) return s;
          return { ...s, memoryBook: nextMemory, memorySummary: nextSummary, messages: s.messages.slice(compressCount) };
        }));
        showToast("结构化记忆已更新。", "success");
    } catch (err) {
        console.error("记忆压缩失败:", err);
        showToast("记忆整理失败，暂不压缩历史对话。", "error");
    } finally {
        setIsCompressingMemory(false);
    }
  };

  const updateActiveSessionMemory = (memorySummary, memoryBook = normalizeMemoryBook(memorySummary)) => {
    if (!activeSessionId) return;
    setSessions(prev => prev.map(s => s.id === activeSessionId ? { ...s, memorySummary, memoryBook } : s));
  };

  const handleMemorySummaryChange = (value) => {
    updateActiveSessionMemory(value, normalizeMemoryBook(value));
  };

  const createMemoryExportPayload = () => {
    if (!activeSession) return showToast("当前没有可导出的剧情记忆。", "error");
    const memoryBook = normalizeMemoryBook(activeSession.memoryBook, activeSession.memorySummary);
    const memorySummary = activeSession.memorySummary || formatMemoryBookForPrompt(memoryBook, memoryBook.summary);
    return {
      version: MEMORY_BOOK_VERSION,
      exportedAt: new Date().toISOString(),
      sessionTitle: activeSession.title || '新剧情',
      memorySummary,
      memoryBook,
    };
  };

  const handleExportMemory = () => {
    const payload = createMemoryExportPayload();
    if (!payload) return;
    const safeTitle = String(payload.sessionTitle).replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'memory';
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ATRI_memory_${safeTitle}_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("长期记忆已导出。", "success");
  };

  const saveActiveMemoryToHost = useCallback(async ({ silent = false } = {}) => {
    if (!activeSession) {
      if (!silent) showToast("当前没有可保存的剧情记忆。", "error");
      return;
    }
    const memoryBook = normalizeMemoryBook(activeSession.memoryBook, activeSession.memorySummary);
    const memorySummary = activeSession.memorySummary || formatMemoryBookForPrompt(memoryBook, memoryBook.summary);
    if (!memorySummary) {
      if (!silent) showToast("当前剧情还没有长期记忆内容。", "info");
      return;
    }

    try {
      const result = await exportMemoryToHost({
        version: MEMORY_BOOK_VERSION,
        exportedAt: new Date().toISOString(),
        sessionTitle: activeSession.title || '新剧情',
        memorySummary,
        memoryBook,
        directory: settings.memorySaveDirectory ?? '',
      });
      if (!silent) showToast(`长期记忆已保存到主机目录：${result.path}`, "success", 6000);
    } catch (error) {
      showToast(`主机目录保存失败: ${error.message}`, "error", 6000);
    }
  }, [activeSession, settings.memorySaveDirectory, showToast]);

  const loadMemoryDirectories = async () => {
    try {
      const result = await listMemoryHostDirectories();
      setMemoryDirectories(result.directories || []);
      showToast(`已读取主机目录：${result.root || 'Data/backups'}`, 'success', 3000);
    } catch (error) {
      showToast(`读取记忆目录失败: ${error.message}`, 'error', 5000);
    }
  };

  const handleImportMemory = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeSessionId) return;

    try {
      const text = await file.text();
      let nextBook;
      let nextSummary;

      try {
        const json = JSON.parse(text);
        const fallbackSummary = json.memorySummary || json.summary || '';
        nextBook = normalizeMemoryBook(json.memoryBook || json.memory || json, fallbackSummary);
        nextSummary = fallbackSummary || formatMemoryBookForPrompt(nextBook, nextBook.summary);
      } catch {
        nextSummary = text.trim();
        nextBook = normalizeMemoryBook(nextSummary);
      }

      const formattedSummary = nextSummary || formatMemoryBookForPrompt(nextBook, nextBook.summary);
      if (!formattedSummary) {
        showToast("导入文件没有可用的记忆内容。", "error");
        return;
      }

      updateActiveSessionMemory(formattedSummary, { ...nextBook, updatedAt: new Date().toISOString() });
      showToast("长期记忆已导入当前剧情。", "success");
    } catch (error) {
      showToast(`记忆导入失败: ${error.message}`, "error");
    } finally {
      e.target.value = '';
    }
  };

  const handleClearMemory = () => {
    setConfirmDialog({
      isOpen: true,
      text: '确定要清空当前剧情的长期记忆吗？\n聊天记录不会被删除，但后续回复将不再参考这些归档内容。',
      confirmText: '清空记忆',
      cancelText: '取消',
      onConfirm: () => {
        updateActiveSessionMemory('', normalizeMemoryBook());
        setConfirmDialog({ isOpen: false, text: '', onConfirm: null });
        showToast("当前剧情记忆已清空。", "success");
      },
    });
  };

  const handleOrganizeMemoryNow = () => {
    if (!activeSession?.messages?.length) return showToast("当前剧情没有可整理的对话。", "info");
    triggerMemoryCompression(activeSessionId, activeSession.messages, activeSession.memoryBook || activeSession.memorySummary, { force: true });
  };

  useEffect(() => {
    if (!settings.enableMemory || !settings.enableMemoryAutoExport) return;
    if (!activeSession?.memorySummary && !formatMemoryBookForPrompt(activeSession?.memoryBook, '')) return;

    const minutes = Math.max(1, Number(settings.memoryAutoExportInterval || 30));
    const intervalId = setInterval(() => {
      void saveActiveMemoryToHost({ silent: true });
    }, minutes * 60 * 1000);

    return () => clearInterval(intervalId);
  }, [
    activeSession?.memoryBook,
    activeSession?.memorySummary,
    saveActiveMemoryToHost,
    settings.enableMemory,
    settings.enableMemoryAutoExport,
    settings.memoryAutoExportInterval,
  ]);

  const generateDiaryTextWithAI = useCallback(async ({ memoryBook, day, turns, previousDiaryText, writtenAt, fallbackText }) => {
    const normalizedTurns = (turns || []).map(turn => normalizeDiaryTurn(turn)).filter(Boolean);
    const hasMeaningfulTurn = normalizedTurns.some(turn => turn.importance !== 'minor');
    if (!hasMeaningfulTurn) return fallbackText;

    const targetName = diaryAddressee(settings.userName, settings.customSystemPrompt);
    const writtenTime = formatDiaryWrittenTime(writtenAt);
    const memoryText = compactText(formatMemoryBookForPrompt(memoryBook, memoryBook?.summary), 1000) || '暂无长期记忆';
    const todayMaterials = normalizedTurns.slice(-24).map((turn, index) => {
      const label = turn.importance === 'important' ? '重要' : turn.importance === 'normal' ? '普通' : '轻描';
      return `${index + 1}. [${label}] ${turn.time || '今天'} ${targetName}：${turn.userText || '没有明确内容'} / 我：${turn.assistantText || '没有明确内容'}`;
    }).join('\n');
    const systemPrompt = `你是视觉小说角色的每日私密日记整理器。日记不是每轮对话一篇，而是把同一天的多轮对话整理成“当天完整日记”。必须遵守：
1. 开头固定为【日记】。
2. 输出的是${day || '今天'}的完整日记，不是新增片段，也不是对话总结报告。
3. 重要事情重点描述；普通对话简短合并；问候、确认、无意义寒暄可以忽略或一句带过。
4. 可以有第一人称心情，但只能来自今日素材；长期记忆只用于语气，不能拿来补充今天发生的事。
5. 禁止新增今日素材没有出现的行动、地点、物品、人物事件、过去回忆或未来安排。
6. 保持简略得当，2 到 5 个短段落，中文，每段之间空一行。
7. 不要提到 AI、系统、提示词、长期记忆、检索、用户。
8. 不要写“传感器显示”“系统检测”“数据读数”“步频检测”等设备报告式表达，也不要写“比数据库/图片库/素材库里的风景图片都美”这类技术化夸赞；即使角色知道自己是仿生人，日记也要像少女在写自己的心情。
9. 不要输出 JSON、Markdown 标记或解释。
10. 结尾固定为【日记书写时间为${writtenTime}】。`;
    const userPrompt = `角色设定：
${settings.customSystemPrompt || '保持当前角色的语气。'}

长期记忆摘要（只用于口吻，不可作为本轮事实）：
${memoryText}

日记里称呼对方为：${targetName}

当前已有的当天日记（请整理融合，不要简单追加）：
${previousDiaryText || '今天还没有形成稳定日记。'}

今日对话素材（唯一事实来源）：
${todayMaterials || '暂无有效素材'}

请只输出整理后的当天完整日记正文。`;

    try {
      const response = await fetch('/api/ai/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'diary',
          stream: false,
          temperature: 0.72,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const text = data.choices?.[0]?.message?.content || data.message || '';
      return normalizeGeneratedDiaryText(text, writtenAt, fallbackText, { turns: normalizedTurns });
    } catch (error) {
      console.warn('Diary generation failed, keeping fallback diary:', error);
      return fallbackText;
    }
  }, [settings.customSystemPrompt, settings.userName]);

  const recordDiaryAfterReply = useCallback((messages) => {
    if (!messages?.length) return;
    const assistantIndex = messages.findLastIndex(m => m.role === 'assistant' && !m.isError && m.content);
    const assistantMessage = assistantIndex >= 0 ? messages[assistantIndex] : null;
    const userMessage = assistantIndex > 0 && messages[assistantIndex - 1]?.role === 'user'
      ? messages[assistantIndex - 1]
      : null;
    if (!assistantMessage) return;

    const now = new Date();
    const timestamp = now.toISOString();
    const dateKey = formatDiaryDateKey(now);
    const day = now.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
    const time = now.toLocaleString('zh-CN', { hour12: false });
    const memoryBook = normalizeMemoryBook(activeSession?.memoryBook, activeSession?.memorySummary);
    const userText = compactText(cleanDiarySourceText(userMessage?.content || ''), 220);
    const assistantText = compactText(cleanDiarySourceText(assistantMessage.content), 260);
    const nextTurn = normalizeDiaryTurn({
      id: `${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp,
      time,
      userText,
      assistantText,
      importance: scoreDiaryTurnImportance(userText, assistantText),
    });
    if (!nextTurn) return;

    const dailyEntries = diaryEntriesForSession(diaryEntries, activeSessionId)
      .filter(entry => isSameDailyDiary(entry, activeSessionId, dateKey, day));
    const previousEntry = dailyEntries[0] || null;
    const previousDiaryText = dailyEntries.map(entry => entry.diaryText).find(Boolean) || '';
    const turnMap = new Map();
    for (const turn of [...dailyEntries.flatMap(collectDiaryTurns), nextTurn]) {
      const key = turn.id || `${turn.timestamp}-${turn.userText}-${turn.assistantText}`;
      turnMap.set(key, turn);
    }
    const turns = [...turnMap.values()]
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .slice(-80);
    const diaryText = buildDailyDiaryText({
      userName: settings.userName,
      customPrompt: settings.customSystemPrompt,
      memoryBook,
      day,
      turns,
      writtenAt: now,
    });
    const revision = Math.max(0, ...dailyEntries.map(entry => Number(entry.revision) || 0)) + 1;

    const entry = {
      id: previousEntry?.id || `diary-${activeSessionId || 'default'}-${dateKey}`,
      timestamp: previousEntry?.timestamp || timestamp,
      updatedAt: timestamp,
      dateKey,
      day,
      time,
      sessionId: activeSessionId,
      sessionTitle: activeSession?.title || '新剧情',
      userText,
      assistantText,
      turns,
      turnCount: turns.length,
      diaryText,
      revision,
      generatedBy: 'template',
    };
    setDiaryEntries(prev => [
      entry,
      ...normalizeDiaryEntries(prev).filter(item => !isSameDailyDiary(item, activeSessionId, dateKey, day) && item.id !== entry.id),
    ].slice(0, 120));
    void generateDiaryTextWithAI({
      memoryBook,
      day,
      turns,
      previousDiaryText,
      writtenAt: now,
      fallbackText: diaryText,
    }).then(generatedText => {
      setDiaryEntries(prev => prev.map(item => (
        item.id === entry.id && item.revision === revision
          ? { ...item, diaryText: generatedText, generatedBy: generatedText === diaryText ? 'template' : 'model' }
          : item
      )));
    });
  }, [activeSession?.memoryBook, activeSession?.memorySummary, activeSession?.title, activeSessionId, diaryEntries, generateDiaryTextWithAI, settings.customSystemPrompt, settings.userName]);

 const generatePlotOptions = async (messages) => {
      if (!messages || messages.length === 0) return; setIsGeneratingReplies(true); setSuggestedReplies([]);
      try {
        const historyText = messages.slice(-6).map(m => `${m.role === 'user' ? settings.userName : settings.aiName}: ${m.content}`).join('\n');
        const systemPrompt = "你是一个视觉小说(VN)游戏的选项生成器。请根据给定的对话历史，严格输出一个包含3个回复选项的JSON数组（仅包含字符串，不要任何其他解释，不要Markdown标记）。";
        const userPrompt = `为玩家（“${settings.userName}”）生成3个简短、符合语境且能够引导不同剧情走向的回复选项（比如包含温柔、吐槽、疑问等不同情绪）。\n\n对话历史：\n${historyText}\n\n请严格输出JSON数组格式，例如：["选项1", "选项2", "选项3"]`;
       const response = await fetch('/api/ai/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }], stream: false, temperature: settings.aiTemperature || 0.7 }) });
        if (!response.ok) throw new Error(`HTTP ${response.status} 错误`);
        const data = await response.json();
        
        let textContent = data.choices?.[0]?.message?.content || data.message || ""; 
        const arrayMatch = textContent.match(/\[\s*[\s\S]*\s*\]/);
        
        if (arrayMatch) {
            try {
                const replies = JSON.parse(arrayMatch[0]); 
                if (Array.isArray(replies)) setSuggestedReplies(replies.slice(0, 3));
            } catch (parseErr) {
                // Recover usable options from near-JSON model output.
                const fallbackMatch = arrayMatch[0].match(/"([^"\\]*(?:\\.[^"\\]*)*)"/g) || arrayMatch[0].match(/'([^'\\]*(?:\\.[^'\\]*)*)'/g);
                if (fallbackMatch) {
                    const replies = fallbackMatch.map(s => s.replace(/(^['"]|['"]$)/g, '').replace(/\\"/g, '"'));
                    setSuggestedReplies(replies.slice(0, 3));
                } else {
                    console.warn("选项推演底层解析完全失败:", textContent);
                }
            }
        } else {
            console.warn("选项推演解析失败，未找到数组结构:", textContent);
        }
      } catch (e) { console.warn("选项推演解析出错:", e); } finally { setIsGeneratingReplies(false); }
    };

  const generateStorySummary = async () => {
    if (!activeSession?.messages || activeSession.messages.length === 0) return; setIsGeneratingSummary(true);
    try {
      const historyText = activeSession.messages.map(m => `${m.role === 'user' ? settings.userName : settings.aiName}: ${m.content}`).join('\n');
      const prompt = `请用一段富有画面感和文学性的文字（约100字左右），总结以下这段视觉小说风格的剧情发展：\n\n${historyText}`;
      const response = await fetch('/api/ai/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], stream: false }) });
      const data = await response.json(); setStorySummary(data.choices?.[0]?.message?.content || "无法生成摘要。");
    } catch (e) { setStorySummary("摘要生成失败：" + e.message); } finally { setIsGeneratingSummary(false); }
  };

  const processAudioQueue = useCallback(() => {
    if (isPlayingTTSRef.current || ttsTaskQueueRef.current.length === 0) return;
    
    isPlayingTTSRef.current = true;
    const currentTask = ttsTaskQueueRef.current.shift();

    if (!activeAudioRef.current) activeAudioRef.current = new window.Audio();
    const audio = activeAudioRef.current;
    audio.preload = 'auto';
    audio.src = currentTask.url;
    audio.volume = ttsVolRef.current;
    audio.playbackRate = ttsRateRef.current || 1.0;
    audio.onplaying = () => {
      reportClientDiagnostic('TTS player', `playing: ${currentTask.text}`);
      startTtsLipSync(audio);
    };
    
    audio.onended = () => {
      reportClientDiagnostic('TTS player', `ended: ${currentTask.text}`);
      stopTtsLipSync();
      if (ttsPauseRef.current > 0) { 
        ttsTimeoutRef.current = setTimeout(() => { isPlayingTTSRef.current = false; processAudioQueue(); }, ttsPauseRef.current); 
      } else { 
        isPlayingTTSRef.current = false; processAudioQueue(); 
      } 
    };

    audio.onerror = (e) => {
      console.warn("TTS 音频流错误，可能后端推理异常或连接断开:", e);
      reportClientDiagnostic('TTS player', `error: ${currentTask.text}`);
      stopTtsLipSync();
      isPlayingTTSRef.current = false; processAudioQueue();
    };

    const playPromise = audio.play();
    if (playPromise !== undefined) {
        playPromise.catch(e => { 
          console.warn("TTS 播放被浏览器拦截或失败:", e); 
          reportClientDiagnostic('TTS player', `play rejected (${e.name || 'Error'}): ${currentTask.text}`);
          stopTtsLipSync();
          isPlayingTTSRef.current = false; processAudioQueue(); 
        });
    }
  }, [startTtsLipSync, stopTtsLipSync]);

  const enqueueTTS = useCallback((text) => {
    const safeText = sanitizeTtsText(text);
    if (!settings.ttsEnabled || !safeText || settings.workMode) return;
    try {
      for (const speechText of splitTtsText(safeText)) {
        const params = new URLSearchParams({
          text: speechText,
          language: 'JP',
          sdp_ratio: String(settings.ttsSdpRatio ?? 0.2),
          noise: String(settings.ttsNoise ?? 0.6),
          noisew: String(settings.ttsNoiseW ?? 0.8),
          length: String(settings.ttsLength ?? 1.0),
        });
        const url = `/api/tts?${params.toString()}`;

        ttsTaskQueueRef.current.push({ text: speechText, url });
      }
      processAudioQueue();
    } catch (error) {}
  }, [settings, processAudioQueue]);

  const translateAndEnqueueTTS = useCallback(async (chineseText, runId = ttsRunIdRef.current) => {
    const sourceText = displayedReplyText(chineseText);
    if (!settings.ttsEnabled || settings.workMode || !sourceText) return;

    try {
      const response = await fetch('/api/ai/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'tts-translation',
          stream: false,
          temperature: 0.3,
          messages: [
            {
              role: 'system',
              content: '你是日语语音朗读翻译器。把用户提供的中文角色台词翻译成自然、可朗读的日语口语。保留人物语气与称呼，省略括号中的动作描写。只输出日文朗读正文，不要输出中文、标签、解释或 Markdown。',
            },
            { role: 'user', content: sourceText },
          ],
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const voiceText = sanitizeTtsText(data.choices?.[0]?.message?.content || data.message || '');
      if (!voiceText) throw new Error('日文转换结果为空');
      if (!/[ぁ-ゖァ-ヺー]/.test(voiceText)) throw new Error('日文转换结果未包含可识别的日语假名');
      if (runId !== ttsRunIdRef.current) return;
      enqueueTTS(voiceText);
    } catch (error) {
      if (runId !== ttsRunIdRef.current) return;
      console.warn('TTS Japanese translation failed:', error);
      showToast('日语语音准备失败，请查看启动终端日志。', 'error', 5000);
    }
  }, [settings.ttsEnabled, settings.workMode, enqueueTTS, showToast]);

  const queueTtsTranslation = useCallback((text) => {
    const runId = ttsRunIdRef.current;
    ttsTranslationChainRef.current = ttsTranslationChainRef.current
      .catch(() => {})
      .then(() => translateAndEnqueueTTS(text, runId));
  }, [translateAndEnqueueTTS]);

  const queueReadyStreamingTts = useCallback((rawText, { flush = false } = {}) => {
    if (!settings.ttsEnabled || settings.workMode) return;
    const sourceText = softenTechnicalRoleplayText(displayedReplyText(rawText));
    const pendingText = sourceText.slice(ttsSourceCursorRef.current);
    const { chunks, consumed } = splitReadyTtsSegments(pendingText, {
      flush,
      maxChars: settings.ttsStreamingChunkChars ?? 80,
    });
    if (consumed > 0) {
      ttsSourceCursorRef.current += consumed;
    }
    for (const chunk of chunks) {
      queueTtsTranslation(chunk);
    }
  }, [settings.ttsEnabled, settings.workMode, settings.ttsStreamingChunkChars, queueTtsTranslation]);

 const clearTTSQueue = useCallback(() => {
    ttsRunIdRef.current += 1;
    ttsSourceCursorRef.current = 0;
    ttsTranslationChainRef.current = Promise.resolve();
    ttsTaskQueueRef.current = [];
    if (activeAudioRef.current) {
      activeAudioRef.current.onplaying = null;
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
      activeAudioRef.current.removeAttribute('src');
      activeAudioRef.current.load();
    }
    stopTtsLipSync();
    isPlayingTTSRef.current = false; if (ttsTimeoutRef.current) clearTimeout(ttsTimeoutRef.current); 
  }, [stopTtsLipSync]);

  const handleFileSelect = async (e) => {
    const files = Array.from(e.target.files); if (!files.length) return;
    let newFiles = [];
    for (let file of files) {
        if (file.type.startsWith('image/')) {
            const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = ev => res(ev.target.result); r.readAsDataURL(file); });
            newFiles.push({ type: 'image', name: file.name, data: dataUrl });
        } else {
            const text = await file.text();
            newFiles.push({ type: 'document', name: file.name, data: text });
        }
    }
    setSelectedFiles(prev => [...prev, ...newFiles]); e.target.value = '';
  };

  const triggerSendMessage = async (overrideText = null, isHidden = false) => {
    const targetText = overrideText !== null ? overrideText : (inputValue.trim() || (selectedFiles.length > 0 ? '请查看附件' : ''));
    if (!targetText && selectedFiles.length === 0) return; 
    if (!activeSessionId || isLoadingRef.current) return;
    
    isLoadingRef.current = true;
    setIsLoading(true);

    const userMessage = { role: 'user', content: targetText, files: isHidden ? [] : selectedFiles };
    if (overrideText === null) { setInputValue(''); setSelectedFiles([]); setSuggestedReplies([]); }
    clearTTSQueue();

    const currentHistory = activeSession?.messages || [];
    const uiMessages = isHidden ? [...currentHistory] : [...currentHistory, userMessage];
    const apiRequestHistory = isHidden ? [...currentHistory, userMessage] : [...currentHistory, userMessage];

    updateSessionMessages(activeSessionId, [...uiMessages, { role: 'assistant', content: '', isStreaming: settings.enableStreaming }], (uiMessages.length === 0 && overrideText === null) ? userMessage.content.slice(0, 15) : undefined);
    
	    try {
	      const useJapaneseVoiceOutput = settings.ttsEnabled && !settings.workMode;
      
      let finalSystemPrompt = [settings.customSystemPrompt, HUMANLIKE_ROLEPLAY_GUARD].filter(Boolean).join('\n\n');
      if (settings.worldviewText) { finalSystemPrompt += `\n\n【世界观与背景设定】\n${settings.worldviewText}`; }
      const now = new Date();
      const yyyy = now.getFullYear(); const mm = String(now.getMonth() + 1).padStart(2, '0'); const dd = String(now.getDate()).padStart(2, '0');
      const hh = String(now.getHours()).padStart(2, '0'); const min = String(now.getMinutes()).padStart(2, '0'); const ss = String(now.getSeconds()).padStart(2, '0');
      const timeString = `${yyyy}/${mm}/${dd} ${hh}:${min}:${ss}`;

      let systemStatusInjection = `\n\n【系统实时状态】\n当前现实时间：${timeString}\n`;
      const activeMemos = memos.filter(m => !m.isDone);
      if (activeMemos.length > 0) { systemStatusInjection += `玩家当前的备忘录/日程安排如下：\n${activeMemos.map(m => `- ${m.date ? '['+new Date(m.date).toLocaleString()+'] ' : ''}${m.text}`).join('\n')}\n(请作为智能助手在对话中适时提醒，或者结合这些日程进行合理互动。)\n`; }
      const activeMemoryText = formatMemoryBookForPrompt(activeSession?.memoryBook, activeSession?.memorySummary);
      if (activeMemoryText) { systemStatusInjection += `\n【长期记忆档案(重要前情提要)】\n${activeMemoryText}\n(请牢记以上你们之前对话总结的设定与重要事件)\n`; }
      const recentDiaryText = formatRecentDiaryForPrompt(diaryEntries, activeSessionId);
      if (recentDiaryText) { systemStatusInjection += `\n【近期日记回想】\n${recentDiaryText}\n(这些是${settings.aiName}对过往对话留下的主观感受，可用于延续情绪、称呼、关系和未说出口的想法。)\n`; }
      const relevantRecallText = buildRelevantRecallContext({
        query: targetText,
        memoryBook: activeSession?.memoryBook,
        memorySummary: activeSession?.memorySummary,
        diaryEntries,
        sessionId: activeSessionId,
      });
      if (relevantRecallText) {
        systemStatusInjection += `\n【相关回忆检索】\n${relevantRecallText}\n(这些是系统按当前话题召回的片段，只作为自然延续参考；不要在回复中提到检索过程。)\n`;
      }
      if (activeMemoryText || recentDiaryText || relevantRecallText) {
        systemStatusInjection += `\n【延续性回应要求】\n回复时请自然参考长期记忆、近期日记和相关回忆，让当前回应承接之前发生过的事、关系变化和${settings.aiName}自己的想法。不要机械复述记忆，不要说“根据记忆/日记/检索”。\n`;
      }
      
      systemStatusInjection += `\n【自动日程管理指令 (最高优先级)】\n如果玩家在对话中明确要求你“几分钟/几小时后提醒我”或安排未来某个时间的日程，你必须用自然的语气答应下来。并且，**必须在你回复内容的最末尾，另起一行输出以下隐藏 JSON 标签格式**，系统会拦截它为你定闹钟：\n<ADD_MEMO>{"time": "YYYY/MM/DD HH:mm:ss", "text": "要提醒的简短事项"}</ADD_MEMO>\n注意：请根据当前时间(${timeString})精准计算出目标时间。绝不要向玩家透露这个标签和这套机制！`;

      finalSystemPrompt += systemStatusInjection;
      
      if (settings.workMode) { finalSystemPrompt += `\n\n【系统最高指令：工作/编程模式已开启】\n请你完全无视前文中关于“简短回答”、“字数限制”、“二次元口癖”等娱乐性要求。请以极其专业、详尽的态度解答问题。如果涉及代码编写，请务必输出完整且包含注释的完整代码块，绝对不要因为长度而截断或省略！`; }
		      if (useJapaneseVoiceOutput) { finalSystemPrompt += '\n\n【界面显示指令】请直接使用中文回复玩家。语音日译由系统在回复完成后独立处理，你不要输出 <TEXT>、<VOICE>、日文翻译稿或关于翻译的说明。'; }
      
      const apiMessages = [{ role: 'system', content: finalSystemPrompt }, ...apiRequestHistory.map(m => { 
        if (m.files && m.files.length > 0 && m.role === 'user') { 
            let contentArray = [{ type: 'text', text: m.content }];
            let docText = "";
            m.files.forEach(f => {
                if (f.type === 'image') contentArray.push({ type: 'image_url', image_url: { url: f.data } });
                else docText += `\n--- 附件文档: ${f.name} ---\n${f.data}\n`;
            });
            if (docText) contentArray[0].text += `\n\n【用户提供的附件文档内容】：${docText}`;
            return { role: m.role, content: contentArray }; 
        } 
        return { role: m.role, content: m.content }; 
      })];
	      const response = await fetch('/api/ai/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose: 'chat', messages: apiMessages, stream: settings.enableStreaming, temperature: settings.aiTemperature || 0.7 }) });
      if (!response.ok) throw new Error(`HTTP ${response.status} 错误`);

	      if (settings.enableStreaming) {
	        let networkDone = false, networkError = null, fullContentBuffer = "", displayedContent = "";
	        const effectiveSpeed = settings.workMode ? Math.max(5, settings.typingSpeed / 3) : settings.typingSpeed;

        const typeInterval = setInterval(() => {
          let effectiveBuffer = fullContentBuffer;
          const memoIdx = effectiveBuffer.indexOf('<ADD_MEMO');
          if (memoIdx !== -1) {
              effectiveBuffer = effectiveBuffer.substring(0, memoIdx);
          }

	          const targetDisplayText = softenTechnicalRoleplayText(displayedReplyText(effectiveBuffer));
          if (displayedContent.length < targetDisplayText.length) {
            displayedContent += targetDisplayText[displayedContent.length]; updateSessionMessages(activeSessionId, [...uiMessages, { role: 'assistant', content: displayedContent, isStreaming: true }]);
          } else if (networkDone) {
            clearInterval(typeInterval); isLoadingRef.current = false; setIsLoading(false);
            if (networkError) { showToast(`流式中断: ${networkError.message}`, "error"); updateSessionMessages(activeSessionId, [...uiMessages, { role: 'assistant', content: displayedContent + `\n[连接中断]`, isError: true }]); } 
            else {
              const finalMessages = [...uiMessages, { role: 'assistant', content: targetDisplayText.trim() || displayedContent }]; updateSessionMessages(activeSessionId, finalMessages); recordDiaryAfterReply(finalMessages); if (settings.enablePlotOptions) generatePlotOptions(finalMessages);
              if (settings.enableMemory && finalMessages.length >= settings.memoryInterval) { triggerMemoryCompression(activeSessionId, finalMessages, activeSession?.memoryBook || activeSession?.memorySummary); }
            }
          }
        }, effectiveSpeed);

        try {
          const reader = response.body.getReader(); const decoder = new TextDecoder('utf-8'); let done = false, tempBuffer = "";
          while (!done) {
            const { value, done: readerDone } = await reader.read(); done = readerDone;
            if (value) {
              tempBuffer += decoder.decode(value, { stream: true }); const lines = tempBuffer.split('\n'); tempBuffer = lines.pop();
              for (const line of lines) {
                const trimmedLine = line.trim();
                if (trimmedLine.startsWith('data: ') && trimmedLine !== 'data: [DONE]') {
                  try { 
                    const data = JSON.parse(trimmedLine.slice(6)); 
		                    if (data.choices?.[0]?.delta?.content) {
		                       const deltaText = data.choices[0].delta.content;
		                       fullContentBuffer += deltaText;
                           if (useJapaneseVoiceOutput) queueReadyStreamingTts(fullContentBuffer);
		                    }
                  } catch (e) {}
                }
              }
            }
          }
	        } catch (err) { networkError = err; } finally {
	          networkDone = true;
		          if (useJapaneseVoiceOutput) queueReadyStreamingTts(fullContentBuffer, { flush: true });
	          const memoMatch = fullContentBuffer.match(/<ADD_MEMO>([\s\S]*?)(?:<\/ADD_MEMO>|$)/i);
          if (memoMatch) {
             try {
                 const memoData = JSON.parse(memoMatch[1].trim());
                 if (memoData.time && memoData.text) {
                     const memoDate = new Date(memoData.time);
                     if (!isNaN(memoDate.getTime())) {
                         setMemos(prev => [{ id: Date.now().toString(), text: memoData.text, date: memoData.time, isDone: false, hasReminded: false }, ...prev]);
                         showToast(`已自动为您添加日程: ${memoData.text}`, "success");
                     }
                 }
             } catch(e) { console.log("解析自动备忘录JSON失败", e); }
          }
          resetProactiveTimer();
        }

      } else {
        const data = await response.json(); if (data.error) throw new Error(data.error.message || 'API 返回错误');
        let assistantContent = data.choices?.[0]?.message?.content || data.message || "";
        
        const memoMatch = assistantContent.match(/<ADD_MEMO>([\s\S]*?)(?:<\/ADD_MEMO>|$)/i);
        if (memoMatch) {
             try {
                 const memoData = JSON.parse(memoMatch[1].trim());
                 if (memoData.time && memoData.text) {
                     const memoDate = new Date(memoData.time);
                     if (!isNaN(memoDate.getTime())) {
                         setMemos(prev => [{ id: Date.now().toString(), text: memoData.text, date: memoData.time, isDone: false, hasReminded: false }, ...prev]);
                         showToast(`已自动为您添加日程: ${memoData.text}`, "success");
                     }
                 }
             } catch(e) { console.log("解析自动备忘录JSON失败", e); }
        }
        
	        const displayContent = softenTechnicalRoleplayText(displayedReplyText(assistantContent));
	        const finalMessages = [...uiMessages, { role: 'assistant', content: displayContent }]; updateSessionMessages(activeSessionId, finalMessages); recordDiaryAfterReply(finalMessages);
		        if (useJapaneseVoiceOutput) queueTtsTranslation(displayContent);
        if (settings.enablePlotOptions) generatePlotOptions(finalMessages); isLoadingRef.current = false; setIsLoading(false);
        if (settings.enableMemory && finalMessages.length >= settings.memoryInterval) { triggerMemoryCompression(activeSessionId, finalMessages, activeSession?.memoryBook || activeSession?.memorySummary); }
        resetProactiveTimer();
      }
    } catch (error) { 
        showToast(`发送失败: ${error.message}`, "error"); 
        updateSessionMessages(activeSessionId, [...uiMessages, { role: 'assistant', content: `[系统错误]: ${error.message}`, isError: true }]); 
        isLoadingRef.current = false; 
        setIsLoading(false); 
    }
  };
  const handleSendMessage = () => triggerSendMessage();

  const updateSessionMessages = (id, newMessages, newTitle) => {
    setSessions(prev => prev.map(s => s.id === id ? { ...s, messages: newMessages, title: newTitle || s.title } : s));
  };

  const handleKeyDown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessage(); } };

  const handleStartGame = () => {
    const startNewGame = () => {
      createNewSession();
      setAppMode('game');
    };

    if (activeSession?.messages?.length > 0) {
      setConfirmDialog({
        isOpen: true,
        text: '开始新剧情会清空当前未保存的对话进度。\n系统不会自动保存，请先手动保存需要保留的内容。',
        confirmText: '直接开始',
        cancelText: '先去保存',
        onConfirm: () => {
          closeConfirmDialog();
          startNewGame();
        },
        onCancel: () => {
          closeConfirmDialog();
          openSaveLoad('save', 'game');
        },
      });
      return;
    }

    startNewGame();
  };

  const handleContinueGame = () => { setAppMode('game'); };

  const handleExitGame = () => {
    setConfirmDialog({
      isOpen: true,
      text: '确定要退出游戏吗？\n当前未保存的进度将会丢失！',
      onConfirm: () => {
        setConfirmDialog({ isOpen: false, text: '', onConfirm: null });
        const notifyHostShutdown = () => {
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/shutdown', new Blob(['{}'], { type: 'application/json' }));
          } else {
            fetch('/api/shutdown', { method: 'POST', keepalive: true }).catch(() => {});
          }
        };
        try {
          window.open('', '_self');
          window.close();
        } catch {}
        notifyHostShutdown();
        showToast("已下达退出指令，若窗口未关闭请手动关闭浏览器页签。", "info");
      },
    });
  };

 const handleReturnToTitle = () => {
    if (appMode === 'title') {
      if (isSaveLoadUIOpen) { closeSaveLoad(); return; }
      if (isSettingsOpen) { requestCloseSettings(); return; }
      return;
    }
    setConfirmDialog({ isOpen: true, text: '确定要返回标题画面吗？\n当前未保存的对话进度将会丢失！', onConfirm: () => { 
        setAppMode('title'); 
        settingsSnapshotRef.current = null;
        setIsSettingsOpen(false); 
        closeSaveLoad();
        setIsMemoOpen(false); 
        setIsMemoryOpen(false);
        setIsDiaryOpen(false);
        setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); 
        clearTTSQueue(); 
        setActivePluginUI(null);
        window.dispatchEvent(new CustomEvent('gwc-force-stop-plugin'));
    } });
  };

  useEffect(() => {
    // 统一管控退出逻辑堆栈
    const handleBackAction = () => {
        if (confirmDialog.isOpen) { if (confirmDialog.onCancel) confirmDialog.onCancel(); else setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); return; }
        if (editingSlotId !== null) { setEditingSlotId(null); return; }
        if (isBgMenuOpen || isExpressionMenuOpen || isModelMenuOpen) { setIsBgMenuOpen(false); setIsExpressionMenuOpen(false); setIsModelMenuOpen(false); return; }
        if (visualAdjustMode) { handleExitVisualAdjust(); return; }
        if (isDiaryOpen) { setIsDiaryOpen(false); return; }
        if (isMemoryOpen) { setIsMemoryOpen(false); return; }
        if (isMemoOpen) { setIsMemoOpen(false); return; }
        if (isSettingsOpen) { requestCloseSettings(); return; }
        if (isSaveLoadUIOpen) { closeSaveLoad(); return; }
        if (isLogOpen) { setIsLogOpen(false); return; }
        const mapOverlay = document.getElementById('sm-player-map-overlay'); if (mapOverlay) { mapOverlay.remove(); return; }
        if (appMode === 'game' || appMode === 'title') { openSettingsPanel(); return; }
    };

    const handleGlobalKeyDown = (e) => { if (e.key === 'Escape') handleBackAction(); };
    
    const handlePopState = () => {
        window.history.pushState({ app: 'gwc_back_guard' }, document.title, window.location.href);
        handleBackAction();
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('popstate', handlePopState);
    
    if (!window.history.state || window.history.state.app !== 'gwc_back_guard') {
        window.history.pushState({ app: 'gwc_back_guard' }, document.title, window.location.href);
    }

    return () => { window.removeEventListener('keydown', handleGlobalKeyDown); window.removeEventListener('popstate', handlePopState); };
  }, [confirmDialog, editingSlotId, isBgMenuOpen, isExpressionMenuOpen, isModelMenuOpen, visualAdjustMode, isDiaryOpen, isMemoryOpen, isMemoOpen, isSettingsOpen, isSaveLoadUIOpen, isLogOpen, appMode, handleExitVisualAdjust, requestCloseSettings, closeSaveLoad, openSettingsPanel]);

  const isTitleAppearancePreview = visualAdjustMode === 'title_layout';
  const titleRenderSettings = isTitleAppearancePreview ? titleEditSettings : settings;
  const titleMenuStyle = titleRenderSettings.titleMenuStyle || 'minimal';
  const titleMenuAlign = titleRenderSettings.titleMenuAlign || 'left';
  const titleMenuAlignClass = {
    left: 'items-start text-left',
    center: 'items-center text-center',
    right: 'items-end text-right',
  }[titleMenuAlign] || 'items-start text-left';
  const titleMenuButtonClass = {
    minimal: 'px-0 py-1 bg-transparent hover:bg-transparent',
    glass: 'px-6 py-2 rounded-full bg-black/25 border border-white/35 backdrop-blur-md hover:bg-white/20',
    frame: 'px-5 py-2 border-l-4 bg-black/10 hover:bg-black/25',
    solid: 'px-6 py-2 rounded-md bg-white/85 hover:bg-white shadow-lg',
  }[titleMenuStyle] || 'px-0 py-1 bg-transparent hover:bg-transparent';
  const titleMenuBackgroundColor = titleMenuStyle === 'minimal'
    ? 'transparent'
    : hexToRgba(titleRenderSettings.titleMenuBgColor || (titleMenuStyle === 'solid' ? '#ffffff' : '#000000'), titleRenderSettings.titleMenuBgOpacity ?? (titleMenuStyle === 'solid' ? 0.85 : 0.25));
  const titleMenuButtonStyle = {
    color: titleMenuStyle === 'solid' ? (titleRenderSettings.titleMenuAccentColor || '#1e3a8a') : (titleRenderSettings.titleMenuColor || '#ffffff'),
    borderColor: titleRenderSettings.titleMenuAccentColor || '#60a5fa',
    backgroundColor: titleMenuBackgroundColor,
  };
  const mainTitleShadow = `0 0 ${titleRenderSettings.mainTitleShadowBlur ?? 10}px ${titleRenderSettings.mainTitleShadowColor || '#1e3a8a'}, 0 5px 5px rgba(0,0,0,0.45)`;
  const subTitleShadow = `0 0 ${titleRenderSettings.subTitleShadowBlur ?? 8}px ${titleRenderSettings.subTitleShadowColor || '#000000'}, 0 2px 4px rgba(0,0,0,0.65)`;

  // Wait for data from the host service before rendering user state.
  if (isCoreLoading) {
    return (
      <div className="fixed inset-0 bg-[#2c2b29] flex flex-col items-center justify-center text-[#e6d5b8] z-50">
        <div className="w-12 h-12 border-4 border-[#ba3f42] border-t-transparent rounded-full animate-spin mb-4"></div>
        <h2 className="text-xl font-bold tracking-widest">正在从电脑端加载数据...</h2>
      </div>
    );
  }
 return (
    <div className="relative h-screen w-full bg-slate-900 overflow-hidden font-sans select-none" onClick={() => { setIsBgMenuOpen(false); setIsExpressionMenuOpen(false); setIsModelMenuOpen(false); }}>
      <style dangerouslySetInnerHTML={{__html: `.hide-scrollbar::-webkit-scrollbar { display: none; } .hide-scrollbar { -ms-overflow-style: none; scrollbar-width: none; } .text-outline-blue { text-shadow: -1px -1px 0 #1e3a8a, 1px -1px 0 #1e3a8a, -1px 1px 0 #1e3a8a, 1px 1px 0 #1e3a8a; } .light-scrollbar::-webkit-scrollbar { width: 8px; } .light-scrollbar::-webkit-scrollbar-track { background: rgba(0,0,0,0.05); border-radius: 4px;} .light-scrollbar::-webkit-scrollbar-thumb { background: #d9c5b2; border-radius: 4px; } .light-scrollbar::-webkit-scrollbar-thumb:hover { background: #ba3f42; } .clip-polygon { clip-path: polygon(0 0, 100% 0, 85% 100%, 0% 100%); }
      
      /* ✨ ATRI Theme Native Core Styles */
      .atri-header::after { content: 'HELP Window'; position: absolute; right: 120px; top: 0px; width: 250px; height: 50px; background: rgba(255, 255, 255, 0.2); border-left: 1px solid rgba(255, 255, 255, 0.6); border-right: 1px solid rgba(255, 255, 255, 0.6); border-bottom: 1px solid rgba(255, 255, 255, 0.6); padding: 5px 15px; font-size: 0.75rem; color: white; font-weight: bold; pointer-events: none; background-image: linear-gradient(rgba(255,255,255,0.25) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.25) 1px, transparent 1px); background-size: 15px 15px; z-index: 0; }
      @media screen and (max-width: 800px) { .atri-header::after { display: none; } }
      .atri-tab-btn::before { content: ''; position: absolute; top: 0; bottom: 0; left: -8px; right: -8px; background: #74c1f0; transform: skewX(-25deg); z-index: -1; border-right: 2px solid rgba(255, 255, 255, 0.5); transition: all 0.2s ease; }
      .atri-tab-btn.active-tab::before { background: white; border-right: none; }
      .atri-container .bg-white\\/60 { background: rgba(255,255,255,0.4) !important; border: 1px solid rgba(255,255,255,0.6) !important; box-shadow: 0 4px 15px rgba(0,0,0,0.05) !important; }
      .atri-container .text-\\[\\#4a4036\\] { color: #1e3a8a !important; }
      .atri-container h3.text-\\[\\#ba3f42\\] { color: #1a5c9a !important; font-size: 1.15rem !important; position: relative !important; padding-left: 24px !important; }
      .atri-container h3.text-\\[\\#ba3f42\\]::before { content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 8px; height: 8px; background-color: #60a5fa; box-shadow: 5px 5px 0 #3b82f6, 5px -5px 0 #93c5fd; }
      .atri-container label.text-\\[\\#ba3f42\\] { color: #1a5c9a !important; font-weight: 900 !important; }
      .atri-container label.text-\\[\\#ba3f42\\] span.text-sm { display: none !important; }
      .atri-container .text-\\[\\#7a6b5d\\] { color: #475569 !important; }
      .atri-container input[type="file"] { color: #1e3a8a !important; font-weight: bold !important; }
      .atri-container input[type="file"]::file-selector-button { background-color: #5ab4ed !important; color: white !important; border: none !important; border-radius: 9999px !important; padding: 0.4rem 1.2rem !important; font-weight: bold !important; cursor: pointer !important; transition: all 0.2s !important; margin-right: 1rem !important; box-shadow: 0 2px 4px rgba(90, 180, 237, 0.3) !important; }
      .atri-container input[type="file"]::file-selector-button:hover { background-color: #3ea3e6 !important; transform: translateY(-1px) !important; }
      .atri-container .bg-white\\/60 button[class*="text-white"], .atri-container .bg-white\\/60 label[class*="text-white"], .atri-container .bg-white\\/60 button[class*="bg-\\[\\#"], .atri-container .bg-white\\/60 label[class*="bg-\\[\\#"] { background-color: #5ab4ed !important; color: white !important; border: none !important; box-shadow: 0 2px 6px rgba(90, 180, 237, 0.3) !important; }
      .atri-container .bg-white\\/60 button[class*="text-white"]:hover, .atri-container .bg-white\\/60 label[class*="text-white"]:hover, .atri-container .bg-white\\/60 button[class*="bg-\\[\\#"]:hover, .atri-container .bg-white\\/60 label[class*="bg-\\[\\#"]:hover { background-color: #3ea3e6 !important; transform: translateY(-1px) !important; }
      .atri-container .bg-\\[\\#e8decb\\] { background: transparent !important; box-shadow: none !important; padding: 0 !important; gap: 2px !important; border-radius: 0 !important; }
      .atri-container .bg-\\[\\#e8decb\\] button { border-radius: 0 !important; padding: 6px 36px !important; box-shadow: none !important; font-size: 0.8rem !important; }
      .atri-container .bg-\\[\\#e8decb\\] button.bg-\\[\\#ba3f42\\] { background: #5ab4ed !important; color: white !important; }
      .atri-container .bg-\\[\\#e8decb\\] button.text-\\[\\#7a6b5d\\] { background: #d1d5db !important; color: white !important; }
      .atri-container .bg-white\\/60 button.text-red-500 { background: transparent !important; box-shadow: none !important; color: #ef4444 !important; }
      `}} />
 
      {toast.visible && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-[99999] transition-all duration-300 pointer-events-auto">
          <div className={`px-6 py-4 rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.5)] flex items-start gap-3 backdrop-blur-md max-w-lg w-max ${toast.type === 'error' ? 'bg-red-950/90 border border-red-500/50 text-red-50' : toast.type === 'success' ? 'bg-emerald-950/90 border border-emerald-500/50 text-emerald-50' : 'bg-indigo-950/90 border border-indigo-500/50 text-indigo-50'}`}>
            {toast.type === 'error' ? <AlertCircle className="shrink-0 mt-0.5" size={18}/> : toast.type === 'success' ? <CheckCircle className="shrink-0 mt-0.5" size={18}/> : <Info className="shrink-0 mt-0.5" size={18}/>}
            <p className="text-sm font-medium whitespace-pre-wrap leading-relaxed">{toast.message}</p>
            <button onClick={() => setToast(prev => ({...prev, visible: false}))} className="ml-2 text-white/50 hover:text-white"><X size={16} /></button>
          </div>
        </div>
      )}
      {confirmDialog.isOpen && (
        <div className="fixed inset-0 z-[100000] bg-black/60 flex items-center justify-center backdrop-blur-sm pointer-events-auto">
           <div className="bg-[#fdfaf5] text-[#4a4036] p-8 rounded-xl border-2 border-[#d9c5b2] shadow-[0_20px_60px_rgba(0,0,0,0.8)] max-w-md w-[92vw] transform transition-all">
              <div className="flex items-center gap-3 mb-6 text-[#ba3f42]"><AlertCircle size={28} /><h3 className="font-bold text-xl tracking-widest">系统确认</h3></div>
              <p className="mb-10 text-[#7a6b5d] font-bold whitespace-pre-wrap leading-relaxed text-sm">{confirmDialog.text}</p>
              <div className="flex justify-end gap-3 overflow-x-auto">
                 <button className="px-6 py-2.5 bg-[#e8decb] hover:bg-[#d9c5b2] text-[#4a4036] rounded-full text-sm font-bold transition-colors whitespace-nowrap shrink-0" onClick={() => { if(confirmDialog.onCancel) confirmDialog.onCancel(); else setConfirmDialog({ isOpen: false, text: '', onConfirm: null }); }}>{confirmDialog.cancelText || '取消'}</button>
                 {confirmDialog.thirdButton && (<button className="px-6 py-2.5 bg-amber-500 hover:bg-amber-400 text-white rounded-full text-sm font-bold transition-colors shadow-lg whitespace-nowrap shrink-0" onClick={confirmDialog.thirdButton.onClick}>{confirmDialog.thirdButton.text}</button>)}
                 {confirmDialog.onConfirm && <button className="px-6 py-2.5 bg-[#ba3f42] hover:bg-[#d64b4f] text-white rounded-full text-sm font-bold transition-colors shadow-lg whitespace-nowrap shrink-0" onClick={confirmDialog.onConfirm}>{confirmDialog.confirmText || '确定执行'}</button>}
              </div>
           </div>
        </div>
      )}
      {isMemoOpen && !visualAdjustMode && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-[100000] flex flex-col font-sans transition-opacity pointer-events-auto items-center justify-center">
           <div className="bg-[#fdfaf5] w-[90%] max-w-2xl max-h-[85vh] rounded-2xl overflow-hidden flex flex-col shadow-[0_20px_60px_rgba(0,0,0,0.5)] border-2 border-[#d9c5b2]">
              <div className="flex justify-between items-center p-4 border-b-2 border-dashed border-[#e6d5b8] bg-[#efe6d5] shrink-0">
                 <h3 className="font-black text-[#ba3f42] text-lg flex items-center gap-2"><FileText size={20}/> 备忘录与日程设定</h3>
                 <button onClick={() => setIsMemoOpen(false)} className="text-[#7a6b5d] hover:text-[#ba3f42] transition-colors"><X size={24}/></button>
              </div>
              <div className="p-6 flex-1 overflow-y-auto light-scrollbar">
                 <div className="flex flex-col md:flex-row gap-3 mb-6 bg-white p-4 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <input type="datetime-local" value={newMemoDate} onChange={e=>setNewMemoDate(e.target.value)} className="bg-[#fdfaf5] border border-[#d9c5b2] rounded-lg px-3 py-2 outline-none text-sm text-[#4a4036] focus:border-[#ba3f42] shrink-0"/>
                    <input type="text" value={newMemoText} onChange={e=>setNewMemoText(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleAddMemo()} placeholder="输入新的备忘或日程安排..." className="flex-1 bg-[#fdfaf5] border border-[#d9c5b2] rounded-lg px-3 py-2 outline-none text-sm text-[#4a4036] focus:border-[#ba3f42]"/>
                    <button onClick={handleAddMemo} className="bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white px-5 py-2 rounded-lg font-bold shadow-md transition-colors flex items-center justify-center"><Plus size={18}/></button>
                 </div>
                 <div className="space-y-3">
                    {memos.length === 0 ? <p className="text-center text-[#a89578] py-12 font-bold opacity-60">暂无任何备忘事项</p> : memos.map(m => (
                       <div key={m.id} className={`flex justify-between items-center p-4 rounded-xl border transition-all ${m.isDone ? 'bg-black/5 border-transparent opacity-60' : 'bg-white border-[#e6d5b8] shadow-sm'}`}>
                          <div className="flex flex-col"><span className={`text-sm font-bold ${m.isDone ? 'line-through text-[#a89578]' : 'text-[#4a4036]'}`}>{m.text}</span>{m.date && <span className="text-xs text-[#ba3f42] mt-1.5 flex items-center gap-1"><Clock size={12}/> {new Date(m.date).toLocaleString()}</span>}</div>
                          <div className="flex gap-2 shrink-0">
                             <button onClick={() => toggleMemoDone(m.id)} className={`p-2 rounded-lg transition-colors ${m.isDone ? 'text-blue-500 hover:bg-blue-50' : 'text-emerald-500 hover:bg-emerald-50'}`} title={m.isDone ? "标记为未完成" : "标记为已完成"}><CheckCircle size={20}/></button>
                             <button onClick={() => deleteMemo(m.id)} className="p-2 text-red-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors" title="删除记录"><Trash2 size={20}/></button>
                          </div>
                       </div>
                    ))}
                 </div>
              </div>
           </div>
        </div>
      )}

      {isMemoryOpen && !visualAdjustMode && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-md z-40 flex items-center justify-center p-4 pointer-events-auto">
          <div className="bg-[#fdfaf5] w-full max-w-4xl max-h-[88vh] rounded-2xl shadow-2xl border-4 border-[#e6d5b8] flex flex-col overflow-hidden">
            <div className="p-5 bg-[#8dc3f0] border-b-4 border-[#5ab4ed] flex justify-between items-center shrink-0">
              <h3 className="font-black text-white text-lg flex items-center gap-2 drop-shadow-md"><BookOpen size={20}/> 长期记忆</h3>
              <button onClick={() => setIsMemoryOpen(false)} className="text-white/80 hover:text-white transition-colors"><X size={24}/></button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto light-scrollbar space-y-5">
              <input ref={memoryImportInputRef} type="file" accept=".json,.txt,application/json,text/plain" hidden onChange={handleImportMemory} />
              <div className="flex flex-wrap gap-2">
                <button onClick={handleOrganizeMemoryNow} disabled={isCompressingMemory} className="px-3 py-1.5 bg-[#4fa0d8] hover:bg-[#5db4f0] disabled:bg-[#d9c5b2] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><RefreshCw size={14} className={isCompressingMemory ? 'animate-spin' : ''}/> 立即整理</button>
                <button onClick={handleExportMemory} className="px-3 py-1.5 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Download size={14}/> 导出记忆</button>
                <button onClick={() => memoryImportInputRef.current?.click()} className="px-3 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Upload size={14}/> 导入记忆</button>
                <button onClick={() => saveActiveMemoryToHost()} className="px-3 py-1.5 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Save size={14}/> 保存到目录</button>
                <button onClick={handleClearMemory} className="px-3 py-1.5 bg-white hover:bg-red-50 text-red-500 border border-red-200 text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors"><Trash2 size={14}/> 清空</button>
              </div>
              <textarea value={activeMemoryDisplay} onChange={e => handleMemorySummaryChange(e.target.value)} placeholder="暂无长期记忆。对话后可点击立即整理，或在系统设置中开启自动记忆归档。" className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] font-bold leading-relaxed rounded-lg px-4 py-3 outline-none shadow-inner focus:border-[#ba3f42] min-h-[320px] text-sm resize-y" />
            </div>
          </div>
        </div>
      )}

      {isDiaryOpen && !visualAdjustMode && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-md z-40 flex items-center justify-center p-4 pointer-events-auto">
          <div className="bg-[#fdfaf5] w-full max-w-5xl max-h-[88vh] rounded-2xl shadow-2xl border-4 border-[#e6d5b8] flex flex-col overflow-hidden">
            <div className="p-5 bg-[#8dc3f0] border-b-4 border-[#5ab4ed] flex justify-between items-center shrink-0">
              <h3 className="font-black text-white text-lg flex items-center gap-2 drop-shadow-md"><Calendar size={20}/> 每日日记</h3>
              <button onClick={() => setIsDiaryOpen(false)} className="text-white/80 hover:text-white transition-colors"><X size={24}/></button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto light-scrollbar space-y-5">
              {diaryEntries.length === 0 ? (
                <p className="text-center text-[#a89578] py-12 font-bold opacity-70">暂无日记。当天发生对话后会持续整理为一篇日记。</p>
              ) : (
                <div className="space-y-3">
                  {diaryEntries.map(entry => {
                    const turns = entry.turns?.length ? entry.turns : collectDiaryTurns(entry);
                    const diaryText = entry.diaryText || buildDailyDiaryText({
                      userName: settings.userName,
                      customPrompt: settings.customSystemPrompt,
                      memoryBook: normalizeMemoryBook(activeSession?.memoryBook, activeSession?.memorySummary),
                      day: entry.day,
                      turns,
                      writtenAt: entry.updatedAt || entry.timestamp || entry.time,
                    });
                    const turnCount = entry.turnCount || turns.length || 1;
                    return (
                      <div key={entry.id} className="bg-white border border-[#e6d5b8] rounded-xl p-4 shadow-sm">
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-3">
                          <div className="font-black text-[#ba3f42] text-sm">{entry.day}</div>
                          <div className="text-xs text-[#7a6b5d] font-bold">{entry.time} · {entry.sessionTitle} · {turnCount}段对话</div>
                        </div>
                        <p className="text-sm md:text-base text-[#4a4036] font-bold leading-relaxed whitespace-pre-wrap">{diaryText}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className={`absolute top-4 right-6 z-[9000] transition-opacity duration-1000 ${bgmToast.visible ? 'opacity-100' : 'opacity-0'} pointer-events-none`}><span className="text-[10px] text-white/40 bg-black/20 px-3 py-1 rounded-full backdrop-blur-sm tracking-wider">♪ {bgmToast.name}</span></div>

      {/* ✨ 背景图层支持原生插件接管 (已修复重复渲染) */}
      <div className="absolute inset-0 bg-cover z-0 transition-all duration-1000" style={{ 
          backgroundImage: (activePluginUI && pluginDialog.bgUrl) ? `url(${pluginDialog.bgUrl})` : (activeBgUrl ? `url(${activeBgUrl})` : 'none'), 
          backgroundColor: (activePluginUI && pluginDialog.bgUrl) ? 'transparent' : (activeBgUrl ? 'transparent' : (appMode === 'title' ? (titleRenderSettings.titleFallbackColor || '#1e1b4b') : '#1e1b4b')),
          backgroundPosition: (appMode === 'title' && localTitleBgImage) ? `calc(50% + ${titleRenderSettings.titleBgOffsetX || 0}px) calc(50% + ${titleRenderSettings.titleBgOffsetY || 0}px)` : 'center'
        }}>
        {!activeBgUrl && (!activePluginUI || !pluginDialog.bgUrl) && <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,_rgba(255,255,255,0.1),_transparent_70%)]" />}
      </div>
      {appMode === 'title' && (titleRenderSettings.titleOverlayOpacity ?? 0) > 0 && (
        <div className="absolute inset-0 z-[1] pointer-events-none transition-colors duration-300" style={{ backgroundColor: hexToRgba(titleRenderSettings.titleOverlayColor || '#000000', titleRenderSettings.titleOverlayOpacity ?? 0) }} />
      )}

      {/* ✨ 剧本模式专属的原生立绘图层 (已接入原生预览悬浮窗机制) */}
      {activePluginUI && pluginDialog.spriteUrl && (
          <div className="absolute inset-0 flex items-end justify-center pointer-events-none z-[15]">
             <img 
               src={pluginDialog.spriteUrl}
               style={{ 
                 transform: `translate(${settings.storySpriteX || 0}px, ${settings.storySpriteY || 0}px) scale(${settings.storySpriteScale || 1.0})`, 
                 transformOrigin: 'bottom center', 
                 transition: 'all 0.3s ease',
                 filter: 'none'
               }} 
               className="max-h-[140%] object-contain"
               alt="sprite" 
             />
          </div>
      )}

      {/* ✨ 核心修复：当处于故事模式时，原生 Live2D 容器必须彻底透明并失去交互，彻底解决立绘重叠！ */}
      <div ref={containerRef} className={`absolute inset-0 z-10 overflow-hidden ${activePluginUI ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'} transition-opacity duration-300`}>
        {live2dStatus && !settings.enableNoLive2DMode && (<div className="absolute bottom-8 left-8 flex items-center justify-center text-white/70 pointer-events-none drop-shadow-md z-30"><span className="bg-black/60 px-4 py-2 rounded-lg backdrop-blur-sm text-xs tracking-widest border border-white/10">{live2dStatus}</span></div>)}
        <canvas ref={canvasRef} className="w-full h-full block pointer-events-none" />
        {visualAdjustMode === 'model' && modelEditSettings.enableMouseTracking && (
          <div
            className="absolute z-20 pointer-events-none rounded-full border-2 border-dashed border-[#4fa0d8] bg-[#4fa0d8]/10"
            style={{
              width: `${Math.max(20, Number(modelEditConfig.mouseTrackingRange) || 280) * 2}px`,
              height: `${Math.max(20, Number(modelEditConfig.mouseTrackingRange) || 280) * 2}px`,
              left: `calc(50% + ${(Number(modelEditConfig.x) || 0) + (Number(modelEditConfig.mouseTrackingCenterX) || 0)}px)`,
              top: `calc(50% + ${(Number(modelEditConfig.y) || 0) + (Number(modelEditConfig.mouseTrackingCenterY) || 0)}px)`,
              transform: 'translate(-50%, -50%)'
            }}
          >
            <div className="absolute left-1/2 top-1/2 w-5 h-0.5 bg-[#4fa0d8] -translate-x-1/2 -translate-y-1/2"></div>
            <div className="absolute left-1/2 top-1/2 w-0.5 h-5 bg-[#4fa0d8] -translate-x-1/2 -translate-y-1/2"></div>
          </div>
        )}
      </div>

      {isSettingsOpen && visualAdjustMode && (
        <div className="fixed top-8 right-8 z-[99999] w-80 max-h-[calc(100vh-4rem)] overflow-y-auto light-scrollbar bg-[#fdfaf5]/95 backdrop-blur-xl border-2 border-[#d9c5b2] rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.5)] p-5 text-[#4a4036] pointer-events-auto animate-fade-in">
           <div className="flex justify-between items-center border-b-2 border-dashed border-[#e6d5b8] pb-3 mb-4">
              <h3 className="font-black text-[#ba3f42] text-sm flex items-center gap-2">
                <Eye size={16} /> 
                {visualAdjustMode === 'model' && 'Live2D 模型预览调整'}
                {visualAdjustMode === 'title_layout' && '主标题预览调整排版'}
                {visualAdjustMode === 'dialog' && '对话框排版预览'}
              </h3>
              <button onClick={handleExitVisualAdjust} className="px-4 py-1.5 bg-[#ba3f42] hover:bg-[#d64b4f] text-white rounded-full text-xs font-bold transition-colors shadow-sm">返回设置</button>
           </div>
           
           {visualAdjustMode === 'model' && (
              <div className="space-y-5">
                <SettingSlider label="模型缩放" value={modelEditConfig.scale} min={0.01} max={2} step={0.01} suffix="x" onChange={v => updateModelDraft({ scale: v })} />
                <SettingSlider label="水平位置 (X)" value={modelEditConfig.x} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateModelDraft({ x: v })} />
                <SettingSlider label="垂直位置 (Y)" value={modelEditConfig.y} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateModelDraft({ y: v })} />
                <div className="border-t border-dashed border-[#e6d5b8] pt-4">
                  <label className="block text-sm font-bold text-[#ba3f42] mb-2">模型形象</label>
                  <select value={modelEditConfig.expressionId === null || modelEditConfig.expressionId === undefined ? '' : String(modelEditConfig.expressionId)} onChange={e => choosePreviewExpressionFromSelect(e.target.value)} className="w-full bg-[#fdfaf5] border border-[#d9c5b2] text-[#4a4036] font-bold text-xs rounded-md px-3 py-2 outline-none shadow-inner focus:border-[#ba3f42]">
                    <option value="">默认形象</option>
                    {expressions.map(exp => <option key={exp.id} value={exp.id}>{exp.name}</option>)}
                  </select>
                  <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">选择当前模型提供的形象预设，返回设置时再决定是否保存。</p>
                </div>
                <div className="border-t border-dashed border-[#e6d5b8] pt-4 space-y-5">
                  <SettingToggle label="开启鼠标视线追踪" value={modelEditSettings.enableMouseTracking} onChange={v => updateModelSettingsDraft({ enableMouseTracking: v })} />
                  {modelEditSettings.enableMouseTracking && (
                    <>
                      <p className="text-xs text-[#7a6b5d] leading-relaxed">画面中的虚线圆为有效追踪区域；鼠标离开圆形区域后，模型将恢复正视。</p>
                      <SettingSlider label="追踪范围半径" value={Math.max(20, Number(modelEditConfig.mouseTrackingRange) || 280)} min={20} max={1200} step={20} suffix="px" onChange={v => updateModelDraft({ mouseTrackingRange: v })} />
                      <SettingSlider label="追踪圆心水平偏移 (X)" value={modelEditConfig.mouseTrackingCenterX || 0} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateModelDraft({ mouseTrackingCenterX: v })} />
                      <SettingSlider label="追踪圆心垂直偏移 (Y)" value={modelEditConfig.mouseTrackingCenterY || 0} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateModelDraft({ mouseTrackingCenterY: v })} />
                    </>
                  )}
                </div>
              </div>
           )}
           {visualAdjustMode === 'dialog' && (
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-bold text-[#ba3f42] mb-2">对话框排版字体</label>
                  <select value={dialogEditSettings.dialogFontFamily} onChange={e => updateDialogDraft({ dialogFontFamily: e.target.value })} className="w-full bg-[#fdfaf5] border border-[#d9c5b2] text-[#4a4036] font-bold text-xs rounded-md px-3 py-2 outline-none shadow-inner focus:border-[#ba3f42]">
                    <option value='"Microsoft YaHei", sans-serif'>默认黑体 (YaHei)</option>
                    <option value='"SimSun", "Songti SC", serif'>经典宋体 (SimSun)</option>
                    <option value='"KaiTi", "Kaiti SC", serif'>优雅楷体 (KaiTi)</option>
                    <option value='"FangSong", serif'>仿宋 (FangSong)</option>
                    <option value='sans-serif'>现代无衬线 (Sans)</option>
                  </select>
                </div>
                <SettingSlider label="文本行距" value={dialogEditSettings.dialogLineHeight || 1.8} min={1.0} max={3.0} step={0.1} suffix="倍" onChange={v => updateDialogDraft({ dialogLineHeight: v })} />
                <SettingSlider label="对话框垂直偏移" value={dialogEditSettings.dialogPositionY} min={0} max={800} step={10} suffix="px" onChange={v => updateDialogDraft({ dialogPositionY: v })} />
                <SettingSlider label="对话框不透明度" value={dialogEditSettings.dialogOpacity} min={0} max={1} step={0.05} suffix="" onChange={v => updateDialogDraft({ dialogOpacity: v })} />
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-dashed border-[#e6d5b8]">
                  <div className="flex flex-col gap-2 w-full"><label className="text-[#ba3f42] font-bold flex items-center gap-1"><span className="text-sm">✱</span> 文字颜色</label><input type="color" value={dialogEditSettings.dialogTextColor} onChange={e => updateDialogDraft({ dialogTextColor: e.target.value })} className="h-10 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div className="flex flex-col gap-2 w-full"><label className="text-[#ba3f42] font-bold flex items-center gap-1"><span className="text-sm">✱</span> 窗口主题色</label><input type="color" value={dialogEditSettings.dialogThemeColor} onChange={e => updateDialogDraft({ dialogThemeColor: e.target.value })} className="h-10 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                </div>
              </div>
           )}
           {visualAdjustMode === 'title_layout' && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">背景底色</label><input type="color" value={titleEditSettings.titleFallbackColor || '#1e1b4b'} onChange={e => updateTitleDraft({ titleFallbackColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">遮罩颜色</label><input type="color" value={titleEditSettings.titleOverlayColor || '#000000'} onChange={e => updateTitleDraft({ titleOverlayColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                </div>
                <SettingSlider label="背景遮罩不透明度" value={titleEditSettings.titleOverlayOpacity ?? 0} min={0} max={0.85} step={0.05} suffix="" onChange={v => updateTitleDraft({ titleOverlayOpacity: v })} />
                <SettingSlider label="背景水平偏移 (X)" value={titleEditSettings.titleBgOffsetX} min={-1000} max={1000} step={10} suffix="px" onChange={v => updateTitleDraft({ titleBgOffsetX: v })} />
                <SettingSlider label="背景垂直偏移 (Y)" value={titleEditSettings.titleBgOffsetY} min={-1000} max={1000} step={10} suffix="px" onChange={v => updateTitleDraft({ titleBgOffsetY: v })} />
                <div className="border-t border-dashed border-[#e6d5b8] my-2"></div>
                <div>
                  <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">主标题文字</label>
                  <input type="text" value={titleEditSettings.mainTitleText} onChange={e => updateTitleDraft({ mainTitleText: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-3 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner" />
                </div>
                <div>
                  <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">主标题字体</label>
                  <select value={titleEditSettings.mainTitleFont} onChange={e => updateTitleDraft({ mainTitleFont: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-2 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner">
                    <option value='"Microsoft YaHei", sans-serif'>默认黑体</option><option value='"SimSun", "Songti SC", serif'>经典宋体</option><option value='"KaiTi", "Kaiti SC", serif'>优雅楷体</option><option value='serif'>标准衬线 (Serif)</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">主标题</label><input type="color" value={titleEditSettings.mainTitleColor || '#e0f2fe'} onChange={e => updateTitleDraft({ mainTitleColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">描边</label><input type="color" value={titleEditSettings.mainTitleOutlineColor || '#1e3a8a'} onChange={e => updateTitleDraft({ mainTitleOutlineColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">阴影</label><input type="color" value={titleEditSettings.mainTitleShadowColor || '#1e3a8a'} onChange={e => updateTitleDraft({ mainTitleShadowColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                </div>
                <SettingSlider label="主标题描边宽度" value={titleEditSettings.mainTitleOutlineWidth ?? 0} min={0} max={8} step={0.5} suffix="px" onChange={v => updateTitleDraft({ mainTitleOutlineWidth: v })} />
                <SettingSlider label="主标题阴影扩散" value={titleEditSettings.mainTitleShadowBlur ?? 10} min={0} max={40} step={1} suffix="px" onChange={v => updateTitleDraft({ mainTitleShadowBlur: v })} />
                <SettingSlider label="主标题水平位置 (X)" value={titleEditSettings.mainTitleX} min={-800} max={800} step={10} suffix="px" onChange={v => updateTitleDraft({ mainTitleX: v })} />
                <SettingSlider label="主标题垂直位置 (Y)" value={titleEditSettings.mainTitleY} min={-500} max={500} step={10} suffix="px" onChange={v => updateTitleDraft({ mainTitleY: v })} />
                <div className="border-t border-dashed border-[#e6d5b8] my-2"></div>
                <div>
                  <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">副标题文字</label>
                  <input type="text" value={titleEditSettings.subTitleText} onChange={e => updateTitleDraft({ subTitleText: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-3 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner" />
                </div>
                <div>
                  <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">副标题字体</label>
                  <select value={titleEditSettings.subTitleFont} onChange={e => updateTitleDraft({ subTitleFont: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-2 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner">
                    <option value='"Microsoft YaHei", sans-serif'>默认黑体</option><option value='"SimSun", "Songti SC", serif'>经典宋体</option><option value='"KaiTi", "Kaiti SC", serif'>优雅楷体</option><option value='sans-serif'>现代无衬线</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">副标题</label><input type="color" value={titleEditSettings.subTitleColor || '#dbeafe'} onChange={e => updateTitleDraft({ subTitleColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">副标题阴影</label><input type="color" value={titleEditSettings.subTitleShadowColor || '#000000'} onChange={e => updateTitleDraft({ subTitleShadowColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">菜单背景</label><input type="color" value={titleEditSettings.titleMenuBgColor || '#000000'} onChange={e => updateTitleDraft({ titleMenuBgColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                </div>
                <SettingSlider label="副标题阴影扩散" value={titleEditSettings.subTitleShadowBlur ?? 8} min={0} max={32} step={1} suffix="px" onChange={v => updateTitleDraft({ subTitleShadowBlur: v })} />
                <SettingSlider label="副标题水平位置 (X)" value={titleEditSettings.subTitleX} min={-800} max={800} step={10} suffix="px" onChange={v => updateTitleDraft({ subTitleX: v })} />
                <SettingSlider label="副标题垂直位置 (Y)" value={titleEditSettings.subTitleY} min={-500} max={500} step={10} suffix="px" onChange={v => updateTitleDraft({ subTitleY: v })} />
                <div className="border-t border-dashed border-[#e6d5b8] my-2"></div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">按钮风格</label>
                    <select value={titleEditSettings.titleMenuStyle || 'minimal'} onChange={e => updateTitleDraft({ titleMenuStyle: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-2 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner">
                      <option value="minimal">文字菜单</option>
                      <option value="glass">玻璃胶囊</option>
                      <option value="frame">左侧强调线</option>
                      <option value="solid">浅色实体按钮</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#7a6b5d] mb-1 font-bold">对齐方式</label>
                    <select value={titleEditSettings.titleMenuAlign || 'left'} onChange={e => updateTitleDraft({ titleMenuAlign: e.target.value })} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] rounded-md px-2 py-2 text-sm focus:border-[#ba3f42] outline-none shadow-inner">
                      <option value="left">左对齐</option>
                      <option value="center">居中</option>
                      <option value="right">右对齐</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">菜单文字</label><input type="color" value={titleEditSettings.titleMenuColor || '#ffffff'} onChange={e => updateTitleDraft({ titleMenuColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                  <div><label className="block text-xs text-[#7a6b5d] mb-1 font-bold">菜单强调</label><input type="color" value={titleEditSettings.titleMenuAccentColor || '#60a5fa'} onChange={e => updateTitleDraft({ titleMenuAccentColor: e.target.value })} className="h-9 w-full rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" /></div>
                </div>
                <SettingSlider label="菜单背景不透明度" value={titleEditSettings.titleMenuBgOpacity ?? 0.25} min={0} max={1} step={0.05} suffix="" onChange={v => updateTitleDraft({ titleMenuBgOpacity: v })} />
                <SettingSlider label="菜单水平位置 (X)" value={titleEditSettings.titleMenuX || 0} min={-800} max={800} step={10} suffix="px" onChange={v => updateTitleDraft({ titleMenuX: v })} />
                <SettingSlider label="菜单垂直位置 (Y)" value={titleEditSettings.titleMenuY || 0} min={-500} max={500} step={10} suffix="px" onChange={v => updateTitleDraft({ titleMenuY: v })} />
                <SettingSlider label="菜单整体缩放" value={titleEditSettings.titleMenuScale || 1} min={0.6} max={1.8} step={0.05} suffix="x" onChange={v => updateTitleDraft({ titleMenuScale: v })} />
                <SettingSlider label="菜单按钮间距" value={titleEditSettings.titleMenuGap ?? 18} min={4} max={48} step={2} suffix="px" onChange={v => updateTitleDraft({ titleMenuGap: v })} />
                <div className="border-t border-dashed border-[#e6d5b8] my-2"></div>
                <SettingToggle label="隐藏主标题界面的 Live2D 模型" value={titleEditSettings.hideTitleLive2d} onChange={v => updateTitleDraft({ hideTitleLive2d: v })} />
                <SettingSlider label="主标题模型独立缩放" value={titleModelEditConfig.titleScale} min={0.01} max={2} step={0.01} suffix="x" onChange={v => updateTitleModelDraft({ titleScale: v })} />
                <SettingSlider label="模型水平位置 (X)" value={titleModelEditConfig.titleX} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateTitleModelDraft({ titleX: v })} />
                <SettingSlider label="模型垂直位置 (Y)" value={titleModelEditConfig.titleY} min={-1500} max={1500} step={10} suffix="px" onChange={v => updateTitleModelDraft({ titleY: v })} />
              </div>
           )}
        </div>
    )}

      {appMode === 'title' && (
        <div className="absolute inset-0 z-20 pointer-events-none flex">
          <div className={`flex-1 flex flex-col justify-center relative w-full h-full ${settings.enableMobileUI ? 'px-8 md:px-24 lg:px-32' : 'px-12 md:px-32'}`}>
            <div className="pointer-events-auto">
              <h1 className="font-black tracking-widest leading-none inline-block transition-transform duration-300" style={{ fontSize: settings.enableMobileUI ? 'clamp(4rem, 8vw, 8rem)' : 'clamp(5rem, 8vw, 8rem)', color: titleRenderSettings.mainTitleColor, fontFamily: titleRenderSettings.mainTitleFont, textShadow: mainTitleShadow, WebkitTextStroke: `${titleRenderSettings.mainTitleOutlineWidth ?? 0}px ${titleRenderSettings.mainTitleOutlineColor || '#1e3a8a'}`, transform: `translate(${titleRenderSettings.mainTitleX || 0}px, ${titleRenderSettings.mainTitleY || 0}px)` }}>{titleRenderSettings.mainTitleText}</h1><br/>
              <p className={`font-bold tracking-[0.4em] mt-2 inline-block transition-transform duration-300 ${settings.enableMobileUI ? 'text-lg md:text-2xl md:ml-2' : 'text-xl md:text-2xl ml-2'}`} style={{ color: titleRenderSettings.subTitleColor, fontFamily: titleRenderSettings.subTitleFont, textShadow: subTitleShadow, transform: `translate(${titleRenderSettings.subTitleX || 0}px, ${titleRenderSettings.subTitleY || 0}px)` }}>{titleRenderSettings.subTitleText}</p>
             {/* ✨ 优化：增加 max-h 和 overflow-y-auto，让手机横屏时可以上下滑动菜单 */}
             <div
               className={`flex flex-col w-[min(18rem,70vw)] max-h-[50vh] landscape:max-h-[45vh] overflow-y-auto hide-scrollbar py-2 transition-transform duration-300 ${titleMenuAlignClass} ${settings.enableMobileUI ? 'mt-8 md:mt-24 ml-2 md:ml-4' : 'mt-12 md:mt-24 ml-4'}`}
               style={{
                 gap: `${Number(titleRenderSettings.titleMenuGap ?? 18)}px`,
                 transform: `translate(${titleRenderSettings.titleMenuX || 0}px, ${titleRenderSettings.titleMenuY || 0}px) scale(${titleRenderSettings.titleMenuScale || 1})`,
                 transformOrigin: titleMenuAlign === 'right' ? 'right top' : titleMenuAlign === 'center' ? 'center top' : 'left top',
               }}
             >
                <button onClick={handleStartGame} style={titleMenuButtonStyle} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-md ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>START</button>
                <button onClick={handleContinueGame} style={titleMenuButtonStyle} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-md ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>CONTINUE</button>
                
                {/* ✨ 原生级动态注入插件按钮 */}
                {pluginTitleButtons.map(btn => (
                   <button key={btn.id} onClick={btn.onClick} style={{ ...titleMenuButtonStyle, color: '#fbbf24' }} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-[0_2px_10px_rgba(251,191,36,0.3)] ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>{btn.label}</button>
                ))}

                <button onClick={() => openSaveLoad('load', 'title')} style={titleMenuButtonStyle} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-md ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>LOAD</button>
                <button onClick={openSettingsPanel} style={titleMenuButtonStyle} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-md ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>SYSTEM</button>
                <button onClick={handleExitGame} style={titleMenuButtonStyle} className={`shrink-0 font-bold tracking-wider transition-all duration-300 hover:scale-105 drop-shadow-md ${titleMenuButtonClass} ${settings.enableMobileUI ? 'text-xl md:text-2xl' : 'text-2xl'}`}>EXIT</button>
              </div>
            </div>
          </div>
          <div className="absolute bottom-6 right-8 text-white/60 font-bold text-sm drop-shadow-md pointer-events-none">v3.60</div>
        </div>
      )}

      {appMode === 'title' && settings.showTitleBgmPlayer && (
        <div 
           className="absolute z-[8500] bg-black/40 backdrop-blur-xl border border-white/20 rounded-2xl shadow-[0_10px_40px_rgba(0,0,0,0.5)] flex flex-col p-4 w-72 pointer-events-auto transition-transform duration-75"
           style={{ left: '2rem', bottom: '2rem', transform: `translate(${bgmOffset.x}px, ${bgmOffset.y}px)` }}
        >
           <div 
             className="flex justify-center items-center mb-3 cursor-grab active:cursor-grabbing opacity-50 hover:opacity-100 transition-opacity"
             onMouseDown={handleBgmPointerDown} onTouchStart={handleBgmPointerDown}
           >
             <GripHorizontal size={18} className="text-white" />
           </div>
           <div className="text-white text-sm font-bold truncate mb-4 text-center tracking-wider drop-shadow-md px-2">
             {bgmList.length > 0 ? (bgmList[currentBgmIndex]?.name || '加载中...') : '暂无背景音乐'}
           </div>
           <div className="flex justify-between items-center px-3">
             <button onClick={toggleBgmMode} className="text-white/60 hover:text-white transition-colors" title="播放模式 (顺序/随机/单曲循环)">
               {settings.bgmMode === 'sequential' && <Repeat size={18} />}
               {settings.bgmMode === 'random' && <Shuffle size={18} />}
               {settings.bgmMode === 'loop' && <Repeat1 size={18} />}
             </button>
             <div className="flex items-center gap-4">
               <button onClick={handlePrevBgm} className="text-white/80 hover:text-white transition-colors"><SkipBack size={20} /></button>
               <button onClick={toggleBgm} className="bg-white text-black p-2.5 rounded-full hover:scale-105 transition-all shadow-md">
                 {isBgmPlaying ? <Pause size={18} fill="currentColor"/> : <Play size={18} fill="currentColor"/>}
               </button>
               <button onClick={handleNextBgm} className="text-white/80 hover:text-white transition-colors"><SkipForward size={20} /></button>
             </div>
             <button onClick={() => setSettings({...settings, showTitleBgmPlayer: false})} className="text-white/30 hover:text-red-400 transition-colors" title="关闭播放器 (可在设置中恢复)"><X size={18} /></button>
           </div>
        </div>
      )}

    {appMode === 'game' && (!visualAdjustMode || visualAdjustMode === 'dialog') && (
        <>
          {!activePluginUI && (
            <div className={`absolute top-16 right-6 z-[8000] flex flex-col items-end gap-3 pointer-events-none max-w-[300px] md:max-w-sm transition-all duration-500 ${isImmersive ? 'opacity-0 translate-y-10' : 'opacity-100 translate-y-0'}`}>
              {isGeneratingReplies && (<div className="pointer-events-auto"><span className="bg-black/60 text-indigo-300 text-xs px-4 py-1.5 rounded-full animate-pulse border border-indigo-500/30 backdrop-blur-md shadow-lg flex items-center"><Sparkles size={12} className="mr-1" /> 正在推演选项...</span></div>)}
              {!isGeneratingReplies && suggestedReplies.length > 0 && (
                <div className="flex flex-col gap-2.5 items-end pointer-events-auto w-full">
                  {suggestedReplies.map((reply, idx) => (
                    <button key={idx} onClick={() => { setInputValue(reply); setSuggestedReplies([]); }} className="group bg-black/70 hover:bg-indigo-900/90 border border-indigo-500/50 text-indigo-50 px-4 py-3 rounded-xl text-sm tracking-widest backdrop-blur-md transition-all shadow-[0_4px_15px_rgba(79,70,229,0.3)] hover:shadow-[0_4px_20px_rgba(79,70,229,0.6)] hover:-translate-x-1 text-left break-words w-full border-r-4 border-r-pink-500"><span className="text-pink-400 mr-1.5 opacity-80 text-xs transition-transform group-hover:translate-x-1 inline-block">▶</span> {reply}</button>
                  ))}
                </div>
             )}
            </div>
          )}

         {/* ✨ 核心渲染重构：将 className 里的 -translate-x-1/2 抽离到 style transform 中，以便叠加全局 Scale 缩放 */}
         {(!activePluginUI || pluginDialog.visible) && (
            <div className="absolute left-1/2 z-20 pointer-events-none flex flex-col transition-all duration-300 w-[94%] max-w-5xl" style={{ bottom: `calc(1.5rem - ${dialogRenderSettings.dialogPositionY}px)`, transform: `translateX(-50%) ${settings.enableMobileUI ? `scale(${settings.mobileUIScale || 1.0})` : ''}`, transformOrigin: 'bottom center' }}>
              <div className={`transition-opacity duration-300 ${(!activePluginUI && latestMessage) || (activePluginUI && pluginDialog.speaker) ? 'opacity-100' : 'opacity-0'}`}>
                <div className={`px-4 md:px-8 py-1 rounded-t-lg w-fit text-sm md:text-xl font-bold tracking-widest text-white ${dialogRenderSettings.dialogOpacity > 0 ? 'backdrop-blur-md' : ''} pointer-events-auto transition-colors duration-300`} style={{ backgroundColor: activePluginUI ? hexToRgba('#312e81', dialogRenderSettings.dialogOpacity) : (latestMessage?.role === 'user' ? hexToRgba('#064e3b', dialogRenderSettings.dialogOpacity) : hexToRgba('#312e81', dialogRenderSettings.dialogOpacity)), borderLeft: `4px solid rgba(${(!activePluginUI && latestMessage?.role === 'user') ? '52, 211, 153' : '129, 140, 248'}, ${dialogRenderSettings.dialogOpacity > 0 ? 1 : 0})` }}>
                  {activePluginUI ? pluginDialog.speaker : (latestMessage?.role === 'user' ? settings.userName : settings.aiName)}
                </div>
              </div>

           <div className={`rounded-b-xl rounded-tr-xl ${dialogRenderSettings.dialogOpacity > 0 ? 'backdrop-blur-sm' : ''} relative flex flex-col pointer-events-auto transition-all duration-300 ${activePluginUI ? 'cursor-pointer' : ''}`} style={{ backgroundColor: hexToRgba(dialogRenderSettings.dialogThemeColor, dialogRenderSettings.dialogOpacity), borderColor: `rgba(255, 255, 255, ${dialogRenderSettings.dialogOpacity * 0.2})`, borderWidth: dialogRenderSettings.dialogOpacity > 0 ? '1px' : '0px', boxShadow: dialogRenderSettings.dialogOpacity > 0.1 ? `0 8px 32px rgba(0,0,0,${dialogRenderSettings.dialogOpacity * 0.5})` : 'none' }} onClick={(e) => { e.stopPropagation(); if(activePluginUI) window.dispatchEvent(new CustomEvent('gwc-dialog-click')); }}>
                {/* ✨ 优化：通过开关隔离移动端紧凑模式与PC端原版宽敞模式 */}
                <div ref={vnTextContainerRef} style={{ color: dialogRenderSettings.dialogTextColor, fontFamily: dialogRenderSettings.dialogFontFamily, lineHeight: dialogRenderSettings.dialogLineHeight || 1.8 }} className={`overflow-y-auto scroll-smooth relative pointer-events-auto select-text cursor-text tracking-widest ${settings.enableMobileUI ? 'p-3 md:p-6 landscape:p-2 landscape:md:p-4 pb-2 md:pb-4 landscape:pb-1 text-sm sm:text-base md:text-xl lg:text-2xl landscape:text-sm min-h-[60px] md:min-h-[120px] landscape:min-h-[50px] max-h-[35vh] landscape:max-h-[22vh]' : 'p-8 pb-4 text-xl md:text-2xl min-h-[140px] max-h-[30vh]'}`}>
                  {activePluginUI ? (
                      <span>
                        <span className="whitespace-pre-wrap">{pluginDialog.text}</span>
                        {pluginDialog.typing && <span className={`inline-block ml-1 bg-white/70 animate-pulse align-middle rounded-sm ${settings.enableMobileUI ? 'w-2 md:w-2.5 h-4 md:h-6' : 'w-2.5 h-6'}`}></span>}
                        {!pluginDialog.typing && <span className={`inline-block animate-bounce text-indigo-300 pointer-events-none select-none ${settings.enableMobileUI ? 'ml-2 md:ml-3' : 'ml-3'}`}><ChevronDown size={settings.enableMobileUI ? 20 : 24} className={settings.enableMobileUI ? "md:w-6 md:h-6" : ""}/></span>}
                      </span>
                  ) : (latestMessage 
                    ? <span className={`${latestMessage.isError ? 'text-red-400' : ''}`}>
                        <div className="whitespace-pre-wrap">{currentDisplay}</div>
                        {latestMessage.isStreaming && <span className={`inline-block ml-1 bg-white/70 animate-pulse align-middle rounded-sm ${settings.enableMobileUI ? 'w-2 md:w-2.5 h-4 md:h-6' : 'w-2.5 h-6'}`}></span>}
                      </span>
                    : <span className="italic pointer-events-none select-none" style={{ opacity: dialogRenderSettings.dialogOpacity > 0 ? 0.4 : 0.8, color: '#ffffff' }}>（环境极其安静，试着在下方输入框说点什么打破沉寂吧...）</span>
                  )}
                </div>

                {!activePluginUI && (
                  <div className={`border-t border-white/10 flex flex-col relative pointer-events-auto ${settings.enableMobileUI ? 'px-2 md:px-6 py-1.5 md:py-3 landscape:py-1' : 'px-6 py-4'}`} onClick={e => e.stopPropagation()}>
                    {selectedFiles.length > 0 && (
                        <div className={`flex flex-wrap ${settings.enableMobileUI ? 'mb-2 md:mb-3 gap-2 md:gap-3' : 'mb-3 gap-3'}`}>
                            {selectedFiles.map((f, i) => (
                                <div key={i} className={`relative rounded-md border border-white/20 overflow-hidden shadow-lg flex items-center bg-black/50 pr-2 ${settings.enableMobileUI ? 'h-12 md:h-16 max-w-[150px] md:max-w-[200px]' : 'h-16 max-w-[200px]'}`}>
                                    {f.type === 'image' ? <img src={f.data} className={`object-cover shrink-0 ${settings.enableMobileUI ? 'w-12 h-12 md:w-16 md:h-16' : 'w-16 h-16'}`} alt="preview" /> : <div className={`flex items-center justify-center text-white/50 bg-white/5 shrink-0 ${settings.enableMobileUI ? 'w-12 h-12 md:w-16 md:h-16' : 'w-16 h-16'}`}><FileText size={settings.enableMobileUI ? 20 : 24}/></div>}
                                    {f.type === 'document' && <span className={`text-white/80 ml-2 truncate font-bold ${settings.enableMobileUI ? 'text-[10px] md:text-xs' : 'text-xs'}`}>{f.name}</span>}
                                    <button onClick={() => setSelectedFiles(selectedFiles.filter((_, idx) => idx !== i))} className="absolute top-0 right-0 bg-black/60 p-1 rounded-bl-md hover:bg-red-500 text-white transition-colors" title="取消文件"><X size={10} /></button>
                                </div>
                            ))}
                        </div>
                    )}
                    <div className={`flex items-center w-full ${settings.enableMobileUI ? 'gap-1.5 md:gap-3' : 'gap-3'}`}>
                      <input type="file" accept="image/*,.txt,.md,.json,.csv" multiple hidden ref={fileInputRef} onChange={handleFileSelect} />
                      <button onClick={() => fileInputRef.current.click()} className={`text-white/50 hover:text-white transition-colors shrink-0 bg-white/5 hover:bg-white/10 rounded-md ${settings.enableMobileUI ? 'p-1.5 md:p-2' : 'p-2'}`} title="上传附件(图片/文档)"><Plus size={settings.enableMobileUI ? 18 : 20} className={settings.enableMobileUI ? "md:w-5 md:h-5" : ""}/></button>
                      <div className="flex-1 relative">
                        <input type="text" value={inputValue} onChange={(e) => setInputValue(e.target.value)} onKeyDown={handleKeyDown} placeholder={settings.workMode ? "编程模式，无字数限制..." : "输入你想说的话..."} disabled={isLoading} className={`w-full bg-white/10 border border-white/20 rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-indigo-400 focus:bg-black/40 transition-all font-sans disabled:opacity-50 ${settings.enableMobileUI ? 'px-2 py-1.5 md:px-4 md:py-2 landscape:py-1 text-xs md:text-base' : 'px-4 py-3 text-base'}`} />
                        <button onClick={handleSendMessage} disabled={(!inputValue.trim() && selectedFiles.length === 0) || isLoading} className={`absolute top-1/2 -translate-y-1/2 bg-indigo-500/80 hover:bg-indigo-400 disabled:bg-white/10 text-white rounded-md transition-colors ${settings.enableMobileUI ? 'right-1.5 md:right-2 p-1.5 md:p-2' : 'right-2 p-2'}`}><Send size={settings.enableMobileUI ? 16 : 18} className={settings.enableMobileUI ? "md:w-[18px] md:h-[18px]" : ""} /></button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* ✨ 快捷栏全面适配：修复字体发黑 Bug，严格限定颜色，同时保留双端隔离 */}
              <div className={`w-full flex justify-end pointer-events-none z-[9000] ${settings.enableMobileUI ? 'mt-1 md:mt-2' : 'mt-2'}`}>
                <div className={`flex flex-wrap justify-end items-center max-w-full ${dialogRenderSettings.dialogOpacity > 0 ? 'backdrop-blur-md' : ''} rounded-xl font-bold shadow-lg transition-colors duration-300 pointer-events-auto text-indigo-200 ${shortcutDensityClass}`} style={{ backgroundColor: hexToRgba(dialogRenderSettings.dialogThemeColor, dialogRenderSettings.dialogOpacity), border: dialogRenderSettings.dialogOpacity > 0 ? `1px solid rgba(255, 255, 255, ${dialogRenderSettings.dialogOpacity * 0.2})` : 'none', color: settings.shortcutTextColor || '#c7d2fe' }} onClick={e => e.stopPropagation()}>
                  
                  {/* ✨ 快捷栏全面挂载拦截器 (triggerShortcut) */}
                  {settings.shortcuts?.save && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap" onClick={(e) => triggerShortcut('save', handleAutoSaveSButton, e)} title="一键保存当前进度并生成截图">S</span>}
                  {settings.shortcuts?.load && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap" onClick={(e) => triggerShortcut('load', () => openSaveLoad('load', 'game'), e)} title="打开存档/读档页面">L</span>}
                  {settings.shortcuts?.quickSave && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap" onClick={(e) => triggerShortcut('quickSave', handleQuickSave, e)} title="记录临时快捷存档 (不占常规栏位)">QS</span>}
                  {settings.shortcuts?.quickLoad && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap" onClick={(e) => triggerShortcut('quickLoad', handleQuickLoad, e)} title="瞬间加载快捷存档">QL</span>}
                  {settings.shortcuts?.memory && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap flex items-center gap-1" onClick={() => setIsMemoryOpen(true)} title="查看和整理长期记忆"><BookOpen size={14}/> 记忆</span>}
                  {settings.shortcuts?.diary && <span className="cursor-pointer hover:text-white transition-colors shrink-0 whitespace-nowrap flex items-center gap-1" onClick={() => setIsDiaryOpen(true)} title="查看每日日记"><Calendar size={14}/> 日记</span>}
                  {(settings.shortcuts?.save || settings.shortcuts?.load || settings.shortcuts?.quickSave || settings.shortcuts?.quickLoad) &&
                    <span className="hidden sm:inline-block w-px h-4 bg-white/20 mx-1 shrink-0"></span>
                  }
                  
                  {/* ✨ 核心修复：当处于故事剧本模式 (activePluginUI) 时，自动隐藏所有用不到的功能 */}
                  {settings.shortcuts?.bg && !activePluginUI && (
                    <div className="relative flex items-center shrink-0">
                      <span className="cursor-pointer transition-colors flex items-center gap-1 hover:text-white whitespace-nowrap" onClick={(e) => triggerShortcut('bg', () => { setIsBgMenuOpen(!isBgMenuOpen); setIsExpressionMenuOpen(false); setIsModelMenuOpen(false); }, e)} title="切换背景"><ImageIcon size={14} /> 背景</span>
                      {isBgMenuOpen && (
                        <div className="absolute bottom-full mb-3 right-0 bg-black/85 backdrop-blur-xl border border-white/20 rounded-xl p-2 w-48 max-h-64 overflow-y-auto flex flex-col shadow-[0_10px_40px_rgba(0,0,0,0.8)] z-50">
                          {bgList.length === 0 ? (<span className="text-xs text-white/50 px-3 py-2 text-center">暂无背景，请在设置中导入</span>) : (
                            <>
                              <button onClick={() => { setSettings(s => ({...s, currentBgId: null})); setIsBgMenuOpen(false); }} className={`shrink-0 text-sm px-3 py-2.5 rounded-lg text-left transition-colors whitespace-nowrap overflow-hidden overflow-ellipsis leading-tight ${settings.currentBgId === null ? 'bg-indigo-600/80 text-white font-bold' : 'hover:bg-white/10 text-white/80'}`}>默认背景 (无)</button>
                              {bgList.map(bg => <button key={bg.id} onClick={() => { setSettings(s => ({...s, currentBgId: bg.id})); setIsBgMenuOpen(false); }} className={`shrink-0 text-sm px-3 py-2.5 rounded-lg text-left transition-colors whitespace-nowrap overflow-hidden overflow-ellipsis leading-tight ${settings.currentBgId === bg.id ? 'bg-indigo-600/80 text-white font-bold' : 'hover:bg-white/10 text-white/80'}`}>{bg.name}</button>)}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {settings.shortcuts?.bgm && <span className={`cursor-pointer transition-colors flex items-center gap-1 shrink-0 whitespace-nowrap ${isBgmPlaying ? 'text-emerald-400 drop-shadow-[0_0_5px_rgba(52,211,153,0.8)]' : 'hover:text-white'}`} onClick={(e) => triggerShortcut('bgm', toggleBgm, e)} title="播放/暂停背景音乐"><Music size={14} className={isBgmPlaying ? 'animate-pulse' : ''}/> BGM</span>}
                  
                  {/* 强制始终显示设置按钮以防锁死 */}
                  <Settings className="w-4 h-4 cursor-pointer hover:text-white transition-colors shrink-0" onClick={openSettingsPanel} title="系统设置" />
                </div>
              </div>
            </div>
          )}
        </>
      )}

     {/* SAVE / LOAD UI */}
      {isSaveLoadUIOpen && !visualAdjustMode && (
        <div className="fixed inset-0 z-[100] flex flex-col font-sans select-none pointer-events-auto bg-gradient-to-b from-[#87CEEB] to-[#E0F6FF]">
          {/* 修复：使用 flex-wrap 让移动端按钮自由换行，不被挤出屏幕 */}
          <div className="flex flex-wrap justify-between items-center md:items-end px-4 md:px-12 pt-4 md:pt-8 pb-2 md:pb-4 shrink-0 gap-4">
             <h1 className="text-4xl md:text-7xl font-bold text-white tracking-widest drop-shadow-md leading-none w-full md:w-auto text-center md:text-left">{slMode === 'save' ? 'SAVE' : 'LOAD'}</h1>
             <div className="flex flex-wrap justify-center md:justify-end items-end w-full md:w-auto gap-1 md:gap-0">
                <div className="hidden md:block text-xs text-white/80 bg-black/20 px-3 py-1 rounded-t-md mb-0.5 mr-6 backdrop-blur-sm">SYSTEM Window</div>
                {saveLoadOrigin !== 'title' && <button onClick={() => setSlMode('save')} className={`px-4 md:px-10 py-2 md:py-3 md:rounded-tl-xl rounded-md md:rounded-none font-bold tracking-wider text-xs md:text-sm transition-all shadow-md ${slMode === 'save' ? 'bg-white text-[#4fa0d8] h-10 md:h-12' : 'bg-[#4fa0d8] text-white hover:bg-[#5db4f0] h-10 border border-white/40 md:border-b-0'}`}>SAVE</button>}
                <button onClick={() => setSlMode('load')} className={`px-4 md:px-10 py-2 md:py-3 font-bold tracking-wider text-xs md:text-sm transition-all shadow-md rounded-md md:rounded-none ${saveLoadOrigin === 'title' ? 'md:rounded-t-xl' : ''} ${slMode === 'load' ? 'bg-white text-[#4fa0d8] h-10 md:h-12' : 'bg-[#4fa0d8] text-white hover:bg-[#5db4f0] h-10 border border-white/40 md:border-b-0 md:border-l-0'}`}>LOAD</button>
                {saveLoadOrigin !== 'title' && <button onClick={handleQuickLoad} className="px-4 md:px-10 py-2 md:py-3 font-bold tracking-wider text-xs md:text-sm transition-all shadow-md bg-[#4fa0d8] text-white hover:bg-[#5db4f0] h-10 rounded-md md:rounded-none md:rounded-tr-xl border border-white/40 md:border-b-0 md:border-l-0">Q.LOAD</button>}
             </div>
          </div>
          
          {/* 修复：追加 min-h-0 强制内部的 flex-1 生效独立滚动，不再把屏幕顶破 */}
          <div className="flex-1 min-h-0 px-4 md:px-12 py-2 md:py-4 flex flex-col w-full max-w-7xl mx-auto overflow-y-auto light-scrollbar">
             {slPage === 1 && (
               <div className="mb-3 md:mb-4 flex flex-col md:flex-row gap-2 md:gap-4 shrink-0">
                 <div onClick={() => slMode === 'load' ? handleQuickLoad() : handleQuickSave()} className="flex-1 group relative w-full min-h-[92px] md:h-28 py-3 bg-gradient-to-r from-amber-500/90 to-orange-400/90 border-2 border-white/80 rounded-sm cursor-pointer hover:border-white shadow-lg transition-all overflow-hidden flex items-center gap-3 px-4 md:px-5">
                   <div className="w-28 md:w-40 aspect-video rounded-md overflow-hidden bg-black/25 border border-white/40 shrink-0 shadow-inner">
                     {quickSaveData?.screenshot ? <img src={quickSaveData.screenshot} alt="快捷存档截图" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-white/70 text-xs font-black">Q.SAVE</div>}
                   </div>
                   <div className="min-w-0 flex-1">
                     <div className="flex items-center gap-2 mb-1"><span className="text-white font-black text-sm md:text-lg drop-shadow-md italic">No.000</span><span className="text-white/90 text-xs font-bold">{slMode === 'save' ? '点击快捷保存' : '点击快捷读取'}</span></div>
                     <div className="text-white font-bold text-sm md:text-lg drop-shadow-md truncate">{quickSaveData ? quickSaveData.title : 'No Data (快捷栏位)'}</div>
                     <div className="text-white/80 text-[10px] md:text-sm font-bold tracking-wider mt-1">{quickSaveData ? quickSaveData.date : ''}</div>
                   </div>
                   <div className="absolute inset-0 bg-white/0 group-hover:bg-white/20 transition-colors"></div>
                 </div>
               </div>
             )}

             <div className="grid grid-cols-1 md:grid-cols-2 gap-x-2 md:gap-x-8 gap-y-3 md:gap-y-4 flex-1 pb-4">
                {Array.from({length: 10}).map((_, i) => {
                   const slotId = (slPage - 1) * 10 + i + 1; const data = saveSlots[slotId];
                   return (
                     <div key={slotId} onClick={() => handleSlotClick(slotId)} className="group relative bg-[#8fbf8f] border-[2px] md:border-[3px] border-white/80 rounded-sm p-3 cursor-pointer hover:border-white hover:bg-[#7ebd7e] shadow-[0_4px_10px_rgba(0,0,0,0.1)] transition-all overflow-hidden flex flex-col min-h-[190px] md:min-h-[230px]">
                       <div className="flex justify-between items-center mb-2 gap-2">
                         <span className="text-white font-black text-xs md:text-sm drop-shadow-md">No.{String(slotId).padStart(3, '0')}</span>
                         <div className="flex items-center gap-1.5 min-w-0">
                           {data?.favorite && <Star size={13} className="text-amber-200 fill-current drop-shadow-md shrink-0" />}
                           {data?.locked && <Lock size={13} className="text-white/90 drop-shadow-md shrink-0" />}
                           <span className="text-white/80 text-[10px] md:text-xs font-bold truncate">{slMode === 'save' ? (data ? (data.locked ? '已锁定' : '点击覆盖') : '点击保存') : (data ? '点击读取' : '空槽位')}</span>
                         </div>
                       </div>
                       <div className="relative z-10 w-full aspect-video rounded-md overflow-hidden bg-black/20 border border-white/50 shadow-inner">
                         {data?.screenshot ? (
                           <img src={data.screenshot} alt={`No.${String(slotId).padStart(3, '0')} 存档截图`} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                         ) : (
                           <div className="w-full h-full flex items-center justify-center bg-white/10 text-white/75 text-lg md:text-2xl font-black tracking-widest drop-shadow-sm">{slMode === 'save' ? '点击保存' : 'No Data'}</div>
                         )}
                       </div>
                       <div className="relative z-10 pt-2 min-w-0">
                         <div className="text-white text-sm md:text-lg font-bold drop-shadow-md tracking-wider truncate">{data ? data.title : '空存档位'}</div>
                         <div className="flex flex-wrap items-center justify-between gap-2 text-white/80 text-[10px] md:text-xs font-bold tracking-wider mt-1">
                           <span className="truncate">{data ? data.date : '尚未保存'}</span>
                           {data?.messages && <span className="shrink-0">{data.messages.length} 条</span>}
                           {data?.diaryEntries?.length > 0 && <span className="shrink-0">日记 {data.diaryEntries.length}篇</span>}
                         </div>
                         {data && (
                           <div className="flex justify-end gap-1.5 mt-3">
                             <button onClick={(e) => { e.stopPropagation(); renameSaveSlot(slotId); }} className="p-1.5 rounded-md bg-white/20 hover:bg-white/40 text-white transition-colors" title="修改存档名字"><Edit3 size={14}/></button>
                             <button onClick={(e) => { e.stopPropagation(); toggleSaveSlotFavorite(slotId); }} className={`p-1.5 rounded-md bg-white/20 hover:bg-white/40 transition-colors ${data.favorite ? 'text-amber-200' : 'text-white'}`} title={data.favorite ? '取消收藏' : '收藏存档'}><Star size={14} className={data.favorite ? 'fill-current' : ''}/></button>
                             <button onClick={(e) => { e.stopPropagation(); toggleSaveSlotLock(slotId); }} className="p-1.5 rounded-md bg-white/20 hover:bg-white/40 text-white transition-colors" title={data.locked ? '解锁存档' : '锁定存档'}>{data.locked ? <Unlock size={14}/> : <Lock size={14}/>}</button>
                             <button onClick={(e) => { e.stopPropagation(); deleteSaveSlot(slotId); }} className="p-1.5 rounded-md bg-white/20 hover:bg-red-400 text-white transition-colors" title="删除存档"><Trash2 size={14}/></button>
                           </div>
                         )}
                       </div>
                       <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-[150%] group-hover:animate-[shimmer_1.5s_infinite]"></div>
                     </div>
                   );
                })}
             </div>
          </div>
          
         {/* 修复：移动端将控制按钮换行并居中，防止互相重叠 */}
          <div className="flex flex-wrap justify-center md:justify-between items-center px-4 md:px-12 py-3 md:py-5 bg-white/30 backdrop-blur-md border-t-2 border-white/50 shadow-[0_-10px_30px_rgba(0,0,0,0.05)] shrink-0 gap-4">
             <div className="hidden md:block w-[120px]"></div>
             <div className="flex gap-1.5 md:gap-2 items-end flex-wrap justify-center">
               {Array.from({length: 10}).map((_, i) => {
                 const p = i + 1; const isActive = slPage === p;
                 return (
                   <div key={p} onClick={() => setSlPage(p)} className={`cursor-pointer flex flex-col items-center group transition-all`}>
                     <span className={`text-[8px] md:text-[10px] font-bold ${isActive ? 'text-amber-500' : 'text-emerald-600 group-hover:text-emerald-500'}`}>Page</span>
                     <div className={`w-6 h-6 md:w-8 md:h-8 flex items-center justify-center clip-diamond font-black text-sm md:text-lg ${isActive ? 'bg-amber-400 text-white scale-110 shadow-lg' : 'bg-emerald-400/80 text-white group-hover:bg-emerald-400'}`} style={{ clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' }}>{p}</div>
                   </div>
                 );
               })}
             </div>
             <div className="flex gap-2 w-full md:w-auto justify-center">
               <button className="flex-1 md:flex-none px-3 md:px-6 py-2 bg-[#4fa0d8] text-white font-bold tracking-widest rounded-md border border-white hover:bg-[#5db4f0] transition-colors text-[10px] sm:text-xs md:text-base" onClick={handleReturnToTitle}>返回标题</button>
               {saveLoadOrigin !== 'title' && <button className="flex-1 md:flex-none px-3 md:px-6 py-2 bg-[#4fa0d8] text-white font-bold tracking-widest rounded-md border border-white hover:bg-[#5db4f0] transition-colors text-[10px] sm:text-xs md:text-base" onClick={closeSaveLoad}>返回游戏</button>}
               {saveLoadOrigin !== 'title' && <button className="flex-1 md:flex-none px-3 md:px-6 py-2 bg-red-400 text-white font-bold tracking-widest rounded-md border border-white hover:bg-red-500 transition-colors text-[10px] sm:text-xs md:text-base" onClick={handleExitGame}>退出游戏</button>}
             </div>
          </div>
          <style dangerouslySetInnerHTML={{__html: ` @keyframes shimmer { 100% { transform: translateX(150%); } } `}} />
        </div>
      )}

      {/* Log 历史记录遮罩层 */}
      {isLogOpen && !visualAdjustMode && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-40 flex flex-col font-sans transition-opacity pointer-events-auto">
          <div className="flex justify-between items-center p-6 border-b border-white/10 bg-black/40">
            <div className="flex items-center gap-4">
              <h2 className="text-white text-2xl font-bold tracking-widest">历史剧情 (Log)</h2>
              <select value={activeSessionId || ''} onChange={(e) => setActiveSessionId(e.target.value)} className="bg-white/10 border border-white/20 text-white text-sm rounded px-3 py-1 outline-none">
                {sessions.map(s => <option key={s.id} value={s.id} className="bg-slate-800">{s.title}</option>)}
              </select>
              <button onClick={createNewSession} className="text-indigo-300 hover:text-white text-sm flex items-center"><Plus size={14} className="mr-1"/>新剧情</button>
            </div>
            <button onClick={() => setIsLogOpen(false)} className="text-white/50 hover:text-white p-2"><X size={28} /></button>
          </div>
          
          <div className="flex-1 overflow-y-auto p-8 lg:px-32 space-y-6">
            {activeSession?.messages?.length > 0 && (
              <div className="bg-gradient-to-r from-indigo-950/60 to-purple-900/40 border border-indigo-500/30 p-5 rounded-2xl mb-8 shadow-lg">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-indigo-200 font-bold flex items-center tracking-widest text-lg"><BookOpen size={18} className="mr-2 text-indigo-400"/> ✨ 剧情回溯与总结</h3>
                  <button onClick={generateStorySummary} disabled={isGeneratingSummary} className="text-xs bg-indigo-600/80 hover:bg-indigo-500 text-white px-4 py-1.5 rounded-full disabled:opacity-50 transition-colors border border-indigo-400/50 shadow-[0_0_10px_rgba(79,70,229,0.4)] flex items-center">
                    {isGeneratingSummary ? <><RefreshCw size={12} className="animate-spin mr-1"/> 提炼中...</> : '生成摘要'}
                  </button>
                </div>
                {storySummary ? <p className="text-indigo-50 text-sm leading-loose font-serif indent-8 text-justify opacity-90">{storySummary}</p> : <p className="text-indigo-300/50 text-sm italic">点击右上角按钮，使用电脑端配置的 AI 为您提炼当前剧情发展脉络...</p>}
              </div>
            )}

            {activeSession?.messages?.map((msg, idx) => (
              <div key={idx} className={`flex flex-col group ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div className="flex items-center gap-2 mb-1">
                   <span className="text-xs text-white/40">{msg.role === 'user' ? settings.userName : settings.aiName}</span>
                   <button onClick={() => handleCopyMessage(msg.content)} className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-white transition-all cursor-pointer" title="复制此段对话"><Copy size={12}/></button>
                </div>
                <div className={`max-w-[80%] rounded-xl px-5 py-3 text-lg leading-relaxed select-text cursor-text ${msg.role === 'user' ? 'bg-emerald-900/60 text-emerald-50 border border-emerald-500/30 rounded-tr-sm' : `bg-indigo-900/40 text-indigo-50 border border-indigo-500/30 rounded-tl-sm ${msg.isError ? 'border-red-500 text-red-300' : ''}`}`}>
                  {(msg.files || (msg.image ? [{type:'image', data:msg.image}] : [])).map((f, i) => f.type === 'image' ? <img key={i} src={f.data} className="max-w-sm rounded-lg mb-3 border border-white/20 shadow-md" alt="upload" /> : <div key={i} className="text-xs text-emerald-200/70 mb-2 border border-emerald-500/30 p-2 rounded bg-black/20 flex items-center gap-1"><FileText size={14}/> 附件: {f.name}</div>)}
                  <div className="whitespace-pre-wrap font-sans">{msg.content}</div>
                </div>
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>
      )}

     {/* ✨ 苍穹视觉风格 (ATRI) 浅色主题系统设置面板 */}
      {isSettingsOpen && !visualAdjustMode && (
       <div className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-sm flex items-center justify-center pointer-events-auto p-0">
          <div className="w-full h-full flex flex-col shadow-2xl relative atri-container" style={{ backgroundColor: '#8dc3f0', backgroundImage: 'radial-gradient(circle at 15% 30%, rgba(255, 255, 255, 0.85) 0%, rgba(255, 255, 255, 0) 30%), radial-gradient(circle at 85% 10%, rgba(255, 255, 255, 0.7) 0%, rgba(255, 255, 255, 0) 35%), radial-gradient(circle at 50% 80%, rgba(255, 255, 255, 0.95) 0%, rgba(255, 255, 255, 0) 60%), linear-gradient(180deg, #7dbcf6 0%, #d8f0fe 40%, #ffffff 90%)' }}>
            <div className="flex h-[60px] md:h-[90px] bg-white/30 border-b-4 border-[#5ab4ed] shrink-0 items-end relative overflow-visible flex-nowrap atri-header">
               {/* 苍穹视觉 SYSTEM 大字 */}
               <div className="flex flex-col justify-end px-4 md:px-12 pb-[10px] md:pb-[15px] shrink-0 relative z-10 bg-transparent shadow-none">
                  <span className="font-normal text-white text-3xl md:text-5xl tracking-[2px] md:tracking-[5px] drop-shadow-[2px_2px_8px_rgba(30,58,138,0.4)]" style={{ fontFamily: 'Arial, sans-serif' }}>SYSTEM</span>
               </div>
               {/* 选项卡区域：强制横向滑动与不换行防打乱 */}
               <div className="flex-1 flex overflow-x-auto items-end gap-[2px] px-0 pb-0 scroll-smooth atri-tabs" style={{ WebkitOverflowScrolling: 'touch' }}>
                  {[ 
                    { id: 'visual', icon: <ImageIcon size={18}/>, label: '视觉设定', hideInStory: false }, 
                    { id: 'text', icon: <Type size={18}/>, label: '文本互动', hideInStory: true }, 
                    { id: 'sound', icon: <Volume2 size={18}/>, label: '声音设定', hideInStory: false }, 
                    { id: 'character', icon: <MessageSquare size={18}/>, label: '剧本角色', hideInStory: true }, 
                    { id: 'api', icon: <ServerCrash size={18}/>, label: '模型接口', hideInStory: true }, 
                    { id: 'data', icon: <Database size={18}/>, label: '数据管理', hideInStory: true },
                    { id: 'mods', icon: <Puzzle size={18}/>, label: '插件模组', hideInStory: false },
                    { id: 'about', icon: <Info size={18}/>, label: '关于系统', hideInStory: false }
                  ].filter(t => activePluginUI === 'story_mode_dlc' ? (t.showInStoryOnly || !t.hideInStory) : !t.showInStoryOnly).map(tab => (
                    <button key={tab.id} onClick={() => setSettingsTab(tab.id)} className={`shrink-0 whitespace-nowrap flex items-center justify-center relative px-[14px] md:px-[20px] py-[10px] md:py-[12px] font-bold text-[0.85rem] md:text-sm transition-all border-none rounded-none z-10 atri-tab-btn ${settingsTab === tab.id ? 'text-[#5ab4ed] active-tab' : 'text-white'}`}>
                      {tab.label}
                    </button>
                  ))}
               </div>
               <button onClick={requestCloseSettings} className="w-[60px] md:w-[90px] h-full flex items-center justify-center bg-white/20 hover:bg-white/40 transition-colors shrink-0 border-none"><X size={24} className="md:w-9 md:h-9 text-white transition-colors"/></button>
            </div>

           <div className="flex-1 overflow-y-auto py-8 px-[5%] light-scrollbar text-[#1e3a8a]">
              {settingsTab === 'visual' && (
                <div className="space-y-8 animate-fade-in">
                  
                  {/* ✨ 新增：移动端 UI 适配独立开关 */}
                  <SettingSectionTitle title="屏幕布局适配" />
                  <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm mb-6">
                    <SettingToggle label="开启紧凑布局" value={settings.enableMobileUI} onChange={v => setSettings({...settings, enableMobileUI: v})} />
                    {settings.enableMobileUI && (
                      <div className="pt-4 mt-4 border-t border-dashed border-[#e6d5b8]">
                        <SettingSlider label="紧凑布局缩放" value={settings.mobileUIScale || 1.0} min={0.5} max={1.5} step={0.05} suffix="x" onChange={v => setSettings({...settings, mobileUIScale: v})} />
                      </div>
                    )}
                    <p className="text-xs text-[#7a6b5d] mt-3 leading-relaxed">缩小对话框、输入框和快捷栏的占用空间，适合小尺寸屏幕或横屏显示。</p>
                  </div>

                  <SettingSectionTitle 
                    title="Live2D 模型管理" 
                    extra={
                      <>
                        <label className="flex items-center gap-1 px-4 py-1.5 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white text-xs font-bold rounded-full transition-colors shadow-sm cursor-pointer"><Database size={14}/> 导入 Cubism Core<input type="file" accept=".js,.txt" hidden onChange={handleOfflineEngineUpload} /></label>
                        <button onClick={handleFullscreen} className="flex items-center gap-1 px-4 py-1.5 bg-[#f59e0b] hover:bg-[#d97706] text-white text-xs font-bold rounded-full transition-colors shadow-sm"><Monitor size={14}/> 全屏</button>
                      </>
                    } 
                  />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-6">
                    <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm">
                      <label className="block font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> Live2D 模型库</label>
                      <p className="text-xs text-[#7a6b5d] mb-2 leading-relaxed">导入包含 <code>.model3.json</code> 的 Cubism 3/4 模型文件夹。导入后可切换、重命名和预览调整。</p>
                      <p className="text-xs text-amber-700 mb-4 leading-relaxed">Live2D 渲染需要 Cubism Core。无法在线加载时，可使用上方按钮导入本地 <code>live2dcubismcore.min.js</code>。</p>
                      
                      <div className="flex flex-col gap-2 mb-4">
                        <input type="file" webkitdirectory="true" directory="true" multiple onChange={handleModelUpload} className="block w-full text-sm text-[#7a6b5d] file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-bold file:bg-[#c44a4a] file:text-white hover:file:bg-[#a63d3d] cursor-pointer"/>
                        <label className="block w-full text-sm text-center font-bold bg-[#4fa0d8] text-white hover:bg-[#3b82f6] rounded-full py-2 px-4 cursor-pointer shadow-sm transition-colors">
                          导入 ZIP 模型包
                          <input type="file" accept=".zip,application/zip,application/x-zip-compressed,*/*" hidden onChange={handleZipModelUpload} />
                        </label>
                      </div>

                      {modelsList.length > 0 && (
                        <div className="max-h-32 overflow-y-auto light-scrollbar bg-white rounded-lg p-2 border border-[#e6d5b8] space-y-1">
                          {modelsList.map(m => (
                            <div key={m.id} className={`flex justify-between items-center px-3 py-2 rounded text-xs group transition-colors ${settings.currentModelId === m.id ? 'bg-[#c44a4a]/10 font-bold text-[#c44a4a]' : 'hover:bg-black/5 text-[#7a6b5d]'}`}>
                              <span className="truncate pr-4 flex-1 cursor-pointer" onClick={() => switchModel(m.id)}>{settings.currentModelId === m.id ? '✨ ' : ''}{m.name}</span>
                              <button onClick={() => renameModel(m)} className="opacity-0 group-hover:opacity-100 text-[#4fa0d8] hover:text-[#3b82f6] px-2 shrink-0 transition-opacity" title="重命名模型"><Edit3 size={14}/></button>
                              <button onClick={() => removeModel(m.id)} className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-600 px-2 shrink-0"><Trash2 size={14}/></button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm flex flex-col justify-center gap-4">
                      <div>
                        <SettingToggle label="隐藏游戏界面人物模型" value={settings.hideLive2dModel} onChange={v => setSettings({...settings, hideLive2dModel: v})} />
                        <p className="text-xs text-[#7a6b5d] mt-2">隐藏游戏界面中的 Live2D 模型，保留背景与对话框。</p>
                      </div>
                    <div className="border-t border-dashed border-[#e6d5b8] pt-4">
                        <SettingToggle label="隐藏 Live2D 状态提示" value={settings.enableNoLive2DMode} onChange={v => setSettings({...settings, enableNoLive2DMode: v})} />
                        <p className="text-xs text-[#7a6b5d] mt-2">隐藏左下角的模型加载状态文字。</p>
                      </div>
                      {/* ✨ 新增：模型渲染精度选择 */}
                      <div className="border-t border-dashed border-[#e6d5b8] pt-4">
                        <label className="block text-sm font-bold text-[#ba3f42] mb-2">Live2D 渲染精度</label>
                        <select value={settings.live2dResolution || window.devicePixelRatio || 1} onChange={e => { setSettings({...settings, live2dResolution: parseFloat(e.target.value)}); setModelReloadTrigger(prev => prev + 1); }} className="w-full bg-[#fdfaf5] border border-[#d9c5b2] text-[#4a4036] font-bold text-xs rounded-md px-3 py-2 outline-none shadow-inner focus:border-[#ba3f42]">
                            <option value={1}>标准精度 (1x - 性能优先)</option>
                            <option value={2}>高清精度 (2x - 适合手机)</option>
                            <option value={3}>超清精度 (3x - 极度细腻)</option>
                            <option value={window.devicePixelRatio || 1}>自适应屏幕 (Auto)</option>
                        </select>
                        <p className="text-xs text-[#7a6b5d] mt-2">显示较模糊时可提高精度，模型会重新加载。</p>
                      </div>
                    </div>
                  </div>
                  
                  <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm flex flex-col gap-6">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
                      <div className="space-y-3">
                        <h4 className="text-sm font-bold text-[#ba3f42] border-b border-dashed border-[#e6d5b8] pb-2">当前 Live2D 模型设置</h4>
                        <p className="text-xs text-[#7a6b5d] leading-relaxed">缩放、位置、形象与鼠标追踪范围统一在预览调整中修改。</p>
                        <div className="flex flex-wrap gap-2 text-[11px] font-bold text-[#7a6b5d]">
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">缩放：{Number(currentModelConfig.scale ?? 0.2).toFixed(2)}x</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">X：{currentModelConfig.x ?? 0}px</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">Y：{currentModelConfig.y ?? 0}px</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">{fixedExpressionId === null ? '默认形象' : `形象：${fixedExpressionId}`}</span>
                        </div>
                      </div>
                      <button onClick={() => handleEnterVisualAdjust('model')} className="shrink-0 flex items-center justify-center gap-2 px-5 py-3 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-sm font-bold rounded-xl transition-colors shadow-sm"><Eye size={18}/> 进入预览调整</button>
                    </div>
                    <div>
                        <div className="flex justify-between items-center mb-3 border-b border-dashed border-[#e6d5b8] pb-2">
                            <h4 className="text-sm font-bold text-[#ba3f42]">故事模式立绘设置</h4>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <SettingSlider label="立绘缩放" value={settings.storySpriteScale || 1.0} min={0.5} max={3.0} step={0.05} suffix="x" onChange={v => setSettings({...settings, storySpriteScale: v})} />
                            <SettingSlider label="水平偏移 (X)" value={settings.storySpriteX || 0} min={-1000} max={1000} step={10} suffix="px" onChange={v => setSettings({...settings, storySpriteX: v})} />
                            <SettingSlider label="立绘垂直 (Y)" value={settings.storySpriteY || 0} min={-1000} max={1000} step={10} suffix="px" onChange={v => setSettings({...settings, storySpriteY: v})} />
                        </div>
                    </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>
               <SettingSectionTitle title="背景图管理" />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm">
                      <label className="block font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 导入游戏内背景图 (支持多张)</label>
                      <p className="text-xs text-[#7a6b5d] mb-4">导入后可在游戏界面的【背景】菜单中切换。</p>
                      <input type="file" accept="image/*" multiple onChange={handleBgUpload} className="block w-full text-sm text-[#7a6b5d] file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-bold file:bg-[#8fbf8f] file:text-white hover:file:bg-[#7ebd7e] cursor-pointer mb-4"/>
                      {bgList.length > 0 && (
                        <div className="max-h-32 overflow-y-auto light-scrollbar bg-white rounded-lg p-2 border border-[#e6d5b8] space-y-1">
                          {bgList.map(bg => (
                            <div key={bg.id} className={`flex justify-between items-center px-3 py-2 rounded text-xs group transition-colors ${settings.currentBgId === bg.id ? 'bg-[#8fbf8f]/20 font-bold text-[#4a4036]' : 'hover:bg-black/5 text-[#7a6b5d]'}`}>
                              <span className="truncate pr-4 flex-1 cursor-pointer" onClick={() => setSettings({...settings, currentBgId: bg.id})}>{settings.currentBgId === bg.id ? '🖼️ ' : ''}{bg.name}</span>
                              <button onClick={() => removeBg(bg.id)} className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-600 px-2 shrink-0"><Trash2 size={14}/></button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm">
                      <label className="block font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 主标题界面背景图</label>
                      <p className="text-xs text-[#7a6b5d] mb-4">设置启动软件时，主标题画面的专属背景图。</p>
                      <div className="flex flex-col gap-3">
                        <input type="file" accept="image/*" onChange={handleTitleBgUpload} className="block w-full text-sm text-[#7a6b5d] file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-bold file:bg-[#4fa0d8] file:text-white hover:file:bg-[#5db4f0] cursor-pointer"/>
                        
                        {localTitleBgImage && (
                          <div className="mt-4 border-t border-dashed border-[#e6d5b8] pt-4 space-y-4">
                            <button onClick={clearTitleBgImage} className="w-max px-4 py-1.5 bg-[#f5e6e6] hover:bg-[#eabfbf] text-[#ba3f42] rounded-full text-xs font-bold transition-colors shadow-sm">清除标题背景</button>
                          </div>
                       )}
                      </div>
                    </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>
                  
                  <SettingSectionTitle title="主标题界面设置" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
                      <div className="space-y-3">
                        <p className="text-sm text-[#4a4036] font-bold leading-relaxed">颜色、文字、菜单、背景偏移与主标题 Live2D 排版均在预览调整中修改。</p>
                        <p className="text-xs text-[#7a6b5d] leading-relaxed">进入预览后可以直接看效果；返回设置时会询问是否保存，本页不会直接应用这些外观参数。</p>
                        <div className="flex flex-wrap gap-2 text-[11px] font-bold text-[#7a6b5d]">
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">主标题：{settings.mainTitleText || '未命名'}</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">副标题：{settings.subTitleText || '未命名'}</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">菜单：{settings.titleMenuStyle || 'minimal'}</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">{settings.hideTitleLive2d ? '标题 Live2D 已隐藏' : '标题 Live2D 显示中'}</span>
                        </div>
                      </div>
                      <button onClick={() => handleEnterVisualAdjust('title_layout')} className="shrink-0 flex items-center justify-center gap-2 px-5 py-3 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-sm font-bold rounded-xl transition-colors shadow-sm"><Eye size={18}/> 进入预览调整</button>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. 文本互动 Tab */}
              {settingsTab === 'text' && (
                <div className="space-y-8 animate-fade-in">
                  
                  <SettingSectionTitle title="快捷栏显示" />
                  <div className="bg-white/60 p-5 rounded-xl border border-[#e6d5b8] shadow-sm">
                     <p className="text-xs text-[#7a6b5d] mb-4">选择在游戏界面右下角显示的快捷按钮。</p>
                     <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-5 pb-5 border-b border-dashed border-[#e6d5b8]">
                       <label className="text-sm font-bold text-[#ba3f42] shrink-0">快捷栏按钮字体颜色</label>
                       <div className="flex items-center gap-3">
                         <input type="color" value={settings.shortcutTextColor || '#c7d2fe'} onChange={e => setSettings({...settings, shortcutTextColor: e.target.value})} className="h-9 w-14 rounded cursor-pointer bg-white border border-[#d9c5b2] p-0.5 shadow-inner" />
                         <span className="px-3 py-1.5 rounded-lg bg-black/70 text-xs font-bold border border-white/10" style={{ color: settings.shortcutTextColor || '#c7d2fe' }}>S / L / 记忆 / 日记</span>
                       </div>
                     </div>
                     <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                        {SHORTCUT_DEFS.map(def => (
                          <button 
                            key={def.id} 
                            onClick={() => setSettings(s => ({...s, shortcuts: {...s.shortcuts, [def.id]: !s.shortcuts[def.id]}}))} 
                            className={`px-3 py-2.5 rounded-lg text-xs font-bold transition-all border flex items-center gap-2 
                              ${settings.shortcuts[def.id] ? 'bg-[#8fbf8f]/20 text-[#4a4036] border-[#8fbf8f]/50 shadow-inner' : 'bg-white/60 text-[#a89578] border-[#e6d5b8] hover:bg-white'}`}
                          >
                            <div className={`w-3 h-3 rounded-full flex-shrink-0 transition-colors ${settings.shortcuts[def.id] ? 'bg-[#ba3f42] shadow-[0_0_5px_rgba(186,63,66,0.6)]' : 'bg-[#d9c5b2]'}`}></div>
                            {def.label}
                          </button>
                        ))}
                     </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="文字显示与排版" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
                      <div className="space-y-3">
                        <p className="text-sm text-[#4a4036] font-bold leading-relaxed">对话框位置、透明度、主题色、字体与文字颜色可在预览调整中修改。</p>
                        <p className="text-xs text-[#7a6b5d] leading-relaxed">进入预览后可以直接观察游戏对话框效果；返回设置时会询问是否保存。</p>
                        <div className="flex flex-wrap gap-2 text-[11px] font-bold text-[#7a6b5d]">
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">行距：{Number(settings.dialogLineHeight || 1.8).toFixed(1)}倍</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">透明度：{Number(settings.dialogOpacity || 0).toFixed(2)}</span>
                          <span className="px-2.5 py-1 rounded-full bg-[#fdfaf5] border border-[#e6d5b8]">位置：{settings.dialogPositionY || 0}px</span>
                        </div>
                      </div>
                      <button onClick={() => handleEnterVisualAdjust('dialog')} className="shrink-0 flex items-center justify-center gap-2 px-5 py-3 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-sm font-bold rounded-xl transition-colors shadow-sm"><Eye size={18}/> 进入预览调整</button>
                    </div>
                  </div>
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm grid grid-cols-1 md:grid-cols-2 gap-8">
                    <SettingSlider label="系统面板不透明度" value={settings.settingsOpacity} min={0.2} max={1} step={0.05} suffix="" onChange={v => setSettings({...settings, settingsOpacity: v})} />
                    <p className="text-xs text-[#7a6b5d] leading-relaxed flex items-center">系统面板透明度影响设置、存档等覆盖界面的观感；对话框排版请进入预览调整。</p>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="主动搭话" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                    <div className="flex flex-col md:flex-row gap-6">
                      <div className="flex-1">
                        <SettingToggle label="开启主动搭话" value={settings.enableProactiveChat} onChange={v => setSettings({...settings, enableProactiveChat: v})} />
                        <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">开启后，在你一段时间没有输入时，AI 会在设定的时间范围内主动发送消息。</p>
                      </div>
                      {settings.enableProactiveChat && (
                        <div className="flex-1 flex flex-col gap-4 justify-center border-t-2 md:border-t-0 md:border-l-2 border-dashed border-[#e6d5b8] pt-6 md:pt-0 md:pl-6">
                          <SettingSlider label="最小间隔时长" value={settings.proactiveMinInterval} min={1} max={60} step={1} suffix="分钟" onChange={v => setSettings({...settings, proactiveMinInterval: Math.min(v, settings.proactiveMaxInterval)})} />
                          <SettingSlider label="最大间隔时长" value={settings.proactiveMaxInterval} min={1} max={120} step={1} suffix="分钟" onChange={v => setSettings({...settings, proactiveMaxInterval: Math.max(v, settings.proactiveMinInterval)})} />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="行为互动设定" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="flex flex-col gap-3">
                        <SettingToggle label="启用剧情选项推演" value={settings.enablePlotOptions} onChange={v => setSettings({...settings, enablePlotOptions: v})} />
                        {settings.enablePlotOptions && (
                          <div className="bg-[#fdfaf5] border border-[#e6d5b8] p-4 rounded-lg shadow-inner mt-1 relative overflow-hidden">
                            <div className="absolute top-0 left-0 w-1 h-full bg-[#ba3f42]"></div>
                            <label className="block text-xs font-bold text-[#ba3f42] mb-2">推演模型来源</label>
                            <p className="text-xs text-[#7a6b5d] leading-relaxed">剧情选项与主对话统一由电脑端 AI 服务生成，终端不保存或输入任何 API 密钥。</p>
                          </div>
                        )}
                      </div>
                      <div className="md:col-span-2 flex justify-between gap-4 border-t border-dashed border-[#e6d5b8] pt-6">
                        <SettingToggle label="文字流式打字机效果" value={settings.enableStreaming} onChange={v => setSettings({...settings, enableStreaming: v})} />
                        {settings.enableStreaming && <div className="flex-1 max-w-sm"><SettingSlider label="打字速度" value={settings.typingSpeed} min={10} max={150} step={10} suffix="ms" onChange={v => setSettings({...settings, typingSpeed: v})} /></div>}
                      </div>
                      <div className="md:col-span-2 pt-2"><SettingSlider label="长段落文本滑动显示行数" value={settings.vnLinesPerPage} min={2} max={12} step={1} suffix="行" onChange={v => setSettings({...settings, vnLinesPerPage: v})} /></div>
                      
                      {/* ✨ 新增：排版与打字机效果实时预览框 */}
                      <div className="md:col-span-2 pt-6 border-t border-dashed border-[#e6d5b8]">
                         <label className="block text-sm font-bold text-[#ba3f42] mb-3 flex items-center gap-2"><Eye size={16}/> 动态排版与打字机效果预览</label>
                         <div className="p-6 rounded-xl bg-black/80 shadow-inner min-h-[160px] border-2 border-white/10 flex items-start overflow-hidden">
                            <TypewriterPreview 
                               speed={settings.workMode ? Math.max(5, settings.typingSpeed / 3) : settings.typingSpeed} 
                               text={"初次见面，请多关照！\n这将会是您在游戏内看到的实际文字排版效果。\n您可以自由调节上方的「文本行距」和「打字速度」，\n来找到最适合您的阅读节奏哦~"} 
                               textStyle={{ color: settings.dialogTextColor, fontFamily: settings.dialogFontFamily, lineHeight: settings.dialogLineHeight || 1.8, fontSize: '1.125rem', letterSpacing: '0.05em' }}
                            />
                         </div>
                      </div>

                    </div>
                  </div>
                </div>
              )}

              {/* 3. 声音设定 Tab */}
              {settingsTab === 'sound' && (
                <div className="space-y-8 animate-fade-in">
                  
                  <SettingSectionTitle title="主界面音乐组件设定" />
	                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
	                    <SettingToggle label="在主界面显示音乐播放器 (可拖拽)" value={settings.showTitleBgmPlayer} onChange={v => setSettings({...settings, showTitleBgmPlayer: v})} />
	                    <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">导入的背景音乐会自动开始播放；若浏览器拦截了自动播放，在页面首次点击后会自动开始。顺序播放会在列表末尾回到第一首循环播放。</p>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="音量与播放控制" />
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <SettingSlider label="背景音乐音量 (BGM)" value={settings.bgmVolume} min={0} max={1} step={0.05} suffix="" onChange={v => setSettings({...settings, bgmVolume: v})} />
                    <SettingSlider label="语音合成音量 (TTS)" value={settings.ttsVolume} min={0} max={1} step={0.05} suffix="" onChange={v => setSettings({...settings, ttsVolume: v})} />
                    <SettingSlider label="语音播放倍速 (Rate)" value={settings.ttsPlaybackRate} min={0.5} max={2.0} step={0.1} suffix="x" onChange={v => setSettings({...settings, ttsPlaybackRate: v})} />
                  </div>
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <label className="block text-sm font-bold text-[#ba3f42] mb-3"><span className="text-sm">✱</span> 导入本地背景音乐 (支持多首)</label>
                    <div className="flex gap-4 items-center mb-4">
                      <input type="file" accept="audio/*" multiple onChange={handleBgmUpload} className="block w-full text-sm text-[#7a6b5d] file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-bold file:bg-[#8fbf8f] file:text-white hover:file:bg-[#7ebd7e] cursor-pointer"/>
                      <select value={settings.bgmMode} onChange={e => setSettings({...settings, bgmMode: e.target.value})} className="bg-white border border-[#d9c5b2] text-[#4a4036] font-bold text-sm rounded-md px-4 py-2 outline-none shadow-inner focus:border-[#ba3f42]">
                        <option value="sequential">顺序播放</option><option value="random">随机播放</option><option value="loop">单曲循环</option>
                      </select>
                    </div>
                    {bgmList.length > 0 && (
                      <div className="max-h-40 overflow-y-auto light-scrollbar bg-white rounded-lg p-2 border border-[#e6d5b8] space-y-1 mb-6">
                        {bgmList.map((bgm, idx) => (
                          <div key={bgm.id} className={`flex justify-between items-center px-4 py-2 rounded text-sm group transition-colors ${currentBgmIndex === idx ? 'bg-[#8fbf8f]/20 font-bold text-[#4a4036]' : 'hover:bg-black/5 text-[#7a6b5d]'}`}>
                            <span className="truncate pr-4 flex-1 cursor-pointer" onClick={() => { setCurrentBgmIndex(idx); if(!isBgmPlaying) toggleBgm(); }}>{currentBgmIndex === idx && isBgmPlaying ? '🎶 ' : ''}{bgm.name}</span>
                            <button onClick={() => removeBgm(bgm.id)} className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-600 px-2 shrink-0"><Trash2 size={16}/></button>
                          </div>
                        ))}
                      </div>
                    )}
                    <SettingToggle label="切歌时在右上角显示歌曲名称" value={settings.enableBgmToast} onChange={v => setSettings({...settings, enableBgmToast: v})} />
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="语音合成 (TTS)" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                    <SettingToggle label="开启全局 TTS 自动朗读" value={settings.ttsEnabled} onChange={v => setSettings({...settings, ttsEnabled: v})} />
                    <div className={`grid grid-cols-1 md:grid-cols-3 gap-6 transition-opacity ${!settings.ttsEnabled && 'opacity-50 pointer-events-none'}`}>
                      <div>
                        <label className="block text-sm font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 发音语言</label>
                        <select disabled value="JP" className="w-full bg-[#fdfaf5] border border-[#e6d5b8] text-[#a89578] font-bold rounded-md px-3 py-2 outline-none shadow-inner cursor-not-allowed">
                          <option value="JP">日文 (JP)</option>
                        </select>
                      </div>
                      <div className="md:col-span-2 bg-[#fdfaf5] p-4 rounded-lg border border-[#e6d5b8] shadow-inner">
                        <p className="text-sm font-bold text-[#4a4036] flex items-center gap-2">
                          <Mic size={16} className="text-[#ba3f42]"/>
                          {hostStatus?.tts?.configured ? '电脑端音色配置已填写' : '等待电脑端配置音色'}
                        </p>
                        <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">
                          当前音色：<strong className="text-[#ba3f42]">{hostStatus?.tts?.speaker || '未设置'}</strong>，日语推理。
                          Bert-VITS2 服务地址、模型选择和角色音色仅由电脑端 <code className="bg-white px-1 py-0.5 rounded border border-[#d9c5b2]">Data/config/app.json</code> 管理。
                        </p>
                      </div>
                      <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-dashed border-[#e6d5b8] pt-5">
                        <SettingSlider label="韵律随机度 (SDP Ratio)" value={settings.ttsSdpRatio ?? 0.2} min={0} max={1} step={0.05} suffix="" onChange={v => setSettings({...settings, ttsSdpRatio: v})} />
                        <SettingSlider label="音色噪声 (Noise)" value={settings.ttsNoise ?? 0.6} min={0} max={2} step={0.05} suffix="" onChange={v => setSettings({...settings, ttsNoise: v})} />
                        <SettingSlider label="时长噪声 (Noise W)" value={settings.ttsNoiseW ?? 0.8} min={0} max={2} step={0.05} suffix="" onChange={v => setSettings({...settings, ttsNoiseW: v})} />
                        <SettingSlider label="生成时长倍率 (Length)" value={settings.ttsLength ?? 1.0} min={0.2} max={2} step={0.05} suffix="x" onChange={v => setSettings({...settings, ttsLength: v})} />
                      </div>
                      <div className="md:col-span-3 border-t border-dashed border-[#e6d5b8] pt-4">
                        <SettingSlider label="流式分句停顿时间 (句与句之间的间隔)" value={settings.ttsSentencePause} min={0} max={3000} step={10} suffix="ms" onChange={v => setSettings({...settings, ttsSentencePause: v})} />
                      </div>
                      <p className="md:col-span-3 text-xs text-[#7a6b5d] leading-relaxed bg-[#fdfaf5] p-3 rounded-lg border border-[#e6d5b8]">中文回答完成后，电脑端会先转换为日文朗读稿，再分段交给 Bert-VITS2 生成语音。这样能避免中文被误送入日语音色模型。</p>
                      <div className="md:col-span-3 border-t border-dashed border-[#e6d5b8] pt-5 space-y-4">
                        <SettingToggle label="语音播放时驱动 Live2D 张嘴" value={settings.enableTtsLipSync} onChange={v => setSettings({...settings, enableTtsLipSync: v})} />
                        {settings.enableTtsLipSync && (
                          <SettingSlider label="口型张合幅度" value={settings.ttsLipSyncStrength ?? 1.6} min={0.2} max={3} step={0.1} suffix="x" onChange={v => setSettings({...settings, ttsLipSyncStrength: v})} />
                        )}
                        <p className="text-xs text-[#7a6b5d] leading-relaxed bg-[#fdfaf5] p-3 rounded-lg border border-[#e6d5b8]">依据正在播放的语音实时驱动模型嘴部开合。</p>
                      </div>
                    </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

	                  <SettingSectionTitle title="中文显示与日语朗读" />
	                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
	                    <div className="flex flex-col gap-4">
	                      <p className="text-xs text-[#7a6b5d] leading-relaxed">开启 TTS 后，ATRI 会在对话框中显示中文回复，同时将对应的日文回复交给本机 Bert-VITS2 朗读。</p>
	                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-dashed border-[#e6d5b8]">
	                        <div><label className="block text-sm font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 屏幕显示语种</label><select disabled value="zh" className="w-full bg-[#fdfaf5] border border-[#e6d5b8] text-[#a89578] font-bold rounded-md px-3 py-2 outline-none shadow-inner cursor-not-allowed"><option value="zh">中文 (zh)</option></select></div>
	                        <div><label className="block text-sm font-bold text-[#ba3f42] mb-2">语音合成语种</label><select disabled value="JP" className="w-full bg-[#fdfaf5] border border-[#e6d5b8] text-[#a89578] font-bold rounded-md px-3 py-2 outline-none shadow-inner cursor-not-allowed"><option value="JP">日文 (JP)</option></select></div>
	                      </div>
	                    </div>
	                  </div>
                </div>
              )}

            {/* 4. 剧本角色 Tab */}
              {settingsTab === 'character' && (
                <div className="space-y-8 animate-fade-in">
                  <SettingSectionTitle title="当前角色设定" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                    <div className="grid grid-cols-2 gap-6">
                      <div><label className="block text-sm font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 玩家名称 (我)</label><input type="text" value={settings.userName} onChange={e => setSettings({...settings, userName: e.target.value})} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] font-bold rounded-md px-4 py-2 outline-none shadow-inner focus:border-[#ba3f42]"/></div>
                      <div><label className="block text-sm font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 对话角色名称 (对象)</label><input type="text" value={settings.aiName} onChange={e => setSettings({...settings, aiName: e.target.value})} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] font-bold rounded-md px-4 py-2 outline-none shadow-inner focus:border-[#ba3f42]"/></div>
                    </div>
                    <div><label className="block text-sm font-bold text-[#ba3f42] mb-2"><span className="text-sm">✱</span> 人设 / 系统提示词</label><textarea value={settings.customSystemPrompt} onChange={e => setSettings({...settings, customSystemPrompt: e.target.value})} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] leading-relaxed rounded-md px-4 py-3 outline-none shadow-inner focus:border-[#ba3f42] min-h-[120px]" /></div>
                    
                    {/* ✨ 重构：世界观设定的卡片库 */}
                    <div className="pt-6 border-t border-[#e6d5b8]">
                        <div className="flex justify-between items-center mb-4">
                            <label className="block text-sm font-bold text-[#ba3f42]">世界观与背景设定 (选填)</label>
                            <button onClick={saveWorldviewProfile} className="px-4 py-2 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-sm rounded-full flex items-center transition-colors shadow-md"><Plus size={16} className="mr-1.5" /> 存为新预设</button>
                        </div>
                        <textarea value={settings.worldviewText || ''} onChange={e => setSettings({...settings, worldviewText: e.target.value})} className="w-full bg-white border border-[#d9c5b2] text-[#4a4036] leading-relaxed rounded-md px-4 py-3 outline-none shadow-inner focus:border-[#ba3f42] min-h-[100px] mb-6" placeholder="在此处补充当前对话所处的世界观、背景故事、前置条件等... (将与人设一同作为系统提示词发送)" />
                        
                       <h4 className="text-sm font-bold text-[#ba3f42] mb-3">世界观预设库</h4>
                        {settings.worldviewProfiles?.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-64 overflow-y-auto light-scrollbar pr-2">
                            {settings.worldviewProfiles.map(profile => (
                              <div key={profile.id} className="flex flex-col p-4 bg-white border-2 border-[#e6d5b8] rounded-xl hover:border-[#c44a4a] transition-colors shadow-sm">
                                <div className="flex justify-between items-center mb-2">
                                  <span className="text-base font-black text-[#c44a4a] truncate">{profile.name}</span>
                                  <div className="flex gap-1.5 shrink-0">
                                    <button onClick={() => applyWorldviewProfile(profile)} className="px-3 py-1 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-xs rounded-full transition-colors shadow-sm">切换加载</button>
                                    <button onClick={() => exportWorldviewProfile(profile)} className="p-1 text-[#f59e0b] hover:bg-[#fef3c7] rounded transition-colors" title="导出TXT"><Download size={16}/></button>
                                    <button onClick={() => renameWorldviewProfile(profile.id, profile.name)} className="p-1 text-[#4fa0d8] hover:bg-[#e0f2fe] rounded transition-colors" title="重命名"><Edit3 size={16}/></button>
                                    <button onClick={() => deleteWorldviewProfile(profile.id)} className="p-1 text-red-400 hover:bg-red-50 rounded transition-colors" title="删除"><Trash2 size={16}/></button>
                                  </div>
                                </div>
                                <span className="text-[10px] text-[#a89578] truncate mt-1">{profile.text}</span>
                              </div>
                            ))}
                          </div>
                        ) : (<div className="text-center text-[#a89578] text-sm py-6 font-bold border-2 border-dashed border-[#e6d5b8] rounded-xl bg-white/40">暂无世界观预设，请上方“存为新预设”。</div>)}
                    </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="角色卡库管理" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <div className="flex justify-between items-center mb-6">
                      <p className="text-sm text-[#7a6b5d] font-bold">在此导入TXT角色卡，或将上方设定另存为新角色卡。</p>
                      <div className="flex gap-3">
                        <button onClick={saveCurrentAsCharCard} className="px-4 py-2 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-sm rounded-full flex items-center transition-colors shadow-md"><UserPlus size={16} className="mr-1.5" /> 存为新角色</button>
                        <label className="px-4 py-2 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white font-bold text-sm rounded-full flex items-center cursor-pointer transition-colors shadow-md"><Upload size={16} className="mr-1.5" /> 导入TXT<input type="file" accept=".txt" hidden onChange={importCharCard} /></label>
                      </div>
                    </div>
                    {settings.characterList.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-64 overflow-y-auto light-scrollbar pr-2">
                        {settings.characterList.map(card => (
                          <div key={card.id} className="flex flex-col p-4 bg-white border-2 border-[#e6d5b8] rounded-xl hover:border-[#c44a4a] transition-colors shadow-sm">
                            <div className="flex justify-between items-center mb-2">
                              <span className="text-base font-black text-[#c44a4a] truncate">{card.aiName}</span>
                              <div className="flex gap-1.5 shrink-0"><button onClick={() => switchCharacter(card)} className="px-3 py-1 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-xs rounded-full transition-colors shadow-sm">切换加载</button><button onClick={() => exportCharCard(card)} className="p-1 text-[#4fa0d8] hover:bg-[#e0f2fe] rounded transition-colors"><Download size={18}/></button><button onClick={() => deleteCharCard(card.id)} className="p-1 text-red-400 hover:bg-red-50 rounded transition-colors"><Trash2 size={18}/></button></div>
                            </div>
                            <span className="text-xs text-[#7a6b5d] font-bold truncate">玩家: {card.userName}</span><span className="text-[10px] text-[#a89578] truncate mt-1">{card.prompt}</span>
                          </div>
                        ))}
                      </div>
                    ) : (<div className="text-center text-[#a89578] text-sm py-8 font-bold border-2 border-dashed border-[#e6d5b8] rounded-xl bg-white/40">暂无保存的角色，请导入或新建。</div>)}
                  </div>
                </div>
              )}

             {/* 5. 模型接口 Tab */}
              {settingsTab === 'api' && (
                <div className="space-y-8 animate-fade-in">
                  <SettingSectionTitle title="电脑端大语言模型服务" />
                  <div className="bg-[#e0f2fe]/50 border-2 border-[#4fa0d8]/30 p-5 rounded-xl text-[#1e3a8a] text-sm leading-relaxed shadow-sm mb-6">
                    <div className="flex items-center font-bold text-[#1e40af] mb-2"><Info size={18} className="mr-2"/> 安全模式已启用</div>
                    <p className="font-medium">API 地址、API Key 和默认模型由主机端 <code className="bg-white/80 px-1.5 py-0.5 rounded text-blue-800 border border-blue-200">Data/config</code> 管理。手机、平板、Windows 浏览器、Linux 浏览器或其它局域网访问终端只接收必要的公开状态，不保存密钥。</p>
                  </div>
                  
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm font-bold">
                      <div className="bg-white rounded-lg border border-[#e6d5b8] p-4"><p className="text-[#7a6b5d] mb-2">服务状态</p><p className={hostStatus?.ai?.configured ? 'text-green-600' : 'text-red-500'}>{hostStatus?.ai?.configured ? '已配置' : '等待电脑配置'}</p></div>
                      <div className="bg-white rounded-lg border border-[#e6d5b8] p-4"><p className="text-[#7a6b5d] mb-2">密钥状态</p><p className={hostStatus?.ai?.hasApiKey ? 'text-green-600' : 'text-amber-600'}>{hostStatus?.ai?.hasApiKey ? '已由电脑保管' : '未填写或免密服务'}</p></div>
                      <div className="bg-white rounded-lg border border-[#e6d5b8] p-4"><p className="text-[#7a6b5d] mb-2">当前模型</p><p className="text-[#4fa0d8] truncate">{hostStatus?.ai?.model || '未设置'}</p></div>
                    </div>
                    <div className="pt-4 border-t border-dashed border-[#e6d5b8]">
                        <SettingSlider label="模型创造力 / 发散度 (Temperature)" value={settings.aiTemperature || 0.7} min={0.0} max={2.0} step={0.1} suffix="" onChange={v => setSettings({...settings, aiTemperature: v})} />
                        <p className="text-xs text-[#7a6b5d] mt-2">该偏好会保存到电脑数据库；地址、密钥与默认模型只在主机配置文件中修改。</p>
                    </div>
                    <div className="pt-4 border-t border-[#e6d5b8] flex justify-end">
                        <button onClick={saveApiProfile} className="px-4 py-2 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-sm rounded-full flex items-center transition-colors shadow-md"><Plus size={16} className="mr-1.5" /> 保存参数预设</button>
                    </div>
                  </div>
                  
                  <SettingSectionTitle title="互动参数预设" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    {settings.apiProfiles?.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-64 overflow-y-auto light-scrollbar pr-2">
                        {settings.apiProfiles.map(profile => (
                          <div key={profile.id} className="flex flex-col p-4 bg-white border-2 border-[#e6d5b8] rounded-xl hover:border-[#4fa0d8] transition-colors shadow-sm">
                            <div className="flex justify-between items-center mb-2">
                              <span className="text-base font-black text-[#4fa0d8] truncate">{profile.name}</span>
                              <div className="flex gap-1.5 shrink-0">
                                <button onClick={() => applyApiProfile(profile)} className="px-3 py-1 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white font-bold text-xs rounded-full transition-colors shadow-sm">加载该配置</button>
                                <button onClick={() => renameApiProfile(profile.id, profile.name)} className="p-1 text-[#8fbf8f] hover:bg-[#eaf4ea] rounded transition-colors" title="重命名"><Edit3 size={16}/></button>
                                <button onClick={() => deleteApiProfile(profile.id)} className="p-1 text-red-400 hover:bg-red-50 rounded transition-colors" title="删除"><Trash2 size={16}/></button>
                              </div>
                            </div>
                            <span className="text-[10px] text-[#a89578] truncate mt-1">创造力(Temp): {profile.temp || 0.7}</span>
                          </div>
                        ))}
                      </div>
                    ) : (<div className="text-center text-[#a89578] text-sm py-8 font-bold border-2 border-dashed border-[#e6d5b8] rounded-xl bg-white/40">暂无保存的配置，请保存当前配置或新建。</div>)}
                  </div>
                </div>
              )}

              {/* 6. 数据管理 Tab */}
              {settingsTab === 'data' && (
                <div className="space-y-8 animate-fade-in">
                  <SettingSectionTitle title="手动存档" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm mb-8">
                    <p className="text-sm text-[#7a6b5d] font-bold leading-relaxed">存档只会在操作者点击 S、QS 或存档位时写入。开始新剧情、切换角色和后台运行都不会自动创建或覆盖存档。</p>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="长期记忆摘要" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm space-y-6">
                      <div className="flex flex-col md:flex-row gap-6">
                          <div className="flex-1">
                              <SettingToggle label="开启自动记忆归档" value={settings.enableMemory} onChange={v => setSettings({...settings, enableMemory: v})} />
                              <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">达到阈值后，系统会将较早对话整理为结构化长期记忆，并保留最近一段原始聊天作为上下文。</p>
                          </div>
                          {settings.enableMemory && (
                              <div className="flex-1 flex flex-col justify-center gap-4 border-t-2 md:border-t-0 md:border-l-2 border-dashed border-[#e6d5b8] pt-6 md:pt-0 md:pl-6">
                                <SettingSlider label="触发整理的对话条数阈值" value={settings.memoryInterval} min={20} max={500} step={10} suffix="条" onChange={v => setSettings({...settings, memoryInterval: v})} />
                                <SettingSlider label="整理后保留最近对话" value={settings.memoryRetainMessages || 24} min={4} max={80} step={4} suffix="条" onChange={v => setSettings({...settings, memoryRetainMessages: v})} />
                              </div>
                          )}
                      </div>
                      {settings.enableMemory && (
                        <div className="border-t border-dashed border-[#e6d5b8] pt-5">
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                            <div className="lg:col-span-1">
                              <SettingToggle label="定时保存长期记忆到主机目录" value={settings.enableMemoryAutoExport} onChange={v => setSettings({...settings, enableMemoryAutoExport: v})} />
                              <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">保存位置固定在主机端 <code className="bg-white px-1 py-0.5 rounded border border-[#e6d5b8]">Data/backups</code> 下的子目录，避免局域网终端写入任意路径。</p>
                            </div>
                            <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-5">
                              <div>
                                <label className="block text-sm font-bold text-[#ba3f42] mb-2">记忆保存子目录</label>
                                <div className="flex gap-2">
                                  <input type="text" value={settings.memorySaveDirectory ?? ''} onChange={e => setSettings({...settings, memorySaveDirectory: e.target.value})} placeholder="留空则保存到 Data/backups 根目录" className="flex-1 bg-[#fdfaf5] border border-[#d9c5b2] text-[#4a4036] font-bold rounded-lg px-3 py-2 outline-none shadow-inner focus:border-[#ba3f42]" />
                                  <button onClick={loadMemoryDirectories} className="px-3 py-2 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-xs font-bold rounded-lg transition-colors shadow-sm whitespace-nowrap">选择目录</button>
                                </div>
                                {memoryDirectories.length > 0 && (
                                  <select value={settings.memorySaveDirectory ?? ''} onChange={e => setSettings({...settings, memorySaveDirectory: e.target.value})} className="mt-2 w-full bg-white border border-[#d9c5b2] text-[#4a4036] font-bold rounded-lg px-3 py-2 outline-none shadow-inner focus:border-[#ba3f42] text-sm">
                                    {memoryDirectories.map(dir => <option key={dir || '__root'} value={dir}>{dir ? `Data/backups/${dir}` : 'Data/backups 根目录'}</option>)}
                                  </select>
                                )}
                                <p className="text-xs text-[#7a6b5d] mt-2">实际目录：Data/backups{settings.memorySaveDirectory ? `/${settings.memorySaveDirectory}` : ''}</p>
                              </div>
                              <div className={`${settings.enableMemoryAutoExport ? '' : 'opacity-50 pointer-events-none'}`}>
                                <SettingSlider label="长记忆自动保存间隔" value={settings.memoryAutoExportInterval || 30} min={1} max={240} step={1} suffix="分钟" onChange={v => setSettings({...settings, memoryAutoExportInterval: v})} />
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="border-t border-dashed border-[#e6d5b8] pt-5 mt-4 relative">
                          {isCompressingMemory && (<div className="absolute inset-0 bg-white/60 backdrop-blur-sm z-10 flex items-center justify-center rounded-lg"><span className="text-[#ba3f42] text-sm font-bold flex items-center animate-pulse"><RefreshCw size={16} className="animate-spin mr-2"/> 正在提取记忆...</span></div>)}
                          <input ref={memoryImportInputRef} type="file" accept=".json,.txt,application/json,text/plain" hidden onChange={handleImportMemory} />
                          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-3">
                            <label className="block text-sm font-bold text-[#ba3f42] flex items-center gap-2"><BookOpen size={16}/>当前剧情长期记忆</label>
                            <div className="flex flex-wrap gap-2">
                              <button onClick={handleOrganizeMemoryNow} disabled={isCompressingMemory} className="px-3 py-1.5 bg-[#4fa0d8] hover:bg-[#5db4f0] disabled:bg-[#d9c5b2] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><RefreshCw size={14} className={isCompressingMemory ? 'animate-spin' : ''}/> 立即整理</button>
                              <button onClick={handleExportMemory} className="px-3 py-1.5 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Download size={14}/> 导出记忆</button>
                              <button onClick={() => memoryImportInputRef.current?.click()} className="px-3 py-1.5 bg-[#f59e0b] hover:bg-[#fbbf24] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Upload size={14}/> 导入记忆</button>
                              <button onClick={() => saveActiveMemoryToHost()} className="px-3 py-1.5 bg-[#4fa0d8] hover:bg-[#5db4f0] text-white text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors shadow-sm"><Save size={14}/> 保存到目录</button>
                              <button onClick={handleClearMemory} className="px-3 py-1.5 bg-white hover:bg-red-50 text-red-500 border border-red-200 text-xs font-bold rounded-full flex items-center gap-1.5 transition-colors"><Trash2 size={14}/> 清空</button>
                            </div>
                          </div>
                          <textarea value={activeSession?.memorySummary || formatMemoryBookForPrompt(activeSession?.memoryBook, '')} onChange={e => handleMemorySummaryChange(e.target.value)} placeholder="暂无长期记忆。可以点击「立即整理」从当前对话中提取，或导入 JSON/TXT 记忆文件。" className="w-full bg-[#fdfaf5] border border-[#d9c5b2] text-[#4a4036] font-bold leading-relaxed rounded-lg px-4 py-3 outline-none shadow-inner focus:border-[#ba3f42] min-h-[160px] text-sm resize-y" />
                          <p className="text-xs text-[#7a6b5d] mt-2 leading-relaxed">导出的 JSON 会包含摘要、自身人物设定、对话人设定、其他人物档案、偏好、事实、关系、时间线、待跟进事项与固定设定；TXT 导入会作为普通摘要写入。</p>
                      </div>
                  </div>
                  <div className="border-b-2 border-dashed border-[#e6d5b8] my-6"></div>

                  <SettingSectionTitle title="电脑端数据保存与备份" />
                  <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                    <p className="text-sm text-[#7a6b5d] font-bold mb-6 leading-relaxed">
                      聊天记录、设置、背景图、BGM 与 Live2D 文件均保存于主机端 <code className="bg-white px-1.5 py-0.5 rounded border border-[#e6d5b8]">Data/</code> 目录。
                      局域网访问终端只负责显示与操作，不持有主数据。请在主机上定期复制整个 Data 目录进行备份。
                    </p>
                    <div className="bg-white border border-[#e6d5b8] rounded-lg p-4 text-sm text-[#1e3a8a] font-bold">
                      备份对象：<code className="ml-2">项目目录/Data/</code>
                    </div>
                  </div>

                  <div className="bg-[#e0f2fe]/50 p-6 rounded-xl border border-[#4fa0d8]/30 shadow-sm mt-8">
                    <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                      <div><h4 className="text-sm font-bold text-[#1e40af] mb-1 flex items-center"><Info size={16} className="mr-1"/> 主机管理模式</h4><p className="text-xs text-[#7a6b5d] font-bold">配置密钥、恢复备份与清理数据属于电脑端管理操作，终端页面不会执行这些危险操作。</p></div>
                    </div>
                  </div>
                </div>
              )}
              
             {/* ✨ 7. 插件模组 Tab (新增) */}
              {settingsTab === 'mods' && (
                  <div className="space-y-8 animate-fade-in text-[#4a4036]">
                      <SettingSectionTitle title="第三方插件管理" />
                      <div className="bg-white/60 p-6 rounded-xl border border-[#e6d5b8] shadow-sm">
                          <div className="flex justify-between items-center mb-6">
                              <p className="text-sm text-[#7a6b5d] font-bold">导入 <code>.js</code> 或 <code>.txt</code> 插件文件以扩展功能或调整界面。</p>
                              <label className="px-4 py-2 bg-[#8fbf8f] hover:bg-[#7ebd7e] text-white font-bold text-sm rounded-full flex items-center cursor-pointer transition-colors shadow-md shrink-0">
                                  <Puzzle size={16} className="mr-1.5" /> 批量装载插件
                                  <input type="file" accept=".js,application/javascript,text/javascript,text/plain,*/*" multiple hidden onChange={handleModUpload} />
                              </label>
                          </div>
                          
                          {modsList.length > 0 ? (
                              <div className="space-y-3">
                                  {modsList.map(mod => (
                                      <div key={mod.id} className={`flex items-center justify-between p-4 rounded-xl border-2 transition-colors shadow-sm ${mod.enabled ? 'bg-white border-[#8fbf8f]/50' : 'bg-[#e8decb]/30 border-transparent opacity-80'}`}>
                                          <div className="flex items-center gap-3">
                                              <div className={`w-10 h-10 rounded-lg flex items-center justify-center text-white font-bold shadow-inner ${mod.enabled ? 'bg-[#8fbf8f]' : 'bg-[#a89578]'}`}><Shield size={20}/></div>
                                              <div>
                                                  <h5 className="font-bold text-base text-[#ba3f42]">{mod.name}</h5>
                                                  <p className="text-[10px] text-[#7a6b5d] uppercase tracking-wider mt-0.5">Installed: {mod.installDate}</p>
                                              </div>
                                          </div>
                                          <div className="flex gap-2 shrink-0">
                                              <button onClick={() => toggleModEnabled(mod.id, mod.enabled)} className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors shadow-sm ${mod.enabled ? 'bg-[#e8decb] text-[#7a6b5d] hover:bg-[#d9c5b2]' : 'bg-[#4fa0d8] text-white hover:bg-[#5db4f0]'}`}>
                                                  {mod.enabled ? '暂时停用' : '启用插件'}
                                              </button>
                                              <button onClick={() => { if(window.confirm('彻底卸载此插件？')) removeMod(mod.id); }} className="px-3 py-1.5 bg-red-100 text-red-500 hover:bg-red-500 hover:text-white rounded-full transition-colors shadow-sm">
                                                  <Trash2 size={14}/>
                                              </button>
                                          </div>
                                      </div>
                                  ))}
                              </div>
                          ) : (
                              <div className="text-center text-[#a89578] text-sm py-12 font-bold border-2 border-dashed border-[#e6d5b8] rounded-xl bg-white/40">
                                  暂无第三方插件。
                              </div>
                          )}
                      </div>
                  </div>
              )}

               {/* 关于 (About) Tab */}
              {settingsTab === 'about' && (
                <div className="space-y-6 md:space-y-8 animate-fade-in p-2 md:p-4">
                  <div className="bg-white rounded-2xl border border-[#e6d5b8] shadow-sm overflow-hidden">
                    <div className="p-6 md:p-8 border-b border-dashed border-[#e6d5b8] bg-[#fdfaf5]/80">
                      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
                        <div>
                          <p className="text-xs font-black text-[#4fa0d8] tracking-[0.35em] uppercase mb-2">Local Visual Novel AI Host</p>
                          <h2 className="text-2xl md:text-4xl font-black text-[#ba3f42] tracking-widest">ATRI Chat</h2>
                          <p className="text-sm text-[#7a6b5d] font-bold mt-3 leading-relaxed max-w-3xl">
                            面向局域网访问的本地 AI 视觉小说聊天系统。主机负责模型接口代理、资料保存、素材管理与本地语音服务；访问端可以是同一台电脑、手机、平板、Windows 浏览器、Linux 浏览器或其它设备。
                          </p>
                        </div>
                        <div className="shrink-0 text-left md:text-right">
                          <div className="text-xs text-[#7a6b5d] font-bold">Host Version</div>
                          <div className="text-2xl font-black text-[#4fa0d8]">2.0</div>
                        </div>
                      </div>
                    </div>

                    <div className="p-6 md:p-8 grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="bg-[#f8fbff] border border-[#d8eafe] rounded-xl p-5">
                        <div className="w-10 h-10 rounded-lg bg-[#4fa0d8] text-white flex items-center justify-center mb-4"><Monitor size={20}/></div>
                        <h4 className="font-black text-[#1e3a8a] mb-2">主机端</h4>
                        <p className="text-xs text-[#7a6b5d] font-bold leading-relaxed">保存 Data 目录、数据库、公开素材、TTS 配置和大模型密钥，负责向访问端提供页面与 API 代理。</p>
                      </div>
                      <div className="bg-[#f8fbff] border border-[#d8eafe] rounded-xl p-5">
                        <div className="w-10 h-10 rounded-lg bg-[#8fbf8f] text-white flex items-center justify-center mb-4"><ServerCrash size={20}/></div>
                        <h4 className="font-black text-[#1e3a8a] mb-2">访问端</h4>
                        <p className="text-xs text-[#7a6b5d] font-bold leading-relaxed">只需要浏览器即可操作，可在局域网内跨设备使用；不会写入或保存大模型 API Key。</p>
                      </div>
                      <div className="bg-[#f8fbff] border border-[#d8eafe] rounded-xl p-5">
                        <div className="w-10 h-10 rounded-lg bg-[#ba3f42] text-white flex items-center justify-center mb-4"><Shield size={20}/></div>
                        <h4 className="font-black text-[#1e3a8a] mb-2">安全边界</h4>
                        <p className="text-xs text-[#7a6b5d] font-bold leading-relaxed">密钥保留在主机端 <code className="bg-white px-1 py-0.5 rounded border border-[#d8eafe]">Data/config/secret.env</code>，聊天、存档、素材与语音权重也由主机端统一管理。</p>
                      </div>
                    </div>

                    <div className="px-6 md:px-8 pb-6 md:pb-8 grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="bg-white border border-[#e6d5b8] rounded-xl p-5">
                        <h4 className="text-sm md:text-base font-bold text-[#ba3f42] mb-4 flex items-center gap-2"><Database size={18} /> 技术栈</h4>
                        <div className="flex flex-wrap gap-2">
                          {['React 18', 'Vite 8', 'Tailwind CSS 4', 'Node.js 22', 'SQLite', 'Bert-VITS2', 'Live2D Cubism'].map(item => (
                            <span key={item} className="px-3 py-1.5 bg-[#fdfaf5] border border-[#e6d5b8] rounded-lg text-xs font-bold text-[#7a6b5d]">{item}</span>
                          ))}
                        </div>
                      </div>
                      <div className="bg-white border border-[#e6d5b8] rounded-xl p-5">
                        <h4 className="text-sm md:text-base font-bold text-[#ba3f42] mb-4 flex items-center gap-2"><Sparkles size={18} /> 鸣谢</h4>
                        <div className="space-y-2 text-xs text-[#7a6b5d] font-bold leading-relaxed">
                          <p>基于 QiuSui1145/GWC 二次开发。</p>
                          <p>语音推理支持来自 fishaudio/Bert-VITS2。</p>
                          <p>ATRI 相关角色灵感与素材请遵循原作品和素材许可证。</p>
                        </div>
                      </div>
                    </div>

                    <div className="px-6 md:px-8 py-4 border-t-2 border-dashed border-[#e6d5b8] text-xs text-[#a89578] font-bold tracking-widest leading-relaxed flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                      <span>ATRI Chat Host Ver.2.0</span>
                      <span>Powered by React, Tailwind CSS and Node.js</span>
                    </div>
                  </div>
                </div>
              )}

           </div>
            {/* Footer 区域 苍穹视觉适配 */}
            <div className="bg-white/40 border-t-[3px] border-white shrink-0 flex flex-wrap justify-center md:justify-end items-center p-[15px] md:px-[5%] gap-[8px] md:gap-[15px]">
              <div className="hidden">ATRI Chat Settings</div>
              <button onClick={handleReturnToTitle} className="w-full md:w-auto bg-[#5ab4ed] hover:bg-[#3ea3e6] hover:-translate-y-[1px] text-white px-[15px] md:px-[30px] py-[10px] font-bold text-[0.75rem] md:text-sm tracking-normal md:tracking-[2px] transition-all shadow-[2px_2px_5px_rgba(0,0,0,0.1)]">主界面</button>
              <button onClick={handleExitGame} className="w-full md:w-auto bg-[#5ab4ed] hover:bg-[#3ea3e6] hover:-translate-y-[1px] text-white px-[15px] md:px-[30px] py-[10px] font-bold text-[0.75rem] md:text-sm tracking-normal md:tracking-[2px] transition-all shadow-[2px_2px_5px_rgba(0,0,0,0.1)]">退出</button>
              <button onClick={saveAndCloseSettings} className="w-full md:w-auto bg-[#5ab4ed] hover:bg-[#3ea3e6] hover:-translate-y-[1px] text-white px-[15px] md:px-[30px] py-[10px] font-bold text-[0.75rem] md:text-sm tracking-normal md:tracking-[2px] transition-all shadow-[2px_2px_5px_rgba(0,0,0,0.1)]">保存并关闭</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
