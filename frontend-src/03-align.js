/* ==========================================================================
   03 · 阅读模型构建与语音跟随对齐
   ========================================================================== */
const DIGIT_CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const CN_ALIAS = { 两: '二', 〇: '零', 幺: '一' };
const PINYIN = (typeof window !== 'undefined' && window.PINYIN_MAP) ? window.PINYIN_MAP : {};
const pinyinCache = new Map();

function charPinyin(ch) {
  if (!ch) return '';
  let py = pinyinCache.get(ch);
  if (py !== undefined) return py;
  py = PINYIN[ch] || '';
  pinyinCache.set(ch, py);
  return py;
}

/** 把一个任意字符归一成用于对齐的字符；标点、空白、符号返回空串。 */
function normalizeAlignChar(raw) {
  if (!raw) return '';
  let ch;
  try { ch = raw.normalize('NFKC'); } catch (error) { ch = raw; }
  if (ch.length !== 1) {
    // 兼容全角字母/数字经 NFKC 后仍是单字符的情况
    ch = Array.from(ch)[0] || '';
  }
  if (ch >= '0' && ch <= '9') return DIGIT_CN[Number(ch)];
  if (ch === '两' || ch === '〇' || ch === '幺') return CN_ALIAS[ch];
  const code = ch.codePointAt(0);
  if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) return ch;
  if (/[a-z]/.test(ch)) return ch;
  if (/[A-Z]/.test(ch)) return ch.toLowerCase();
  // 带音调的拉丁字母等：尽量保留字母本体
  if (code > 0x7f && /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(ch)) return ch.toLowerCase();
  return '';
}

function normalizeForAlign(text) {
  const units = [];
  for (const raw of Array.from(String(text || ''))) {
    const ch = normalizeAlignChar(raw);
    if (!ch) continue;
    units.push({ ch, py: charPinyin(ch) });
  }
  return units;
}

