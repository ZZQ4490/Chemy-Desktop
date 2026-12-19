/* Main-thread HTML + figure rasterizer for non-vector questions (e.g. Huayingshe) */
(function() {
  'use strict';

  // 2x rasterization: 2000px across the A4 content width (~288 DPI) so text and
  // formulas stay crisp and source screenshots keep their native pixel detail
  // (previously a 1000px canvas downscaled ~1370px screenshots to 944px).
  const SCALE = 2;

  function loadImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function extractInline(node, style, out) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.replace(/\s+/g, ' ');
      if (text) out.push({text, ...style});
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') {
      out.push({text: '\n', ...style});
      return;
    }
    if (tag === 'img' || tag === 'figure' || tag === 'figcaption') return;
    const next = {
      bold: style.bold || tag === 'strong' || tag === 'b' || /^h[1-6]$/.test(tag),
      italic: style.italic || tag === 'em' || tag === 'i',
      sub: style.sub || tag === 'sub',
      sup: style.sup || tag === 'sup'
    };
    for (const child of node.childNodes) extractInline(child, next, out);
  }

  async function collectBlocks(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    const blocks = [];
    async function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent.trim();
        if (text) blocks.push({type: 'text', runs: [{text, bold: false, italic: false, sub: false, sup: false}]});
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'img') {
        const src = node.getAttribute('src');
        if (src) {
          const img = await loadImage(src);
          if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
            const hintW = parseFloat(node.getAttribute('width')) || 0;
            const hintH = parseFloat(node.getAttribute('height')) || 0;
            const isSvg = /\.svg(?:[?#]|$)/i.test(src) || /^data:image\/svg\+xml/i.test(src);
            blocks.push({type: 'image', img, hintW, hintH, isSvg});
          }
        }
        return;
      }
      if (tag === 'table') {
        const rows = [];
        for (const tr of node.querySelectorAll('tr')) {
          const cells = [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim());
          if (cells.length) rows.push({cells, isHeader: tr.parentElement?.tagName.toLowerCase() === 'thead' || tr.children[0]?.tagName.toLowerCase() === 'th'});
        }
        if (rows.length) blocks.push({type: 'table', rows});
        return;
      }
      if (tag === 'figure') {
        for (const child of node.childNodes) await walk(child);
        return;
      }
      if (/^(p|div|li|blockquote|h[1-6])$/.test(tag) && !node.querySelector('p,div,figure,img,table,blockquote,h1,h2,h3,h4,h5,h6')) {
        const runs = [];
        extractInline(node, {bold: /^h[1-6]$/.test(tag), italic: false, sub: false, sup: false}, runs);
        if (runs.length) blocks.push({type: 'text', runs});
        return;
      }
      const inlineAcc = [];
      const flushInline = () => {
        if (inlineAcc.length) {
          blocks.push({type: 'text', runs: inlineAcc.splice(0)});
        }
      };
      for (const child of node.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE && /^(p|div|figure|img|table|blockquote|ul|ol|h[1-6])$/.test(child.tagName.toLowerCase())) {
          flushInline();
          await walk(child);
        } else {
          extractInline(child, {bold: false, italic: false, sub: false, sup: false}, inlineAcc);
        }
      }
      flushInline();
    }
    for (const child of doc.body.childNodes) await walk(child);
    return blocks;
  }

  function layoutLines(runs, ctx, maxWidth, fontSize, family) {
    const lines = [];
    let row = [];
    let x = 0;
    const pushRow = () => {
      lines.push(row);
      row = [];
      x = 0;
    };
    for (const run of runs) {
      const offset = run.sub ? 5 * SCALE : run.sup ? -8 * SCALE : 0;
      const size = offset ? Math.round(fontSize * 0.72) : fontSize;
      const font = `${run.italic ? 'italic ' : ''}${run.bold ? 'bold ' : ''}${size}px ${family}`;
      ctx.font = font;
      for (const ch of run.text) {
        if (ch === '\n') {
          pushRow();
          continue;
        }
        const adv = ctx.measureText(ch).width;
        if (x + adv > maxWidth && row.length) pushRow();
        row.push({ch, x, font, offset});
        x += adv;
      }
    }
    if (row.length || !lines.length) lines.push(row);
    return lines;
  }

  function sliceAndTrimImage(img, contentWidth, targetBandH = 420 * SCALE, opts = {}) {
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return [];
    const hintW = opts.hintW || 0;
    const targetW = opts.isSvg
      ? (hintW > 0 ? Math.min(contentWidth, hintW * SCALE) : contentWidth)
      : Math.min(contentWidth, natW * SCALE);
    const drawW = Math.max(1, Math.round(targetW));
    const drawH = Math.max(1, Math.round(drawW * natH / natW));

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = drawW;
    srcCanvas.height = drawH;
    const sctx = srcCanvas.getContext('2d', {willReadFrequently: true});
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, drawW, drawH);
    sctx.drawImage(img, 0, 0, drawW, drawH);

    let data;
    try {
      data = sctx.getImageData(0, 0, drawW, drawH).data;
    } catch (_) {
      return [{canvas: srcCanvas, drawW, drawH}];
    }

    const rowHasInk = new Uint8Array(drawH);
    let inkSamples = 0;
    let totalSamples = 0;
    const xStep = drawW > 600 * SCALE ? 2 : 1;
    for (let y = 0; y < drawH; y++) {
      const rowOff = y * drawW * 4;
      let hasInk = false;
      for (let x = 0; x < drawW; x += xStep) {
        const idx = rowOff + x * 4;
        const lum = (data[idx] * 299 + data[idx + 1] * 587 + data[idx + 2] * 114) / 1000;
        totalSamples++;
        if (lum < 242) {
          hasInk = true;
          inkSamples++;
        }
      }
      if (hasInk) rowHasInk[y] = 1;
    }
    if (!totalSamples || inkSamples / totalSamples < 0.00015) {
      return [];
    }

    let top = 0;
    while (top < drawH && !rowHasInk[top]) top++;
    let bottom = drawH - 1;
    while (bottom > top && !rowHasInk[bottom]) bottom--;
    top = Math.max(0, top - 8);
    bottom = Math.min(drawH, bottom + 9);
    const trimmedH = bottom - top;
    if (trimmedH <= 4) return [];

    const cutYs = [];
    if (trimmedH > targetBandH) {
      let runStart = -1;
      for (let y = top; y < bottom; y++) {
        if (!rowHasInk[y]) {
          if (runStart < 0) runStart = y;
        } else {
          if (runStart >= 0) {
            const runLen = y - runStart;
            if (runStart > top + 14 && y < bottom - 14 && runLen >= 10) {
              cutYs.push(Math.floor((runStart + y) / 2));
            }
            runStart = -1;
          }
        }
      }
    }

    const bounds = [top, ...cutYs, bottom];
    const merged = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const sTop = bounds[i];
      const sBot = bounds[i + 1];
      if (sBot - sTop <= 4) continue;
      if (merged.length && (sBot - merged[merged.length - 1][0]) <= targetBandH) {
        merged[merged.length - 1][1] = sBot;
      } else {
        merged.push([sTop, sBot]);
      }
    }

    const maxSingleH = 1240 * SCALE;
    const out = [];
    for (const [bTopRaw, bBotRaw] of merged) {
      let bTop = bTopRaw;
      let bBot = bBotRaw;
      while (bTop < bBot && !rowHasInk[bTop]) bTop++;
      while (bBot > bTop && !rowHasInk[bBot - 1]) bBot--;
      if (bBot - bTop <= 2) continue;
      bTop = Math.max(bTopRaw, bTop - 5);
      bBot = Math.min(bBotRaw, bBot + 5);
      const bh = bBot - bTop;
      let outW = drawW;
      let outH = bh;
      if (outH > maxSingleH) {
        const sc = maxSingleH / outH;
        outW = Math.max(1, Math.round(outW * sc));
        outH = maxSingleH;
      }
      const c = document.createElement('canvas');
      c.width = outW;
      c.height = outH;
      const cctx = c.getContext('2d');
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, outW, outH);
      cctx.drawImage(srcCanvas, 0, bTop, drawW, bh, 0, 0, outW, outH);
      out.push({canvas: c, drawW: outW, drawH: outH});
    }
    return out;
  }

  function canvasToPngBytes(canvas) {
    const raw = atob(canvas.toDataURL('image/png').split(',')[1]);
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }

  async function renderBanner(meta, kind) {
    await document.fonts.ready;
    const width = 1000 * SCALE;
    const padX = 28 * SCALE;
    const padY = 16 * SCALE;
    const contentWidth = width - 2 * padX;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--question-font').trim() || '"Noto Serif SC", serif';
    const mono = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace';

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    const kindTag = kind === 'answers' ? '（参考答案）' : '';
    const mainText = `第 ${meta.num} 题　${meta.title || ''}${meta.score || ''}${kindTag}`;
    const mainLines = layoutLines([{text: mainText, bold: true, italic: false, sub: false, sup: false}], mctx, contentWidth, 25 * SCALE, family);
    const uidPart = meta.uid ? `ID: ${meta.uid}` : '';
    const subText = [uidPart, meta.origin || ''].filter(Boolean).join('   ·   ');
    const subLines = subText ? layoutLines([{text: subText, bold: false, italic: false, sub: false, sup: false}], mctx, contentWidth, 16 * SCALE, mono) : [];

    const totalH = padY * 2 + mainLines.length * 36 * SCALE + (subLines.length ? 4 * SCALE + subLines.length * 24 * SCALE : 0) + 10 * SCALE;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(64 * SCALE, Math.ceil(totalH));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let y = padY;
    ctx.fillStyle = '#1b2621';
    for (const row of mainLines) {
      for (const g of row) {
        ctx.font = g.font;
        ctx.fillText(g.ch, padX + g.x, y + 24 * SCALE + g.offset);
      }
      y += 36 * SCALE;
    }
    if (subLines.length) {
      y += 4 * SCALE;
      ctx.fillStyle = '#68716d';
      for (const row of subLines) {
        for (const g of row) {
          ctx.font = g.font;
          ctx.fillText(g.ch, padX + g.x, y + 16 * SCALE + g.offset);
        }
        y += 24 * SCALE;
      }
    }
    ctx.strokeStyle = '#cfd8d3';
    ctx.lineWidth = 2 * SCALE;
    ctx.beginPath();
    ctx.moveTo(padX, y + 6 * SCALE);
    ctx.lineTo(width - padX, y + 6 * SCALE);
    ctx.stroke();

    return {bytes: canvasToPngBytes(canvas), width: canvas.width, height: canvas.height};
  }

  async function renderItem(q, html, metaOrOrigin, kind) {
    await document.fonts.ready;
    const width = 1000 * SCALE;
    const pad = 28 * SCALE;
    const contentWidth = width - 2 * pad;
    const fontSize = 23 * SCALE;
    const lineHeight = 38 * SCALE;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--question-font').trim() || '"Noto Serif SC", serif';
    const mono = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace';

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    const blocks = await collectBlocks(html);

    const meta = typeof metaOrOrigin === 'string'
      ? {num: null, title: q?.title || '', score: '', uid: q?.uid || '', origin: metaOrOrigin}
      : (metaOrOrigin || {});
    const kindTag = kind === 'answers' ? '（参考答案）' : '';
    const mainTitleText = meta.num != null
      ? `第 ${meta.num} 题　${meta.title || ''}${meta.score || ''}${kindTag}`
      : `${meta.origin || ''}${kindTag}`;
    const subMetaText = meta.num != null
      ? [meta.uid ? `ID: ${meta.uid}` : '', meta.origin || ''].filter(Boolean).join('   ·   ')
      : (meta.uid ? `ID: ${meta.uid}` : '');

    const items = [];
    const headerLines = layoutLines(
      [{text: mainTitleText, bold: true, italic: false, sub: false, sup: false}],
      mctx, contentWidth, 24 * SCALE, family
    );
    const subHeaderLines = subMetaText
      ? layoutLines([{text: subMetaText, bold: false, italic: false, sub: false, sup: false}], mctx, contentWidth, 16 * SCALE, mono)
      : [];
    items.push({
      kind: 'header',
      lines: headerLines,
      subLines: subHeaderLines,
      height: headerLines.length * 35 * SCALE + (subHeaderLines.length ? 4 * SCALE + subHeaderLines.length * 24 * SCALE : 0) + 18 * SCALE,
    });

    for (const block of blocks) {
      if (block.type === 'text') {
        const lines = layoutLines(block.runs, mctx, contentWidth, fontSize, family);
        for (const line of lines) {
          items.push({kind: 'line', line, height: lineHeight});
        }
        items.push({kind: 'gap', height: 10 * SCALE});
      } else if (block.type === 'image') {
        const bands = sliceAndTrimImage(block.img, contentWidth, 420 * SCALE, {hintW: block.hintW, hintH: block.hintH, isSvg: block.isSvg});
        for (const band of bands) {
          items.push({kind: 'image', img: band.canvas, drawW: band.drawW, drawH: band.drawH, height: band.drawH + 6 * SCALE});
        }
      } else if (block.type === 'table') {
        const colCount = Math.max(1, ...block.rows.map(r => r.cells.length));
        const colW = contentWidth / colCount;
        const rowH = 36 * SCALE;
        items.push({kind: 'table', rows: block.rows, colCount, colW, rowH, height: block.rows.length * rowH + 20 * SCALE});
      }
    }

    const strips = [];
    const renderStrip = (group, vpad = 12 * SCALE) => {
      if (!group.length) return;
      const totalH = vpad * 2 + group.reduce((s, it) => s + it.height, 0);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.max(40 * SCALE, Math.ceil(totalH));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      let y = vpad;
      for (const item of group) {
        if (item.kind === 'header') {
          ctx.fillStyle = '#0b4f9e';
          for (const row of item.lines) {
            for (const g of row) {
              ctx.font = g.font;
              ctx.fillText(g.ch, pad + g.x, y + 24 * SCALE + g.offset);
            }
            y += 35 * SCALE;
          }
          if (item.subLines && item.subLines.length) {
            y += 4 * SCALE;
            ctx.fillStyle = '#52606d';
            for (const row of item.subLines) {
              for (const g of row) {
                ctx.font = g.font;
                ctx.fillText(g.ch, pad + g.x, y + 16 * SCALE + g.offset);
              }
              y += 24 * SCALE;
            }
          }
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 2 * SCALE;
          ctx.beginPath();
          ctx.moveTo(pad, y + 6 * SCALE);
          ctx.lineTo(width - pad, y + 6 * SCALE);
          ctx.stroke();
          y += 16 * SCALE;
        } else if (item.kind === 'line') {
          ctx.fillStyle = '#182026';
          for (const g of item.line) {
            ctx.font = g.font;
            ctx.fillText(g.ch, pad + g.x, y + fontSize + g.offset);
          }
          y += lineHeight;
        } else if (item.kind === 'gap') {
          y += item.height;
        } else if (item.kind === 'image') {
          ctx.drawImage(item.img, (width - item.drawW) / 2, y + 2 * SCALE, item.drawW, item.drawH);
          y += item.height;
        } else if (item.kind === 'table') {
          let ty = y + 6 * SCALE;
          ctx.strokeStyle = '#bcc6c0';
          ctx.lineWidth = 1.2 * SCALE;
          for (const row of item.rows) {
            if (row.isHeader) {
              ctx.fillStyle = '#f4f7f5';
              ctx.fillRect(pad, ty, contentWidth, item.rowH);
            }
            ctx.strokeRect(pad, ty, contentWidth, item.rowH);
            ctx.fillStyle = '#252b29';
            ctx.font = `${row.isHeader ? 'bold ' : ''}${18 * SCALE}px ${family}`;
            for (let c = 0; c < row.cells.length; c++) {
              const cx = pad + c * item.colW;
              if (c > 0) {
                ctx.beginPath();
                ctx.moveTo(cx, ty);
                ctx.lineTo(cx, ty + item.rowH);
                ctx.stroke();
              }
              const txt = row.cells[c].slice(0, 28);
              ctx.fillText(txt, cx + 8 * SCALE, ty + 24 * SCALE);
            }
            ty += item.rowH;
          }
          y += item.height;
        }
      }
      strips.push({bytes: canvasToPngBytes(canvas), width: canvas.width, height: canvas.height});
    };

    // Strip 1: keep header paired with the first band / first few lines (never orphan header)
    const firstGroup = [];
    let idx = 0;
    if (items.length && items[0].kind === 'header') {
      firstGroup.push(items[0]);
      idx = 1;
    }
    if (idx < items.length) {
      if (items[idx].kind === 'image' || items[idx].kind === 'table') {
        firstGroup.push(items[idx]);
        idx++;
      } else {
        let acc = 0;
        while (idx < items.length && items[idx].kind !== 'image' && items[idx].kind !== 'table' && acc < 320 * SCALE) {
          firstGroup.push(items[idx]);
          acc += items[idx].height;
          idx++;
        }
      }
    }
    renderStrip(firstGroup, 14 * SCALE);

    // Emit each subsequent band/table individually and group text into compact ~340px chunks
    let textChunk = [];
    let textH = 0;
    const flushText = () => {
      if (textChunk.length) {
        renderStrip(textChunk, 6 * SCALE);
        textChunk = [];
        textH = 0;
      }
    };
    while (idx < items.length) {
      const it = items[idx++];
      if (it.kind === 'image' || it.kind === 'table') {
        flushText();
        renderStrip([it], 4 * SCALE);
      } else {
        if (textChunk.length && textH + it.height > 340 * SCALE) flushText();
        textChunk.push(it);
        textH += it.height;
      }
    }
    flushText();
    return strips;
  }

  window.ChemyExtPdf = {renderItem, renderBanner};
})();
