'use strict';

const topics = ['有机化学','高分子化学','晶体化学','无机综合与结构推断','方程式与元素化学','热力学与化学平衡','电化学','动力学','分析化学'];
const slugs = ['organic','polymer','crystal','inference','elements','equilibrium','electrochemistry','kinetics','analysis'];
const slugByTopic = Object.fromEntries(topics.map((t,i) => [t,slugs[i]]));
const $ = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const editionOf = q => q.edition === undefined ? 39 : q.edition;
const editionKey = e => e == null ? 'none' : String(e);
const sourceOf = q => q.bank || 'chemy';
const publisherOf = q => {
  if (sourceOf(q) === 'chemy') return '综合模拟题库';
  return (!q.publisher || q.publisher === 'Chemy') ? '综合模拟题库' : q.publisher;
};
const uidOf = q => q?.uid || '';
const normalizePaperId = s => {
  const v = String(s || '').trim().replace(/^(?:卷子\s*id|paper\s*id|paper)\s*[:：]\s*/i, '').trim();
  return /^#\d{8}$/.test(v) ? v : '';
};
const normalizeUid = s => {
  const raw = String(s || '').trim().toLowerCase();
  if (/^#\d{8}$/.test(raw)) return '';
  const v = raw.replace(/^(?:id\s*[:：]\s*|#)/, '').trim();
  return /^[a-z0-9]{8}$/.test(v) ? v : '';
};
const scoreTextOf = q => q.points == null ? (q.percent == null ? '' : `（占 ${q.percent}%）`) : `（${q.points} 分${q.percent == null ? '' : '，占 '+q.percent+'%'}）`;
function renumberSubquestions(html, oldNum, newNum) {
  if (!html) return html;
  const oldS = String(oldNum ?? '').trim(), newS = String(newNum ?? '').trim();
  if (!oldS || !newS || oldS === newS) return html;
  const esc = oldS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = html;
  out = out.replace(new RegExp(`(<span\\s+class=["']number["'][^>]*>\\s*)${esc}((?:-\\d+)+)(\\s*</span>)`, 'g'), `$1${newS}$2$3`);
  out = out.replace(new RegExp(`(<(?:strong|b)(?:\\s[^>]*)?>\\s*)${esc}((?:-\\d+)+)(\\s*[.．、:：]?\\s*</(?:strong|b)>)`, 'g'), `$1${newS}$2$3`);
  out = out.replace(new RegExp(`(<h[34](?:\\s[^>]*)?>\\s*(?:第\\s*)?)${esc}((?:-\\d+)+)`, 'g'), `$1${newS}$2`);
  out = out.replace(new RegExp(`(<p(?:\\s[^>]*)?>\\s*)${esc}((?:-\\d+)+)(?=[\\s\\u3000.．、:：(（])`, 'g'), `$1${newS}$2`);
  out = out.replace(new RegExp(`((?:根据|由|见|结合|如|在|按|第)\\s*)${esc}((?:-\\d+)+)(?=[\\s\\u3000的问中、,，.。;；)）])`, 'g'), `$1${newS}$2`);
  return out;
}
function renumberForExam(q, answers, newNum) {
  const raw = presentation[q.id]?.[answers ? 'answer' : 'body'] || '';
  const curTopicNum = numbers[q.id];
  let out = renumberSubquestions(raw, curTopicNum, newNum);
  if (q.number != null && String(q.number) !== String(curTopicNum)) {
    out = renumberSubquestions(out, q.number, newNum);
  }
  return out;
}
window.ChemyRenumberSubquestions = renumberSubquestions;
window.ChemyRenumberForExam = renumberForExam;
window.ChemyScoreText = scoreTextOf;
const paperKey = q => sourceOf(q) === 'chemy' ? (editionOf(q) === 39 ? String(q.paper) : `${editionKey(editionOf(q))}-${q.paper}`) : `${sourceOf(q)}:${editionKey(editionOf(q))}-${q.paper}`;
const editionLabel = e => {
  if (e == null || e === '' || e === 'none') return '未分届';
  if (String(e) === '0') return '综合模拟联赛';
  const n = Number(e);
  if (Number.isInteger(n) && n >= 1900) return `${n}年`;
  return `第${e}届`;
};
const chevron = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
let questions = [], presentation = {}, numbers = {}, searchTextMap = {}, searchTextLoaded = false, pdfVersion = 'topic-numbering-v1', numberingVersion = '';
let byId = new Map(), byUid = new Map(), byTopic = new Map(), paperLabels = new Map(), paperInfo = new Map(), banksMeta = [], bankCounts = new Map(), bankPaperCounts = new Map(), bankEditions = new Map();
let bankSearchText = '', bankTab = 'all', bankSort = 'count';
let mcpRecords = {papers: [], questions: []}, mcpTab = 'papers', mcpFilterText = '', highlightPaperId = '';
let currentFullList = [], renderWindowStart = 0, renderWindowEnd = 0, loadMoreObserver = null;
const RENDER_BATCH = 30;
let activeTopic = topics[0], selectedSource = 'all', selectedPaper = 'all', activeQuestion = '';
const sourceFiltered = list => selectedSource === 'all' ? list : list.filter(q => sourceOf(q) === selectedSource);
let ready = false, observer, lastUrl = '', scrollLockUntil = 0;
const expandedByTopic = new Map();
const openAnswers = new Set();
let openPanelId = '', panelTrigger = null, panelScrollY = 0;
let searchIndex = null, indexPromise = null, searchTimer, searchScroll = 0;
let searchMatches = [], searchTerms = [], shownResults = 0;
let searchSignature = '';
let showingIntroduction = true;
const summaryById = new Map();
const selectedQuestions = new Set();
let exportFromPaper = true;
let exportItems = [], exportWorker = null, exportBusy = false;
let pickerList = [], pickerGroups = new Map(), pickerTimer;

function updateSelection() {
  $('selection-tools').classList.toggle('has-selection',selectedQuestions.size > 0);
  $('selection-count').textContent = `已选 ${selectedQuestions.size} 题`;
  $('download-selected').disabled = $('clear-selection').disabled = !selectedQuestions.size;
  $('select-visible').disabled = !ready;
  document.documentElement.style.setProperty('--selection-height',selectedQuestions.size ? `${$('selection-tools').offsetHeight}px` : '0px');
  if ($('question-picker').open) syncPickerSelection();
}
function selectItems(list,checked) {
  for (const q of list) { if (checked) selectedQuestions.add(q.id); else selectedQuestions.delete(q.id); }
  document.querySelectorAll('#questions [data-select-question]').forEach(input => { input.checked = selectedQuestions.has(input.dataset.selectQuestion); });
  updateSelection();
}
function selectionState(input,list) {
  const count = list.filter(q => selectedQuestions.has(q.id)).length;
  input.checked = list.length > 0 && count === list.length;
  input.indeterminate = count > 0 && count < list.length;
  input.disabled = !list.length;
  return count;
}
function syncPickerSelection() {
  selectionState($('picker-all'),pickerList);
  $('picker-tree').querySelectorAll('[data-pick-question]').forEach(input => { input.checked = selectedQuestions.has(input.dataset.pickQuestion); });
  $('picker-tree').querySelectorAll('[data-pick-group]').forEach(input => {
    const list = pickerGroups.get(input.dataset.pickGroup) || [];
    const count = selectionState(input,list);
    input.parentElement.querySelector('.picker-group-count').textContent = `${count} / ${list.length} 题`;
  });
  $('picker-selection-count').textContent = `已选 ${selectedQuestions.size} 题`;
  $('picker-download').disabled = $('picker-clear').disabled = !selectedQuestions.size;
}
function pickerMatches(q,query) {
  if (!query) return true;
  const parts = query.split(/[\s,、，;；]+/).map(s => s.trim()).filter(Boolean);
  const uidTokens = parts.map(normalizeUid);
  if (parts.length && uidTokens.every(Boolean)) {
    return uidTokens.includes(uidOf(q).toLowerCase());
  }
  const text = `${normalizeText(questionTitle(q))} ${uidOf(q)}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every(word => text.includes(word));
}
function pickerScopeList() {
  const src = $('picker-source')?.value || 'all', topic = $('picker-topic').value;
  return questions.filter(q => (src === 'all' || sourceOf(q) === src) && (topic === 'all' || q.topic === topic));
}
function refreshPickerPapers(keepValue) {
  const select = $('picker-paper');
  if (!select) return;
  const keys = papersOf(pickerScopeList());
  const cur = keepValue === undefined ? (select.value || 'all') : keepValue;
  select.innerHTML = option('all','全部试卷',cur) + keys.map(k => option(k,paperLabel(k),cur)).join('');
  if (!keys.includes(cur)) select.value = 'all';
}
function renderPicker() {
  const tree = $('picker-tree');
  const expanded = new Set([...tree.querySelectorAll('details[open]')].map(el => el.dataset.pickBranch));
  const query = normalizeText($('picker-query').value);
  const src = $('picker-source')?.value || 'all', topic = $('picker-topic').value, paper = $('picker-paper')?.value || 'all';
  pickerList = questions.filter(q => (src === 'all' || sourceOf(q) === src) && (topic === 'all' || q.topic === topic) && (paper === 'all' || paperKey(q) === paper)
    && (!$('picker-selected-only').checked || selectedQuestions.has(q.id)) && pickerMatches(q,query));
  pickerGroups = new Map();
  $('picker-result-count').textContent = `${pickerList.length} 题 · ${new Set(pickerList.map(paperKey)).size} 份试卷`;
  const expandMatches = !!query || $('picker-selected-only').checked;
  const group = (key,label,list,children,open) => {
    pickerGroups.set(key,list);
    return `<div class="picker-branch"><input type="checkbox" data-pick-group="${key}" aria-label="勾选${escapeHtml(label)}的筛选题目"><details data-pick-branch="${key}"${open || expanded.has(key) ? ' open' : ''}><summary><span>${escapeHtml(label)}</span><span class="picker-group-count"></span></summary>${children}</details></div>`;
  };
  const renderPapers = (qList, openFirstPaper) => papersOf(qList).map((p,paperIndex) => {
    const items = qList.filter(q => paperKey(q) === p).sort((a,b) => Number(a.number)-Number(b.number));
    const rows = items.map(q => `<label class="picker-question"><input type="checkbox" data-pick-question="${escapeHtml(q.id)}"><span><span class="picker-question-name">${escapeHtml(questionTitle(q))}</span><small><span class="picker-question-uid">ID: ${escapeHtml(uidOf(q))}</span> · ${escapeHtml(publisherOf(q))} · ${escapeHtml(q.topic)}</small></span></label>`).join('');
    return group(`p-${p}`,paperLabel(p),items,rows,expandMatches || openFirstPaper && paperIndex === 0);
  }).join('');
  let html = '';
  if (src === 'all') {
    html = banksOf(pickerList).map((bid,bankIndex) => {
      const bankQs = pickerList.filter(q => sourceOf(q) === bid);
      return group(`src-${bid}`,bankNameOf(bid),bankQs,renderPapers(bankQs,bankIndex === 0),expandMatches || bankIndex === 0);
    }).join('');
  } else {
    html = renderPapers(pickerList,true);
  }
  tree.innerHTML = html || `<p class="picker-empty">${$('picker-selected-only').checked ? '当前范围内没有已选题目。取消“只看已选”后继续选题。' : '没有符合条件的题目。试试其他名称、题号或筛选范围。'}</p>`;
  syncPickerSelection();
}
function openPicker() {
  if (!ready) return;
  closePanel(false);
  if ($('picker-source')) $('picker-source').innerHTML = sourceOptionsHtml(selectedSource, '全部来源');
  $('picker-topic').innerHTML = option('all','全部专题',activeTopic)+topics.map(t => option(t,t,activeTopic)).join('');
  refreshPickerPapers('all');
  $('picker-query').value = ''; $('picker-selected-only').checked = false;
  $('picker-tree').innerHTML = '';
  $('question-picker').showModal(); renderPicker(); $('picker-tree').scrollTop = 0;
}
const exportButtons = ['export-start','export-answers','export-word-questions','export-word-answers','export-print-questions','export-print-answers'];
function setExportDisabled(disabled) {
  for (const id of exportButtons) if ($(id)) $(id).disabled = disabled;
}
function exportOrigin(q) {
  return `${publisherOf(q)} · ${paperLabel(paperKey(q))} · 原第 ${q.number} 题`;
}
function exportPrefix(items) {
  const banks = new Set(items.map(sourceOf));
  if (banks.size === 1) return publisherOf(items[0]);
  return '化学竞赛组卷';
}
function openExport(ids, fromPaper = true) {
  exportFromPaper = fromPaper;
  exportItems = ids.map(id => byId.get(id)).filter(Boolean).sort((a,b) => topics.indexOf(a.topic)-topics.indexOf(b.topic) || numbers[a.id]-numbers[b.id]);
  if (!exportItems.length) return;
  closePanel(false);
  const extItems = exportItems.filter(q => !q.pdfReady);
  $('export-title').textContent = exportItems.length === 1 ? '导出本题' : `导出 ${exportItems.length} 道题`;
  $('export-list').innerHTML = exportItems.map((q, i) => `<li><strong>第 ${i+1} 题　${escapeHtml(questionTitle(q))}</strong><small><span class="export-uid">ID: ${escapeHtml(uidOf(q))}</span> · ${escapeHtml(exportOrigin(q))} · ${escapeHtml(q.topic)}</small></li>`).join('');
  if (extItems.length) {
    const extLinks = [];
    const seenExt = new Set();
    for (const q of extItems) {
      const pk = paperKey(q);
      if (seenExt.has(pk)) continue;
      seenExt.add(pk);
      if (q.questionPdf) extLinks.push(`<a href="${escapeHtml(q.questionPdf)}" download>${escapeHtml(shortPaperLabel(q))}原卷题目</a>`);
      if (q.answerPdf) extLinks.push(`<a href="${escapeHtml(q.answerPdf)}" download>${escapeHtml(shortPaperLabel(q))}原卷答案</a>`);
    }
    $('export-status').innerHTML = `已选含 ${extItems.length} 道扩展库题，可直接合成 PDF / Word 或打印${extLinks.length ? `；原卷整套：${extLinks.join(' · ')}` : ''}。`;
  } else {
    $('export-status').textContent = '';
  }
  setExportDisabled(false);
  $('export-start').textContent = '下载题目 PDF';
  $('export-answers').textContent = '下载答案 PDF';
  $('export-dialog').showModal();
  window.ChemyAccount?.onExportOpen?.({ items: exportItems.slice(), defaultName: exportPrefix(exportItems) });
}
function cancelExport() {
  exportWorker?.terminate(); exportWorker = null; exportBusy = false;
  setExportDisabled(false);
}
const WM_STORAGE_KEY = 'chemy_export_wm_v1';
let customWmFile = null;

function readWatermarkUiState() {
  const mode = $('export-wm-mode')?.value || 'default';
  const text = $('export-wm-text')?.value ?? '化学竞赛专题训练 · 内部资料';
  const color = $('export-wm-color')?.value || '#0b4f9e';
  const angle = Math.max(-60, Math.min(60, Number($('export-wm-angle')?.value ?? -26) || 0));
  const position = $('export-wm-position')?.value || 'center';
  const opacity = Math.max(0.05, Math.min(0.85, Number($('export-wm-opacity')?.value ?? 0.18) || 0.18));
  const scale = Math.max(0.15, Math.min(1.0, Number($('export-wm-scale')?.value ?? 0.62) || 0.62));
  return { mode, text, color, angle, position, opacity, scale };
}

function syncWatermarkUi() {
  const st = readWatermarkUiState();
  if ($('export-wm-text-row')) $('export-wm-text-row').hidden = st.mode !== 'text';
  if ($('export-wm-image-row')) $('export-wm-image-row').hidden = st.mode !== 'image';
  if ($('export-wm-style-row')) $('export-wm-style-row').hidden = st.mode === 'none';
  if ($('export-wm-opacity-val')) $('export-wm-opacity-val').textContent = `${Math.round(st.opacity * 100)}%`;
  if ($('export-wm-scale-val')) $('export-wm-scale-val').textContent = `${Math.round(st.scale * 100)}%`;
  if ($('export-wm-file-name')) {
    $('export-wm-file-name').textContent = customWmFile ? customWmFile.name : '未选择图片（支持 PNG / JPG / SVG）';
  }
  if ($('export-wm-file-clear')) $('export-wm-file-clear').hidden = !customWmFile;
}

function saveWatermarkSettings() {
  try {
    localStorage.setItem(WM_STORAGE_KEY, JSON.stringify(readWatermarkUiState()));
  } catch (_) { /* ignore storage restrictions */ }
}

function initWatermarkControls() {
  if (!$('export-wm-panel')) return;
  try {
    const saved = JSON.parse(localStorage.getItem(WM_STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if ($('export-wm-mode') && ['default', 'text', 'image', 'none'].includes(saved.mode)) $('export-wm-mode').value = saved.mode;
      if ($('export-wm-text') && typeof saved.text === 'string') $('export-wm-text').value = saved.text;
      if ($('export-wm-color') && /^#[0-9a-f]{6}$/i.test(saved.color || '')) $('export-wm-color').value = saved.color;
      if ($('export-wm-angle') && typeof saved.angle === 'number') $('export-wm-angle').value = String(saved.angle);
      if ($('export-wm-position') && ['center', 'tiled', 'top_right', 'bottom_right'].includes(saved.position)) $('export-wm-position').value = saved.position;
      if ($('export-wm-opacity') && typeof saved.opacity === 'number') $('export-wm-opacity').value = String(saved.opacity);
      if ($('export-wm-scale') && typeof saved.scale === 'number') $('export-wm-scale').value = String(saved.scale);
    }
  } catch (_) { /* ignore corrupt storage */ }

  for (const id of ['export-wm-mode', 'export-wm-text', 'export-wm-color', 'export-wm-angle', 'export-wm-position', 'export-wm-opacity', 'export-wm-scale']) {
    const el = $(id);
    if (!el) continue;
    const onChange = () => { syncWatermarkUi(); saveWatermarkSettings(); };
    el.addEventListener('input', onChange);
    el.addEventListener('change', onChange);
  }
  $('export-wm-file')?.addEventListener('change', event => {
    const file = event.target.files?.[0] || null;
    customWmFile = file;
    syncWatermarkUi();
  });
  $('export-wm-file-clear')?.addEventListener('click', () => {
    customWmFile = null;
    if ($('export-wm-file')) $('export-wm-file').value = '';
    syncWatermarkUi();
  });
  syncWatermarkUi();
}
initWatermarkControls();

function canvasToPngUint8(canvas) {
  const raw = atob(canvas.toDataURL('image/png').split(',')[1]);
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}

async function buildExportWatermarkPayload() {
  const st = readWatermarkUiState();
  if (st.mode === 'none') return { enabled: false };
  if (st.mode === 'default') {
    const customized = st.position !== 'center' || Math.abs(st.opacity - 0.18) > 0.005 || Math.abs(st.scale - 0.62) > 0.005;
    return { enabled: true, mode: 'default', position: st.position, opacity: st.opacity, scale: st.scale, customized };
  }
  if (st.mode === 'text') {
    await document.fonts.ready;
    const text = (st.text || '').trim() || '化学竞赛专题题库';
    const fontSize = 52;
    const fontSpec = `700 ${fontSize}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`;
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    mctx.font = fontSpec;
    const textW = Math.max(120, Math.ceil(mctx.measureText(text).width));
    const padX = 40;
    const padY = 28;
    const boxW = textW + padX * 2;
    const boxH = Math.ceil(fontSize * 1.6) + padY * 2;
    const rad = (st.angle * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const outW = Math.max(120, Math.ceil(boxW * cos + boxH * sin));
    const outH = Math.max(80, Math.ceil(boxW * sin + boxH * cos));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(rad);
    ctx.font = fontSpec;
    ctx.fillStyle = st.color || '#0b4f9e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0);
    ctx.restore();
    return { enabled: true, mode: 'custom', bytes: canvasToPngUint8(canvas), position: st.position, opacity: st.opacity, scale: st.scale };
  }
  if (st.mode === 'image') {
    if (!customWmFile) {
      throw new Error('请先选择一张自定义水印图片，或切换为文字/默认水印。');
    }
    const objUrl = URL.createObjectURL(customWmFile);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('无法读取所选水印图片，请更换 PNG / JPG / SVG 文件重试。'));
        el.src = objUrl;
      });
      const natW = img.naturalWidth || img.width || 512;
      const natH = img.naturalHeight || img.height || 512;
      const maxDim = 1200;
      const ratio = Math.min(1, maxDim / Math.max(natW, natH));
      const outW = Math.max(1, Math.round(natW * ratio));
      const outH = Math.max(1, Math.round(natH * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      return { enabled: true, mode: 'custom', bytes: canvasToPngUint8(canvas), position: st.position, opacity: st.opacity, scale: st.scale };
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }
  return { enabled: true, mode: 'default', position: st.position, opacity: st.opacity, scale: st.scale, customized: false };
}

async function startExport(kind='questions') {
  if (exportBusy) return;
  const answers=kind==='answers',button=answers?'export-answers':'export-start';
  const snapshot=exportItems.slice(),label=answers?'答案':'题目';
  if (!snapshot.length) return;
  exportBusy = true; setExportDisabled(true);
  $('export-status').textContent = `正在准备${label}…`;
  try {
    const watermark = await buildExportWatermarkPayload();
    const workerItems = [];
    for (let i = 0; i < snapshot.length; i++) {
      const q = snapshot[i], bank = sourceOf(q);
      const examMeta = {num: i + 1, title: questionTitle(q), score: scoreTextOf(q), uid: uidOf(q), origin: exportOrigin(q)};
      $('export-status').textContent = `正在渲染第 ${i+1} / ${snapshot.length} 题…`;
      const fallbackPngs = await window.ChemyExtPdf.renderItem(q, renumberForExam(q, answers, i + 1), examMeta, kind);
      workerItems.push({id:q.id,slug:slugByTopic[q.topic],bank,fallbackPngs});
    }
    if (!exportBusy) return;
    exportWorker = new Worker('pdf-worker.js?v=ccs-v3');
    exportWorker.onerror = () => exportFailed('PDF 工具加载失败，请检查网络后重试。',button,label);
    exportWorker.onmessage = ({data}) => {
      if (data.status) $('export-status').textContent = data.status;
      else if (data.error) exportFailed(data.error,button,label);
      else if (data.bytes) {
        const blob = new Blob([data.bytes],{type:'application/pdf'});
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        const single = snapshot.length === 1 ? `${uidOf(snapshot[0])}-${questionTitle(snapshot[0]).replace(/[\\/:*?"<>|]/g,'_').slice(0,24)}` : `选题-${snapshot.length}题`;
        link.href = url; link.download = `${exportPrefix(snapshot)}-${single}-${label}.pdf`; document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url),60000);
        $('export-status').textContent = 'PDF 已生成，下载已开始。';
        cancelExport(); $(button).textContent = `再次下载${label} PDF`;
      }
    };
    exportWorker.postMessage({kind:answers?'answers':'questions',items:workerItems,version:pdfVersion,title:`${exportPrefix(snapshot)} · ${label} · 共 ${snapshot.length} 题`,watermark});
  } catch (err) {
    exportFailed(err?.message || 'PDF 生成失败，请刷新页面后重试。',button,label);
  }
}
async function startWordExport(kind='questions') {
  if (exportBusy || !exportItems.length) return;
  const answers = kind === 'answers', label = answers ? '答案' : '题目', snapshot = exportItems.slice();
  exportBusy = true; setExportDisabled(true);
  $('export-status').textContent = `正在生成可编辑 Word（${label}）…`;
  try {
    const single = snapshot.length === 1 ? `${uidOf(snapshot[0])}-${questionTitle(snapshot[0]).replace(/[\\/:*?"<>|]/g,'_').slice(0,24)}` : `选题-${snapshot.length}题`;
    const blob = await window.ChemyWord.build({
      title: `${exportPrefix(snapshot)} ${single} ${label}`,
      introduction: '',
      items: snapshot.map((q, i) => ({
        num: i + 1,
        title: questionTitle(q),
        score: scoreTextOf(q),
        uid: uidOf(q),
        origin: exportOrigin(q),
        html: renumberForExam(q, answers, i + 1),
      }))
    });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `${exportPrefix(snapshot)}-${single}-${label}.docx`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('export-status').textContent = 'Word 已生成，下载已开始。';
  } catch (err) {
    $('export-status').textContent = err?.message || 'Word 生成失败，请重试。';
  } finally {
    exportBusy = false; setExportDisabled(false);
  }
}
async function startPrintExport(kind='questions') {
  if (exportBusy || !exportItems.length) return;
  const answers = kind === 'answers', label = answers ? '参考答案' : '题目', snapshot = exportItems.slice();
  const target = $('ai-print');
  if (!target) return;
  exportBusy = true; setExportDisabled(true);
  $('export-status').textContent = '正在准备打印排版…';
  try {
    target.innerHTML = `<h1>${escapeHtml(exportPrefix(snapshot))} · 自选${label}</h1><p>共 ${snapshot.length} 道完整大题，题号已重新编排。</p>` + snapshot.map((q, i) =>
      `<article class="ai-item"><h2>第 ${i+1} 题　${escapeHtml(questionTitle(q))}${escapeHtml(scoreTextOf(q))}</h2><p class="ai-origin"><span class="ai-uid">ID: ${escapeHtml(uidOf(q))}</span> · ${escapeHtml(exportOrigin(q))}</p><div class="${answers ? 'answer-content' : 'q-body'}">${renumberForExam(q, answers, i + 1)}</div></article>`
    ).join('');
    target.querySelectorAll('img').forEach(img => { img.loading = 'eager'; });
    await Promise.all([...target.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    await document.fonts.ready;
    document.body.classList.add('ai-printing');
    window.print();
    $('export-status').textContent = '';
  } catch (_) {
    $('export-status').textContent = '有题图未能加载，请检查后重试打印。';
  } finally {
    document.body.classList.remove('ai-printing');
    target.replaceChildren();
    exportBusy = false; setExportDisabled(false);
  }
}
function exportFailed(message,button='export-start',label='题目') {
  cancelExport(); $('export-status').textContent = message; $(button).textContent = `重试下载${label} PDF`;
}
$('select-visible').addEventListener('click',openPicker);
$('picker-all').addEventListener('change',event => { selectItems(pickerList,event.target.checked); if ($('picker-selected-only').checked) renderPicker(); });
$('picker-tree').addEventListener('change',event => {
  const input = event.target;
  const index = pickerList.findIndex(q => q.id === input.dataset.pickQuestion);
  const nextId = (pickerList[index+1] || pickerList[index-1])?.id;
  if (input.dataset.pickQuestion) selectItems([byId.get(input.dataset.pickQuestion)],input.checked);
  else if (input.dataset.pickGroup) selectItems(pickerGroups.get(input.dataset.pickGroup),input.checked);
  if ($('picker-selected-only').checked) {
    renderPicker();
    (nextId && $('picker-tree').querySelector(`[data-pick-question="${CSS.escape(nextId)}"]`) || $('picker-selected-only')).focus({preventScroll:true});
  }
});
for (const id of ['picker-source','picker-topic','picker-paper','picker-selected-only']) $(id)?.addEventListener('change',() => {
  clearTimeout(pickerTimer);
  if (id === 'picker-source' || id === 'picker-topic') refreshPickerPapers();
  renderPicker(); $('picker-tree').scrollTop = 0;
});
$('picker-query').addEventListener('input',() => { clearTimeout(pickerTimer); pickerTimer = setTimeout(renderPicker,150); });
for (const id of ['picker-close','picker-done']) $(id).addEventListener('click',() => $('question-picker').close());
$('question-picker').addEventListener('close',() => clearTimeout(pickerTimer));
$('picker-clear').addEventListener('click',() => { selectItems([...selectedQuestions].map(id => byId.get(id)),false); if ($('picker-selected-only').checked) renderPicker(); });
$('picker-download').addEventListener('click',() => { $('question-picker').close(); openExport([...selectedQuestions]); });
$('clear-selection').addEventListener('click',() => {
  selectedQuestions.clear(); document.querySelectorAll('[data-select-question]').forEach(input => { input.checked = false; }); updateSelection();
});
$('download-selected').addEventListener('click',() => openExport([...selectedQuestions]));
$('questions').addEventListener('change',event => {
  const input = event.target.closest('[data-select-question]');
  if (!input) return;
  if (input.checked) selectedQuestions.add(input.dataset.selectQuestion); else selectedQuestions.delete(input.dataset.selectQuestion);
  updateSelection();
});
$('questions').addEventListener('click',event => {
  const button = event.target.closest('[data-download-question]');
  if (button) openExport([button.dataset.downloadQuestion],false);
});
$('export-start').addEventListener('click',()=>startExport('questions'));
$('export-answers').addEventListener('click',()=>startExport('answers'));
$('export-word-questions').addEventListener('click',()=>startWordExport('questions'));
$('export-word-answers').addEventListener('click',()=>startWordExport('answers'));
$('export-print-questions').addEventListener('click',()=>startPrintExport('questions'));
$('export-print-answers').addEventListener('click',()=>startPrintExport('answers'));
for (const id of ['export-close','export-cancel']) $(id).addEventListener('click',() => {cancelExport();$('export-dialog').close();});
$('export-dialog').addEventListener('close',cancelExport);
$('export-dialog').addEventListener('cancel',cancelExport);

function questionTitle(q, bodyText) {
  if (q.title) return q.id === 'chemy32-12-22' ? q.title.replace('5-4', `${numbers[q.id]}-4`) : q.title;
  if (!summaryById.has(q.id)) {
    const text = bodyText ?? htmlText(presentation[q.id].body);
    summaryById.set(q.id,`题干：${text.slice(0,42)}${text.length > 42 ? '…' : ''}`);
  }
  return summaryById.get(q.id);
}
function paperLabel(key) { return paperLabels.get(String(key)) || ''; }
function shortPaperLabel(q) {
  if (sourceOf(q) !== 'chemy') return q.sourcePaperLabel || `${publisherOf(q)}模拟试题${q.paper}`;
  return editionOf(q) === 0 ? `第${q.paper}届联赛` : q.sourcePaperLabel || `模拟试题 ${q.paper}`;
}
function editionValues(list) {
  const keys = [...new Set(list.map(q => editionKey(editionOf(q))))];
  const rank = k => {
    if (k === 'none') return [3, 0];
    if (k === '0') return [2, 0];
    const n = Number(k);
    if (Number.isInteger(n) && n >= 1900) return [0, -n];
    if (Number.isInteger(n)) return [1, -n];
    return [4, 0];
  };
  return keys.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || a.localeCompare(b);
  });
}
function bankNameOf(bankId) {
  const meta = banksMeta.find(b => b.id === bankId);
  return meta ? meta.name : bankId;
}
function bankRankOf(bankId) {
  const idx = banksMeta.findIndex(b => b.id === bankId);
  return idx < 0 ? banksMeta.length : idx;
}
function editionRankOf(ed) {
  if (ed == null) return [3, 0];
  if (String(ed) === '0') return [2, 0];
  const n = Number(ed);
  if (Number.isInteger(n) && n >= 1900) return [0, -n];
  if (Number.isInteger(n)) return [1, -n];
  return [4, 0];
}
function comparePaperKeys(a, b) {
  const ka = paperInfo.get(String(a)), kb = paperInfo.get(String(b));
  const ranksA = ka ? [bankRankOf(ka.bank), ...editionRankOf(ka.edition)] : [banksMeta.length, 4, 0];
  const ranksB = kb ? [bankRankOf(kb.bank), ...editionRankOf(kb.edition)] : [banksMeta.length, 4, 0];
  for (let i = 0; i < ranksA.length; i++) if (ranksA[i] !== ranksB[i]) return ranksA[i] - ranksB[i];
  const pa = String(ka ? ka.paper : a), pb = String(kb ? kb.paper : b);
  return pa.localeCompare(pb, 'zh-CN', {numeric:true}) || String(a).localeCompare(String(b));
}
function papersOf(list) {
  return [...new Set(list.map(q => paperKey(q)))].sort(comparePaperKeys);
}
function banksOf(list) {
  return [...new Set(list.map(q => sourceOf(q)))].sort((a,b) => bankRankOf(a) - bankRankOf(b) || a.localeCompare(b));
}
function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}
function sourceOptionsHtml(selected = 'all', allLabel = '全部题库') {
  const mains = banksMeta.filter(b => b.group !== 'community');
  const comms = banksMeta.filter(b => b.group === 'community');
  let html = option('all', allLabel, selected);
  if (comms.length) {
    html += `<optgroup label="主要题库">${mains.map(b => option(b.id, `${b.name}（${bankCounts.get(b.id) || 0}）`, selected)).join('')}</optgroup>`;
    html += `<optgroup label="社区题库（按社区名）">${comms.map(b => option(b.id, `${b.name}（${bankCounts.get(b.id) || 0}）`, selected)).join('')}</optgroup>`;
  } else {
    html += mains.map(b => option(b.id, b.name, selected)).join('');
  }
  return html;
}
window.ChemySourceOptions = sourceOptionsHtml;
window.ChemyEditionKey = editionKey;
function lazyFigures(html) {
  return html.replace(/<img\b/g, '<img loading="lazy" decoding="async"');
}
function sourceLine(q) {
  if (sourceOf(q) !== 'chemy') {
    const pages = q.questionPages ? `　原卷第 ${escapeHtml(q.questionPages)} 页` : '';
    return `${escapeHtml(paperLabel(paperKey(q)))} · 原第 ${q.number} 题${pages}`;
  }
  return `${escapeHtml(paperLabel(paperKey(q)))} · 原第 ${q.number} 题　题目合集第 ${escapeHtml(q.questionPages)} 页 · 答案合集第 ${escapeHtml(q.answerPages)} 页${q.answerCorrectionPages ? ' · 官方答案补正第 '+escapeHtml(q.answerCorrectionPages)+' 页' : ''}`;
}
function rememberPosition() {
  history.replaceState({...history.state,scrollY:openPanelId ? panelScrollY : window.scrollY},'',location.href);
}
function writeUrl(questionId = '', push = true) {
  const url = new URL(location.href);
  url.hash = slugByTopic[activeTopic];
  url.searchParams.delete('question');
  url.searchParams.delete('uid');
  const qObj = questionId ? byId.get(questionId) : null;
  const idParam = qObj ? (uidOf(qObj) || questionId) : '';
  url.searchParams.delete('edition');
  for (const [key,value] of [['source',selectedSource],['paper',selectedPaper],['id',idParam]]) {
    if (!value || value === 'all') url.searchParams.delete(key);
    else url.searchParams.set(key,value);
  }
  if (push) { rememberPosition(); history.pushState({question:questionId},'',url); }
  else history.replaceState({...history.state,question:questionId},'',url);
  lastUrl = location.href;
}
function readUrl() {
  const params = new URLSearchParams(location.search);
  const rawQRef = params.get('id') || params.get('uid') || params.get('question') || '';
  const directQ = byUid.get(normalizeUid(rawQRef)) || byId.get(rawQRef) || null;
  showingIntroduction = !directQ && (!location.hash || location.hash === '#about' || location.hash === '#home');
  activeTopic = directQ ? directQ.topic : (topics[slugs.indexOf(location.hash.slice(1))] || topics[0]);
  const validSources = new Set(['all', ...banksMeta.map(b => b.id)]);
  const rawSource = params.get('source') || 'all';
  selectedSource = validSources.has(rawSource) ? rawSource : 'all';
  selectedPaper = params.get('paper') || 'all';
  activeQuestion = directQ ? directQ.id : '';
  const q = byId.get(activeQuestion);
  if (q && q.topic === activeTopic) {
    if (selectedSource !== 'all' && sourceOf(q) !== selectedSource) selectedSource = 'all';
    if (selectedPaper !== 'all' && paperKey(q) !== selectedPaper) selectedPaper = 'all';
  } else activeQuestion = '';
  lastUrl = location.href;
}
function currentList() {
  return sourceFiltered(byTopic.get(activeTopic) || []).filter(q => selectedPaper === 'all' || paperKey(q) === selectedPaper);
}
function bankDotClass(b) {
  if (b.group === 'community') return 'dot-comm';
  if (['guochu','guojue','guojue-exp','icho','icho-exp'].includes(b.id)) return 'dot-official';
  if (b.id === 'huayingshe') return 'dot-hys';
  if (['qingbeiying','xechem','jiangsu-yangzi'].includes(b.id)) return 'dot-camp';
  return 'dot-core';
}
function bankEditionSummary(bankId) {
  const eds = bankEditions.get(bankId) || [];
  if (!eds.length) return '';
  const nums = eds.map(Number).filter(n => Number.isInteger(n) && n > 0);
  const years = nums.filter(n => n >= 1900).sort((a,b) => a - b);
  const rounds = nums.filter(n => n < 1900).sort((a,b) => a - b);
  const parts = [];
  if (years.length === 1) parts.push(`${years[0]}年`);
  else if (years.length > 1) parts.push(`${years[0]}–${years[years.length - 1]}年`);
  if (rounds.length === 1) parts.push(`第${rounds[0]}届`);
  else if (rounds.length > 1) parts.push(`第${rounds[0]}–${rounds[rounds.length - 1]}届`);
  if (eds.includes('0')) parts.push('联赛');
  return parts.join(' · ');
}
function renderBankDialog() {
  const container = $('bank-dialog-content');
  if (!container) return;
  const totalPapers = new Set(questions.map(paperKey)).size;
  const activeMeta = selectedSource === 'all' ? null : banksMeta.find(b => b.id === selectedSource);
  const statsEl = $('bank-dialog-stats');
  if (statsEl) {
    statsEl.textContent = `共 ${banksMeta.length} 个题库 · ${totalPapers} 份试卷 · ${questions.length} 道大题${activeMeta ? `　|　当前筛选：${activeMeta.name}` : ''}`;
  }
  const resetTop = $('bank-dialog-reset');
  if (resetTop) resetTop.hidden = selectedSource === 'all';

  const mainsAll = banksMeta.filter(b => b.group !== 'community');
  const commsAll = banksMeta.filter(b => b.group === 'community');
  document.querySelectorAll('#bank-tabs [data-bank-tab]').forEach(btn => {
    const t = btn.dataset.bankTab;
    btn.setAttribute('aria-selected', String(t === bankTab));
    if (t === 'all') btn.textContent = `全部 (${banksMeta.length})`;
    else if (t === 'main') btn.textContent = `主要题库 (${mainsAll.length})`;
    else if (t === 'community') btn.textContent = `社区题库 (${commsAll.length})`;
  });
  document.querySelectorAll('#bank-sort [data-bank-sort]').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.bankSort === bankSort));
  });

  const q = bankSearchText.trim().toLowerCase();
  const matches = b => {
    if (!q) return true;
    const hay = `${b.name} ${b.id} ${b.description || ''} ${(b.aliases || []).join(' ')}`.toLowerCase();
    return q.split(/\s+/).every(tok => hay.includes(tok));
  };
  const sorter = (a, b) => {
    if (bankSort === 'name') return a.name.localeCompare(b.name, 'zh-CN');
    return (bankCounts.get(b.id) || 0) - (bankCounts.get(a.id) || 0) || a.name.localeCompare(b.name, 'zh-CN');
  };

  const mains = (bankTab === 'community' ? [] : mainsAll.filter(matches)).sort((a, b) => {
    if (bankSort === 'name') return a.name.localeCompare(b.name, 'zh-CN');
    return (bankCounts.get(b.id) || 0) - (bankCounts.get(a.id) || 0);
  });
  const comms = (bankTab === 'main' ? [] : commsAll.filter(matches)).sort(sorter);

  let html = '';
  if (!q && bankTab === 'all') {
    const activeAll = selectedSource === 'all';
    html += `<button type="button" class="bank-all-card${activeAll ? ' is-active' : ''}" data-select-bank="all"><div class="bank-all-card-main"><strong>全部题库 · 合并浏览</strong><span>同时检索与浏览全部 ${banksMeta.length} 个官方真题库、大型模拟库与社区题库</span></div><div class="bank-all-card-meta"><span class="bank-stat-pill">${questions.length} 道题</span><span class="bank-stat-pill">${totalPapers} 份试卷</span>${activeAll ? '<span class="bank-card-check">✓ 当前</span>' : ''}</div></button>`;
  }

  if (mains.length) {
    const mainTotal = mains.reduce((s, b) => s + (bankCounts.get(b.id) || 0), 0);
    html += `<div class="bank-section-head"><h3>主要题库 · 官方真题与大型模拟</h3><span>${mains.length} 个题库 · ${mainTotal} 道题</span></div><div class="bank-grid-main">` + mains.map(b => {
      const cnt = bankCounts.get(b.id) || 0;
      const pcnt = bankPaperCounts.get(b.id) || 0;
      const edSum = bankEditionSummary(b.id);
      const active = selectedSource === b.id;
      return `<button type="button" class="bank-card${active ? ' is-active' : ''}" data-select-bank="${escapeHtml(b.id)}"><div class="bank-card-top"><span class="bank-card-title"><span class="bank-card-dot ${bankDotClass(b)}" aria-hidden="true"></span><span class="bank-card-name">${escapeHtml(b.name)}</span></span>${active ? '<span class="bank-card-check">✓ 当前</span>' : ''}</div><p class="bank-card-desc">${escapeHtml(b.description || `${b.name} 化学竞赛试题`)}</p><div class="bank-card-meta"><span class="bank-stat-pill">${cnt} 道题</span><span class="bank-stat-pill">${pcnt} 份试卷</span>${edSum ? `<span class="bank-stat-pill is-ed">${escapeHtml(edSum)}</span>` : ''}</div></button>`;
    }).join('') + '</div>';
  }

  if (comms.length) {
    const commTotal = comms.reduce((s, b) => s + (bankCounts.get(b.id) || 0), 0);
    html += `<div class="bank-section-head"><h3>社区题库 · 按社区与命题组分类</h3><span>${comms.length} 个社区 · ${commTotal} 道题</span></div><div class="bank-grid-comm">` + comms.map(b => {
      const cnt = bankCounts.get(b.id) || 0;
      const pcnt = bankPaperCounts.get(b.id) || 0;
      const active = selectedSource === b.id;
      return `<button type="button" class="bank-card bank-card-comm${active ? ' is-active' : ''}" data-select-bank="${escapeHtml(b.id)}"><div class="bank-card-top"><span class="bank-card-title"><span class="bank-card-dot dot-comm" aria-hidden="true"></span><span class="bank-card-name">${escapeHtml(b.name)}</span></span>${active ? '<span class="bank-card-check">✓</span>' : ''}</div><div class="bank-card-meta"><span class="bank-stat-pill">${cnt} 题</span><span class="bank-stat-pill is-ed">${pcnt} 卷</span></div></button>`;
    }).join('') + '</div>';
  }

  if (!mains.length && !comms.length) {
    html = `<div class="bank-empty"><p>没有找到与「${escapeHtml(bankSearchText)}」匹配的题库分类。</p><button type="button" id="bank-clear-search">清空搜索词</button></div>`;
  }
  container.innerHTML = html;
}
function openBankDialog() {
  if (!ready) return;
  closePanel(false);
  renderBankDialog();
  const dlg = $('bank-dialog');
  if (dlg && !dlg.open) dlg.showModal();
  document.documentElement.style.overflow = 'hidden';
  const input = $('bank-search');
  if (input) { input.focus(); input.select(); }
}
function closeBankDialog() {
  const dlg = $('bank-dialog');
  if (dlg?.open) dlg.close();
}
function renderSourceSwitcher() {
  const launch = $('bank-launch');
  const activeEl = $('bank-launch-active');
  const resetBtn = $('bank-reset-btn');
  if (launch && activeEl) {
    const meta = selectedSource === 'all' ? null : banksMeta.find(b => b.id === selectedSource);
    const isFiltered = Boolean(meta);
    launch.classList.toggle('is-filtered', isFiltered);
    activeEl.textContent = isFiltered ? meta.name : `全部 ${banksMeta.length || ''} 库`.replace(/\s+/g, ' ').trim();
    if (resetBtn) resetBtn.hidden = !isFiltered;
  }
  if ($('source-select')) {
    $('source-select').innerHTML = sourceOptionsHtml(selectedSource, '全部题库');
    $('source-select').disabled = !ready;
  }
  if ($('bank-dialog')?.open) renderBankDialog();
}
function updateReaderWatermark(questionObj = null) {
  const wm = document.querySelector('.reader-watermark');
  if (!wm) return;
  const activeBank = questionObj ? sourceOf(questionObj) : (selectedSource !== 'all' ? selectedSource : 'chemy');
  if (activeBank === 'huayingshe') {
    wm.hidden = false;
    if (wm.getAttribute('src') !== 'assets/huayingshe-watermark.jpg') wm.setAttribute('src', 'assets/huayingshe-watermark.jpg');
    wm.classList.add('is-huayingshe');
  } else {
    wm.hidden = false;
    if (wm.getAttribute('src') !== 'assets/ccs-watermark.jpg?v=ccs-v3') wm.setAttribute('src', 'assets/ccs-watermark.jpg?v=ccs-v3');
    wm.classList.remove('is-huayingshe');
  }
}
function renderFilters() {
  const all = sourceFiltered(byTopic.get(activeTopic) || []);
  const papers = papersOf(all);
  if (selectedPaper !== 'all' && !papers.includes(selectedPaper)) selectedPaper = 'all';
  $('paper-select').innerHTML = option('all','全部试卷',selectedPaper) + papers.map(p => option(p,paperLabel(p),selectedPaper)).join('');
  $('paper-select').disabled = false;
  $('number-jump').querySelector('button').disabled = false;
}
function directoryPapersHtml(list, expanded) {
  return papersOf(list).map(p => {
    const items = list.filter(q => paperKey(q) === p).sort((a,b) => Number(a.number)-Number(b.number));
    const pkey = `paper-${p}`;
    return `<details class="paper-group" data-group="${pkey}"${expanded.has(pkey) ? ' open' : ''}><summary>${escapeHtml(paperLabel(p))}<span class="group-count">${items.length} 题</span></summary>${items.map(q => `<a class="directory-item" href="?id=${encodeURIComponent(uidOf(q) || q.id)}#${slugByTopic[q.topic]}" data-question="${escapeHtml(q.id)}">${escapeHtml(questionTitle(q))}<span class="directory-uid">ID: ${escapeHtml(uidOf(q))}</span></a>`).join('')}</details>`;
  }).join('');
}
function renderDirectory(list) {
  let expanded = expandedByTopic.get(activeTopic);
  const fresh = !expanded;
  if (fresh) {
    expanded = new Set();
    expandedByTopic.set(activeTopic,expanded);
  }
  if (fresh && list.length) {
    const firstBanks = banksOf(list), firstPapers = papersOf(list);
    if (selectedSource === 'all' && firstBanks.length) expanded.add(`source-${firstBanks[0]}`);
    if (firstPapers.length) expanded.add(`paper-${firstPapers[0]}`);
  }
  $('directory-count').textContent = `${list.length} 道题 · 按来源与试卷分类 · 点击标题定位原题`;
  let html = '';
  if (selectedSource === 'all') {
    html = banksOf(list).map(bid => {
      const bankQs = list.filter(q => sourceOf(q) === bid);
      const skey = `source-${bid}`;
      return `<details class="source-group" data-group="${skey}"${expanded.has(skey) ? ' open' : ''}><summary>${escapeHtml(bankNameOf(bid))}<span class="group-count">${bankQs.length} 题 · ${papersOf(bankQs).length} 卷</span></summary>${directoryPapersHtml(bankQs,expanded)}</details>`;
    }).join('');
  } else {
    html = directoryPapersHtml(list,expanded);
  }
  $('directory-tree').innerHTML = html || '<p class="loading-note">当前筛选下没有题目，请选择其他来源或试卷。</p>';
}
function markQuestion(id, reveal = false) {
  activeQuestion = id;
  updateReaderWatermark(byId.get(id) || null);
  $('directory-tree').querySelector('[aria-current="location"]')?.removeAttribute('aria-current');
  const link = $('directory-tree').querySelector(`[data-question="${CSS.escape(id)}"]`);
  if (!link) return;
  link.setAttribute('aria-current','location');
  if (reveal) {
    for (let parent = link.parentElement; parent && parent !== $('directory-tree'); parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    const tree = $('directory-tree');
    const rect = link.getBoundingClientRect(), viewport = tree.getBoundingClientRect();
    if (rect.top < viewport.top || rect.bottom > viewport.bottom) tree.scrollTop += rect.top - viewport.top - 50;
  }
}
function renderQuestion(q) {
    const score = scoreTextOf(q);
    const answerOpen = openAnswers.has(q.id);
    const uid = uidOf(q);
    const pdfBtn = q.pdfReady
      ? `<button data-download-question="${escapeHtml(q.id)}" aria-label="下载${escapeHtml(questionTitle(q))} PDF">下载本题 PDF</button>`
      : (q.questionPdf ? `<a class="download-inline" href="${escapeHtml(q.questionPdf)}" download>下载原卷题目 PDF</a>` : '');
    return `<article class="question" id="${escapeHtml(q.id)}" data-uid="${escapeHtml(uid)}" tabindex="-1"><div class="q-meta"><span class="source-badge source-badge-${escapeHtml(sourceOf(q))}">${escapeHtml(publisherOf(q))}</span><span class="topic-badge">${q.topic}</span><button type="button" class="uid-badge" data-copy-uid="${escapeHtml(uid)}" title="点击复制 8 位统一题目 ID">ID: ${escapeHtml(uid)}</button>${q.points == null ? '' : `<span>${q.points} 分</span>`}</div><h2 class="q-title">${presentation[q.id].titleHtml || q.titleHtml || escapeHtml(questionTitle(q))}${score}</h2><div class="q-origin">来源：${sourceLine(q)}</div><div class="question-download"><label><input type="checkbox" data-select-question="${escapeHtml(q.id)}"${selectedQuestions.has(q.id) ? ' checked' : ''} aria-label="勾选${escapeHtml(questionTitle(q))}">选入练习卷</label>${pdfBtn}</div><div class="q-body">${lazyFigures(presentation[q.id].body)}</div><details class="answers" data-answer="${escapeHtml(q.id)}"${answerOpen ? ' open' : ''}><summary><span>${answerOpen ? '收起' : '查看'}参考答案</span>${chevron}</summary><div class="answer-caption">原卷参考答案与评分细则</div><div class="answer-content"${answerOpen ? ' data-loaded="true"' : ''}>${answerOpen ? lazyFigures(presentation[q.id].answer) : ''}</div></details></article>`;
}
function render() {
  renderSourceSwitcher();
  document.body.classList.toggle('show-introduction',showingIntroduction);
  $('introduction').hidden = !showingIntroduction;
  $('reading').hidden = showingIntroduction;
  document.querySelector('.skip').textContent = showingIntroduction ? '跳转到介绍' : '跳转到题目';
  if (showingIntroduction) $('about-link').setAttribute('aria-current','page');
  else $('about-link').removeAttribute('aria-current');
  $('categories').innerHTML = topics.map(t => {
    const cnt = sourceFiltered(byTopic.get(t)).length;
    return `<button class="category${cnt ? '' : ' is-empty'}" data-topic="${escapeHtml(t)}"${!showingIntroduction && t === activeTopic ? ' aria-current="page"' : ''}><span class="category-name">${t}</span><span class="count">${cnt}</span></button>`;
  }).join('');
  if (showingIntroduction) {
    observer?.disconnect(); document.title = '化学竞赛专题题库';
    $('questions').setAttribute('aria-busy','false');
    return;
  }
  renderFilters();
  const all = sourceFiltered(byTopic.get(activeTopic) || []), list = currentList();
  updateReaderWatermark(byId.get(activeQuestion) || list[0] || null);
  const srcName = selectedSource === 'all' ? '' : (banksMeta.find(b => b.id === selectedSource)?.name || selectedSource);
  document.title = `${activeTopic} · ${srcName ? `${srcName} · ` : ''}化学竞赛专题题库`;
  $('topic-title').textContent = srcName ? `${activeTopic} · ${srcName}` : activeTopic;
  const range = selectedPaper !== 'all' ? paperLabel(selectedPaper) : `${new Set(list.map(paperKey)).size} 份试卷`;
  $('topic-summary').textContent = `${list.length} 道完整大题 · ${range}`;
  const chemyAll = all.filter(q => sourceOf(q) === 'chemy');
  let dlHtml = '';
  if (selectedSource !== 'huayingshe' && chemyAll.length && chemyAll.every(q => q.pdfReady)) {
    dlHtml += `<a class="download" href="downloads/${slugByTopic[activeTopic]}-questions.pdf?v=${encodeURIComponent(pdfVersion)}-watermark-v1" download title="下载本专题矢量原卷全部 ${chemyAll.length} 道题">专题题目 PDF</a><a class="download" href="downloads/${slugByTopic[activeTopic]}-answers.pdf?v=${encodeURIComponent(pdfVersion)}-watermark-v1" download title="下载本专题矢量原卷全部参考答案">专题答案 PDF</a>`;
  }
  const extPaperPdfs = [];
  const seenExtPdf = new Set();
  for (const q of list) {
    if (sourceOf(q) !== 'chemy' && q.questionPdf) {
      const pk = paperKey(q);
      if (seenExtPdf.has(pk)) continue;
      seenExtPdf.add(pk);
      extPaperPdfs.push(q);
    }
  }
  if (extPaperPdfs.length <= 2) {
    for (const q of extPaperPdfs) {
      dlHtml += `<a class="download" href="${escapeHtml(q.questionPdf)}" download>${escapeHtml(shortPaperLabel(q))} 题目 PDF</a>`;
      if (q.answerPdf) dlHtml += `<a class="download" href="${escapeHtml(q.answerPdf)}" download>${escapeHtml(shortPaperLabel(q))} 答案 PDF</a>`;
    }
  }
  $('downloads').innerHTML = dlHtml;
  let emptyHtml = '<section class="empty"><h2>当前筛选下没有题目</h2><p>请在目录中选择其他来源或全部试卷。</p></section>';
  if (!list.length && selectedSource !== 'all') {
    const availTopics = topics.filter(t => sourceFiltered(byTopic.get(t) || []).length > 0);
    const topicBtns = availTopics.map(t => `<button type="button" data-jump-topic="${escapeHtml(t)}">${escapeHtml(t)}（${sourceFiltered(byTopic.get(t)).length} 题）</button>`).join('');
    emptyHtml = `<section class="empty"><h2>${escapeHtml(srcName)} 在“${escapeHtml(activeTopic)}”专题下暂无题目</h2><p>可切换到有收录题目的专题，或查看全部题库。</p><div class="source-empty-links">${topicBtns}<button type="button" data-reset-source>查看全部题库</button></div></section>`;
  }
  currentFullList = list;
  loadMoreObserver?.disconnect();
  if (!list.length) {
    renderWindowStart = 0; renderWindowEnd = 0;
    $('questions').innerHTML = emptyHtml;
  } else {
    const targetIdx = activeQuestion ? list.findIndex(q => q.id === activeQuestion) : -1;
    if (targetIdx >= RENDER_BATCH) {
      renderWindowStart = Math.max(0, targetIdx - 2);
      renderWindowEnd = Math.min(list.length, targetIdx + RENDER_BATCH);
    } else {
      renderWindowStart = 0;
      renderWindowEnd = Math.min(list.length, RENDER_BATCH);
    }
    renderQuestionWindow();
  }
  $('questions').setAttribute('aria-busy','false');
  updateSelection();
  $('number-status').textContent = '';
  renderDirectory(list);
  observeRenderedQuestions();
  if (activeQuestion) markQuestion(activeQuestion,true);
  else if (list.length) markQuestion(list[0].id);
}
function renderQuestionWindow() {
  const parts = [];
  if (renderWindowStart > 0) {
    parts.push(`<div class="load-more-bar" id="load-prev-bar"><button type="button" data-load-prev>加载前面 ${Math.min(RENDER_BATCH, renderWindowStart)} 题（还有 ${renderWindowStart} 题）</button></div>`);
  }
  for (let i = renderWindowStart; i < renderWindowEnd; i++) parts.push(renderQuestion(currentFullList[i]));
  if (renderWindowEnd < currentFullList.length) {
    parts.push(`<div class="load-more-bar" id="load-more-bar"><button type="button" data-load-more>继续加载更多题目（已显示 ${renderWindowEnd - renderWindowStart} / 共 ${currentFullList.length} 题）</button></div>`);
  }
  $('questions').innerHTML = parts.join('');
}
function observeRenderedQuestions() {
  observer?.disconnect();
  observer = new IntersectionObserver(entries => {
    if (Date.now() < scrollLockUntil) return;
    const visible = entries.filter(e => e.isIntersecting).sort((a,b) => a.boundingClientRect.top-b.boundingClientRect.top);
    if (visible[0]) markQuestion(visible[0].target.id);
  }, {rootMargin:'-140px 0px -60% 0px',threshold:0});
  document.querySelectorAll('#questions .question').forEach(article => observer.observe(article));
  loadMoreObserver?.disconnect();
  const sentinel = $('load-more-bar');
  if (sentinel) {
    loadMoreObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) appendMoreQuestions();
    }, {rootMargin: '400px 0px'});
    loadMoreObserver.observe(sentinel);
  }
}
function appendMoreQuestions() {
  if (renderWindowEnd >= currentFullList.length) return;
  const oldEnd = renderWindowEnd;
  renderWindowEnd = Math.min(currentFullList.length, renderWindowEnd + RENDER_BATCH);
  const bar = $('load-more-bar');
  const html = currentFullList.slice(oldEnd, renderWindowEnd).map(renderQuestion).join('');
  if (bar) bar.insertAdjacentHTML('beforebegin', html);
  else $('questions').insertAdjacentHTML('beforeend', html);
  if (renderWindowEnd >= currentFullList.length) {
    bar?.remove();
    loadMoreObserver?.disconnect();
  } else if (bar) {
    bar.querySelector('button').textContent = `继续加载更多题目（已显示 ${renderWindowEnd - renderWindowStart} / 共 ${currentFullList.length} 题）`;
  }
  for (let i = oldEnd; i < renderWindowEnd; i++) {
    const el = $(currentFullList[i].id);
    if (el) observer?.observe(el);
  }
}
function prependPrevQuestions() {
  if (renderWindowStart <= 0) return;
  const oldStart = renderWindowStart;
  renderWindowStart = Math.max(0, renderWindowStart - RENDER_BATCH);
  const bar = $('load-prev-bar');
  const firstEl = $(currentFullList[oldStart]?.id);
  const prevTop = firstEl ? firstEl.getBoundingClientRect().top : 0;
  const html = currentFullList.slice(renderWindowStart, oldStart).map(renderQuestion).join('');
  if (bar) bar.insertAdjacentHTML('afterend', html);
  else $('questions').insertAdjacentHTML('afterbegin', html);
  if (renderWindowStart <= 0) bar?.remove();
  else if (bar) bar.querySelector('button').textContent = `加载前面 ${Math.min(RENDER_BATCH, renderWindowStart)} 题（还有 ${renderWindowStart} 题）`;
  if (firstEl) window.scrollBy(0, firstEl.getBoundingClientRect().top - prevTop);
  for (let i = renderWindowStart; i < oldStart; i++) {
    const el = $(currentFullList[i].id);
    if (el) observer?.observe(el);
  }
}
function scrollToQuestion(id, focus = true) {
  const article = $(id);
  if (!article) return;
  scrollLockUntil = Date.now()+500;
  markQuestion(id,true);
  requestAnimationFrame(() => {
    article.scrollIntoView({block:'start',behavior:'instant'});
    if (focus) article.focus({preventScroll:true});
  });
}
function navigateQuestion(id, fromSearch = false) {
  const q = byId.get(id);
  if (!q) return;
  const srcMismatch = selectedSource !== 'all' && sourceOf(q) !== selectedSource;
  const needsRender = showingIntroduction || q.topic !== activeTopic || srcMismatch || !$(id);
  showingIntroduction = false;
  if (needsRender) { activeTopic = q.topic; if (srcMismatch) selectedSource = 'all'; selectedPaper = 'all'; activeQuestion = id; render(); }
  writeUrl(id);
  closePanel(false);
  if (fromSearch) $('return-search').hidden = false;
  scrollToQuestion(id);
}
function restoreUrl() {
  if (!ready || lastUrl === location.href) return;
  readUrl(); const target = activeQuestion; render(); closePanel(false);
  if (target && !showingIntroduction) scrollToQuestion(target,false);
  else requestAnimationFrame(() => window.scrollTo({top:history.state?.scrollY || 0,behavior:'instant'}));
}

