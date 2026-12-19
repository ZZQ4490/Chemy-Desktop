#!/usr/bin/env node
/* Chemy Local MCP Server (standalone, zero-dependency, stdio JSON-RPC 2.0).
 *
 * Shares the same read-only question bank data (dist/) as the Chemy Electron app,
 * but runs completely independently: an MCP client can launch it without starting
 * the Electron main app. Works with Node.js or the Electron executable
 * (ELECTRON_RUN_AS_NODE=1).
 *
 * Data root resolution: --root DIR | --data DIST_DIR | CHEMY_ROOT | CHEMY_DATA_DIR
 *   | ../dist relative to this script | dist/ next to this script | walking up from cwd.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_NAME = 'chemy-local';
const VERSION = '1.0.0';
const TOPICS = ['有机化学', '高分子化学', '晶体化学', '无机综合与结构推断', '方程式与元素化学', '热力学与化学平衡', '电化学', '动力学', '分析化学'];
const SLUGS = ['organic', 'polymer', 'crystal', 'inference', 'elements', 'equilibrium', 'electrochemistry', 'kinetics', 'analysis'];
const TOPIC_SLUGS = Object.fromEntries(TOPICS.map((t, i) => [t, SLUGS[i]]));
const SLUG_TO_TOPIC = Object.fromEntries(SLUGS.map((s, i) => [s, TOPICS[i]]));
const DEFAULT_BANK = 'chemy';

class ChemyError extends Error {
  constructor(code, message, details = null) { super(message); this.code = code; this.details = details; }
  toJSON() { return { code: this.code, message: this.message, ...(this.details != null ? { details: this.details } : {}) }; }
}

/* ------------------------------------------------------------------ helpers */
const DASH_RE = /[−–—‐‑]/g;
const WS_RE = /\s+/g;
function normalizeText(s) {
  return String(s ?? '').normalize('NFKC').replace(DASH_RE, '-').replace(WS_RE, ' ').trim();
}
function normalizeConceptKey(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s·・_—–\-]+/g, '').trim();
}
function naturalCompare(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
}
function editionOf(q) {
  if (!('edition' in q)) return 39;
  const v = q.edition;
  if (v === null || v === undefined || ['', '-', 'none', 'null', 'None'].includes(String(v).trim())) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}
function editionRank(ed) {
  if (ed === null || ed === undefined) return [3, 0];
  if (String(ed) === '0') return [2, 0];
  const n = Number(ed);
  if (Number.isInteger(n) && n >= 1900) return [0, -n];
  if (Number.isInteger(n)) return [1, -n];
  return [4, 0];
}
function editionLabel(ed) {
  if (ed === null || ed === undefined || ed === '' || ed === 'none') return '未分届';
  if (String(ed) === '0') return '综合模拟联赛';
  const n = Number(ed);
  if (Number.isInteger(n) && n >= 1900) return `${n}年`;
  return `第${ed}届`;
}
function bankOf(q) { return String(q.bank || DEFAULT_BANK).trim().toLowerCase(); }
function publisherOf(q) {
  const b = bankOf(q);
  if (b === DEFAULT_BANK) return 'Chemy';
  const p = String(q.publisher || '').trim();
  return !p || p === 'Chemy' ? b : p;
}
function uidOf(q) { return String(q.uid || ''); }
function paperKeyOf(q) {
  const bank = bankOf(q), ed = editionOf(q), ek = ed === null ? 'none' : String(ed);
  return bank === DEFAULT_BANK ? (ed === 39 ? String(q.paper) : `${ek}-${q.paper}`) : `${bank}:${ek}-${q.paper}`;
}
function sha8(text) {
  const n = BigInt('0x' + crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16)) % 100000000n;
  return '#' + String(n).padStart(8, '0');
}
function seededRng(seed) {
  let s = (Number.isFinite(Number(seed)) ? Number(seed) : 1) >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function htmlToText(html) {
  const alts = [];
  let text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, tag => {
      const m = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
      const alt = m ? (m[2] ?? m[3] ?? '') : '';
      if (alt && !/原图|模拟试题.*题目|模拟试题.*答案/.test(alt)) alts.push(alt);
      return ' ';
    })
    .replace(/<\/(?:p|div|li|h[1-6]|tr|td|th|table|blockquote|figure|figcaption)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return normalizeText(decodeEntities(text) + ' ' + alts.join(' '));
}
function extractImages(html) {
  const out = [];
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tag = m[0];
    const sm = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const src = sm ? (sm[2] ?? sm[3] ?? '') : '';
    if (!src || !src.startsWith('assets/')) continue;
    const am = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    out.push({ src, alt: am ? (am[2] ?? am[3] ?? '') : '' });
  }
  return out;
}
function htmlToMarkdown(html) {
  let s = String(html || '');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<img\b[^>]*>/gi, tag => {
    const sm = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const am = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const src = sm ? (sm[2] ?? sm[3] ?? '') : '', alt = am ? (am[2] ?? am[3] ?? '') : '';
    return src ? `![${alt}](${src})` : '';
  });
  s = s.replace(/<\/t[dh]>\s*/gi, ' | ')
    .replace(/<\/(?:p|div|h[1-6]|blockquote|table|figure|figcaption)>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ').replace(/<\/li>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(strong|b)\b[^>]*>/gi, '**').replace(/<\/(strong|b)>/gi, '**')
    .replace(/<(em|i)\b[^>]*>/gi, '*').replace(/<\/(em|i)>/gi, '*')
    .replace(/<(sub|sup)\b[^>]*>/gi, '<$1>').replace(/<\/(sub|sup)>/gi, '</$1>')
    .replace(/<\/?(?:span|a|code|small|section|tbody|thead|tr|ul|ol)(?:\s[^>]*)?>/gi, '')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function parseTopicNumberSpec(spec) {
  const raw = normalizeText(spec);
  if (!raw) return new Set();
  const parts = raw.split(/[,、，\s]+/).filter(Boolean);
  const nums = new Set();
  for (const part of parts) {
    if (!/^\d+(?:\s*-\s*\d+)?$/.test(part)) throw new ChemyError('INVALID_ARGUMENT', `无效专题题号范围语法: "${part}"（支持如 "12,15-18"）`);
    if (part.includes('-')) {
      const [a, b] = part.split('-').map(x => parseInt(x.trim(), 10));
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (hi - lo > 1000) throw new ChemyError('INVALID_ARGUMENT', `题号范围过大: ${part}`);
      for (let i = lo; i <= hi; i++) nums.add(i);
    } else nums.add(parseInt(part, 10));
  }
  return nums;
}
function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    for (let j = 0; j <= b.length; j++) row[j] = next[j];
  }
  return row[b.length];
}

/* ------------------------------------------------------------------ data root */
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') out.root = argv[++i];
    else if (argv[i] === '--data') out.data = argv[++i];
  }
  return out;
}
function findRoot(cli) {
  const cands = [];
  if (cli.root) cands.push(path.resolve(cli.root));
  if (cli.data) { const d = path.resolve(cli.data); cands.push(d, path.dirname(d)); }
  if (process.env.CHEMY_ROOT) cands.push(path.resolve(process.env.CHEMY_ROOT));
  if (process.env.CHEMY_DATA_DIR) { const d = path.resolve(process.env.CHEMY_DATA_DIR); cands.push(d, path.dirname(d)); }
  cands.push(path.resolve(SCRIPT_DIR, '..'), path.resolve(SCRIPT_DIR, '..', '..'), path.resolve(SCRIPT_DIR), process.cwd());
  for (const dir of [path.resolve(SCRIPT_DIR, '..', 'dist'), path.resolve(SCRIPT_DIR, 'dist')]) cands.push(dir, path.resolve(dir, '..'));
  let cur = process.cwd();
  for (let i = 0; i < 5; i++) { cands.push(cur); cur = path.dirname(cur); }
  for (const c of cands) {
    if (fs.existsSync(path.join(c, 'dist', 'questions.json'))) return c;
    if (fs.existsSync(path.join(c, 'questions.json')) && path.basename(c) === 'dist') return path.dirname(c);
  }
  throw new ChemyError('REPO_NOT_FOUND', '未找到 Chemy 题库数据目录（需包含 dist/questions.json）。', { checked: cands.slice(0, 12) });
}

