// Viko reports: builds the report page (HTML) that is printed to PDF. Pure (no browser, no network) so it can be
// tested: node --test (in the reports folder).
import * as RULES from './rules.js';
const { groupItems, headings, counts } = RULES;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtDate = (sec) => { try { return sec ? new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: RULES.TZ }) : ''; } catch { return ''; } };
export const dayTxt = (d) => { if (!d) return ''; const t = /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T12:00:00Z') / 1000 : Number(d); return fmtDate(t); };
/* ---------------- the PDF ---------------- */
// picture size from the file header (PNG or JPEG), so each picture gets the right share of the page
export function imgSize(b64) {
  try {
    const b = Buffer.from(String(b64 || '').slice(0, 90000), 'base64');
    if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16) || 1, h: b.readUInt32BE(20) || 1 };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5) || 1, w: b.readUInt16BE(i + 7) || 1 };
        i += 2 + len;
      }
    }
  } catch {}
  return { w: 1, h: 1 };
}
const mimeOf = (b64) => String(b64 || '').startsWith('/9j') ? 'image/jpeg' : 'image/png';
const pl = (n, w, ws) => n + ' ' + (n === 1 ? w : (ws || w + 's'));
// app colours: dark top bar, orange accents
const INK = '#0E2A2E', ORANGE = '#FF5A1F', MUTED = '#52666A', LINE = '#DCE4E2', SOFT = '#F0F3F2', GREEN = '#1E8A5E', RED = '#C23B4E', AMBER = '#B7791F';
const REPORT_CSS = `
  @page{size:Letter;margin:0}*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Helvetica,Arial,"Liberation Sans",sans-serif;color:#1B3438;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .pg{width:8.5in;height:11in;padding:.95in .7in .62in;position:relative;page-break-after:always;overflow:hidden;display:flex;flex-direction:column}
  .bar{position:absolute;left:0;right:0;top:0;height:.55in;background:${INK};color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 .7in;font-size:8.5pt;letter-spacing:.6px;font-weight:700}
  .bar b{color:${ORANGE}}.bar span{color:#B9C7C5;font-weight:600}
  .ft{position:absolute;left:.7in;right:.7in;bottom:.28in;display:flex;justify-content:space-between;font-size:7.5pt;color:${MUTED};border-top:1px solid ${LINE};padding-top:.07in}
  .cover h1{font-size:30pt;line-height:1.05;margin:.15in 0 .06in;color:${INK}}.kick{color:${ORANGE};font-weight:800;font-size:9pt;letter-spacing:1px}
  .sub{font-size:11pt;color:${MUTED};margin:0 0 .22in}.sub b{color:${INK}}
  .part{background:#FFF1EA;border:1px solid #FFC9B3;border-left:.07in solid ${ORANGE};border-radius:.1in;padding:.12in .18in;font-size:9.5pt;margin-bottom:.2in}
  .tot{display:grid;grid-template-columns:repeat(3,1fr);gap:.12in;margin-bottom:.26in}
  .tot div{background:${SOFT};border:1px solid ${LINE};border-radius:.12in;padding:.14in .16in;border-top:.05in solid ${ORANGE}}
  .tot b{display:block;font-size:22pt;line-height:1.1;color:${INK}}.tot span{font-size:7.5pt;font-weight:800;letter-spacing:.5px;color:${MUTED}}
  .tot .g{border-top-color:${GREEN}}.tot .r{border-top-color:${RED}}
  h3{font-size:10pt;letter-spacing:.6px;color:${INK};margin:0 0 .08in}
  table{width:100%;border-collapse:collapse;font-size:8pt}th{text-align:left;font-size:7pt;letter-spacing:.4px;color:${MUTED};border-bottom:1.5px solid ${INK};padding:4pt 5pt}
  td{border-bottom:1px solid ${LINE};padding:4pt 5pt;vertical-align:top}td a{color:#1E6F78;word-break:break-all;text-decoration:none}
  .st{font-weight:800;font-size:7pt;letter-spacing:.3px;padding:2pt 6pt;border-radius:99px;white-space:nowrap}.st.l{background:#DDF2E7;color:${GREEN}}.st.d{background:#FBE3E6;color:${RED}}.st.t{background:#FBF0D6;color:${AMBER}}
  .ind{padding-left:14pt;color:${MUTED}}
  .eh{display:flex;align-items:center;gap:.14in;margin-bottom:.14in}
  .num{min-width:.5in;height:.5in;border-radius:.1in;background:${ORANGE};color:#fff;font-weight:800;font-size:14pt;display:flex;align-items:center;justify-content:center;padding:0 .06in}.num.ng{background:${RED}}
  .et{flex:1;min-width:0}.et h2{margin:0;font-size:15.5pt;line-height:1.15;color:${INK}}.rs{font-size:9pt;color:${MUTED};margin-top:2pt}
  .pills{display:flex;gap:5pt;flex-wrap:wrap;justify-content:flex-end;max-width:2.4in}
  .pill{border-radius:999px;padding:4pt 9pt;font-size:8pt;font-weight:800;white-space:nowrap}.pill.l{background:#DDF2E7;color:${GREEN}}.pill.d{background:#FBE3E6;color:${RED}}.pill.t{background:#FBF0D6;color:${AMBER}}.pill.m{background:#FFF1EA;color:#B23C0E}
  .links{background:${SOFT};border:1px solid ${LINE};border-left:.06in solid ${INK};border-radius:.1in;padding:.11in .16in;margin-bottom:.14in;font-size:8.3pt}
  .lb{font-size:7pt;font-weight:800;letter-spacing:.4px;color:${MUTED};margin-top:.06in}.lb:first-child{margin-top:0}.links a{display:block;color:#1E6F78;word-break:break-all;line-height:1.3;text-decoration:none}.why{line-height:1.4}
  .shots{flex:1;min-height:0;display:flex;flex-direction:column;gap:.1in;border:1px solid ${LINE};border-left:.06in solid ${ORANGE};border-radius:.1in;padding:.12in;margin-bottom:.3in;background:#fff}
  .cap{font-size:7pt;font-weight:800;letter-spacing:.4px;color:${MUTED};margin-bottom:2pt}
  .si{min-height:0;display:flex;flex-direction:column;align-items:center}.si img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;min-height:0;border-radius:.04in;object-fit:contain}
  .gone{display:flex;gap:.16in;align-items:flex-start;background:#FBE3E6;border:1px solid #F2BFC7;border-left:.06in solid ${RED};border-radius:.1in;padding:.2in .22in;margin-bottom:.3in}
  .gx{width:.45in;height:.45in;flex:none;border-radius:50%;background:${RED};color:#fff;font-size:20pt;line-height:.45in;text-align:center;font-weight:800}
  .gt{font-size:13pt;font-weight:800;color:#8d1c2e;margin-bottom:4pt}.gw{font-size:9.5pt;line-height:1.5;color:#4a2a30}
  .note{font-size:8pt;color:${MUTED};line-height:1.4;margin-top:.08in}`;