// Temporary drawers are modal on small screens, with keyboard focus and scroll kept inside.
function closePanel(restoreFocus = true) {
  if (!openPanelId) return;
  const panel = $(openPanelId);
  panel.classList.remove('open'); panel.removeAttribute('role'); panel.removeAttribute('aria-modal');
  for (const el of [$('main'),document.querySelector('.site-header'),$('sidebar'),$('directory-pane')]) el.inert = false;
  $('overlay').hidden = true;
  $('topic-toggle').setAttribute('aria-expanded','false'); $('directory-toggle').setAttribute('aria-expanded','false');
  document.body.style.position = ''; document.body.style.top = ''; document.body.style.width = '';
  window.scrollTo({top:panelScrollY,behavior:'instant'});
  openPanelId = '';
  if (restoreFocus) panelTrigger?.focus({preventScroll:true});
}
function openPanel(id, trigger) {
  if (!ready) return;
  if (openPanelId === id) { closePanel(); return; }
  closePanel(false); panelScrollY = window.scrollY; panelTrigger = trigger; openPanelId = id;
  const panel = $(id);
  panel.classList.add('open'); panel.setAttribute('role','dialog'); panel.setAttribute('aria-modal','true');
  $('main').inert = true; document.querySelector('.site-header').inert = true;
  $(id === 'sidebar' ? 'directory-pane' : 'sidebar').inert = true;
  $('overlay').hidden = false; trigger.setAttribute('aria-expanded','true');
  document.body.style.position = 'fixed'; document.body.style.top = `-${panelScrollY}px`; document.body.style.width = '100%';
  panel.querySelector('button,input,select,a')?.focus();
  if (id === 'directory-pane' && activeQuestion) markQuestion(activeQuestion,true);
}