/* ------------------------------------------------------------------ store */
const STORE = { ready: false };
function loadStore(cli) {
  if (STORE.ready) return STORE;
  const root = findRoot(cli);
  const distDir = path.join(root, 'dist');
  const readJson = (p, optional = false) => {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch (e) { if (optional && e.code === 'ENOENT') return null; throw new ChemyError('FILE_READ_ERROR', `无法读取题库文件: ${p}`, { error: String(e.message || e) }); }
  };
  const rawQuestions = readJson(path.join(distDir, 'questions.json'));
  const presentation = readJson(path.join(distDir, 'presentation.json'));
  const numbering = readJson(path.join(distDir, 'numbering.json'));
  const banksDoc = readJson(path.join(distDir, 'banks.json'), true) || { banks: [] };
  const knowledge = readJson(path.join(distDir, 'knowledge-index.json'), true) || { concepts: [], entries: [], complete: false };
  const searchText = readJson(path.join(distDir, 'search-text.json'), true) || {};
  const questions = rawQuestions.map(q => {
    const bank = bankOf(q);
    return { ...q, bank, publisher: String(q.publisher || (bank === DEFAULT_BANK ? 'Chemy' : bank)), uid: String(q.uid || '').toLowerCase() };
  });
  const banksMeta = new Map();
  const bankOrder = [];
  const externalPapers = new Map();
  const putBank = (id, meta) => { if (!banksMeta.has(id)) { banksMeta.set(id, meta); bankOrder.push(id); } };
  putBank('chemy', { id: 'chemy', name: '综合模拟题库', group: 'main', aliases: ['chemy', 'official', '综合模拟题库', 'Chemy'], description: '经典化学奥林匹克综合模拟题库（第32～40届与综合模拟联赛）' });
  for (const b of (banksDoc.banks || [])) {
    const id = String(b.id || '').trim().toLowerCase();
    if (!id) continue;
    if (id === 'chemy') { banksMeta.get('chemy').name = b.name || '综合模拟题库'; continue; }
    const aliases = [...new Set([id, b.name, ...(b.aliases || [])].filter(Boolean).map(String))];
    putBank(id, { id, name: String(b.name || id), group: b.group || 'community', aliases, description: b.description || `${b.name} 题库` });
    for (const p of (b.papers || [])) {
      const ed = p.edition === null || p.edition === undefined || !/^\d+$/.test(String(p.edition).trim()) ? null : parseInt(p.edition, 10);
      externalPapers.set(`${id}:${ed === null ? 'none' : ed}-${p.paper}`, { ...p, bank: id, publisher: b.name, edition: ed, paper: p.paper });
    }
  }
  for (const q of questions) {
    const id = q.bank;
    if (!banksMeta.has(id)) putBank(id, { id, name: q.publisher || id, group: 'community', aliases: [id, q.publisher || id], description: `${q.publisher || id} 扩展题库` });
  }
  const byId = new Map(questions.map(q => [q.id, q]));
  const byUid = new Map(questions.filter(q => q.uid).map(q => [q.uid, q]));
  const byTopic = new Map(TOPICS.map(t => [t, questions.filter(q => q.topic === t)]));
  const numberById = numbering.numberById || {};
  const topicsByNumber = new Map();
  for (const q of questions) { const n = numberById[q.id]; if (n != null) topicsByNumber.set(`${q.topic}#${n}`, q); }
  const conceptsById = new Map((knowledge.concepts || []).map(c => [c.id, c]));
  const entriesById = new Map((knowledge.entries || []).map(e => [e.id, e]));
  Object.assign(STORE, {
    ready: true, root, distDir, questions, presentation, numbering, numberById, knowledge, conceptsById, entriesById, searchText,
    banksMeta, bankOrder, externalPapers, byId, byUid, byTopic, topicsByNumber,
    plainCache: new Map(), paperLabelCache: new Map(), paperAnchor: new Map(),
  });
  for (const q of questions) { const pk = paperKeyOf(q); if (!STORE.paperAnchor.has(pk)) STORE.paperAnchor.set(pk, q); }
  return STORE;
}
function bankName(id) { const m = STORE.banksMeta.get(id); return m ? m.name : id; }
function paperLabelFor(q) {
  const pk = paperKeyOf(q);
  if (STORE.paperLabelCache.has(pk)) return STORE.paperLabelCache.get(pk);
  const bank = bankOf(q), ed = editionOf(q);
  let label;
  if (bank !== DEFAULT_BANK) {
    const rec = STORE.externalPapers.get(pk);
    if (rec && rec.label) label = String(rec.label);
    else {
      const short = q.sourcePaperLabel || `${publisherOf(q)}模拟试题${q.paper}`;
      label = ed === null ? short : `${editionLabel(ed)} · ${short}`;
    }
  } else if (ed === 0) label = `第${q.paper}届综合模拟联赛`;
  else label = `第${ed}届 · ${q.sourcePaperLabel || `模拟试题${q.paper}`}`;
  STORE.paperLabelCache.set(pk, label);
  return label;
}
function shortPaperLabel(q) {
  const bank = bankOf(q), ed = editionOf(q);
  if (bank !== DEFAULT_BANK) {
    const rec = STORE.externalPapers.get(paperKeyOf(q));
    if (rec && rec.shortLabel) return String(rec.shortLabel);
    return q.sourcePaperLabel || `${publisherOf(q)}模拟试题${q.paper}`;
  }
  if (ed === 0) return `第${q.paper}届联赛`;
  return q.sourcePaperLabel || `模拟试题${q.paper}`;
}
function topicNumber(id) { const n = STORE.numberById[id]; return n === undefined ? null : Number(n); }
function questionSource(q) {
  let s = `来源：${paperLabelFor(q)} · 原第${q.number}题`;
  if (q.answerCorrectionPages) s += ` · 官方答案补正第${q.answerCorrectionPages}页`;
  return s;
}
function scoreText(q) {
  if (q.points == null) return q.percent == null ? '' : `（占 ${q.percent}%）`;
  return `（${q.points} 分${q.percent == null ? '' : `，占 ${q.percent}%`}）`;
}
function plainText(qId) {
  if (STORE.plainCache.has(qId)) return STORE.plainCache.get(qId);
  const q = STORE.byId.get(qId), pres = STORE.presentation[qId] || q || {};
  const ext = STORE.searchText[qId] || {};
  const body = ext.body ? normalizeText(ext.body) : htmlToText(pres.body || '');
  const answer = ext.answer ? normalizeText(ext.answer) : htmlToText(pres.answer || '');
  const out = { body, answer };
  STORE.plainCache.set(qId, out);
  return out;
}
function questionTitle(q, numberingMode = 'topic') {
  let title = q.title || '';
  if (title) {
    if (q.id === 'chemy32-12-22' && numberingMode === 'topic') title = title.replace('5-4', `${topicNumber(q.id)}-4`);
    return title;
  }
  const body = plainText(q.id).body;
  return `题干：${body.slice(0, 42)}${body.length > 42 ? '…' : ''}`;
}
function usableLinks(entry, minConfidence = 0.8, minStrength = 1) {
  if (!entry) return [];
  const out = [];
  for (const l of (entry.links || [])) {
    const conf = Number(l.confidence || 0), st = l.strength, sub = l.subquestions || [], reason = String(l.reason || '').trim();
    if (conf >= minConfidence && [1, 2, 3].includes(st) && st >= minStrength && sub.length && reason) out.push(l);
  }
  return out;
}
function formatSubquestionRef(q, refStr, numberingMode = 'topic') {
  if (refStr === '整题') return '整道题';
  if (numberingMode === 'original') return `第 ${refStr} 问`;
  const numStr = String(topicNumber(q.id)), orig = String(q.number);
  const displayed = refStr.replace(new RegExp(`^${orig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=-|$)`), numStr);
  return displayed === refStr ? `第 ${refStr} 问` : `第 ${displayed} 问（原 ${refStr}）`;
}
/* filters / resolution */
function resolveTopic(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text.toLowerCase() === 'all') return null;
  if (TOPIC_SLUGS[text]) return text;
  if (SLUG_TO_TOPIC[text.toLowerCase()]) return SLUG_TO_TOPIC[text.toLowerCase()];
  throw new ChemyError('INVALID_TOPIC', `未知专题: ${value}。可选专题: ${TOPICS.join(', ')}`, { validTopics: TOPICS });
}
function resolveSource(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || ['all', '全部'].includes(text.toLowerCase())) return null;
  const lower = text.toLowerCase();
  for (const id of STORE.bankOrder) {
    const m = STORE.banksMeta.get(id);
    if ([id, m.name, ...(m.aliases || [])].some(a => String(a).trim().toLowerCase() === lower)) return id;
  }
  throw new ChemyError('INVALID_SOURCE', `未知题库来源: ${value}。可用 all 或来源 ID/名称（如 chemy、huayingshe、icho、cobp）。`, { validSources: STORE.bankOrder });
}
function resolveEdition(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().toLowerCase();
  if (!text || text === 'all') return null;
  if (['0', 'league', '联赛', 'chemy联赛', 'chemy 联赛'].includes(text)) return 0;
  const ed = parseInt(text, 10);
  if (!Number.isInteger(ed)) throw new ChemyError('INVALID_EDITION', `无效届次: ${value}`);
  const avail = new Set(STORE.questions.map(editionOf).filter(v => v !== null));
  if (!avail.has(ed)) throw new ChemyError('INVALID_EDITION', `题库中不存在届次 ${value}`, { availableEditions: [...avail] });
  return ed;
}
function normalizeFilters(raw = {}) {
  const r = raw || {};
  const sourceVal = r.source ?? r.bank ?? r.publisher ?? null;
  const paperRaw = r.paper;
  const paper = paperRaw === null || paperRaw === undefined || ['', 'all'].includes(String(paperRaw).trim().toLowerCase()) ? null : String(paperRaw).trim();
  return { source: resolveSource(sourceVal), topic: resolveTopic(r.topic), edition: resolveEdition(r.edition), paper };
}
function matchesFilters(q, f) {
  if (f.source && bankOf(q) !== f.source) return false;
  if (f.topic && q.topic !== f.topic) return false;
  if (f.edition !== null && f.edition !== undefined && editionOf(q) !== f.edition) return false;
  if (f.paper) {
    const pk = paperKeyOf(q), ed = editionOf(q), bank = bankOf(q);
    const matched = f.paper === pk || (bank === DEFAULT_BANK && ed === 39 && f.paper === `39-${q.paper}`)
      || (f.edition !== null && f.edition !== undefined && f.paper === String(q.paper))
      || (f.source && f.paper === `${ed}-${q.paper}`);
    if (!matched) return false;
  }
  return true;
}
function resolveQuestionRef(ref) {
  const raw = String(ref ?? '').trim();
  if (!raw) throw new ChemyError('QUESTION_NOT_FOUND', '题目引用不能为空。');
  if (STORE.byId.has(raw)) return STORE.byId.get(raw);
  const uidKey = raw.toLowerCase().replace(/^(?:id\s*[:：]\s*|#)/, '').trim();
  if (/^[a-z0-9]{8}$/.test(uidKey) && STORE.byUid.has(uidKey)) return STORE.byUid.get(uidKey);
  let m = /^([^\s:#]+)\s*[:#]\s*(\d+)$/.exec(raw) || /^([^\s第]+?)\s*第\s*(\d+)\s*题$/.exec(raw);
  if (m) {
    const topic = resolveTopic(m[1]), num = parseInt(m[2], 10);
    const q = STORE.topicsByNumber.get(`${topic}#${num}`);
    if (q) return q;
    throw new ChemyError('QUESTION_NOT_FOUND', `专题 ${topic} 中不存在第 ${num} 题。`, { ref: raw });
  }
  m = /^([^:\s]+)\s*:\s*(league|联赛|\d+)-(\d+)-(\d+)$/i.exec(raw);
  if (m) {
    const bank = resolveSource(m[1]), ed = ['league', '联赛'].includes(m[2].toLowerCase()) ? 0 : parseInt(m[2], 10);
    const hit = STORE.questions.find(q => bankOf(q) === bank && editionOf(q) === ed && String(q.paper) === String(parseInt(m[3], 10)) && parseInt(q.number, 10) === parseInt(m[4], 10));
    if (hit) return hit;
  }
  m = /^(league|联赛|\d+)-(\d+)-(\d+)$/i.exec(raw);
  if (m) {
    const ed = ['league', '联赛'].includes(m[1].toLowerCase()) ? 0 : parseInt(m[1], 10);
    const cand = STORE.byId.get(`chemy${ed}-${parseInt(m[2], 10)}-${parseInt(m[3], 10)}`);
    if (cand) return cand;
  }
  throw new ChemyError('QUESTION_NOT_FOUND', `未找到题目: ${raw}。可使用题目 ID（如 chemy39-1-1、hys40-1-1）、8 位 UID、专题编号（如 有机化学:1）或 届次-卷号-题号（如 39-1-1、huayingshe:40-1-1）。`, { ref: raw });
}
function summaryCard(q, numberingMode = 'topic') {
  const qid = q.id, ed = editionOf(q), bank = bankOf(q), pres = STORE.presentation[qid] || q;
  const bodyImgs = extractImages(pres.body || ''), ansImgs = extractImages(pres.answer || '');
  const entry = STORE.entriesById.get(qid);
  const links = usableLinks(entry);
  const names = [], seen = new Set();
  for (const l of links) { const cid = l.conceptId; if (seen.has(cid) || !STORE.conceptsById.has(cid)) continue; seen.add(cid); names.push(STORE.conceptsById.get(cid).name); }
  return {
    id: qid, uid: uidOf(q), bank, publisher: publisherOf(q), topic: q.topic, topicSlug: TOPIC_SLUGS[q.topic],
    topicNumber: topicNumber(qid), edition: ed, editionLabel: editionLabel(ed), paper: q.paper, paperKey: paperKeyOf(q),
    paperLabel: paperLabelFor(q), originalNumber: q.number, source: questionSource(q), title: questionTitle(q, numberingMode),
    points: q.points ?? null, percent: q.percent ?? null, scoreText: scoreText(q), hasImages: Boolean(bodyImgs.length || ansImgs.length),
    imageCount: bodyImgs.length + ansImgs.length, analyzed: entry !== undefined, concepts: names,
  };
}
function coverage() {
  const analyzedIds = new Set(STORE.entriesById.keys());
  const total = STORE.questions.length, analyzed = [...analyzedIds].filter(id => STORE.byId.has(id)).length;
  const bySource = [];
  for (const bid of STORE.bankOrder) {
    const qs = STORE.questions.filter(q => bankOf(q) === bid);
    const a = qs.filter(q => analyzedIds.has(q.id)).length;
    if (qs.length > a) bySource.push({ id: bid, name: bankName(bid), analyzed: a, total: qs.length, unanalyzedCount: qs.length - a });
  }
  return { analyzed, total, complete: Boolean(STORE.knowledge.complete) && analyzed === total, unanalyzedCount: total - analyzed, unanalyzedBySource: bySource };
}
function conceptQuestionCounts(filters, minConfidence = 0.8, minStrength = 1) {
  const nf = normalizeFilters(filters || {});
  const counts = new Map();
  for (const entry of (STORE.knowledge.entries || [])) {
    const q = STORE.byId.get(entry.id);
    if (!q || !matchesFilters(q, nf)) continue;
    for (const cid of new Set(usableLinks(entry, minConfidence, minStrength).map(l => l.conceptId))) counts.set(cid, (counts.get(cid) || 0) + 1);
  }
  return counts;
}

/* ------------------------------------------------------------------ tools: status/catalog/concepts */
function toolStatus(args = {}) {
  const source = resolveSource(args.source);
  const qs = source ? STORE.questions.filter(q => bankOf(q) === source) : STORE.questions;
  const analyzedIds = new Set(STORE.entriesById.keys());
  const topics = TOPICS.map(t => { const list = qs.filter(q => q.topic === t); return { name: t, slug: TOPIC_SLUGS[t], count: list.length, analyzedCount: list.filter(q => analyzedIds.has(q.id)).length }; });
  return {
    engineVersion: VERSION, server: SERVER_NAME, mode: 'local-standalone', root: STORE.root, distDir: STORE.distDir,
    sourceFilter: source, totalQuestions: qs.length, totalPapers: new Set(qs.map(paperKeyOf)).size,
    numberingVersion: STORE.numbering.version, coverage: coverage(), conceptCount: STORE.conceptsById.size,
    sources: STORE.bankOrder.map(id => {
      const meta = STORE.banksMeta.get(id), bqs = STORE.questions.filter(q => bankOf(q) === id);
      return { id, name: meta.name, group: meta.group, description: meta.description || '', questionCount: bqs.length,
        paperCount: new Set(bqs.map(paperKeyOf)).size, analyzedCount: bqs.filter(q => analyzedIds.has(q.id)).length };
    }).filter(s => s.questionCount > 0),
    topics,
  };
}
function papersForBank(bankId, topic = null) {
  const qs = STORE.questions.filter(q => bankOf(q) === bankId && (!topic || q.topic === topic));
  const groups = new Map();
  for (const q of qs) { const pk = paperKeyOf(q); if (!groups.has(pk)) groups.set(pk, []); groups.get(pk).push(q); }
  const anchor = pk => STORE.paperAnchor.get(pk) || qs[0];
  const keys = [...groups.keys()].sort((a, b) => {
    const qa = anchor(a), qb = anchor(b);
    const ea = editionRank(editionOf(qa)), eb = editionRank(editionOf(qb));
    return ea[0] - eb[0] || ea[1] - eb[1] || naturalCompare(qa.paper, qb.paper);
  });
  return keys.map(pk => {
    const items = groups.get(pk).slice().sort((a, b) => naturalCompare(a.number, b.number));
    const first = items[0];
    return { paperKey: pk, bank: bankId, publisher: publisherOf(first), paper: first.paper, label: paperLabelFor(first), shortLabel: shortPaperLabel(first),
      questionCount: items.length, topics: TOPICS.filter(t => items.some(i => i.topic === t)), questionIds: items.map(i => i.id) };
  });
}
function toolListCatalog(args = {}) {
  const source = resolveSource(args.source), topic = resolveTopic(args.topic);
  const scoped = STORE.questions.filter(q => (!source || bankOf(q) === source) && (!topic || q.topic === topic));
  const banks = source ? [source] : STORE.bankOrder.filter(id => scoped.some(q => bankOf(q) === id));
  const includePapers = args.includePapers === undefined ? Boolean(source) : Boolean(args.includePapers);
  const sources = banks.map(id => {
    const meta = STORE.banksMeta.get(id), bqs = scoped.filter(q => bankOf(q) === id);
    const papers = (includePapers || source) ? papersForBank(id, topic) : null;
    return { id, name: meta.name, group: meta.group, questionCount: bqs.length, paperCount: (papers || papersForBank(id, topic)).length, ...(papers ? { papers } : {}) };
  });
  return { filters: { source, topic }, totalQuestions: scoped.length, totalPapers: new Set(scoped.map(paperKeyOf)).size, sources };
}
function formatConcept(c, counts) { return { id: c.id, name: c.name, aliases: c.aliases || [], questionCount: counts.get(c.id) || 0 }; }
function toolResolveConcept(args = {}) {
  const query = String(args.query ?? '');
  const key = normalizeConceptKey(query);
  if (!key) return { kind: 'empty', query, concepts: [] };
  const counts = conceptQuestionCounts(args.filters || {});
  const namesOf = c => [normalizeConceptKey(c.name), ...(c.aliases || []).map(normalizeConceptKey)];
  const concepts = STORE.knowledge.concepts || [];
  const exact = concepts.filter(c => namesOf(c).includes(key));
  if (exact.length) return { kind: exact.length === 1 ? 'exact' : 'ambiguous', query, concepts: exact.map(c => formatConcept(c, counts)) };
  const related = concepts.filter(c => namesOf(c).some(n => key.includes(n) || n.includes(key) || (key.length >= 3 && n.length >= 3 && levenshtein(n, key) <= 1)));
  related.sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || naturalCompare(a.name, b.name));
  return { kind: related.length ? 'suggestions' : 'unknown', query, concepts: related.slice(0, 12).map(c => formatConcept(c, counts)) };
}
function toolListConcepts(args = {}) {
  const limit = Number.isInteger(args.limit) ? args.limit : 50, offset = Number.isInteger(args.offset) ? args.offset : 0;
  if (limit < 1 || limit > 500) throw new ChemyError('INVALID_ARGUMENT', 'limit 须在 1～500 之间。');
  if (offset < 0) throw new ChemyError('INVALID_ARGUMENT', 'offset 不能为负数。');
  const counts = conceptQuestionCounts(args.filters || {});
  const key = normalizeConceptKey(args.query || '');
  const available = [];
  for (const c of (STORE.knowledge.concepts || [])) {
    const cnt = counts.get(c.id) || 0;
    if (cnt <= 0) continue;
    if (key) { const names = [normalizeConceptKey(c.name), ...(c.aliases || []).map(normalizeConceptKey)]; if (!names.some(n => n.includes(key))) continue; }
    available.push(formatConcept(c, counts));
  }
  available.sort((a, b) => b.questionCount - a.questionCount || naturalCompare(a.name, b.name));
  const page = available.slice(offset, offset + limit);
  return { total: available.length, limit, offset, hasMore: offset + page.length < available.length, concepts: page };
}

/* ------------------------------------------------------------------ tools: search */
function makeSnippet(text, terms, maxLen = 160) {
  if (!text) return '';
  if (!terms.length) return text.slice(0, maxLen) + (text.length > maxLen ? '…' : '');
  const lower = text.toLowerCase(), hits = terms.map(t => lower.indexOf(t)).filter(i => i >= 0);
  const start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 34);
  return `${start ? '…' : ''}${text.slice(start, start + maxLen)}${start + maxLen < text.length ? '…' : ''}`;
}
function toolSearch(args = {}) {
  const limit = Number.isInteger(args.limit) ? args.limit : 20, offset = Number.isInteger(args.offset) ? args.offset : 0;
  if (limit < 1 || limit > 100) throw new ChemyError('INVALID_ARGUMENT', 'limit 须在 1～100 之间。');
  if (offset < 0) throw new ChemyError('INVALID_ARGUMENT', 'offset 不能为负数。');
  const sort = args.sort || 'relevance';
  const validSorts = ['relevance', 'strength', 'topic_number', 'edition_desc', 'points_desc', 'points_asc'];
  if (!validSorts.includes(sort)) throw new ChemyError('INVALID_ARGUMENT', `无效排序方式: ${sort}。可选: ${validSorts.join(', ')}`);
  const nf = normalizeFilters({ source: args.source, topic: args.topic, edition: args.edition, paper: args.paper });
  const warnings = [];
  const excluded = new Set(args.excludeIds || []);
  const minStrength = Number.isInteger(args.minStrength) ? args.minStrength : 1;
  const minConfidence = args.minConfidence === undefined ? 0.8 : Number(args.minConfidence);
  let topicNumSet = null;
  if (typeof args.topicNumbers === 'string' && args.topicNumbers.trim()) topicNumSet = parseTopicNumberSpec(args.topicNumbers);
  else if (Array.isArray(args.topicNumbers) && args.topicNumbers.length) topicNumSet = new Set(args.topicNumbers.map(Number));

  let conceptResolution = null, targetConceptId = null;
  if (args.conceptId) {
    if (!STORE.conceptsById.has(args.conceptId)) throw new ChemyError('CONCEPT_NOT_FOUND', `知识点 ID 不存在: ${args.conceptId}`);
    targetConceptId = args.conceptId;
    conceptResolution = { kind: 'exact', query: args.conceptId, concepts: [{ id: args.conceptId, name: STORE.conceptsById.get(args.conceptId).name }] };
  } else if (args.concept && String(args.concept).trim()) {
    conceptResolution = toolResolveConcept({ query: args.concept, filters: nf });
    if (conceptResolution.kind === 'exact') targetConceptId = conceptResolution.concepts[0].id;
    else if (conceptResolution.kind === 'ambiguous') warnings.push(`知识点 "${args.concept}" 匹配多个规范名称，请从 conceptResolution.concepts 中选择精确 conceptId。`);
    else if (conceptResolution.kind === 'suggestions') warnings.push(`未精确匹配知识点 "${args.concept}"，已在 conceptResolution.concepts 返回候选建议，请确认后检索。`);
    else warnings.push(`未找到与 "${args.concept}" 相关的知识点，建议改用全库关键词搜索 query。`);
  }
  if (args.concept && String(args.concept).trim() && targetConceptId === null) {
    return { total: 0, limit, offset, hasMore: false, filters: nf, conceptResolution, warnings, hits: [] };
  }
  const cov = coverage();
  if (!cov.complete && (targetConceptId || args.analyzedOnly)) warnings.push(`知识点索引当前覆盖 ${cov.analyzed}/${cov.total} 题，按知识点筛选只包含已索引题目；关键词检索可覆盖全库。`);
  const terms = [...new Set(normalizeText(args.query || '').toLowerCase().split(' ').filter(Boolean))];
  const includeAnswers = Boolean(args.includeAnswers);
  const hits = [];
  for (const q of STORE.questions) {
    const qid = q.id;
    if (excluded.has(qid) || !matchesFilters(q, nf)) continue;
    if (topicNumSet && !topicNumSet.has(topicNumber(qid))) continue;
    const pts = q.points;
    if (args.minPoints !== undefined && args.minPoints !== null && (pts == null || Number(pts) < Number(args.minPoints))) continue;
    if (args.maxPoints !== undefined && args.maxPoints !== null && (pts == null || Number(pts) > Number(args.maxPoints))) continue;
    const entry = STORE.entriesById.get(qid);
    if (args.analyzedOnly && !entry) continue;
    let matchedLinks = [], strength = 0;
    if (targetConceptId) {
      matchedLinks = usableLinks(entry, minConfidence, minStrength).filter(l => l.conceptId === targetConceptId);
      if (!matchedLinks.length) continue;
      strength = Math.max(...matchedLinks.map(l => l.strength));
    } else if (entry) {
      const usable = usableLinks(entry, minConfidence, minStrength);
      if (usable.length) strength = Math.max(...usable.map(l => l.strength));
    }
    const pres = STORE.presentation[qid] || q;
    if (args.hasImages !== undefined && args.hasImages !== null) {
      const imgs = extractImages(pres.body || '').length + extractImages(pres.answer || '').length > 0;
      if (Boolean(args.hasImages) !== imgs) continue;
    }
    const plain = plainText(qid);
    const titleLower = normalizeText(q.title || '').toLowerCase(), uidLower = uidOf(q).toLowerCase();
    const bodyLower = plain.body.toLowerCase(), answerLower = includeAnswers ? plain.answer.toLowerCase() : '';
    const locs = [];
    if (targetConceptId) locs.push('concept');
    let titleHits = 0, uidExact = false, answerMatch = false;
    if (terms.length) {
      const singleUid = terms.length === 1 ? terms[0].replace(/^(?:id\s*[:：]\s*|#)/, '').trim() : null;
      uidExact = Boolean(singleUid && /^[a-z0-9]{8}$/.test(singleUid) && uidLower === singleUid);
      const mainMatch = uidExact || terms.every(t => titleLower.includes(t) || bodyLower.includes(t) || (uidLower && uidLower.includes(t)));
      if (!mainMatch) {
        if (!includeAnswers || !terms.every(t => titleLower.includes(t) || bodyLower.includes(t) || answerLower.includes(t))) continue;
        answerMatch = true;
      }
      if (uidExact) locs.push('uid');
      const rawTitle = terms.filter(t => titleLower.includes(t)).length;
      titleHits = rawTitle + (uidExact ? 20 : 0);
      if (rawTitle) locs.push('title');
      if (terms.some(t => bodyLower.includes(t))) locs.push('body');
      if (answerMatch) locs.push('answer');
    }
    const card = summaryCard(q);
    card.snippet = makeSnippet(answerMatch ? plain.answer : plain.body, terms);
    card.matchLocations = locs; card.strength = strength;
    if (matchedLinks.length) {
      card.matchedLinks = matchedLinks.map(l => ({ subquestions: l.subquestions.map(sq => formatSubquestionRef(q, sq)), rawSubquestions: l.subquestions, strength: l.strength, confidence: l.confidence, reason: l.reason }));
    }
    const priority = (uidExact ? 100 : 0) + (answerMatch ? 0 : 10) + titleHits * 5;
    hits.push({ card, priority, titleHits, strength });
  }
  const topicIdx = t => { const i = TOPICS.indexOf(t); return i < 0 ? 99 : i; };
  const pointsOrNull = q => (q.points == null ? null : Number(q.points));
  const cmp = (a, b) => {
    const ca = a.card, cb = b.card;
    if (sort === 'strength') return b.strength - a.strength || b.titleHits - a.titleHits || topicIdx(ca.topic) - topicIdx(cb.topic) || ca.topicNumber - cb.topicNumber;
    if (sort === 'topic_number') return topicIdx(ca.topic) - topicIdx(cb.topic) || ca.topicNumber - cb.topicNumber;
    if (sort === 'edition_desc') return editionCompare(ca, cb) || topicIdx(ca.topic) - topicIdx(cb.topic) || ca.topicNumber - cb.topicNumber;
    if (sort === 'points_desc' || sort === 'points_asc') {
      const pa = pointsOrNull(ca), pb = pointsOrNull(cb);
      if (pa === null && pb !== null) return 1; if (pa !== null && pb === null) return -1;
      if (pa !== pb) return sort === 'points_desc' ? pb - pa : pa - pb;
      return topicIdx(ca.topic) - topicIdx(cb.topic) || ca.topicNumber - cb.topicNumber;
    }
    return b.priority - a.priority || topicIdx(ca.topic) - topicIdx(cb.topic) || ca.topicNumber - cb.topicNumber;
  };
  hits.sort(cmp);
  const total = hits.length;
  const page = hits.slice(offset, offset + limit).map(h => h.card);
  return { total, limit, offset, hasMore: offset + page.length < total, filters: nf, ...(conceptResolution ? { conceptResolution } : {}), warnings, hits: page };
}
function editionCompare(a, b) {
  const ra = editionRank(a.edition), rb = editionRank(b.edition);
  return ra[0] - rb[0] || ra[1] - rb[1];
}

/* ------------------------------------------------------------------ tools: read */
function imageMeta(qId, html, section) {
  return extractImages(html).map(img => {
    const abs = path.resolve(STORE.distDir, img.src);
    return { src: img.src, absPath: abs, ext: path.extname(abs).toLowerCase(), alt: img.alt, section };
  });
}
function formatHtml(html, fmt) {
  if (fmt === 'html') return String(html || '');
  if (fmt === 'text') return htmlToText(html || '');
  return htmlToMarkdown(html || '');
}
function toolReadQuestions(args = {}) {
  let refs = args.refs;
  if (typeof refs === 'string') refs = [refs];
  if (!Array.isArray(refs) || !refs.length || refs.length > 50) throw new ChemyError('INVALID_ARGUMENT', '一次读取的题目数量须在 1～50 之间。');
  const view = args.view || 'full', fmt = args.format || 'markdown', numbering = args.numbering || 'topic';
  if (!['summary', 'question', 'answer', 'full'].includes(view)) throw new ChemyError('INVALID_ARGUMENT', `无效 view: ${view}。可选: summary, question, answer, full`);
  if (!['markdown', 'text', 'html'].includes(fmt)) throw new ChemyError('INVALID_ARGUMENT', `无效 format: ${fmt}。可选: markdown, text, html`);
  if (!['topic', 'original'].includes(numbering)) throw new ChemyError('INVALID_ARGUMENT', `无效 numbering: ${numbering}。可选: topic, original`);
  const includeImages = args.includeImages !== false, includeKnowledge = args.includeKnowledge !== false;
  const warnings = [], items = [];
  for (const ref of refs) {
    const q = resolveQuestionRef(ref), qid = q.id, ed = editionOf(q), bank = bankOf(q);
    const srcObj = numbering === 'topic' ? (STORE.presentation[qid] || q) : q;
    const bodyHtml = srcObj.body || '', ansHtml = srcObj.answer || '';
    const rec = {
      id: qid, uid: uidOf(q), ref: String(ref), bank, publisher: publisherOf(q), topic: q.topic, topicSlug: TOPIC_SLUGS[q.topic],
      topicNumber: topicNumber(qid), edition: ed, editionLabel: editionLabel(ed), paper: q.paper, paperKey: paperKeyOf(q),
      paperLabel: paperLabelFor(q), originalNumber: q.number, source: questionSource(q), title: questionTitle(q, numbering),
      points: q.points ?? null, percent: q.percent ?? null, scoreText: scoreText(q), questionPages: q.questionPages ?? null,
      answerPages: q.answerPages ?? null, answerCorrectionPages: q.answerCorrectionPages ?? null,
    };
    if (view === 'summary') { const p = plainText(qid).body; rec.excerpt = p.slice(0, 280) + (p.length > 280 ? '…' : ''); }
    if (view === 'question' || view === 'full') rec.body = formatHtml(bodyHtml, fmt);
    if (view === 'answer' || view === 'full') rec.answer = formatHtml(ansHtml, fmt);
    const bodyImgs = view !== 'answer' ? imageMeta(qid, bodyHtml, 'body') : [];
    const ansImgs = (view === 'answer' || view === 'full') ? imageMeta(qid, ansHtml, 'answer') : [];
    if (includeImages) rec.images = { body: bodyImgs, answer: ansImgs, totalCount: bodyImgs.length + ansImgs.length, svgCount: [...bodyImgs, ...ansImgs].filter(i => i.ext === '.svg').length };
    if (includeKnowledge) {
      const entry = STORE.entriesById.get(qid), links = [];
      for (const l of usableLinks(entry)) {
        const c = STORE.conceptsById.get(l.conceptId) || {};
        let evidence = l.evidence || [];
        if (view === 'question') evidence = evidence.filter(ev => ev.kind !== 'answer');
        links.push({ conceptId: l.conceptId, concept: c.name || l.conceptId, aliases: c.aliases || [], subquestions: l.subquestions,
          formattedSubquestions: l.subquestions.map(sq => formatSubquestionRef(q, sq, numbering)), strength: l.strength, confidence: l.confidence, reason: l.reason, evidence });
      }
      rec.knowledge = { analyzed: entry !== undefined, links };
    }
    items.push(rec);
  }
  return { view, format: fmt, numbering, count: items.length, questions: items, warnings };
}
function toolReadPaper(args = {}) {
  const ed = resolveEdition(args.edition);
  if (ed === null) throw new ChemyError('INVALID_EDITION', '必须指定具体届次（如 39、40 或 league）。');
  const fmt = args.format || 'markdown', numbering = args.numbering || 'original';
  if (!['markdown', 'text', 'html'].includes(fmt)) throw new ChemyError('INVALID_ARGUMENT', `无效 format: ${fmt}`);
  let paperStr = String(args.paper ?? '').trim(), normSource = resolveSource(args.source);
  if (!paperStr) throw new ChemyError('INVALID_ARGUMENT', '必须指定 paper（试卷号或 paperKey，如 cobp:58-58）。');
  // accept full paperKey: bank:ed-paper
  const pkMatch = /^([^:]+):(.+)$/.exec(paperStr);
  if (pkMatch) {
    const pref = resolveSource(pkMatch[1]);
    if (normSource === null) normSource = pref; else if (normSource !== pref) throw new ChemyError('INVALID_ARGUMENT', `paper 前缀 ${pkMatch[1]} 与 source ${args.source} 不一致。`);
    paperStr = pkMatch[2].trim();
  }
  if (paperStr.startsWith(`${ed}-`)) paperStr = paperStr.slice(String(ed).length + 1);
  let candidates = STORE.questions.filter(q => editionOf(q) === ed && String(q.paper) === paperStr);
  let matches;
  if (normSource !== null) matches = candidates.filter(q => bankOf(q) === normSource);
  else { const ch = candidates.filter(q => bankOf(q) === DEFAULT_BANK); matches = ch.length ? ch : candidates; }
  if (!matches.length) throw new ChemyError('PAPER_NOT_FOUND', `未找到 ${editionLabel(ed)} 第 ${paperStr} 份试卷${normSource ? `（来源 ${bankName(normSource)}）` : ''}。`);
  const chosen = bankOf(matches[0]);
  matches = matches.filter(q => bankOf(q) === chosen).sort((a, b) => parseInt(a.number, 10) - parseInt(b.number, 10));
  const topicDist = {}, rows = []; let total = 0, hasUnscored = false;
  for (const q of matches) {
    topicDist[q.topic] = (topicDist[q.topic] || 0) + 1;
    if (q.points == null) hasUnscored = true; else total += Number(q.points);
    const card = summaryCard(q, numbering);
    if (args.includeBodies) { const src = numbering === 'topic' ? (STORE.presentation[q.id] || q) : q; card.body = formatHtml(src.body || '', fmt); }
    rows.push(card);
  }
  return { bank: chosen, publisher: publisherOf(matches[0]), edition: ed, editionLabel: editionLabel(ed), paper: matches[0].paper,
    paperKey: paperKeyOf(matches[0]), label: paperLabelFor(matches[0]), shortLabel: shortPaperLabel(matches[0]), questionCount: matches.length,
    totalPoints: hasUnscored && total === 0 ? null : total, hasUnscoredQuestions: hasUnscored,
    topicDistribution: Object.fromEntries(TOPICS.filter(t => topicDist[t]).map(t => [t, topicDist[t]])), questions: rows };
}

/* ------------------------------------------------------------------ tools: candidates/select/replace */
function subquestionCount(q) {
  const re = /<strong>\s*\d+(?:-\d+)+\s*<\/strong>|<li[^>]*>\s*<span class="number">/gi;
  const pres = STORE.presentation[q.id] || q;
  let n = (String(pres.body || '').match(re) || []).length;
  if (!n) n = (String(pres.answer || '').match(re) || []).length;
  return Math.max(1, n);
}
function formatCandidate(q, strength, matchedLinks) {
  const qid = q.id, ed = editionOf(q), bank = bankOf(q), entry = STORE.entriesById.get(qid);
  const names = [], seen = new Set();
  for (const l of usableLinks(entry)) { if (!seen.has(l.conceptId) && STORE.conceptsById.has(l.conceptId)) { seen.add(l.conceptId); names.push(STORE.conceptsById.get(l.conceptId).name); } }
  const pres = STORE.presentation[qid] || q;
  const bodyImgs = extractImages(pres.body || ''), ansImgs = extractImages(pres.answer || '');
  const plain = plainText(qid).body;
  return {
    id: qid, bank, publisher: publisherOf(q), topic: q.topic, topicSlug: TOPIC_SLUGS[q.topic], topicNumber: topicNumber(qid),
    edition: ed, editionLabel: editionLabel(ed), paper: q.paper, paperKey: paperKeyOf(q), paperLabel: paperLabelFor(q),
    originalNumber: q.number, source: questionSource(q), title: questionTitle(q), points: q.points ?? null, percent: q.percent ?? null,
    scoreText: scoreText(q), strength, analyzed: entry !== undefined, imageCount: bodyImgs.length + ansImgs.length, subquestionCount: subquestionCount(q),
    excerpt: plain.slice(0, 220) + (plain.length > 220 ? '…' : ''), knowledge: names,
    matchedLinks: matchedLinks.slice(0, 6).map(l => ({ conceptId: l.conceptId, concept: (STORE.conceptsById.get(l.conceptId) || {}).name || l.conceptId,
      subquestions: l.subquestions.map(sq => formatSubquestionRef(q, sq)), rawSubquestions: l.subquestions, strength: l.strength, confidence: l.confidence, reason: l.reason })),
  };
}
function buildPool(args = {}) {
  const nf = normalizeFilters(args.filters || {});
  const warnings = [], excluded = new Set(args.excludeIds || []);
  const minStrength = Number.isInteger(args.minStrength) ? args.minStrength : 1;
  const minConfidence = args.minConfidence === undefined ? 0.8 : Number(args.minConfidence);
  const resolvedCids = [];
  for (const cid of (args.conceptIds || [])) {
    if (!STORE.conceptsById.has(cid)) throw new ChemyError('CONCEPT_NOT_FOUND', `知识点 ID 不存在: ${cid}`);
    if (!resolvedCids.includes(cid)) resolvedCids.push(cid);
  }
  const conceptResolutions = []; let unresolved = false;
  for (const name of (args.concepts || [])) {
    if (!String(name || '').trim()) continue;
    const res = toolResolveConcept({ query: String(name), filters: nf });
    conceptResolutions.push(res);
    if (res.kind === 'exact') { const cid = res.concepts[0].id; if (!resolvedCids.includes(cid)) resolvedCids.push(cid); }
    else { unresolved = true; warnings.push(`知识点 "${name}" 未精确解析（kind=${res.kind}），请从 conceptResolutions 选择准确 conceptId。`); }
  }
  const resolvedTopics = [];
  for (const t of (args.topics || [])) { const rt = resolveTopic(t); if (rt && !resolvedTopics.includes(rt)) resolvedTopics.push(rt); }
  const cov = coverage();
  if (resolvedCids.length && !cov.complete) warnings.push(`知识点索引覆盖 ${cov.analyzed}/${cov.total} 题，按知识点筛选仅返回已索引题目；仅按专题或关键词可选全库题目。`);
  const hasScope = resolvedCids.length > 0 || resolvedTopics.length > 0;
  const query = String(args.query || '').trim();
  if (unresolved && !resolvedCids.length && !resolvedTopics.length && !query) return { pool: [], conceptResolutions, warnings };
  const terms = [...new Set(normalizeText(query).toLowerCase().split(' ').filter(Boolean))];
  const map = new Map();
  const add = (q, strength, links) => {
    const ex = map.get(q.id);
    if (!ex) { map.set(q.id, { q, strength, links: links.slice() }); return; }
    ex.strength = Math.max(ex.strength, strength);
    const seen = new Set(ex.links.map(l => `${l.conceptId}|${(l.subquestions || []).join(',')}`));
    for (const l of links) { const k = `${l.conceptId}|${(l.subquestions || []).join(',')}`; if (!seen.has(k)) { seen.add(k); ex.links.push(l); } }
  };
  for (const q of STORE.questions) {
    if (excluded.has(q.id) || !matchesFilters(q, nf)) continue;
    const pts = q.points;
    if (args.minPoints !== undefined && args.minPoints !== null && (pts == null || Number(pts) < Number(args.minPoints))) continue;
    if (args.maxPoints !== undefined && args.maxPoints !== null && (pts == null || Number(pts) > Number(args.maxPoints))) continue;
    if (terms.length) {
      const plain = plainText(q.id).body.toLowerCase(), titleLower = normalizeText(q.title || '').toLowerCase();
      if (!terms.every(t => titleLower.includes(t) || plain.includes(t))) continue;
    }
    const entry = STORE.entriesById.get(q.id), usable = usableLinks(entry, minConfidence, minStrength);
    if (hasScope) {
      const mc = resolvedCids.length ? usable.filter(l => resolvedCids.includes(l.conceptId)) : [];
      const inTopic = resolvedTopics.includes(q.topic);
      if (!mc.length && !inTopic) continue;
      const use = mc.length ? mc : usable, st = use.length ? Math.max(...use.map(l => l.strength)) : 0;
      add(q, st, use);
    } else add(q, usable.length ? Math.max(...usable.map(l => l.strength)) : 0, usable);
  }
  const pool = [...map.values()].map(r => formatCandidate(r.q, r.strength, r.links));
  pool.sort((a, b) => b.strength - a.strength || TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic) || a.topicNumber - b.topicNumber);
  return { pool, conceptResolutions, warnings };
}
function toolCandidates(args = {}) {
  const limit = Number.isInteger(args.limit) ? args.limit : 100;
  if (limit < 1 || limit > 500) throw new ChemyError('INVALID_ARGUMENT', 'limit 须在 1～500 之间。');
  const { pool, conceptResolutions, warnings } = buildPool(args);
  return { total: pool.length, limit, hasMore: pool.length > limit, conceptResolutions, warnings, candidates: pool.slice(0, limit) };
}
function chooseFromPool(pool, count, rng, { balanceTopics = false, balanceEditions = false, targetPoints = null } = {}) {
  if (!pool.length || count <= 0) return [];
  if (!balanceTopics && !balanceEditions && targetPoints == null) return pool.map(it => ({ it, tie: rng() })).sort((a, b) => b.it.strength - a.it.strength || a.tie - b.tie).slice(0, count).map(x => x.it);
  const remaining = pool.slice();
  for (let i = remaining.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [remaining[i], remaining[j]] = [remaining[j], remaining[i]]; }
  const selected = [], topicCounts = new Map(), edCounts = new Map(); let acc = 0;
  for (let step = 0; step < Math.min(count, remaining.length); step++) {
    const slotsLeft = count - step, desired = targetPoints != null ? Math.max(0, (Number(targetPoints) - acc) / slotsLeft) : null;
    let best = 0, bestScore = -Infinity, bestTie = 0;
    for (let i = 0; i < remaining.length; i++) {
      const it = remaining[i]; let sc = it.strength * 100;
      if (balanceTopics) sc -= (topicCounts.get(it.topic) || 0) * 45;
      if (balanceEditions) sc -= (edCounts.get(it.edition) || 0) * 30;
      if (desired != null) { const p = it.points; if (p == null) sc -= 15; else sc -= Math.abs(Number(p) - desired) * 2.5; }
      const tie = rng();
      if (sc > bestScore || (sc === bestScore && tie > bestTie)) { best = i; bestScore = sc; bestTie = tie; }
    }
    const chosen = remaining.splice(best, 1)[0];
    selected.push(chosen);
    topicCounts.set(chosen.topic, (topicCounts.get(chosen.topic) || 0) + 1);
    edCounts.set(chosen.edition, (edCounts.get(chosen.edition) || 0) + 1);
    if (chosen.points != null) acc += Number(chosen.points);
  }
  return selected;
}
function toolSelect(args = {}) {
  const rng = args.seed !== undefined && args.seed !== null ? seededRng(args.seed) : Math.random;
  const warnings = [], notices = [];
  const minStrength = Number.isInteger(args.minStrength) ? args.minStrength : 1;
  const minConfidence = args.minConfidence === undefined ? 0.8 : Number(args.minConfidence);
  const balanceTopics = Boolean(args.balanceTopics), balanceEditions = Boolean(args.balanceEditions);
  let selected = [], requested = Number.isInteger(args.count) ? args.count : 5, poolSize = 0, slotResults = null;
  if (Array.isArray(args.blueprint) && args.blueprint.length) {
    const totalReq = args.blueprint.reduce((s, slot) => s + (slot.count === undefined ? 1 : Number(slot.count)), 0);
    if (totalReq < 1 || totalReq > 50) throw new ChemyError('INVALID_ARGUMENT', 'blueprint 总题量须为 1～50 的整数。');
    const used = new Set(args.excludeIds || []), totalPoolIds = new Set(); slotResults = []; requested = totalReq;
    args.blueprint.forEach((slot, idx) => {
      const slotCount = slot.count === undefined ? 1 : Number(slot.count);
      if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 50) throw new ChemyError('INVALID_ARGUMENT', `blueprint 第 ${idx + 1} 项 count 须在 1～50 之间。`);
      const slotCids = slot.conceptIds || (slot.conceptId ? [slot.conceptId] : []);
      const slotConcepts = slot.concepts || (slot.concept ? [slot.concept] : []);
      const slotTopics = slot.topics || (slot.topic ? [slot.topic] : []);
      const { pool, warnings: sw } = buildPool({ conceptIds: slotCids, concepts: slotConcepts, topics: slotTopics, query: slot.query,
        filters: slot.filters ?? args.filters, minStrength: slot.minStrength ?? minStrength, minConfidence: slot.minConfidence ?? minConfidence,
        minPoints: slot.minPoints ?? args.minPoints, maxPoints: slot.maxPoints ?? args.maxPoints, excludeIds: [...used] });
      for (const w of sw) if (!warnings.includes(w)) warnings.push(w);
      for (const it of pool) totalPoolIds.add(it.id);
      const picked = chooseFromPool(pool, slotCount, rng, { balanceTopics, balanceEditions });
      for (const it of picked) used.add(it.id);
      selected.push(...picked);
      const shortfall = Math.max(0, slotCount - picked.length);
      if (shortfall) notices.push(`蓝图第 ${idx + 1} 槽位目标 ${slotCount} 道，实际可用 ${picked.length} 道（未重复凑题）。`);
      slotResults.push({ slotIndex: idx + 1, label: slot.label || slot.concept || slot.topic || `槽位${idx + 1}`, requestedCount: slotCount, selectedCount: picked.length, shortfall, poolSize: pool.length, questionIds: picked.map(x => x.id) });
    });
    poolSize = totalPoolIds.size;
  } else {
    if (!Number.isInteger(requested) || requested < 1 || requested > 50) throw new ChemyError('INVALID_ARGUMENT', '题量 count 须为 1～50 的整数。');
    const { pool, warnings: pw } = buildPool({ ...args, minStrength, minConfidence });
    warnings.push(...pw);
    selected = chooseFromPool(pool, requested, rng, { balanceTopics, balanceEditions, targetPoints: args.targetPoints ?? null });
    poolSize = pool.length;
    if (selected.length < requested) notices.push(`目标 ${requested} 道，当前筛选范围内符合条件的完整原题仅 ${selected.length} 道，已按实际可用题量返回（未重复凑题）。`);
  }
  const topicDist = {}, edDist = {}, pubDist = {}; let ptsSum = 0, hasPts = false;
  for (const it of selected) {
    topicDist[it.topic] = (topicDist[it.topic] || 0) + 1;
    edDist[it.editionLabel] = (edDist[it.editionLabel] || 0) + 1;
    const pub = it.publisher || 'Chemy'; pubDist[pub] = (pubDist[pub] || 0) + 1;
    if (it.points != null) { hasPts = true; ptsSum += Number(it.points); }
  }
  return { requestedCount: requested, selectedCount: selected.length, shortfall: Math.max(0, requested - selected.length), poolSize,
    warnings, notices, totalPoints: hasPts ? ptsSum : null, topicDistribution: Object.fromEntries(TOPICS.filter(t => topicDist[t]).map(t => [t, topicDist[t]])),
    editionDistribution: edDist, publisherDistribution: pubDist, questionIds: selected.map(x => x.id), items: selected, ...(slotResults ? { slotResults } : {}) };
}
function toolReplace(args = {}) {
  const currentIds = args.currentIds;
  if (!Array.isArray(currentIds) || !currentIds.length || currentIds.length > 50) throw new ChemyError('INVALID_ARGUMENT', 'currentIds 须为 1～50 个题目 ID 的数组。');
  if (new Set(currentIds).size !== currentIds.length) throw new ChemyError('INVALID_ARGUMENT', 'currentIds 不能包含重复题目。');
  for (const id of currentIds) if (!STORE.byId.has(id)) throw new ChemyError('QUESTION_NOT_FOUND', `当前试卷包含不存在的题目 ID: ${id}`);
  const limit = Number.isInteger(args.limit) ? args.limit : 5;
  if (limit < 1 || limit > 30) throw new ChemyError('INVALID_ARGUMENT', 'limit 须在 1～30 之间。');
  const direction = args.direction ?? null;
  if (direction !== null && !['harder', 'easier', 'similar'].includes(direction)) throw new ChemyError('INVALID_ARGUMENT', '无效 direction。可选: harder, easier, similar');
  let targetPos = null, targetId;
  const t = args.target;
  if (Number.isInteger(t) || (typeof t === 'string' && /^\d+$/.test(t))) {
    const pos = parseInt(t, 10);
    if (pos < 1 || pos > currentIds.length) throw new ChemyError('INVALID_ARGUMENT', `待替换题号超出当前试卷范围 (1～${currentIds.length}): ${pos}`);
    targetPos = pos; targetId = currentIds[pos - 1];
  } else {
    const q = resolveQuestionRef(String(t));
    if (!currentIds.includes(q.id)) throw new ChemyError('INVALID_ARGUMENT', `待替换题目 ${q.id} 不在 currentIds 中。`);
    targetId = q.id; targetPos = currentIds.indexOf(targetId) + 1;
  }
  const tq = STORE.byId.get(targetId), tLinks = usableLinks(STORE.entriesById.get(targetId));
  const targetCids = new Set(tLinks.map(l => l.conceptId));
  const targetPts = tq.points == null ? null : Number(tq.points), targetSubq = subquestionCount(tq);
  let effCids = [...(args.conceptIds || [])], effConcepts = [...(args.concepts || [])], effTopics = [...(args.topics || [])];
  let inferredScope = { mode: 'explicit' };
  if (!effCids.length && !effConcepts.length && !effTopics.length && !String(args.query || '').trim()) {
    if (targetCids.size) { effCids = [...targetCids]; inferredScope = { mode: 'target_concepts', conceptIds: effCids, conceptNames: effCids.map(c => (STORE.conceptsById.get(c) || {}).name).filter(Boolean) }; }
    else { effTopics = [tq.topic]; inferredScope = { mode: 'target_topic', topics: effTopics }; }
  }
  const excluded = [...new Set([...currentIds, ...(args.excludeIds || [])])];
  const { pool, warnings } = buildPool({ conceptIds: effCids, concepts: effConcepts, topics: effTopics, query: args.query, filters: args.filters, excludeIds: excluded });
  const dirBonus = it => {
    const candCids = new Set(usableLinks(STORE.entriesById.get(it.id)).map(l => l.conceptId));
    const candPts = it.points == null ? null : Number(it.points), candSubq = it.subquestionCount;
    let b = 0;
    if (direction === 'harder') { if (targetPts != null && candPts != null) b += (candPts - targetPts) * 3; b += (candSubq - targetSubq) * 2; }
    else if (direction === 'easier') { if (targetPts != null && candPts != null) b += (targetPts - candPts) * 3; b += (targetSubq - candSubq) * 2; }
    else if (direction === 'similar') { if (targetPts != null && candPts != null) b -= Math.abs(candPts - targetPts) * 2; b -= Math.abs(candSubq - targetSubq) * 1.5; }
    return { bonus: Math.round(b * 1e4) / 1e4, overlap: [...candCids].filter(c => targetCids.has(c)).length };
  };
  pool.sort((a, b) => { const da = dirBonus(a), db = dirBonus(b); return db.bonus - da.bonus || db.overlap - da.overlap || b.strength - a.strength || TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic) || a.topicNumber - b.topicNumber; });
  const cands = pool.slice(0, limit);
  const targetCard = formatCandidate(tq, tLinks.length ? Math.max(...tLinks.map(l => l.strength)) : 0, tLinks); targetCard.position = targetPos;
  return { targetQuestion: targetCard, inferredScope, direction, totalAvailable: pool.length, warnings,
    candidates: cands, ...(cands.length < limit ? { shortfallNotice: `排除当前试卷后仅找到 ${cands.length} 道可替换候选题。` } : {}) };
}
function toolValidateSelection(args = {}) {
  const rawIds = Array.isArray(args.questionIds) ? args.questionIds : [];
  const errors = [], resolved = [], seen = new Set();
  for (const ref of rawIds) {
    try { const q = resolveQuestionRef(String(ref)); if (seen.has(q.id)) { errors.push(`重复题目: ${q.id}`); continue; } seen.add(q.id); resolved.push(q); }
    catch (e) { errors.push(e.message || String(e)); }
  }
  let total = 0, hasPts = false; const topics = {}, pubs = {};
  for (const q of resolved) { topics[q.topic] = (topics[q.topic] || 0) + 1; const p = publisherOf(q); pubs[p] = (pubs[p] || 0) + 1; if (q.points != null) { hasPts = true; total += Number(q.points); } }
  return { valid: errors.length === 0, errors, questionIds: resolved.map(q => q.id), count: resolved.length,
    totalPoints: hasPts ? total : null, topics, publisherDistribution: pubs };
}

/* ------------------------------------------------------------------ tools: compose/export */
function parseLectureBlocksSimple(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => ({ text: line }));
}
function toolComposePaper(args = {}) {
  const questionIds = args.questionIds;
  if (!Array.isArray(questionIds) || !questionIds.length) throw new ChemyError('INVALID_ARGUMENT', 'questionIds 必须是非空数组。');
  if (questionIds.length > 50) throw new ChemyError('INVALID_ARGUMENT', '单卷题目数超过上限 50 道。');
  const ordering = args.ordering || 'keep';
  if (!['keep', 'topic_number', 'points_asc', 'points_desc', 'edition_desc'].includes(ordering)) throw new ChemyError('INVALID_ARGUMENT', `无效排序方式 ordering: ${ordering}`);
  const resolved = [], seen = new Set();
  for (const ref of questionIds) { const q = resolveQuestionRef(String(ref)); if (seen.has(q.id)) throw new ChemyError('DUPLICATE_QUESTION', `试卷中存在重复题目: ${q.id}`); seen.add(q.id); resolved.push(q); }
  if (ordering === 'topic_number') resolved.sort((a, b) => TOPICS.indexOf(a.topic) - TOPICS.indexOf(b.topic) || topicNumber(a.id) - topicNumber(b.id));
  else if (ordering === 'points_asc') resolved.sort((a, b) => Number(a.points == null) - Number(b.points == null) || (a.points == null ? 0 : Number(a.points)) - (b.points == null ? 0 : Number(b.points)));
  else if (ordering === 'points_desc') resolved.sort((a, b) => Number(a.points == null) - Number(b.points == null) || (b.points == null ? 0 : Number(b.points)) - (a.points == null ? 0 : Number(a.points)));
  else if (ordering === 'edition_desc') resolved.sort((a, b) => { const ea = editionRank(editionOf(a)), eb = editionRank(editionOf(b)); return ea[0] - eb[0] || ea[1] - eb[1] || naturalCompare(a.paper, b.paper) || naturalCompare(a.number, b.number); });
  const items = [], topicDist = {}, edDist = {}, pubDist = {}, conceptNames = new Set(); let totalPts = 0, unscored = 0;
  resolved.forEach((q, idx) => {
    const qid = q.id, ed = editionOf(q), bank = bankOf(q), pub = publisherOf(q);
    topicDist[q.topic] = (topicDist[q.topic] || 0) + 1; edDist[editionLabel(ed)] = (edDist[editionLabel(ed)] || 0) + 1; pubDist[pub] = (pubDist[pub] || 0) + 1;
    if (q.points == null) unscored++; else totalPts += Number(q.points);
    const links = usableLinks(STORE.entriesById.get(qid)).map(l => {
      const cname = (STORE.conceptsById.get(l.conceptId) || {}).name || l.conceptId; conceptNames.add(cname);
      return { conceptId: l.conceptId, concept: cname, subquestions: l.subquestions, formattedSubquestions: l.subquestions.map(sq => formatSubquestionRef(q, sq)), strength: l.strength, confidence: l.confidence, reason: l.reason };
    });
    const annotation = links.slice(0, 4).map(l => `${l.concept !== null ? `[${l.concept}] ` : ''}${l.formattedSubquestions.join('、')}：${l.reason}`).join('\n');
    items.push({ position: idx + 1, id: qid, uid: uidOf(q), bank, publisher: pub, topic: q.topic, topicSlug: TOPIC_SLUGS[q.topic], topicNumber: topicNumber(qid),
      edition: ed, editionLabel: editionLabel(ed), paper: q.paper, paperKey: paperKeyOf(q), paperLabel: paperLabelFor(q), originalNumber: q.number,
      source: questionSource(q), title: questionTitle(q), points: q.points ?? null, percent: q.percent ?? null, scoreText: scoreText(q),
      knowledgeLinks: links, annotation });
  });
  const pubs = Object.keys(pubDist), brand = pubs.length ? pubs.join(' · ') : 'Chemy';
  let title = String(args.title || '').trim();
  if (!title) title = Object.keys(topicDist).length === 1 ? `${Object.keys(topicDist)[0]} · 精选练习卷` : `${brand} 化学竞赛 · 综合练习卷`;
  let subtitle = String(args.subtitle || '').trim();
  if (!subtitle) subtitle = `${brand} 化学竞赛 · 共 ${items.length} 道完整大题`;
  const createdAt = new Date().toISOString();
  const paperId = /^#\d{8}$/.test(String(args.paperId || '')) ? String(args.paperId) : sha8(`${title}|${items.map(i => i.id).join(',')}|${createdAt}`);
  const lectureText = String(args.lecture || '').trim();
  return {
    schemaVersion: 'chemy-paper-v1', paperId, numberingVersion: STORE.numbering.version ?? null, pdfVersion: STORE.numbering.pdfVersion ?? null,
    createdAt, title, subtitle, preface: String(args.preface || '').trim(), examInfo: args.examInfo && typeof args.examInfo === 'object' ? args.examInfo : {},
    conceptFocus: null, lectureTitle: args.lectureTitle || '知识点讲义', lecture: lectureText, lectureBlocks: lectureText ? parseLectureBlocksSimple(lectureText) : [],
    ordering, summary: { questionCount: items.length, totalPoints: unscored === items.length ? null : totalPts, unscoredCount: unscored,
      topicDistribution: Object.fromEntries(TOPICS.filter(t => topicDist[t]).map(t => [t, topicDist[t]])), editionDistribution: edDist,
      publisherDistribution: pubDist, conceptCoverage: [...conceptNames].sort() }, items, metadata: args.metadata && typeof args.metadata === 'object' ? args.metadata : {},
  };
}
function safeName(s) { return String(s || 'paper').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'paper'; }
function toolExportPaper(args = {}) {
  let manifest = args.manifest;
  if (!manifest) {
    if (!Array.isArray(args.questionIds) || !args.questionIds.length) throw new ChemyError('INVALID_ARGUMENT', '需要提供 manifest 或非空 questionIds。');
    manifest = toolComposePaper({ questionIds: args.questionIds, title: args.title, subtitle: args.subtitle, lecture: args.lecture, ordering: args.ordering });
  }
  if (manifest.schemaVersion !== 'chemy-paper-v1' || !Array.isArray(manifest.items)) throw new ChemyError('INVALID_ARGUMENT', 'manifest 格式无效（需为 chemy-paper-v1 试卷清单）。');
  let formats = Array.isArray(args.formats) && args.formats.length ? args.formats : ['json', 'markdown'];
  if (formats.includes('pdf') || formats.includes('docx') || formats.includes('word')) {
    // PDF/Word export is handled by the Electron app's export dialog; local MCP provides JSON + Markdown here.
    formats = [...new Set(formats.filter(f => !['pdf', 'docx', 'word'].includes(f)).concat('json', 'markdown'))];
  }
  const base = safeName(args.basename || manifest.title || 'chemy-paper');
  const outDir = path.resolve(args.outputDir || process.env.CHEMY_MCP_OUTPUT_DIR || path.join(os.homedir(), 'Chemy-MCP-Output'), base);
  fs.mkdirSync(outDir, { recursive: true });
  const files = [];
  if (formats.includes('json')) { const fp = path.join(outDir, 'paper.json'); fs.writeFileSync(fp, JSON.stringify(manifest, null, 2), 'utf8'); files.push({ format: 'json', kind: 'manifest', path: fp }); }
  if (formats.includes('markdown')) {
    const qLines = [`# ${manifest.title}`, '', manifest.subtitle || '', ''];
    const aLines = [`# ${manifest.title}（参考答案）`, '', manifest.subtitle || '', ''];
    if (manifest.preface) { qLines.push(manifest.preface, ''); }
    if (manifest.lecture) { qLines.push(`## ${manifest.lectureTitle || '知识点讲义'}`, '', ...(manifest.lectureBlocks || []).map(b => b.text || b.html || ''), ''); }
    manifest.items.forEach((it, i) => {
      const q = STORE.byId.get(it.id), pres = STORE.presentation[it.id] || q || {};
      const num = it.position || i + 1;
      qLines.push(`## 第 ${num} 题　${it.title}${it.scoreText || ''}`, '', `ID: ${it.uid} · ${it.source} · ${it.topic}`, '', htmlToMarkdown(pres.body || ''), '');
      aLines.push(`## 第 ${num} 题　${it.title}${it.scoreText || ''}`, '', `ID: ${it.uid} · ${it.source}`, '', htmlToMarkdown(pres.answer || ''), '');
      if (it.annotation) aLines.push(`> 关联说明：${String(it.annotation).replace(/\n/g, ' ')}`, '');
    });
    const qfp = path.join(outDir, `questions-${manifest.paperId.replace('#', '')}.md`), afp = path.join(outDir, `answers-${manifest.paperId.replace('#', '')}.md`);
    fs.writeFileSync(qfp, qLines.join('\n').trim() + '\n', 'utf8'); fs.writeFileSync(afp, aLines.join('\n').trim() + '\n', 'utf8');
    files.push({ format: 'markdown', kind: 'questions', path: qfp }, { format: 'markdown', kind: 'answers', path: afp });
  }
  return { paperId: manifest.paperId, title: manifest.title, questionCount: manifest.items.length, outputDir: outDir, files,
    note: '本地 MCP 导出 JSON / Markdown；PDF / Word 请在 Chemy 桌面端导出窗口中选择同一批题目生成。' };
}