/* -- 自动分行 -------------------------------------------------------------- */
function splitIntoClauses(paragraph) {
  const pattern = /[^，。！？；：、,.!?;:…]+[，。！？；：、,.!?;:…]*["”’」』）)\]】]*|[，。！？；：、,.!?;:…]+/g;
  const matches = paragraph.match(pattern);
  return matches && matches.length ? matches : [paragraph];
}

function splitParagraphForPrompter(paragraph, maxLen) {
  const clauses = splitIntoClauses(paragraph);
  const lines = [];
  let current = '';
  const flush = () => {
    if (current.trim()) lines.push(current.trim());
    current = '';
  };
  const sentenceEnd = /[。！？!?…；;]["”’」』）)\]】]*\s*$/;
  for (const clause of clauses) {
    // 完整句子读完后，若当前行已有一定长度，就让下一句另起一行，避免把“停顿、”这类开头孤零零挂在上一行末尾
    if (current.trim() && sentenceEnd.test(current.trim()) && current.trim().length >= Math.floor(maxLen * 0.5)) flush();
    if (clause.length > maxLen * 1.22) {
      flush();
      let rest = clause;
      while (rest.length > maxLen) {
        let cut = maxLen;
        while (cut > Math.floor(maxLen * 0.6) && /[A-Za-z0-9]/.test(rest[cut - 1] || '') && /[A-Za-z0-9]/.test(rest[cut] || '')) cut -= 1;
        lines.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) current = rest;
      continue;
    }
    if (current && current.length + clause.length > maxLen && current.length >= Math.floor(maxLen * 0.5)) flush();
    current += clause;
  }
  flush();
  return lines.length ? lines : [paragraph];
}

function normalizeReadingParagraphs(input) {
  if (Array.isArray(input)) {
    return input.map((paragraph) => {
      if (Array.isArray(paragraph?.tokens)) return paragraph.tokens.filter((token) => token && token.text);
      if (Array.isArray(paragraph)) return paragraph.filter((token) => token && token.text);
      if (typeof paragraph === 'string') return [{ type: 'text', text: paragraph }];
      return [];
    }).filter((tokens) => tokens.length);
  }
  const text = normalizePlainText(String(input || ''));
  return text.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => [{ type: 'text', text: line }]);
}

function splitTokenParagraph(tokens, maxLen) {
  const cues = [];
  let source = '';
  tokens.forEach((token) => {
    if (token.type === 'cue') {
      const marker = String.fromCharCode(0xE000 + cues.length);
      cues.push(token);
      source += marker;
    } else {
      source += String(token.text || '').replace(/\n+/g, ' ');
    }
  });
  const lines = splitParagraphForPrompter(source, maxLen);
  return lines.map((line) => {
    const output = [];
    let buffer = '';
    const flush = () => {
      if (buffer.trim()) output.push({ type: 'text', text: buffer });
      buffer = '';
    };
    Array.from(line).forEach((ch) => {
      const code = ch.codePointAt(0);
      if (code >= 0xE000 && code < 0xE000 + cues.length) {
        flush();
        output.push(cues[code - 0xE000]);
      } else {
        buffer += ch;
      }
    });
    flush();
    return output;
  }).filter((lineTokens) => lineTokens.length);
}

function splitTextForPrompter(input, displayMode, fontSize) {
  const paragraphs = normalizeReadingParagraphs(input);
  const blocks = [];
  if (displayMode === 'original') {
    paragraphs.forEach((tokens, idx) => blocks.push({ tokens, paraStart: idx > 0 }));
    return blocks;
  }
  const maxLen = clamp(Math.round((20 * 44) / clamp(fontSize, 26, 96)), 10, 24);
  paragraphs.forEach((tokens, idx) => {
    const lines = splitTokenParagraph(tokens, maxLen);
    lines.forEach((lineTokens, lineIdx) => blocks.push({ tokens: lineTokens, paraStart: idx > 0 && lineIdx === 0 }));
  });
  return blocks;
}

/* -- 构建舞台阅读模型 ------------------------------------------------------ */
function tokenizeBlock(blockText) {
  const tokens = [];
  const chars = Array.from(blockText);
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (/\s/.test(ch)) {
      let text = '';
      while (i < chars.length && /\s/.test(chars[i])) { text += chars[i]; i += 1; }
      tokens.push({ text, type: 'sp' });
      continue;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let text = '';
      while (i < chars.length && /[A-Za-z0-9'’._-]/.test(chars[i])) { text += chars[i]; i += 1; }
      tokens.push({ text, type: 'word' });
      continue;
    }
    tokens.push({ text: ch, type: 'char' });
    i += 1;
  }
  return tokens;
}

/**
 * 构建舞台文字与对齐单元。
 * 返回：{ fragment, units, spans, blockTexts }
 * units 中的每个元素对应一个可对齐字符；spans 把 DOM 片段映射回单元区间。
 */
function buildReadingModel(input, settings) {
  const blocks = splitTextForPrompter(input, settings.displayMode, settings.fontSize);
  const fragment = document.createDocumentFragment();
  const units = [];
  const spans = [];
  const blockEls = [];
  const blockTexts = [];

  blocks.forEach((block, blockIdx) => {
    const p = document.createElement('p');
    p.className = 'prompt-block' + (block.paraStart ? ' para-start' : '');
    p.dataset.block = String(blockIdx);
    if (block.paraStart) p.style.marginTop = '0.62em';
    p.style.marginBottom = '';
    let visibleText = '';
    block.tokens.forEach((token) => {
      if (token.type === 'cue') {
        const label = String(token.text || '').trim();
        if (!label) return;
        const cue = document.createElement('span');
        cue.className = 'cue-mark stage-cue';
        cue.dataset.cue = label;
        cue.dataset.color = safeColor(token.color) || '#FF8A64';
        cue.dataset.size = token.size === 'large' ? 'large' : 'small';
        cue.style.setProperty('--cue-color', cue.dataset.color);
        cue.textContent = label;
        const u = units.length;
        const span = { el: cue, u0: u, u1: u, block: blockIdx, cue: true };
        cue.__ssSpan = span;
        spans.push(span);
        p.appendChild(cue);
        visibleText += label;
        return;
      }
      const pieces = tokenizeBlock(String(token.text || ''));
      pieces.forEach((piece) => {
        if (!piece.text) return;
        const el = document.createElement('span');
        el.className = 'tk' + (piece.type === 'word' ? ' word' : piece.type === 'sp' ? ' sp' : '');
        el.textContent = piece.text;
        const u0 = units.length;
        for (const raw of Array.from(piece.text)) {
          const ch = normalizeAlignChar(raw);
          if (!ch) continue;
          units.push({ ch, py: charPinyin(ch), raw, top: 0, bottom: 0, mid: 0, block: blockIdx });
        }
        const u1 = units.length;
        const span = { el, u0, u1, block: blockIdx };
        el.__ssSpan = span;
        spans.push(span);
        p.appendChild(el);
        visibleText += piece.text;
      });
    });
    fragment.appendChild(p);
    blockEls.push(p);
    blockTexts.push(visibleText);
  });

  return { fragment, units, spans, blockEls, blockTexts };
}

/* -- 序列对齐 -------------------------------------------------------------- */
function alignScore(q, s) {
  if (q.ch === s.ch) return 3.0;
  if (q.py && s.py && q.py === s.py) return 2.15;
  return -2.4;
}

/**
 * 局部序列对齐：query 是最近的识别文本，在稿件 units 的 [cursor-lookback, cursor+lookahead]
 * 窗口里寻找“以 query 结尾”的最佳匹配终点。
 */
function alignQueryToUnits(query, units, cursor, opts) {
  const N = units.length;
  const m = query.length;
  if (!N || !m) return null;
  const start = Math.max(0, cursor - opts.lookback);
  const end = Math.min(N, cursor + opts.lookahead);
  const n = end - start;
  if (n <= 0) return null;
  const localCursor = clamp(cursor - start, 0, n);
  const W = n + 1;
  const dp = new Float32Array((m + 1) * W);
  const mc = new Uint16Array((m + 1) * W);

  for (let i = 1; i <= m; i += 1) {
    const q = query[i - 1];
    const row = i * W;
    const prevRow = (i - 1) * W;
    for (let j = 1; j <= n; j += 1) {
      const s = units[start + j - 1];
      const sc = alignScore(q, s);
      let bestV = 0;
      let bestC = 0;

      // 对角：识别字符与稿件字符匹配
      let v = dp[prevRow + j - 1] + sc;
      let c = mc[prevRow + j - 1] + (sc > 0 ? 1 : 0);
      if (v > bestV) { bestV = v; bestC = c; }

      // 跳过识别文本中的一个字符（口癖、ASR 多字）
      v = dp[prevRow + j] - opts.gapText;
      if (v > bestV) { bestV = v; bestC = mc[prevRow + j]; }

      // 跳过稿件中的一个字符（漏读、跳词）
      v = dp[row + j - 1] - opts.gapScript;
      if (v > bestV) { bestV = v; bestC = mc[row + j - 1]; }

      if (bestV > 0) {
        dp[row + j] = bestV;
        mc[row + j] = bestC;
      }
    }
  }

  // 只接受“以识别文本结尾”的匹配（允许末尾 0~3 个字符暂未匹配）
  const tailSkips = Math.min(3, m);
  let best = null;
  // 允许在窗口内小幅回退（比如读错后重读上一句）；向前跳则需要更多匹配证据
  for (let j = 1; j <= n; j += 1) {
    let colBest = 0;
    let colMatches = 0;
    for (let i = m; i >= Math.max(1, m - tailSkips); i -= 1) {
      const skipped = m - i;
      const v = dp[i * W + j] - skipped * opts.gapText * 0.9;
      if (v > colBest) {
        colBest = v;
        colMatches = mc[i * W + j];
      }
    }
    if (colBest <= 0) continue;
    if (colMatches < opts.minMatches || colBest < opts.minScore) continue;

    const advance = j - localCursor;
    // 往回跳需要更多证据：至少 4 个字符匹配，避免环境里的短词把进度拽回去
    if (advance < 0 && (colMatches < opts.minMatches + 2 || colBest < opts.minScore + 4)) continue;
    const maxJump = opts.maxJumpBase + colMatches * opts.maxJumpPer;
    let adjusted = colBest - Math.max(0, advance) * 0.03 - Math.max(0, -advance) * 0.05;
    if (advance > maxJump) adjusted -= 8 + (advance - maxJump) * 0.15;
    // 短匹配（如环境里飘来的两个常用字）不允许把进度向前带很远；真正跳读通常有 4 个以上字符匹配
    if (advance > 6) {
      const needMatches = advance > 24 ? 5 : advance > 12 ? 4 : 3;
      if (colMatches < needMatches) adjusted -= 10 + (advance - 6) * 0.2;
    }
    // 轻微偏好更靠后的终点，让跟读更紧
    adjusted += Math.min(Math.max(advance, 0), 10) * 0.002;
    if (adjusted <= 0) continue;

    if (!best || adjusted > best.adjusted) {
      best = {
        adjusted,
        score: colBest,
        matches: colMatches,
        end: start + j,
        advance,
        skipped: 0,
      };
    }
  }
  if (!best) return null;
  if (best.end > N) best.end = N;
  return best;
}

/* -- 对齐控制器 ------------------------------------------------------------ */
function resetAlignment() {
  app.align.committed = '';
  app.align.partial = '';
  app.align.activeUtterance = null;
  app.align.lastRaw = '';
  app.align.debug = null;
  app.align.cursorAtStart = app.stage.cursor;
}

function alignmentQueryText() {
  const combined = `${app.align.committed} ${app.align.partial}`.trim();
  if (!combined) return '';
  // 只保留尾部 64 个字符，避免长稿累积过大
  return combined.slice(-96);
}

function runAlignment(options = {}) {
  if (app.ui.stage !== 'run' || app.ui.mode !== 'voice') return false;
  if (app.ui.paused || app.ui.completed) return false;
  const units = app.stage.units;
  if (!units.length) return false;
  const raw = alignmentQueryText();
  if (!raw) return false;
  if (!options.force && raw === app.align.lastRaw) return false;
  app.align.lastRaw = raw;
  const queryAll = normalizeForAlign(raw);
  if (!queryAll.length) return false;
  const query = queryAll.slice(-52);
  const opts = SENSITIVITY[app.settings.sensitivity] || SENSITIVITY.standard;
  const cursor = app.stage.cursor;
  const result = alignQueryToUnits(query, units, cursor, opts);
  if (!result) {
    app.align.debug = { accepted: false, query: query.map((q) => q.ch).join(''), cursor };
    return false;
  }
  app.align.debug = {
    accepted: true,
    score: Number(result.score.toFixed(2)),
    matches: result.matches,
    advance: result.advance,
    from: cursor,
    to: result.end,
    query: query.map((q) => q.ch).join(''),
  };
  if (result.end !== cursor) {
    app.align.lastAcceptedAt = performance.now();
    setCursor(result.end, { source: 'voice', autoScroll: true });
    return true;
  }
  return false;
}

function onAsrPartial(data) {
  const text = String(data.text || '').trim();
  if (!text) return;
  if (app.align.activeUtterance !== null && data.utterance !== app.align.activeUtterance) {
    // 上一句没有收到 final（极少见），把它的残留文本补进已提交内容
    if (app.align.partial) app.align.committed = `${app.align.committed} ${app.align.partial}`.trim().slice(-200);
    app.align.partial = '';
  }
  app.align.activeUtterance = data.utterance;
  app.align.partial = text;
  if (app.voice.lastSendAt) {
    app.ui.latencyMs = Math.max(0, performance.now() - app.voice.lastSendAt);
    updateLatencyChip();
  }
  updateTicker(text, false);
  runAlignment();
  broadcastStateThrottled();
}

function onAsrFinal(data) {
  const text = String(data.text || '').trim();
  if (!text) return;
  if (app.align.activeUtterance !== null && data.utterance < app.align.activeUtterance) return;
  if (data.utterance > (app.align.activeUtterance ?? data.utterance)) {
    if (app.align.partial) app.align.committed = `${app.align.committed} ${app.align.partial}`.trim();
  }
  app.align.committed = `${app.align.committed} ${text}`.trim().slice(-200);
  app.align.partial = '';
  app.align.activeUtterance = data.utterance + 1;
  if (data.engine === 'sensevoice') {
    app.ui.lastRefinedAt = Date.now();
  }
  updateTicker(text, data.engine === 'sensevoice');
  runAlignment({ force: true });
  broadcastStateThrottled();
}