// Search uses the existing text only, without changing the original question or image data.
function normalizeText(text) {
  return text.normalize('NFKC').replace(/[−–—‐‑]/g,'-').replace(/\s+/g,' ').trim();
}
function htmlText(html) {
  const template = document.createElement('template');
  template.innerHTML = html.replace(/<\/(?:p|div|li|h[1-6]|tr)>|<br\s*\/?>/gi,'$& ');
  const extra = [...template.content.querySelectorAll('img[alt]')].map(img => img.alt).filter(alt => alt && !/原图|模拟试题.*题目|模拟试题.*答案/.test(alt)).join(' ');
  return normalizeText(template.content.textContent+' '+extra);
}
async function ensureSearchTextLoaded() {
  if (searchTextLoaded) return searchTextMap;
  searchTextLoaded = true;
  try {
    const res = await fetch('search-text.json?v=uid-v2');
    if (res.ok) searchTextMap = await res.json();
  } catch (_) {}
  window.ChemySearchTextMap = searchTextMap;
  return searchTextMap;
}
function prepareSearchIndex() {
  if (indexPromise) return indexPromise;
  indexPromise = ensureSearchTextLoaded().then(() => new Promise(resolve => {
    const items = []; let offset = 0;
    function batch() {
      const end = Math.min(offset+120,questions.length);
      for (;offset<end;offset++) {
        const q = questions[offset];
        const extBody = searchTextMap[q.id]?.body || '';
        const body = extBody ? normalizeText(extBody) : htmlText(presentation[q.id].body);
        const title = normalizeText(questionTitle(q,body));
        items.push({q,title,body,uidLower:uidOf(q).toLowerCase(),titleLower:normalizeText(q.title || '').toLowerCase(),bodyLower:body.toLowerCase(),answer:null,answerLower:null});
      }
      if (offset < questions.length) setTimeout(batch,0);
      else { searchIndex = items; resolve(items); }
    }
    batch();
  }));
  return indexPromise;
}
function refreshSearchPapers() {
  const src = $('search-source')?.value || 'all', topic = $('search-topic').value;
  const scoped = questions.filter(q => (src === 'all' || sourceOf(q) === src) && (topic === 'all' || q.topic === topic));
  const keys = papersOf(scoped), selected = $('search-paper').value;
  $('search-paper').innerHTML = option('all','全部试卷',selected) + keys.map(key => option(key,paperLabel(key),selected)).join('');
  if (!keys.includes(selected)) $('search-paper').value = 'all';
}
function highlight(text, terms) {
  const lower = text.toLowerCase(), ranges = [];
  for (const term of terms) {
    let start = 0;
    while ((start = lower.indexOf(term,start)) !== -1) { ranges.push([start,start+term.length]); start += term.length; }
  }
  ranges.sort((a,b) => a[0]-b[0]);
  const merged = [];
  for (const range of ranges) {
    if (merged.length && range[0] <= merged[merged.length-1][1]) merged[merged.length-1][1] = Math.max(range[1],merged[merged.length-1][1]);
    else merged.push([...range]);
  }
  let result = '', cursor = 0;
  for (const [start,end] of merged) { result += escapeHtml(text.slice(cursor,start))+`<mark>${escapeHtml(text.slice(start,end))}</mark>`; cursor = end; }
  return result+escapeHtml(text.slice(cursor));
}
function snippet(item, terms) {
  const text = item.answerMatch ? item.answer : item.body;
  const lower = text.toLowerCase();
  const hits = terms.map(term => lower.indexOf(term)).filter(index => index >= 0);
  const start = Math.max(0,(hits.length ? Math.min(...hits) : 0)-34);
  const excerpt = text.slice(start,start+155);
  return (start ? '…' : '')+highlight(excerpt,terms)+(start+155<text.length ? '…' : '');
}
function appendResults(reset = false) {
  if (reset) { $('search-results').innerHTML = ''; shownResults = 0; }
  $('more-results')?.remove();
  const batch = searchMatches.slice(shownResults,shownResults+60);
  $('search-results').insertAdjacentHTML('beforeend',batch.map(item => {
    const q = item.q;
    return `<button class="search-result" data-search-question="${escapeHtml(q.id)}"><span class="result-meta"><span class="source-badge source-badge-${escapeHtml(sourceOf(q))}">${escapeHtml(publisherOf(q))}</span><span class="result-uid">ID: ${escapeHtml(uidOf(q))}</span>${escapeHtml(q.topic)} · ${escapeHtml(paperLabel(paperKey(q)))} · 原第 ${q.number} 题</span><span class="result-title">${highlight(item.title,searchTerms)}</span><span class="result-snippet">${item.answerMatch ? '<span class="result-answer">答案匹配：</span>' : ''}${snippet(item,searchTerms)}</span></button>`;
  }).join(''));
  shownResults += batch.length;
  if (shownResults < searchMatches.length) $('search-results').insertAdjacentHTML('beforeend',`<button id="more-results" class="more-results">继续显示（${shownResults} / ${searchMatches.length}）</button>`);
}
function searchState() {
  return {query:normalizeText($('search-input').value),source:$('search-source')?.value || 'all',topic:$('search-topic').value,paper:$('search-paper').value,answers:$('search-answers').checked};
}
async function runSearch() {
  const state = searchState(), signature = JSON.stringify(state);
  if (signature === searchSignature) return;
  const terms = [...new Set(state.query.toLowerCase().split(' ').filter(Boolean))];
  if (!terms.length) {
    searchSignature = signature; searchMatches = []; searchTerms = []; searchScroll = 0;
    $('search-status').textContent = '输入关键词，搜索全部题目。'; $('search-results').innerHTML = ''; return;
  }
  $('search-status').textContent = searchIndex ? '正在查找…' : '正在准备搜索，请稍候…';
  await prepareSearchIndex();
  if (JSON.stringify(searchState()) !== signature) return;
  const candidates = searchIndex.filter(item => (state.source === 'all' || sourceOf(item.q) === state.source) && (state.topic === 'all' || item.q.topic === state.topic) && (state.paper === 'all' || paperKey(item.q) === state.paper));
  const matches = [];
  for (const item of candidates) {
    const uidExact = terms.length === 1 && normalizeUid(terms[0]) && item.uidLower === normalizeUid(terms[0]);
    const mainMatch = uidExact || terms.every(term => item.titleLower.includes(term) || item.bodyLower.includes(term) || (item.uidLower && item.uidLower.includes(term)));
    let answerMatch = false;
    if (!mainMatch && state.answers) {
      if (item.answer === null) {
        const extAns = searchTextMap[item.q.id]?.answer || '';
        item.answer = extAns ? normalizeText(extAns) : htmlText(presentation[item.q.id].answer);
        item.answerLower = item.answer.toLowerCase();
      }
      answerMatch = terms.every(term => item.titleLower.includes(term) || item.bodyLower.includes(term) || item.answerLower.includes(term));
    }
    if (mainMatch || answerMatch) matches.push({...item,answerMatch,rank:(uidExact ? 100 : 0)+(answerMatch ? 0 : 10)+terms.filter(term => item.titleLower.includes(term)).length*5});
  }
  if (JSON.stringify(searchState()) !== signature) return;
  matches.sort((a,b) => b.rank-a.rank || topics.indexOf(a.q.topic)-topics.indexOf(b.q.topic) || numbers[a.q.id]-numbers[b.q.id]);
  searchSignature = signature; searchMatches = matches; searchTerms = terms; searchScroll = 0;
  $('search-status').textContent = `找到 ${matches.length} 道题${state.answers ? '（含答案文字）' : ''}`;
  appendResults(true); $('search-results').scrollTop = 0;
  if (!matches.length) $('search-results').innerHTML = '<p class="no-results">没有找到符合条件的题目。试试减少关键词或扩大专题、来源和试卷范围。</p>';
}
function scheduleSearch() { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch,180); }
function openSearch() {
  if (!ready) return;
  closePanel(false);
  if (!$('search-dialog').open) $('search-dialog').showModal();
  document.documentElement.style.overflow = 'hidden';
  $('search-input').focus();
  requestAnimationFrame(() => { $('search-results').scrollTop = searchScroll; });
  prepareSearchIndex();
}
function closeSearch() {
  searchScroll = $('search-results').scrollTop;
  $('search-dialog').close();
}