/* ------------------------------------------------------------------ tool registry */
const FILTERS_SCHEMA = { type: 'object', description: '筛选条件：source（来源 ID/名称，如 chemy、icho、cobp）、topic（专题）、edition（届次/league）、paper（paperKey）', properties: { source: { type: 'string' }, topic: { type: 'string' }, edition: { oneOf: [{ type: 'integer' }, { type: 'string' }] }, paper: { type: 'string' } }, additionalProperties: false };
const TOOLS = [
  { name: 'chemy_status', description: '获取本地题库总览：题目数、试卷数、来源分布、专题分布、知识点索引覆盖与数据目录。开始前建议先调用。', inputSchema: { type: 'object', properties: { source: { type: 'string', description: '可选，限定来源 ID 或名称' } }, additionalProperties: false }, handler: toolStatus },
  { name: 'chemy_list_catalog', description: '按「来源 → 卷名」两级浏览本地题库目录。给定 source 时返回该来源下每份试卷（含 paperKey、卷名、题数与题目 ID）；未给 source 时返回各来源概览。', inputSchema: { type: 'object', properties: { source: { type: 'string' }, topic: { type: 'string' }, includePapers: { type: 'boolean' } }, additionalProperties: false }, handler: toolListCatalog },
  { name: 'chemy_resolve_concept', description: '将自然语言知识点/同义词解析为题库规范知识点 ID，返回 exact / ambiguous / suggestions / unknown 与候选（含题目数）。', inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' }, filters: FILTERS_SCHEMA }, additionalProperties: false }, handler: toolResolveConcept },
  { name: 'chemy_list_concepts', description: '列出/搜索规范知识点及其在当前筛选范围内的题目数量。', inputSchema: { type: 'object', properties: { query: { type: 'string' }, filters: FILTERS_SCHEMA, limit: { type: 'integer' }, offset: { type: 'integer' } }, additionalProperties: false }, handler: toolListConcepts },
  { name: 'chemy_search', description: '混合检索本地题库：全文关键词（空格分隔多个词需同时命中）、规范知识点、来源/专题/届次/试卷、分值、含图、题号范围。返回题目卡片、命中位置、片段与关联链接。', inputSchema: { type: 'object', properties: { query: { type: 'string' }, concept: { type: 'string' }, conceptId: { type: 'string' }, source: { type: 'string' }, topic: { type: 'string' }, edition: { oneOf: [{ type: 'integer' }, { type: 'string' }] }, paper: { type: 'string' }, includeAnswers: { type: 'boolean' }, minStrength: { type: 'integer' }, minConfidence: { type: 'number' }, minPoints: { type: 'number' }, maxPoints: { type: 'number' }, hasImages: { type: 'boolean' }, analyzedOnly: { type: 'boolean' }, topicNumbers: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'integer' } }] }, excludeIds: { type: 'array', items: { type: 'string' } }, sort: { type: 'string' }, limit: { type: 'integer' }, offset: { type: 'integer' } }, additionalProperties: false }, handler: toolSearch },
  { name: 'chemy_read_questions', description: '读取完整原题：refs 支持题目 ID、8 位 UID、专题编号（如 有机化学:12）或 届次-卷号-题号（39-1-1、huayingshe:40-1-1）。view=question 时屏蔽答案与答案证据（防剧透）。返回本地图片路径供视觉读图。', inputSchema: { type: 'object', required: ['refs'], properties: { refs: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, view: { type: 'string', enum: ['summary', 'question', 'answer', 'full'] }, format: { type: 'string', enum: ['markdown', 'text', 'html'] }, numbering: { type: 'string', enum: ['topic', 'original'] }, includeImages: { type: 'boolean' }, includeKnowledge: { type: 'boolean' } }, additionalProperties: false }, handler: toolReadQuestions },
  { name: 'chemy_read_paper', description: '按来源与卷读取整套原卷（元信息、分值统计、专题分布与全部题目卡片，可选含题干）。', inputSchema: { type: 'object', required: ['edition', 'paper'], properties: { source: { type: 'string' }, edition: { oneOf: [{ type: 'integer' }, { type: 'string' }] }, paper: { type: 'string' }, includeBodies: { type: 'boolean' }, format: { type: 'string', enum: ['markdown', 'text', 'html'] }, numbering: { type: 'string', enum: ['topic', 'original'] } }, additionalProperties: false }, handler: toolReadPaper },
  { name: 'chemy_candidates', description: '按多知识点、多专题、关键词与筛选条件构建去重候选池，返回每题关联强度与卡片。', inputSchema: { type: 'object', properties: { conceptIds: { type: 'array', items: { type: 'string' } }, concepts: { type: 'array', items: { type: 'string' } }, topics: { type: 'array', items: { type: 'string' } }, query: { type: 'string' }, filters: FILTERS_SCHEMA, minStrength: { type: 'integer' }, minConfidence: { type: 'number' }, minPoints: { type: 'number' }, maxPoints: { type: 'number' }, excludeIds: { type: 'array', items: { type: 'string' } }, limit: { type: 'integer' } }, additionalProperties: false }, handler: toolCandidates },
  { name: 'chemy_select', description: '按知识点/专题/关键词/蓝图选题，支持确定性随机种子、均衡专题/届次、目标总分与排除已有题目；不重复、不凑题。', inputSchema: { type: 'object', properties: { count: { type: 'integer' }, conceptIds: { type: 'array', items: { type: 'string' } }, concepts: { type: 'array', items: { type: 'string' } }, topics: { type: 'array', items: { type: 'string' } }, query: { type: 'string' }, filters: FILTERS_SCHEMA, blueprint: { type: 'array', items: { type: 'object' } }, minStrength: { type: 'integer' }, minConfidence: { type: 'number' }, minPoints: { type: 'number' }, maxPoints: { type: 'number' }, targetPoints: { type: 'number' }, balanceTopics: { type: 'boolean' }, balanceEditions: { type: 'boolean' }, excludeIds: { type: 'array', items: { type: 'string' } }, seed: { type: 'integer' } }, additionalProperties: false }, handler: toolSelect },
  { name: 'chemy_replace', description: '为当前试卷中的某题推荐同考点/同专题的替代原题（自动排除当前卷全部题目），可选更难 harder、更易 easier、相近 similar。', inputSchema: { type: 'object', required: ['currentIds', 'target'], properties: { currentIds: { type: 'array', items: { type: 'string' } }, target: { oneOf: [{ type: 'integer' }, { type: 'string' }] }, conceptIds: { type: 'array', items: { type: 'string' } }, concepts: { type: 'array', items: { type: 'string' } }, topics: { type: 'array', items: { type: 'string' } }, query: { type: 'string' }, filters: FILTERS_SCHEMA, direction: { type: 'string', enum: ['harder', 'easier', 'similar'] }, excludeIds: { type: 'array', items: { type: 'string' } }, limit: { type: 'integer' } }, additionalProperties: false }, handler: toolReplace },
  { name: 'chemy_validate_selection', description: '校验选题引用是否全部存在、是否重复，并统计总分、专题与来源分布。', inputSchema: { type: 'object', required: ['questionIds'], properties: { questionIds: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }, handler: toolValidateSelection },
  { name: 'chemy_compose_paper', description: '将题目 ID/引用列表组装为 chemy-paper-v1 试卷清单（自动生成 #8 位数字卷子 ID、条目出处、知识点关联说明与统计）。不编造题目。', inputSchema: { type: 'object', required: ['questionIds'], properties: { questionIds: { type: 'array', items: { type: 'string' } }, title: { type: 'string' }, subtitle: { type: 'string' }, preface: { type: 'string' }, lecture: { type: 'string' }, lectureTitle: { type: 'string' }, ordering: { type: 'string', enum: ['keep', 'topic_number', 'points_asc', 'points_desc', 'edition_desc'] }, paperId: { type: 'string' } }, additionalProperties: false }, handler: toolComposePaper },
  { name: 'chemy_export_paper', description: '将试卷清单或题目列表导出为本地 Markdown（题目册/答案册）与 paper.json 文件，写入本机输出目录。PDF/Word 请在 Chemy 桌面端导出。', inputSchema: { type: 'object', properties: { manifest: { type: 'object' }, questionIds: { type: 'array', items: { type: 'string' } }, title: { type: 'string' }, subtitle: { type: 'string' }, formats: { type: 'array', items: { type: 'string' } }, outputDir: { type: 'string' }, basename: { type: 'string' } }, additionalProperties: false }, handler: toolExportPaper },
];
const TOOL_BY_NAME = new Map(TOOLS.map(t => [t.name, t]));