// The cover numbers. Everything counts as a "mention" (our comments sit inside posts); a number that is zero is never
// shown, so a client never reads "0 posts". Posts and comments are split out only when there are any.
export function tiles(CT) {
  const t = [[CT.live + CT.deleted, CT.live + CT.deleted === 1 ? 'MENTION' : 'MENTIONS', ''], [CT.live, 'LIVE', 'g'], [CT.deleted, 'DELETED', 'r'], [CT.upvotes, 'UPVOTES', ''],
    [CT.nPost, CT.nPost === 1 ? 'POST' : 'POSTS', ''], [CT.nCom, CT.nCom === 1 ? 'COMMENT' : 'COMMENTS', ''], [CT.subs, CT.subs === 1 ? 'COMMUNITY' : 'COMMUNITIES', '']]
  return t.filter((x) => x[0] > 0).map((x) => `<div class="${x[2]}"><b>${x[0].toLocaleString('en-US')}</b><span>${x[1]}</span></div>`).join('')
}
// items: captured or deleted ones. missing: [{post, comment, reason, retry}] (the "not included" page).
// meta: { client, from, to, final, done, total }
export function reportHtml(job, items, missing = [], meta = {}) {
  const kws = String(job.keyword || '').split(',').map((s) => s.trim()).filter(Boolean);
  const brand = (job.brand_name || kws[0] || String(job.title || '').replace(/\s*Reddit.*$/i, '') || 'Reddit').trim();
  items = groupItems(items); // our own post first, then the comments under it
  const HD = headings(items), CT = counts(items);
  const made = fmtDate(Math.floor(Date.now() / 1000));
  const period = meta.from || meta.to ? (meta.from ? dayTxt(meta.from) : 'the start') + ' to ' + dayTxt(meta.to || RULES.nbToday()) : (job.range_label || '');
  const stTag = (it) => it.gone ? '<span class="st d">DELETED</span>' : it.typed ? '<span class="st t">LIVE · TYPED COPY</span>' : '<span class="st l">LIVE</span>';
  // pages: cover (+ contents), one per item, then "not included"
  const COVER_ROWS = 13, MORE_ROWS = 30, MISS_ROWS = 18;
  const contentsPages = items.length > COVER_ROWS ? Math.ceil((items.length - COVER_ROWS) / MORE_ROWS) : 0;
  const missPages = missing.length ? Math.ceil(missing.length / MISS_ROWS) : 0;
  const total = 1 + contentsPages + items.length + missPages;
  let pageNo = 0;
  const page = (inner, cls = '') => { pageNo++; return `<section class="pg ${cls}"><div class="bar"><span><b>VIKO</b> &nbsp;·&nbsp; REDDIT WORK REPORT</span><span>${esc(brand.toUpperCase())}</span></div>${inner}<div class="ft"><span>${esc(brand)} · ${esc(period)}</span><span>Page ${pageNo} of ${total}</span></div></section>`; };
  const startNo = 1 + contentsPages + 1; // page of the first item
  const row = (it, i) => `<tr><td>${i + 1}</td><td class="${HD[i].under ? 'ind' : ''}">${esc(HD[i].h)}</td><td>${it.sub ? 'r/' + esc(it.sub) : ''}</td><td>${esc(dayTxt(it.date) || (it.created ? fmtDate(it.created) : ''))}</td><td>${it.score != null && it.score !== '' && !it.gone ? '▲ ' + esc(it.score) : ''}</td><td>${stTag(it)}</td><td>${startNo + i}</td></tr>`;
  const thead = '<table><tr><th>#</th><th>ITEM</th><th>COMMUNITY</th><th>PUBLISHED</th><th>UPVOTES</th><th>STATUS</th><th>PAGE</th></tr>';
  let html = '';
  // cover
  html += page(`<div class="cover"><div class="kick">REDDIT WORK REPORT</div><h1>${esc(brand)}</h1>
    <p class="sub">${meta.client ? 'Client: <b>' + esc(meta.client) + '</b> &nbsp;·&nbsp; ' : ''}Period: <b>${esc(period || 'all dates')}</b> &nbsp;·&nbsp; Made ${esc(made)}</p>
    ${meta.final === false ? `<div class="part"><b>Part-way copy.</b> ${meta.done || 0} of ${meta.total || 0} items were done when this copy was made. The full report replaces it when it is finished.</div>` : ''}
    <div class="tot">${tiles(CT)}</div>
    <h3>WHAT IS IN THIS REPORT</h3>${items.length ? thead + items.slice(0, COVER_ROWS).map((it, i) => row(it, i)).join('') + '</table>' : '<p class="note">Nothing could be included yet.</p>'}
    ${items.length > COVER_ROWS ? '<p class="note">Continued on the next page.</p>' : ''}
    ${missing.length ? `<p class="note"><b>${pl(missing.length, 'item')} could not be included</b>: see the last page${missPages > 1 ? 's' : ''} for each one and the reason.</p>` : ''}
    <p class="note">Each live item has a screenshot taken as a logged-out visitor (or, when Reddit would not show the page, a typed-up copy from Reddit's data, marked as such). Deleted items are listed with their links. Your brand name is highlighted in yellow.</p></div>`);
  for (let p = 0; p < contentsPages; p++) { const a = COVER_ROWS + p * MORE_ROWS; html += page('<h3>WHAT IS IN THIS REPORT (CONTINUED)</h3>' + thead + items.slice(a, a + MORE_ROWS).map((it, k) => row(it, a + k)).join('') + '</table>'); }
  // one page per item
  items.forEach((it, i) => {
    const hd = HD[i], isPost = hd.kind === 'post';
    const pub = dayTxt(it.date) || (it.created ? fmtDate(it.created) : '');
    const where = it.hits ? (it.hits.post > 0 && it.hits.comment > 0 ? 'post &amp; comment' : it.hits.post > 0 ? 'post' : it.hits.comment > 0 ? 'comment' : '') : '';
    const pills = (it.gone ? '<span class="pill d">Deleted</span>' : '<span class="pill l">Live</span>' + (it.typed ? '<span class="pill t">Typed-up copy</span>' : '')) + (!it.gone && where && kws.length ? `<span class="pill m">Brand named in the ${where}</span>` : '');
    const meta1 = [it.sub ? 'r/' + esc(it.sub) : '', pub ? 'published ' + esc(pub) : '', it.score != null && it.score !== '' && !it.gone ? '▲ ' + esc(it.score) + ' upvote' + (+it.score === 1 ? '' : 's') : ''].filter(Boolean).join(' &middot; ');
    const goneTxt = it.what === 'post' ? (isPost ? 'THIS POST WAS DELETED' : 'THE POST THIS COMMENT WAS UNDER WAS DELETED') : it.what === 'both' ? 'THE POST AND THE COMMENT WERE DELETED' : isPost ? 'THIS POST WAS DELETED' : 'THIS COMMENT WAS DELETED';
    const goneWhy = (it.goneWhy ? esc(it.goneWhy) + '. ' : '') + 'It was published' + (pub ? ' on ' + esc(pub) : '') + ' and Reddit no longer shows it to visitors (deleted or removed), so there is no screenshot. The link' + (it.comment ? 's above show' : ' above shows') + ' where it was.';
    const links = `<div class="links"><div class="lb">POST LINK</div><a href="${esc(it.post)}">${esc(it.post)}</a>${it.comment ? `<div class="lb">COMMENT LINK</div><a href="${esc(it.comment)}">${esc(it.comment)}</a>` : ''}`
      + (hd.under ? `<div class="lb">WHERE</div><div class="why">Under the brand's own post: POST ${hd.under} (shown on its own page before this one).</div>` : hd.other && hd.of > 1 ? `<div class="lb">WHERE</div><div class="why">One of ${hd.of} comments on the same post.</div>` : '')
      + (isPost && hd.nComments ? `<div class="lb">COMMENTS UNDER IT</div><div class="why">${pl(hd.nComments, 'comment')} by the brand, on the next page${hd.nComments === 1 ? '' : 's'}.</div>` : '')
      + (!it.gone && it.typed ? `<div class="lb">NOTE</div><div class="why">Reddit would not show this page to our browser, so it is typed up from Reddit's own data (same words and upvotes), and marked as a typed-up copy.</div>` : '') + '</div>';
    const showPostImg = it.postImg && !hd.under; // a comment under our own post: the post has its own page
    const imgs = [showPostImg ? { cap: isPost ? 'THE POST' : 'THE POST IT IS UNDER', b: it.postImg } : null, it.comImg ? { cap: 'THE COMMENT', b: it.comImg } : null].filter(Boolean);
    const shots = imgs.length ? '<div class="shots">' + imgs.map((x) => { const s = imgSize(x.b); return `<div class="si" style="flex:${Math.max(0.15, s.h / s.w).toFixed(3)} 1 0"><div class="cap">${x.cap}</div><img src="data:${mimeOf(x.b)};base64,${x.b}"></div>`; }).join('') + '</div>' : '';
    html += page(`<div class="eh"><div class="num${it.gone ? ' ng' : ''}">${String(i + 1).padStart(2, '0')}</div><div class="et"><h2>${esc(hd.h)}</h2><div class="rs">${meta1}</div></div><div class="pills">${pills}</div></div>${links}`
      + (it.gone ? `<div class="gone"><div class="gx">&times;</div><div><div class="gt">${goneTxt}</div><div class="gw">${goneWhy}</div></div></div>` : shots));
  });
  // not included
  for (let p = 0; p < missPages; p++) {
    const part = missing.slice(p * MISS_ROWS, (p + 1) * MISS_ROWS);
    html += page(`<h3>NOT INCLUDED${missPages > 1 ? ' (' + (p + 1) + ' OF ' + missPages + ')' : ''}</h3><p class="note" style="margin:0 0 .1in">These were asked for but are not in this report. Nothing here was called deleted without proof.</p>
      <table><tr><th>#</th><th>LINK</th><th>WHY</th></tr>${part.map((m, k) => `<tr><td>${p * MISS_ROWS + k + 1}</td><td><a href="${esc(m.comment || m.post)}">${esc(m.comment || m.post)}</a>${m.date ? '<div class="note" style="margin:0">published ' + esc(dayTxt(m.date)) + '</div>' : ''}</td><td>${esc(m.reason || '')}</td></tr>`).join('')}</table>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(job.title)}</title><style>${REPORT_CSS}</style></head><body>${html}</body></html>`;
}
// Shrinks the pictures inside the page before printing (max width, JPEG), so the PDF stays small enough to email.
export async function shrinkImages(pg, maxW, q) {
  await pg.evaluate(async ([maxW, q]) => {
    for (const img of [...document.images]) {
      try {
        if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
        const w = img.naturalWidth, h = img.naturalHeight; if (!w || !h) continue;
        const k = Math.min(1, maxW / w), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        img.src = c.toDataURL('image/jpeg', q);
        await new Promise((r) => { if (img.complete) r(); else { img.onload = r; img.onerror = r; } });
      } catch {}
    }
  }, [maxW, q]);
}

