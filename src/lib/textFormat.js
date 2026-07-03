export const splitTtsText = (text, maxChars = 120) => {
  const chunks = [];
  let remaining = String(text || '').trim();

  while (remaining.length > maxChars) {
    let splitAt = -1;
    const prefix = remaining.slice(0, maxChars + 1);
    for (const match of prefix.matchAll(/[。！？!?…\n，,、；;：:]/g)) {
      splitAt = match.index + match[0].length;
    }
    if (splitAt < Math.floor(maxChars * 0.4)) splitAt = maxChars;

    const chunk = remaining.slice(0, splitAt).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
};

export const splitReadyTtsSegments = (text, { flush = false, maxChars = 80 } = {}) => {
  const chunks = [];
  let consumed = 0;
  let pending = String(text || '');

  while (pending) {
    let splitAt = -1;
    for (const match of pending.matchAll(/[。！？!?…\n]/g)) {
      splitAt = match.index + match[0].length;
      break;
    }
    if (splitAt === -1 && pending.length >= maxChars) {
      splitAt = maxChars;
    }
    if (splitAt === -1) break;

    const chunk = pending.slice(0, splitAt).trim();
    if (chunk) chunks.push(chunk);
    consumed += splitAt;
    pending = pending.slice(splitAt);
  }

  if (flush && pending.trim()) {
    chunks.push(pending.trim());
    consumed += pending.length;
  }

  return { chunks, consumed };
};

export const sanitizeTtsText = (text) => String(text || '')
  .replace(/<\/?VOICE>?/gi, '')
  .replace(/<\/?TEXT>?/gi, '')
  .trim();

export const displayedReplyText = (text) => {
  const withoutMemo = String(text || '')
    .replace(/<ADD_MEMO>[\s\S]*?(?:<\/ADD_MEMO>|$)/gi, '')
    .trim();
  const taggedText = withoutMemo.match(/<TEXT>([\s\S]*?)(?:<\/TEXT>|$)/i)?.[1];
  return String(taggedText ?? withoutMemo)
    .replace(/<VOICE>[\s\S]*?(?:<\/VOICE>|$)/gi, '')
    .replace(/<\/?TEXT>?/gi, '')
    .trim();
};

export const hexToRgba = (hex, alpha) => {
  let r = 0;
  let g = 0;
  let b = 0;
  if (hex && hex.length === 4) {
    r = parseInt(hex[1] + hex[1], 16);
    g = parseInt(hex[2] + hex[2], 16);
    b = parseInt(hex[3] + hex[3], 16);
  } else if (hex && hex.length === 7) {
    r = parseInt(hex.substring(1, 3), 16);
    g = parseInt(hex.substring(3, 5), 16);
    b = parseInt(hex.substring(5, 7), 16);
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