/* ------------------------------------------------------------------ JSON-RPC stdio loop */
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function envelope(tool, data, warnings = []) { return { ok: true, tool, version: VERSION, data, warnings }; }
function errorEnvelope(tool, code, message, details = null) { return { ok: false, tool, version: VERSION, error: { code, message, ...(details != null ? { details } : {}) } }; }
function handleRequest(msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  try {
    if (method === 'initialize') {
      const protocolVersion = (params && params.protocolVersion) || '2025-03-26';
      send({ jsonrpc: '2.0', id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: VERSION },
        instructions: 'Chemy 本地独立 MCP：与 Chemy 桌面端共用同一份只读题库数据（dist/），无需启动桌面主程序。先调用 chemy_status 查看规模，再按需 search / read / select / compose / export。只读题库，不编造或改写原题与答案。' } });
      return;
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled' || (method && method.startsWith('notifications/'))) return;
    if (method === 'ping') { if (!isNotification) send({ jsonrpc: '2.0', id, result: {} }); return; }
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } });
      return;
    }
    if (method === 'tools/call') {
      const name = params && params.name, args = (params && params.arguments) || {};
      const tool = TOOL_BY_NAME.get(name);
      if (!tool) { send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(errorEnvelope(name || 'unknown', 'UNKNOWN_TOOL', `未知工具: ${name}`)) }] } }); return; }
      let envelopeObj;
      try {
        const data = tool.handler(args);
        const warnings = Array.isArray(data && data.warnings) ? data.warnings.slice() : [];
        envelopeObj = envelope(name, data, warnings);
      } catch (e) {
        if (e instanceof ChemyError) envelopeObj = errorEnvelope(name, e.code, e.message, e.details);
        else envelopeObj = errorEnvelope(name, 'INTERNAL_ERROR', String(e && e.message || e));
      }
      send({ jsonrpc: '2.0', id, result: { isError: false, content: [{ type: 'text', text: JSON.stringify(envelopeObj) }], structuredContent: envelopeObj } });
      return;
    }
    if (method === 'resources/list') { if (!isNotification) send({ jsonrpc: '2.0', id, result: { resources: [] } }); return; }
    if (method === 'prompts/list') { if (!isNotification) send({ jsonrpc: '2.0', id, result: { prompts: [] } }); return; }
    if (!isNotification) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) {
    if (!isNotification) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(e && e.message || e) } });
  }
}
const cliArgs = parseArgs(process.argv.slice(2));
try { loadStore(cliArgs); } catch (e) { process.stderr.write(`[chemy-local-mcp] data load failed: ${e.message || e}\n`); process.exit(1); }
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch (_) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  if (Array.isArray(msg)) { for (const m of msg) handleRequest(m); return; }
  handleRequest(msg);
});
rl.on('close', () => process.exit(0));
process.stderr.write(`[chemy-local-mcp] ready (data: ${STORE.distDir})\n`);