function navigateTopic(topic) {
  if (!ready) return;
  closePanel(false); showingIntroduction = false; activeTopic = topic; selectedPaper = 'all'; activeQuestion = '';
  render(); writeUrl(); window.scrollTo({top:0,behavior:'instant'}); $('reading').focus({preventScroll:true});
}
function navigateSource(src) {
  if (!ready) return;
  closePanel(false);
  selectedSource = src || 'all'; selectedPaper = 'all'; activeQuestion = '';
  const hasCur = sourceFiltered(byTopic.get(activeTopic) || []).length > 0;
  if (showingIntroduction || (selectedSource !== 'all' && !hasCur)) {
    const firstTopic = topics.find(t => sourceFiltered(byTopic.get(t) || []).length > 0);
    if (firstTopic) activeTopic = firstTopic;
    showingIntroduction = false;
  }
  render(); writeUrl(); window.scrollTo({top:0,behavior:'instant'}); $('reading').focus({preventScroll:true});
}
$('bank-launch')?.addEventListener('click', openBankDialog);
$('intro-open-banks')?.addEventListener('click', openBankDialog);
$('bank-reset-btn')?.addEventListener('click', () => navigateSource('all'));
$('bank-dialog-close')?.addEventListener('click', closeBankDialog);
$('bank-dialog-reset')?.addEventListener('click', () => { closeBankDialog(); navigateSource('all'); });
$('bank-dialog')?.addEventListener('close', () => { document.documentElement.style.overflow = ''; });
$('bank-dialog')?.addEventListener('click', event => {
  if (event.target === $('bank-dialog')) {
    const r = event.target.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeBankDialog();
  }
});
$('bank-search')?.addEventListener('input', event => {
  bankSearchText = event.target.value;
  renderBankDialog();
});
$('bank-search')?.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    const first = $('bank-dialog-content')?.querySelector('[data-select-bank]');
    if (first) { closeBankDialog(); navigateSource(first.dataset.selectBank); }
  }
});
$('bank-tabs')?.addEventListener('click', event => {
  const btn = event.target.closest('[data-bank-tab]');
  if (!btn) return;
  bankTab = btn.dataset.bankTab;
  renderBankDialog();
  $('bank-dialog-content').scrollTop = 0;
});
$('bank-sort')?.addEventListener('click', event => {
  const btn = event.target.closest('[data-bank-sort]');
  if (!btn) return;
  bankSort = btn.dataset.bankSort;
  renderBankDialog();
});
$('bank-dialog-content')?.addEventListener('click', event => {
  if (event.target.closest('#bank-clear-search')) {
    bankSearchText = '';
    if ($('bank-search')) { $('bank-search').value = ''; $('bank-search').focus(); }
    renderBankDialog();
    return;
  }
  const btn = event.target.closest('[data-select-bank]');
  if (btn) {
    closeBankDialog();
    navigateSource(btn.dataset.selectBank);
  }
});
$('source-select')?.addEventListener('change',event => navigateSource(event.target.value));
$('questions').addEventListener('click',event => {
  if (event.target.closest('[data-load-more]')) { appendMoreQuestions(); return; }
  if (event.target.closest('[data-load-prev]')) { prependPrevQuestions(); return; }
  const copyBtn = event.target.closest('[data-copy-uid]');
  if (copyBtn) {
    const uid = copyBtn.dataset.copyUid;
    navigator.clipboard?.writeText(uid).catch(() => {});
    copyBtn.textContent = '已复制';
    copyBtn.classList.add('is-copied');
    setTimeout(() => { copyBtn.textContent = `ID: ${uid}`; copyBtn.classList.remove('is-copied'); }, 1200);
    return;
  }
  const topicBtn = event.target.closest('[data-jump-topic]');
  if (topicBtn) { navigateTopic(topicBtn.dataset.jumpTopic); return; }
  if (event.target.closest('[data-reset-source]')) navigateSource('all');
});
$('categories').addEventListener('click',event => {
  const button = event.target.closest('[data-topic]');
  if (button) navigateTopic(button.dataset.topic);
});
function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function jumpToMcpPaper(paperId) {
  const pid = normalizePaperId(paperId);
  if (!pid) return false;
  const exists = (mcpRecords.papers || []).some(p => p.paperId === pid);
  if (!exists) return false;
  closePanel(false);
  closeBankDialog();
  if ($('search-dialog')?.open) closeSearch();
  showingIntroduction = true;
  activeQuestion = '';
  mcpTab = 'papers';
  mcpFilterText = pid;
  highlightPaperId = pid;
  if ($('mcp-filter-input')) $('mcp-filter-input').value = pid;
  const url = new URL(location.href);
  url.hash = 'home';
  for (const key of ['source', 'edition', 'paper', 'question', 'id', 'uid']) url.searchParams.delete(key);
  history.pushState({}, '', url);
  lastUrl = location.href;
  render();
  renderMcpRecords();
  $('mcp-records-section')?.scrollIntoView({behavior: 'smooth', block: 'start'});
  return true;
}
function renderMcpRecords() {
  const listEl = $('mcp-records-list');
  if (!listEl) return;
  const papers = mcpRecords.papers || [];
  if ($('mcp-paper-count')) $('mcp-paper-count').textContent = String(papers.length);
  const clearBtn = $('mcp-filter-clear');
  if (clearBtn) clearBtn.hidden = !mcpFilterText.trim();
  if (window.ChemyAccount && typeof window.ChemyAccount.renderHomePapers === 'function') {
    window.ChemyAccount.renderHomePapers({ filterText: mcpFilterText, highlightPaperId });
    return;
  }
  listEl.innerHTML = '<div class="mcp-empty">正在读取我的组卷…</div>';
}
function openConnectDialog(id) {
  closePanel(false);
  const dlg = $(id);
  if (dlg && !dlg.open) dlg.showModal();
  document.documentElement.style.overflow = 'hidden';
}
function closeConnectDialog(id) {
  const dlg = $(id);
  if (dlg?.open) dlg.close();
}
function resetCopyFeedback(btn) {
  if (!btn) return;
  clearTimeout(btn._copyTimer);
  const labelEl = btn.querySelector('.copy-label');
  if (btn.dataset.origLabel) {
    if (labelEl) labelEl.textContent = btn.dataset.origLabel;
    else btn.textContent = btn.dataset.origLabel;
  }
  btn.classList.remove('is-copied');
}
function copyWithFeedback(btn, text) {
  if (!text) return;
  navigator.clipboard?.writeText(text).catch(() => {});
  const labelEl = btn.querySelector('.copy-label');
  const prev = btn.dataset.origLabel || (labelEl ? labelEl.textContent : btn.textContent);
  btn.dataset.origLabel = prev;
  if (labelEl) labelEl.textContent = '已复制';
  else btn.textContent = '✓ 已复制';
  btn.classList.add('is-copied');
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    if (labelEl) labelEl.textContent = prev;
    else btn.textContent = prev;
    btn.classList.remove('is-copied');
  }, 1500);
}
function activateGuideTab(container, tabKey) {
  if (!container || !tabKey) return;
  let activeCopyTarget = '';
  let activeCopyLabel = '';
  container.querySelectorAll('[data-guide-tab]').forEach(btn => {
    const active = btn.dataset.guideTab === tabKey;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    if (active) {
      if (btn.dataset.guideCopyTarget) activeCopyTarget = btn.dataset.guideCopyTarget;
      if (btn.dataset.guideCopyLabel) activeCopyLabel = btn.dataset.guideCopyLabel;
    }
  });
  container.querySelectorAll('[data-guide-panel]').forEach(el => {
    el.hidden = el.dataset.guidePanel !== tabKey;
  });
  container.querySelectorAll('[data-guide-hint]').forEach(el => {
    el.hidden = el.dataset.guideHint !== tabKey;
  });
  const copyBtn = container.querySelector('[data-copy-target]');
  if (copyBtn && activeCopyTarget) {
    copyBtn.dataset.copyTarget = activeCopyTarget;
    resetCopyFeedback(copyBtn);
    if (activeCopyLabel) {
      copyBtn.dataset.origLabel = activeCopyLabel;
      const labelEl = copyBtn.querySelector('.copy-label');
      if (labelEl) labelEl.textContent = activeCopyLabel;
    }
  }
}
const skillInstallTabs = document.querySelector('[data-guide-tabs="skill-install"]');
if (skillInstallTabs) {
  const plat = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
  if (/mac|linux|x11/i.test(plat) && !/win/i.test(plat)) activateGuideTab(skillInstallTabs, 'sh');
}
$('connect-mcp-btn')?.addEventListener('click', () => openConnectDialog('mcp-dialog'));
$('install-skill-btn')?.addEventListener('click', () => openConnectDialog('skill-dialog'));
document.querySelectorAll('[data-close-dialog]').forEach(btn => {
  btn.addEventListener('click', () => closeConnectDialog(btn.dataset.closeDialog));
});
for (const dlgId of ['mcp-dialog', 'skill-dialog']) {
  const dlg = $(dlgId);
  if (!dlg) continue;
  dlg.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) document.documentElement.style.overflow = '';
  });
  dlg.addEventListener('click', event => {
    if (event.target === dlg) {
      const r = dlg.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dlg.close();
      return;
    }
    const switchBtn = event.target.closest('[data-switch-dialog]');
    if (switchBtn) {
      const nextId = switchBtn.dataset.switchDialog;
      dlg.close();
      openConnectDialog(nextId);
      return;
    }
    const tabBtn = event.target.closest('[data-guide-tab]');
    if (tabBtn) {
      activateGuideTab(tabBtn.closest('[data-guide-tabs]'), tabBtn.dataset.guideTab);
      return;
    }
    const copyTargetBtn = event.target.closest('[data-copy-target]');
    if (copyTargetBtn) {
      const targetEl = $(copyTargetBtn.dataset.copyTarget);
      if (targetEl) copyWithFeedback(copyTargetBtn, targetEl.textContent.trim());
      return;
    }
    const copyTextBtn = event.target.closest('[data-copy-text]');
    if (copyTextBtn) {
      copyWithFeedback(copyTextBtn, copyTextBtn.dataset.copyText);
    }
  });
}
$('mcp-tabs')?.addEventListener('click', event => {
  const btn = event.target.closest('[data-mcp-tab]');
  if (!btn) return;
  mcpTab = btn.dataset.mcpTab;
  highlightPaperId = '';
  renderMcpRecords();
});
$('mcp-filter-input')?.addEventListener('input', event => {
  mcpFilterText = event.target.value;
  highlightPaperId = normalizePaperId(mcpFilterText) || '';
  renderMcpRecords();
});
$('mcp-filter-clear')?.addEventListener('click', () => {
  mcpFilterText = '';
  highlightPaperId = '';
  if ($('mcp-filter-input')) { $('mcp-filter-input').value = ''; $('mcp-filter-input').focus(); }
  renderMcpRecords();
});
$('mcp-records-list')?.addEventListener('click', event => {
  const pidCopy = event.target.closest('[data-copy-paper-id]');
  if (pidCopy) {
    copyWithFeedback(pidCopy, pidCopy.dataset.copyPaperId);
    return;
  }
  const uidCopy = event.target.closest('[data-copy-uid]');
  if (uidCopy) {
    copyWithFeedback(uidCopy, uidCopy.dataset.copyUid);
    return;
  }
  const filterPid = event.target.closest('[data-filter-paper-id]');
  if (filterPid) {
    jumpToMcpPaper(filterPid.dataset.filterPaperId);
    return;
  }
  const loadBtn = event.target.closest('[data-load-mcp-paper]');
  if (loadBtn) {
    const pid = loadBtn.dataset.loadMcpPaper;
    const p = (mcpRecords.papers || []).find(row => row.paperId === pid);
    if (!p) return;
    const validIds = (p.items || []).map(it => it.id).filter(id => byId.has(id));
    if (!validIds.length) return;
    selectedQuestions.clear();
    for (const id of validIds) selectedQuestions.add(id);
    updateSelection();
    window.ChemyAccount?.onPaperLoadStart?.(pid);
    openExport(validIds, true);
    return;
  }
  const jumpLink = event.target.closest('[data-mcp-jump-q]');
  if (jumpLink && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    if (byId.has(jumpLink.dataset.mcpJumpQ)) navigateQuestion(jumpLink.dataset.mcpJumpQ, false);
  }
});
$('intro-browse')?.addEventListener('click',event => { if (ready) { event.preventDefault(); navigateTopic(topics[0]); } });
for (const link of [document.querySelector('.site-brand'),$('about-link')]) link.addEventListener('click',event => {
  if (!ready) return;
  event.preventDefault(); closePanel(false); rememberPosition();
  const url = new URL(location.href); url.hash = 'home';
  for (const key of ['source','edition','paper','question','id','uid']) url.searchParams.delete(key);
  history.pushState({},'',url); lastUrl = location.href;
  showingIntroduction = true; activeQuestion = ''; render(); window.scrollTo({top:0,behavior:'instant'}); $('introduction').focus({preventScroll:true});
});
document.querySelector('.skip').addEventListener('click',event => {
  event.preventDefault(); const target = $(showingIntroduction ? 'introduction' : 'reading'); target.focus(); target.scrollIntoView({block:'start'});
});
$('paper-select').addEventListener('change',event => {
  selectedPaper = event.target.value;
  activeQuestion = ''; render(); writeUrl();
  if (openPanelId) panelScrollY = 0;
  else window.scrollTo({top:0,behavior:'instant'});
});
$('directory-tree').addEventListener('click',event => {
  const link = event.target.closest('[data-question]');
  if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) { event.preventDefault(); navigateQuestion(link.dataset.question); }
});
$('directory-tree').addEventListener('toggle',event => {
  const group = event.target.dataset.group;
  if (!group || !expandedByTopic.has(activeTopic)) return;
  const expanded = expandedByTopic.get(activeTopic);
  if (event.target.open) expanded.add(group); else expanded.delete(group);
},true);
$('number-jump').addEventListener('submit',event => {
  event.preventDefault();
  const raw = normalizeText($('question-number').value);
  const pid = normalizePaperId(raw);
  if (pid) {
    if (jumpToMcpPaper(pid)) {
      $('number-status').textContent = '';
      $('question-number').value = '';
    } else {
      $('number-status').textContent = `未找到卷子 ${pid}，请核对主页 MCP 记录中的 #8 位纯数字卷子 ID。`;
    }
    return;
  }
  const uid = normalizeUid(raw);
  const q = (uid && byUid.get(uid)) || byId.get(raw) || null;
  if (!q) {
    $('number-status').textContent = '未找到该题目或卷子，请输入 8 位题目 ID（如 a7k3m9x2）或 #8 位纯数字卷子 ID（如 #89123145）。';
    return;
  }
  $('number-status').textContent = '';
  $('question-number').value = '';
  navigateQuestion(q.id);
});
$('questions').addEventListener('toggle',event => {
  const detail = event.target, id = detail.dataset.answer;
  if (!id) return;
  detail.querySelector('summary span').textContent = `${detail.open ? '收起' : '查看'}参考答案`;
  if (detail.open) {
    openAnswers.add(id); const content = detail.querySelector('.answer-content');
    if (!content.dataset.loaded) { content.innerHTML = lazyFigures(presentation[id].answer); content.dataset.loaded = 'true'; }
  } else openAnswers.delete(id);
},true);
$('topic-toggle').addEventListener('click',event => openPanel('sidebar',event.currentTarget));
$('directory-toggle').addEventListener('click',event => openPanel('directory-pane',event.currentTarget));
document.querySelectorAll('[data-close-panel]').forEach(button => button.addEventListener('click',() => closePanel()));
$('overlay').addEventListener('click',() => closePanel());
window.addEventListener('resize',() => {
  if (openPanelId && ((openPanelId === 'sidebar' && innerWidth > 760) || innerWidth >= 1200)) closePanel();
});
document.addEventListener('keydown',event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); closeBankDialog(); openSearch(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') { event.preventDefault(); if ($('bank-dialog')?.open) closeBankDialog(); else { if ($('search-dialog')?.open) closeSearch(); openBankDialog(); } return; }
  if (event.key === 'Escape' && $('bank-dialog')?.open) { event.preventDefault(); closeBankDialog(); return; }
  if (event.key === 'Escape' && $('search-dialog').open) { event.preventDefault(); closeSearch(); return; }
  if (!openPanelId) return;
  if (event.key === 'Escape') { event.preventDefault(); closePanel(); }
  if (event.key === 'Tab') {
    const items = [...$(openPanelId).querySelectorAll('button,input,select,a,summary')].filter(el => el.getClientRects().length && !el.disabled);
    const first = items[0], last = items[items.length-1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});
$('search-launch').addEventListener('click',openSearch); $('return-search').addEventListener('click',openSearch);
$('search-close').addEventListener('click',closeSearch);
$('search-dialog').addEventListener('cancel',() => { searchScroll = $('search-results').scrollTop; });
$('search-dialog').addEventListener('close',() => { document.documentElement.style.overflow = ''; });
$('search-dialog').addEventListener('click',event => { if (event.target === $('search-dialog')) { const r = event.target.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeSearch(); } });
$('search-form').addEventListener('submit',event => {
  event.preventDefault();
  clearTimeout(searchTimer);
  const directPid = normalizePaperId($('search-input').value);
  if (directPid && jumpToMcpPaper(directPid)) return;
  const directUid = normalizeUid($('search-input').value);
  const directQ = directUid ? byUid.get(directUid) : null;
  if (directQ) {
    closeSearch();
    navigateQuestion(directQ.id, false);
    return;
  }
  runSearch();
});
$('search-input').addEventListener('input',scheduleSearch);
for (const id of ['search-source','search-topic','search-paper','search-answers']) $(id)?.addEventListener('change',() => {
  if (id === 'search-source' || id === 'search-topic') refreshSearchPapers();
  scheduleSearch();
});
$('search-results').addEventListener('click',event => {
  const button = event.target.closest('[data-search-question]');
  if (button) { closeSearch(); navigateQuestion(button.dataset.searchQuestion,true); }
  if (event.target.closest('#more-results')) { const previous = shownResults; appendResults(); $('search-results').querySelectorAll('.search-result')[previous]?.focus({preventScroll:true}); }
});
window.addEventListener('popstate',restoreUrl); window.addEventListener('hashchange',restoreUrl);
window.addEventListener('resize',() => { if (ready && selectedQuestions.size) updateSelection(); });

async function loadLibrary() {
  try {
    const [data,numbering,display,banks] = await Promise.all([
      ...['questions.json','numbering.json?v=paper-type-v1','presentation.json'].map(async path => {
        const response = await fetch(path); if (!response.ok) throw new Error('题库加载失败'); return response.json();
      }),
      fetch('banks.json?v=ccs-v3').then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    questions = data; presentation = display; numbers = numbering.numberById; pdfVersion = numbering.pdfVersion || numbering.version || pdfVersion; numberingVersion = numbering.version;
    if (questions.some(q => !Number.isInteger(numbers[q.id]) || !presentation[q.id]?.body || !presentation[q.id]?.answer)) throw new Error('编号与题库不一致');
    byId = new Map(questions.map(q => [q.id,q])); byUid = new Map(questions.filter(q => q.uid).map(q => [String(q.uid).toLowerCase(), q])); byTopic = new Map(topics.map(t => [t,questions.filter(q => q.topic === t)]));
    if (banks?.banks?.length) {
      banksMeta = banks.banks.map(b => ({id: b.id, name: b.id === 'chemy' && b.name === 'Chemy' ? '综合模拟题库' : b.name, group: b.group || (b.id === 'chemy' || b.id === 'huayingshe' ? 'main' : 'community'), description: b.description || '', aliases: b.aliases || []}));
    } else {
      const seen = new Map();
      for (const q of questions) if (!seen.has(sourceOf(q))) seen.set(sourceOf(q), publisherOf(q));
      banksMeta = [...seen.entries()].map(([id, name]) => ({id, name, group: id === 'chemy' || id === 'huayingshe' ? 'main' : 'community', description: '', aliases: []}));
    }
    bankCounts = new Map();
    const bankPapersSet = new Map();
    const bankEdsSet = new Map();
    for (const q of questions) {
      const src = sourceOf(q);
      bankCounts.set(src, (bankCounts.get(src) || 0) + 1);
      if (!bankPapersSet.has(src)) bankPapersSet.set(src, new Set());
      bankPapersSet.get(src).add(paperKey(q));
      if (!bankEdsSet.has(src)) bankEdsSet.set(src, new Set());
      const ek = editionKey(editionOf(q));
      if (ek !== 'none') bankEdsSet.get(src).add(ek);
    }
    bankPaperCounts = new Map([...bankPapersSet.entries()].map(([k, s]) => [k, s.size]));
    bankEditions = new Map([...bankEdsSet.entries()].map(([k, s]) => [k, [...s]]));
    const bankPaperLabels = new Map();
    for (const b of (banks?.banks || [])) {
      for (const p of (b.papers || [])) {
        bankPaperLabels.set(`${b.id}:${editionKey(p.edition)}-${p.paper}`, p.label || p.shortLabel || '');
      }
    }
    paperInfo = new Map();
    for (const q of questions) {
      const pk = paperKey(q);
      const fromBank = bankPaperLabels.get(pk);
      const ed = editionOf(q);
      const edLbl = editionLabel(ed);
      const shortLbl = q.sourcePaperLabel || `${publisherOf(q)}模拟试题${q.paper}`;
      const label = fromBank || (sourceOf(q) === 'chemy'
        ? (ed === 0 ? `第${q.paper}届综合模拟联赛` : `第${ed}届 · ${q.sourcePaperLabel || '模拟试题' + q.paper}`)
        : (ed == null || shortLbl.includes(edLbl) ? shortLbl : `${edLbl} · ${shortLbl}`));
      paperLabels.set(pk, label);
      if (!paperInfo.has(pk)) paperInfo.set(pk, { key: pk, bank: sourceOf(q), edition: ed, paper: q.paper });
    }
    const paperTotal = new Set(questions.map(paperKey)).size;
    $('library-status').textContent = `${questions.length} 道题 · ${paperTotal} 份试卷 · ${banksMeta.length} 个题库`;
    if ($('home-hero-stats')) $('home-hero-stats').textContent = `${questions.length} 道大题 · ${paperTotal} 份试卷 · ${banksMeta.length} 个题库`;
    if ($('search-source')) $('search-source').innerHTML = sourceOptionsHtml('all', '全部来源');
    $('search-topic').innerHTML = option('all','全部专题','all')+topics.map(t => option(t,t,'all')).join('');
    refreshSearchPapers(); renderMcpRecords(); ready = true; $('search-launch').disabled = false; if ($('bank-launch')) $('bank-launch').disabled = false;
    document.dispatchEvent(new Event('chemy-library-ready'));
    readUrl(); const target = activeQuestion; render();
    if (!showingIntroduction) writeUrl(target,false);
    if (target && !showingIntroduction) scrollToQuestion(target,false);
  } catch (error) {
    ready = false; $('search-launch').disabled = true;
    $('topic-summary').textContent = '题库尚未加载完成';
    $('library-status').innerHTML = '题库暂时无法加载。<br><button id="retry-library">重新加载</button>';
    $('retry-library').addEventListener('click',() => { $('library-status').textContent = '正在重新加载题库…'; loadLibrary(); });
    $('directory-tree').innerHTML = '<p class="loading-note">题库加载后显示目录。</p>';
    $('questions').setAttribute('aria-busy','false');
    $('questions').innerHTML = '<section class="load-error"><h2>题目暂时无法加载</h2><p>请检查网络后重试。</p><button id="retry-load">重新加载</button></section>';
    $('retry-load').addEventListener('click',() => { $('questions').setAttribute('aria-busy','true'); $('questions').innerHTML = '<p class="loading-note">正在重新加载题库…</p>'; loadLibrary(); });
  }
}
// Bridge used by account.js (Firebase auth / my papers / community papers).
window.ChemyApp = {
  isReady: () => ready,
  getExportItems: () => exportItems.slice(),
  getSelectedIds: () => [...selectedQuestions],
  hasQuestion: id => byId.has(id),
  exportPrefix: () => exportPrefix(exportItems),
  setPapers: papers => { mcpRecords = { papers: Array.isArray(papers) ? papers : [], questions: [] }; },
  getPapers: () => mcpRecords.papers || [],
  loadPaperByIds: ids => {
    const validIds = (Array.isArray(ids) ? ids : []).filter(id => byId.has(id));
    if (!validIds.length) return 0;
    selectedQuestions.clear();
    for (const id of validIds) selectedQuestions.add(id);
    updateSelection();
    openExport(validIds, true);
    return validIds.length;
  },
  scrollToHomePapers: () => {
    const section = $('mcp-records-section');
    if (!section) return;
    if (!section.offsetParent) document.querySelector('.site-brand')?.click();
    setTimeout(() => $('mcp-records-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  },
  openDialog: id => openConnectDialog(id),
};
loadLibrary();
