/* Original vector pages are clipped only at indexed blank gaps, then flowed onto A4. */
importScripts('vendor/pdf-lib.min.js');
const {PDFDocument, PageSizes, StandardFonts, rgb, BlendMode, PDFArray, PDFName} = PDFLib;
const indexes = new Map();
let cachedBook;
async function getIndex(slug,version,kind='questions') {
  const key = `${slug}-${kind}-${version}`;
  if (!indexes.has(key)) {
    const response = await fetch(`export-index/${slug}${kind === 'answers' ? '-answers' : ''}.json?v=${encodeURIComponent(version)}-continuous-v2`);
    if (!response.ok) throw new Error('题目下载索引暂时无法读取，请稍后重试。');
    indexes.set(key, await response.json());
  }
  const data = indexes.get(key);
  if (data.bookVersion !== version) throw new Error('题册正在更新，请刷新页面后重试。');
  return data.questions;
}
async function getBook(slug, version,kind='questions') {
  if (cachedBook?.slug === slug && cachedBook?.kind === kind && cachedBook?.version === version) return cachedBook.doc;
  self.postMessage({status:'正在读取专题题册，首次下载可能需要稍候…'});
  const response = await fetch(`downloads/${slug}-${kind}.pdf?v=${encodeURIComponent(version)}-watermark-v1`);
  if (!response.ok) throw new Error('专题题册暂时无法读取，请检查网络后重试。');
  const doc = await PDFDocument.load(await response.arrayBuffer());
  // A source-page watermark must not be clipped and repeated with each question.
  // Remove only our separate decorative layer, then stamp each final page once.
  for (const page of doc.getPages()) {
    const value = page.node.Contents();
    const streams = value instanceof PDFArray ? value.asArray() : value ? [value] : [];
    const clean = streams.filter(ref => !doc.context.lookup(ref).dict.get(PDFName.of('ChemyWatermark')));
    if (clean.length !== streams.length) page.node.set(PDFName.of('Contents'),doc.context.obj(clean));
  }
  cachedBook = {slug,kind,version,doc};
  return doc;
}
self.onmessage = async ({data}) => {
  try {
    const kind = data.kind === 'answers' ? 'answers' : 'questions';
    if (!Array.isArray(data.items) || !data.items.length) throw new Error('请先选择题目。');
    const out = await PDFDocument.create();
    out.setTitle(data.title); out.setAuthor('化学竞赛专题题库');
    out.setCreator('化学竞赛专题题库 · 选题下载'); out.setLanguage('zh-CN');
    const [width,height] = PageSizes.A4;
    const margin = 48, bottom = 55;
    const font = await out.embedFont(StandardFonts.TimesRoman);
    const wmCfg = (data.watermark && typeof data.watermark === 'object')
      ? data.watermark
      : {enabled: data.watermark !== false, mode: 'default'};
    let watermark = null;
    let huayingsheWatermark = null;
    let customWm = null;
    if (wmCfg.enabled !== false) {
      if (wmCfg.mode === 'custom' && wmCfg.bytes) {
        customWm = await out.embedPng(wmCfg.bytes);
      } else {
        const watermarkResponse = await fetch('assets/ccs-watermark.jpg?v=ccs-v3');
        if (!watermarkResponse.ok) throw new Error('题库水印暂时无法读取，请稍后重试。');
        watermark = await out.embedJpg(await watermarkResponse.arrayBuffer());
        if (data.items.some(item => item.bank === 'huayingshe')) {
          const hysRes = await fetch('assets/huayingshe-watermark.jpg');
          if (hysRes.ok) huayingsheWatermark = await out.embedJpg(await hysRes.arrayBuffer());
        }
      }
    }
    let page, cursor, pageCount = 0, copiedSlug = '', copiedPages, footer, prevBank = '';
    const placements = [];
    const headings = [];
    const annotations = [];
    const footerPages = new Set();
    const pageBanks = new Map();
    function markBank(bank) {
      if (pageCount > 0 && bank) pageBanks.set(pageCount, bank);
    }
    function newPage(bank) {
      page = out.addPage([width,height]); cursor = height-margin; pageCount++;
      page.drawText(String(pageCount), {x:width-68,y:30,size:9,font,color:rgb(.3,.3,.3)});
      if (footer && bank === 'chemy') { page.drawPage(footer,{x:50,y:31}); footerPages.add(pageCount); }
      if (bank) markBank(bank);
    }
    async function drawNote(note,id,keep=0,bank='chemy') {
      if (!note?.bytes) return;
      const image = await out.embedPng(note.bytes);
      const maxH = height-margin-bottom;
      let drawWidth = width-2*margin, drawHeight = drawWidth*image.height/image.width;
      const effKeep = Math.min(keep, Math.max(0, maxH - drawHeight));
      if (drawHeight > maxH) {
        const s = maxH / drawHeight;
        drawWidth *= s;
        drawHeight = maxH;
      }
      if (!page || cursor-bottom < drawHeight+effKeep) newPage(bank);
      markBank(bank);
      page.drawImage(image,{x:(width-drawWidth)/2,y:cursor-drawHeight,width:drawWidth,height:drawHeight});
      annotations.push({id,page:pageCount,top:height-cursor,height:drawHeight});
      cursor -= drawHeight+8;
    }
    await drawNote(data.paperHeader,'paper-header',90,data.items[0]?.bank || 'chemy');
    for (const [index,note] of (data.paperIntro || []).entries()) await drawNote(note,`paper-intro-${index}`,0,data.items[0]?.bank || 'chemy');
    for (let i=0; i<data.items.length; i++) {
      const item = data.items[i];
      const itemBank = item.bank || 'chemy';
      const watermarkSwitch = prevBank && prevBank !== itemBank && (prevBank === 'huayingshe' || itemBank === 'huayingshe');
      if (watermarkSwitch && page) newPage(itemBank);
      prevBank = itemBank;
      if (Array.isArray(item.fallbackPngs) && item.fallbackPngs.length) {
        if (kind === 'answers' && item.annotation) await drawNote(item.annotation,item.id,90,itemBank);
        self.postMessage({status:`正在排版第 ${i+1} / ${data.items.length} 道题…`});
        for (const strip of item.fallbackPngs) {
          const image = await out.embedPng(strip.bytes);
          const maxH = height-margin-bottom;
          let drawWidth = width-2*margin;
          let drawHeight = drawWidth*image.height/image.width;
          if (drawHeight > maxH) {
            const s = maxH/drawHeight;
            drawWidth *= s;
            drawHeight = maxH;
          }
          if (!page || cursor-bottom < drawHeight) newPage(itemBank);
          markBank(itemBank);
          page.drawImage(image,{x:(width-drawWidth)/2,y:cursor-drawHeight,width:drawWidth,height:drawHeight});
          cursor -= drawHeight+4;
        }
        cursor -= 10;
        continue;
      }
      const index = await getIndex(item.slug,data.version,kind);
      const regions = index[item.id];
      if (!regions?.length) throw new Error('这道题的下载索引缺失，请稍后重试。');
      const source = await getBook(item.slug,data.version,kind);
      if (copiedSlug !== item.slug) {
        const ids = [...new Set(data.items.filter(q => !q.fallbackPngs?.length && q.slug === item.slug).flatMap(q => {
          if (!index[q.id]?.length) throw new Error('所选题目的下载索引缺失，请刷新后重试。');
          return index[q.id].map(r => r.page);
        }))];
        const copied = await out.copyPages(source,ids);
        copiedPages = new Map(ids.map((id,n) => [id,copied[n]]));
        copiedSlug = item.slug;
        // Preserve the copyright line without the source book's page counter.
        footer = await out.embedPage(copied[0],{left:50,right:width-90,bottom:31,top:44});
        if (page && !footerPages.has(pageCount) && pageBanks.get(pageCount) === 'chemy') { page.drawPage(footer,{x:50,y:31}); footerPages.add(pageCount); }
      }
      const firstBandHeight = Math.min(90, regions[0].bands[0][1]-regions[0].bands[0][0]);
      if (item.headerBanner) await drawNote(item.headerBanner, `${item.id}-header`, firstBandHeight, itemBank);
      if (kind === 'answers') await drawNote(item.annotation,item.id,firstBandHeight,itemBank);
      self.postMessage({status:`正在排版第 ${i+1} / ${data.items.length} 道题…`});
      let first = true;
      for (const region of regions) {
        let offset = 0;
        while (offset < region.bands.length) {
          const top = region.bands[offset][0];
          const initialHeight = region.bands[offset][1]-top;
          if (!page || cursor-bottom < Math.min(initialHeight,height-margin-bottom)) newPage(itemBank);
          markBank(itemBank);
          const capacity = cursor-bottom;
          let end = offset;
          while (end+1 < region.bands.length && region.bands[end+1][1]-top <= capacity) end++;
          const inkBottom = region.bands[end][1];
          const naturalHeight = inkBottom-top;
          // A single oversized diagram stays whole and is scaled to a fresh page.
          const scale = Math.min(1,capacity/naturalHeight);
          const sourcePage = copiedPages.get(region.page);
          const h = sourcePage.getHeight();
          const embedded = await out.embedPage(sourcePage,{left:0,right:sourcePage.getWidth(),top:h-top,bottom:h-inkBottom});
          const drawnHeight = naturalHeight*scale;
          page.drawPage(embedded,{x:(width-sourcePage.getWidth()*scale)/2,y:cursor-drawnHeight,xScale:scale,yScale:scale});
          placements.push({id:item.id,slug:item.slug,sourcePage:region.page,sourceTop:top,sourceBottom:inkBottom,scale,page:pageCount,top:height-cursor,height:drawnHeight,first});
          first = false; cursor -= drawnHeight;
          offset = end+1;
          if (offset < region.bands.length) {
            const gap = region.bands[offset][0]-inkBottom;
            cursor -= Math.min(18, Math.max(3,gap));
          } else cursor -= 10;
        }
      }
      cursor -= 12;
    }
    function drawWatermarkOnSheet(sheet, img, pos, scaleVal, opacityVal) {
      const opacity = Math.max(0.03, Math.min(0.95, Number(opacityVal) || 0.18));
      const scale = Math.max(0.1, Math.min(1.2, Number(scaleVal) || 0.62));
      const wmW = width * scale;
      const wmH = wmW * img.height / img.width;
      if (pos === 'tiled') {
        const tileW = Math.min(width * 0.42, wmW);
        const tileH = tileW * img.height / img.width;
        const cols = 2, rows = 3;
        const stepX = width / cols, stepY = height / rows;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            sheet.drawImage(img, {
              x: c * stepX + (stepX - tileW) / 2,
              y: r * stepY + (stepY - tileH) / 2,
              width: tileW, height: tileH, opacity, blendMode: BlendMode.Multiply
            });
          }
        }
      } else if (pos === 'top_right') {
        sheet.drawImage(img, {
          x: width - wmW - margin, y: height - wmH - margin,
          width: wmW, height: wmH, opacity, blendMode: BlendMode.Multiply
        });
      } else if (pos === 'bottom_right') {
        sheet.drawImage(img, {
          x: width - wmW - margin, y: bottom,
          width: wmW, height: wmH, opacity, blendMode: BlendMode.Multiply
        });
      } else {
        sheet.drawImage(img, {
          x: (width - wmW) / 2, y: (height - wmH) / 2,
          width: wmW, height: wmH, opacity, blendMode: BlendMode.Multiply
        });
      }
    }
    const sheets = out.getPages();
    if (wmCfg.enabled !== false) {
      const pos = wmCfg.position || 'center';
      for (let idx = 0; idx < sheets.length; idx++) {
        const sheet = sheets[idx];
        if (customWm) {
          drawWatermarkOnSheet(sheet, customWm, pos, wmCfg.scale ?? 0.62, wmCfg.opacity ?? 0.18);
          continue;
        }
        const bank = pageBanks.get(idx + 1);
        if (bank === 'huayingshe' && huayingsheWatermark) {
          const hScale = wmCfg.customized ? (wmCfg.scale ?? 0.46) : 0.46;
          const hOpacity = wmCfg.customized ? (wmCfg.opacity ?? 0.78) : 0.78;
          drawWatermarkOnSheet(sheet, huayingsheWatermark, pos, hScale, hOpacity);
        } else if (watermark) {
          drawWatermarkOnSheet(sheet, watermark, pos, wmCfg.scale ?? 0.62, wmCfg.opacity ?? 0.18);
        }
      }
    }
    const bytes = await out.save();
    self.postMessage({bytes:bytes.buffer,placements,headings,annotations},[bytes.buffer]);
  } catch (error) {
    self.postMessage({error:error instanceof TypeError ? '下载中断，请检查网络后重试。' : error.message || 'PDF 生成失败，请重试。'});
  }
};
