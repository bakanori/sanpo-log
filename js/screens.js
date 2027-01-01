/* SANPO LOG — js/screens.js
   画面 — where am I (GPS), ノート (list · walks · tags · group), the day page, 道のり (GPX and recording),
   バックアップ and 設定.
   The files load in this order (see index.html): base → parts → records → sync → map → memo → screens → start.
   They share one scope: a name made in an earlier file can be used in any later one, but code that runs
   while the page loads may only use names from its own file and the earlier ones. */
'use strict';

/* ---------- GPS: where am I? ---------- */
let me = null;
function getPos() {
  return new Promise((res, rej) => {
    if (!window.isSecureContext) return rej(new Error('insecure'));
    if (!('geolocation' in navigator)) return rej(new Error('nogeo'));
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy || 0 }),
      e => rej(e), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
let geoRetry = null;
function geoHelp() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const inApp = /Instagram|FBAN|FBAV|Line\/|Twitter|MicroMessenger/.test(ua);
  const app = /CriOS/.test(ua) ? 'Chrome' : /EdgiOS/.test(ua) ? 'Edge' : /FxiOS/.test(ua) ? 'Firefox' : null;
  let why = 'このブラウザで位置情報が「許可しない」になっています。', steps;
  if (inApp) {
    why = 'アプリの中のブラウザでは、現在地が使えないことがあります。';
    steps = ['右上（または右下）の <b>…</b> から <b>「ブラウザで開く」</b> を選ぶ', '開いたブラウザで、もう一度 <b>◎ HERE</b> か <b>＋</b> を押して <b>「許可」</b>'];
  } else if (ios && app) {
    steps = [`iPhoneの <b>「設定」</b> を開き、<b>「アプリ」→「${app}」→「位置情報」</b>`,
      '<b>「このAppの使用中」</b> を選ぶ（<b>「正確な位置情報」</b> もオン）',
      `${app}に戻ってこのページを再読み込みし、<b>「もう一度ためす」</b> → <b>「許可」</b>`,
      '<li class="note">設定の一覧に「アプリ」がない場合は、そのまま「' + app + '」を探してください。</li>'];
  } else if (ios) {
    steps = ['iPhoneの <b>「設定」</b> を開き、<b>「アプリ」→「Safari」→「位置情報」</b> を <b>「確認」</b> か <b>「許可」</b> にする',
      '<b>「設定」→「プライバシーとセキュリティ」→「位置情報サービス」→「Safari Webサイト」</b> を <b>「このAppの使用中」</b> にする',
      'Safariに戻ってこのページを再読み込みし、<b>「もう一度ためす」</b> → <b>「許可」</b>',
      '<li class="note">アドレスバーの <b>ぁあ</b> →「Webサイトの設定」→「位置情報」でも変えられます。</li>'];
  } else if (/Android/.test(ua)) {
    steps = ['アドレスバー左のアイコン → <b>「権限」</b>（または「サイトの設定」）→ <b>「位置情報」</b> を許可',
      'スマホ本体の <b>位置情報</b>（画面上から下に引いて出るクイック設定）がオンか確認',
      'このページを再読み込みして <b>「もう一度ためす」</b>'];
  } else {
    steps = ['アドレスバー左のアイコン（鍵や設定のマーク）→ <b>「位置情報」</b> を <b>「許可」</b>', 'このページを再読み込みして <b>「もう一度ためす」</b>'];
  }
  $('#geoWhy').textContent = why;
  $('#geoSteps').innerHTML = steps.map(x => x.startsWith('<li') ? x : `<li>${x}</li>`).join('');
  $('#geo').classList.add('open');
}
$('#geoRetry').onclick = () => { closePanel('geo'); const f = geoRetry; if (f) f(); };
$('#geoMap').onclick = () => { closePanel('geo'); toast(S.level === 'muni' ? '地図で町を押すと、その町にメモできます' : '地図を押して、歩いた町まで進んでください', 3200); };
$('#geo').addEventListener('click', e => { if (e.target.id === 'geo') closePanel('geo'); });
function geoErr(e, retry) {
  if (e && e.code === 1) { geoRetry = retry || null; return geoHelp(); }
  toast(e && e.code === 3 ? '現在地の取得に時間がかかっています。空の見える場所で、もう一度試してください'
    : e && e.code === 2 ? '現在地を特定できませんでした（屋内では時間がかかることがあります）'
    : e && e.message === 'insecure' ? '現在地は https のページでだけ使えます（GitHub Pagesで開いてください）'
    : e && e.message === 'outside' ? '日本の外にいるようです'
    : '現在地を取得できませんでした');
}
function exactHits(feats, lng, lat, oki) {
  const hits = [];
  for (const f of feats) {
    const p = proj(lng, lat, oki(f));
    for (const part of f.parts || []) {
      const b = part.bb;
      if (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && inside(p, part.ring)) hits.push({ f, a: part.area });
    }
  }
  return hits.sort((a, b) => a.a - b.a).map(h => h.f);   // smallest first (enclaves win)
}
function nearest(feats, lng, lat, oki) {
  let best = null;
  for (const f of feats) {
    const p = proj(lng, lat, oki(f));
    for (const part of f.parts || []) for (const q of part.ring) {
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (!best || d < best.d) best = { f, d };
    }
  }
  return best && { f: best.f, d: Math.sqrt(best.d) };
}
async function locate() {
  const pos = await getPos();
  const r = await whereIs(pos.lng, pos.lat);
  me = { ...pos, x: r.p[0], y: r.p[1], t: Date.now(), nm: r.name };
  drawMe();
  return { pc: r.pc, mc: r.mc, key: r.key, name: r.name, loc: [+pos.lat.toFixed(5), +pos.lng.toFixed(5), Math.round(pos.acc)] };
}
async function whereIs(lng, lat) {
  const pos = { lng, lat };
  const isOki = f => f.c === '47';
  // coarse prefecture outlines first, then confirm with detailed city outlines (handles borders & coasts)
  const exact = exactHits(D.japanFeats, pos.lng, pos.lat, isOki).map(f => f.c);
  const near = D.japanFeats.map(f => ({ c: f.c, d: (nearest([f], pos.lng, pos.lat, isOki) || { d: 1e9 }).d }))
    .filter(x => x.d < 40 && !exact.includes(x.c)).sort((a, b) => a.d - b.d).map(x => x.c);
  const cands = [...exact, ...near].slice(0, 4);
  if (!cands.length) throw new Error('outside');
  let mc = null, pc = null, fallback = null;
  for (const c of cands) {
    const P = await ensurePref(c);
    const o = () => c === '47';
    const hit = exactHits(P.feats, pos.lng, pos.lat, o)[0];
    if (hit) { mc = hit.c; pc = c; break; }
    const n = nearest(P.feats, pos.lng, pos.lat, o);
    if (n && (!fallback || n.d < fallback.d)) fallback = { c, mc: n.f.c, d: n.d };
  }
  if (!mc) { if (!fallback || fallback.d > 20) throw new Error('outside'); pc = fallback.c; mc = fallback.mc; }
  const towns = await ensureTowns(mc);
  const p = proj(pos.lng, pos.lat, pc === '47');
  let ti = -1, bd = Infinity;
  towns.forEach((t, i) => t.pts.forEach(q => { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; ti = i; } }));
  return { pc, mc, p, key: ti >= 0 ? towns[ti].k : 'm' + mc, name: ti >= 0 ? towns[ti].n : D.muni[mc].n };
}
const metersToUnits = (m, lat) => m / (1113.2 * Math.cos(lat * Math.PI / 180));
/* いま ここ (v2.30.0): a small black bubble over where you are, so the dot reads at a glance. Ten minutes after the
   place was last found it says さっき ここ (white): not 「いま」 for a place you may have left. ◎, or the next fix on a
   walk, makes it いま again. It can't be pressed, and the names on the map keep clear of it (drawLabels). */
const HERE_OLD = 10 * 6e4;
let hereAt = '', hereNm = '';
function hereName() {   // v2.31.0: the town you are in (when its city is open on the map), else the name ◎ found
  const at = `${me.x},${me.y},${townData ? townData.mc : ''}`;
  if (at === hereAt) return hereNm;
  hereAt = at; hereNm = me.nm || '';
  const F = townData && D.muni[townData.mc];
  if (F && (F.parts || []).some(q => me.x >= q.bb[0] && me.x <= q.bb[2] && me.y >= q.bb[1] && me.y <= q.bb[3] && inside([me.x, me.y], q.ring))) {
    let bd = Infinity;
    for (const t of townData.towns) for (const p of t.pts) { const d = (p[0] - me.x) ** 2 + (p[1] - me.y) ** 2; if (d < bd) { bd = d; hereNm = t.n; } }
  }
  return hereNm;
}
function placeHere() {
  const e = $('#here'); if (!e) return;
  if (!me) { e.hidden = true; return; }
  const [sx, sy] = toScreen(me.x, me.y), old = Date.now() - (me.t || 0) > HERE_OLD, nm = hereName();
  e.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
  const b = e.querySelector('b'), m = e.querySelector('em');
  if (e.hidden || e.classList.contains('old') !== old) { e.classList.toggle('old', old); b.textContent = old ? 'さっき ここ' : 'いま ここ'; }
  if (m.textContent !== nm) m.textContent = nm;   // いま ここ　横網一丁目: the name the dot would have had
  e.hidden = false;
}
setInterval(placeHere, 30000);   // いま → さっき, even when nothing moves
function drawMe() {
  const g = $('#gMe'); placeHere();
  if (!me) { g.style.display = 'none'; return; }
  g.style.display = '';
  const a = $('#meAcc');
  a.setAttribute('cx', me.x); a.setAttribute('cy', me.y); a.setAttribute('r', metersToUnits(Math.max(me.acc, 5), me.lat));
  const d = `M${me.x} ${me.y}h0`;
  $('#meRing').setAttribute('d', d); $('#meCore').setAttribute('d', d);
}
function showPin(loc, key) {
  const pc = key.slice(1, 3);
  const [x, y] = proj(loc[1], loc[0], pc === '47');
  const d = `M${x} ${y}h0`;
  $('#pin').setAttribute('d', d); $('#pinRing').setAttribute('d', d);
  const s = Math.min(V.s, .012);
  flyTo({ cx: x + (W >= 720 ? 230 * s : 0), cy: y + (W < 720 ? liftPx() * s : 0), s }, 700);
}
let locBusy = false;
async function goHere(withMemo) {
  if (locBusy) return;
  locBusy = true;
  $('#fab').style.opacity = .5;
  toast('現在地を確認しています…');
  try {
    const r = await locate();
    started();
    if (!withMemo) toast('いまの場所：' + D.muni[r.mc].n + ' ' + (r.key[0] === 't' ? r.name : ''));
    else if ($('#toast').textContent.startsWith('現在地を確認')) $('#toast').classList.remove('show');   // v2.34.0: ＋ — どこ on the page says it
    if (withMemo) { quickNext = r.loc; jumpTo(r.key); }
    else {
      origin = null;
      const T = { cx: me.x, cy: me.y + (W < 720 ? 0 : 0), s: Math.min(V.s, .01) };
      if (location.hash.slice(1) === r.mc) flyTo(T, 800);
      else { pendingFly = T; go(r.mc); }
    }
  } catch (e) { composeNext = null; geoErr(e, () => { if (withMemo) composeNext = { from: 'map', t: Date.now() }; goHere(withMemo); }); }
  finally { locBusy = false; $('#fab').style.opacity = ''; }
}
let pendingFly = null;
/* ＋ (v2.18.0): the one way to add. What it adds to comes from where you are:
   a day's page → that day; a place's page → there; the map or ノート → today, where you are (a computer: the area on the map) */
function plus() {
  if (document.body.classList.contains('composing')) { $('#fText').focus(); return; }
  if ($('#wsheet').classList.contains('open') && curWalk) return composeForDay(curWalk);
  if ($('#sheet').classList.contains('open') && S.sel) return composeOn('place', null, true);
  if ($('#drawer').classList.contains('open')) Pane.leave();   // ノート steps aside; ‹ brings it back
  composeNext = { from: 'map', t: Date.now() };
  if (W < 720 || S.level === 'japan') return goHere(true);
  currentAreaSel();
}
function composeForDay(d) {   // the day's last town (or the last one its route passed)
  const ns = (IX.byDate.get(d) || []).slice().sort(byTime), w = Store.walks.get(d) || {};
  const k = (ns.length && ns[ns.length - 1].k) || (w.tw && w.tw[w.tw.length - 1]) || (S.level === 'pref' ? 'p' + S.pc : S.level === 'muni' ? 'm' + S.mc : null);
  if (!k) { toast('地図で町をえらんでから、＋ を押してください'); return; }
  composeNext = { from: 'day', d, t: Date.now() };
  jumpTo(k);
}
$('#fab').onclick = plus;
$('#bLoc').onclick = () => goHere(false);

/* ---------- drawer: LIST · WALKS · TAGS ---------- */
let dTab = 'walks', dRaw = false, dTag = null, dMore = false;
function walkDays() {
  const s = new Set([...IX.byDate.keys(), ...Store.walks.keys()]);
  return [...s].sort().reverse();
}
function autoTitle(d) {
  const ns = IX.byDate.get(d) || [];
  const short = x => x && x.replace(/^(.+)市$/, '$1').replace(/^(.{2,})区$/, '$1').replace(/^(.{2,3})県$/, '$1');   // 柏市→柏, 千代田区→千代田, 千葉県→千葉
  const names = uniq(ns.map(n => short(n.k[0] === 'p' ? placeName(n.k) : placeName('m' + n.k.slice(1, 6)) || placeLabel(n.k).split(' ')[1])).filter(Boolean));
  const wd = '日月火水木金土'[new Date(d + 'T12:00:00').getDay()] + '曜の';
  if (!names.length) return wd + '散歩';
  return wd + names.slice(0, 2).join('・') + (names.length > 2 ? ' ほか' : '');
}
/* one year at a glance: a dot per day, orange where you walked; tap to open that day */
function yearCal(days) {
  const has = new Map(days.map(d => [d, (IX.byDate.get(d) || []).length]));
  const ymd = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const now = new Date(today() + 'T12:00:00'), WK = 53, C = 6.4, R = C / 2, top = 13;
  const start = new Date(now); start.setDate(now.getDate() - now.getDay() - (WK - 1) * 7);
  let dots = '', hits = '', labels = '', n = 0, lastM = -1;
  for (let i = 0; i < WK * 7; i++) {
    const x = new Date(start); x.setDate(start.getDate() + i);
    if (x > now) break;
    const w = Math.floor(i / 7), r = i % 7, key = ymd(x), cx = (w * C + R).toFixed(1), cy = (top + r * C + R).toFixed(1);
    if (x.getMonth() !== lastM && (x.getDate() <= 7) && r === 0 && w < WK - 2) { labels += `<text x="${(w * C + .5).toFixed(1)}" y="8">${x.getMonth() + 1}</text>`; lastM = x.getMonth(); }
    if (has.has(key)) {
      n++; const c = has.get(key);
      dots += `<circle class="on" cx="${cx}" cy="${cy}" r="${Math.min(R - .25, 1.7 + c * .4).toFixed(2)}"/>`;
      hits += `<rect x="${(w * C).toFixed(1)}" y="${(top + r * C).toFixed(1)}" width="${C}" height="${C}" data-d="${key}"><title>${key.replace(/-/g, '.')}${c ? ' · メモ ' + c : ''}</title></rect>`;
    } else dots += `<circle cx="${cx}" cy="${cy}" r=".75"/>`;
    if (key === today()) dots += `<circle class="today" cx="${cx}" cy="${cy}" r="${(R - .2).toFixed(2)}"/>`;
  }
  const box = document.createElement('div'); box.className = 'ycal';
  box.innerHTML = `<div class="ycl"><span>この1年で</span><b>${n}</b><span>日 歩きました</span></div><svg viewBox="0 0 ${WK * C} ${top + 7 * C}" role="img" aria-label="この1年の散歩カレンダー">${labels}${dots}${hits}</svg>`;
  box.querySelector('svg').addEventListener('click', e => { const r = e.target.closest('rect[data-d]'); if (r) openWalk(r.dataset.d); });
  return box;
}
function walkStat(d) {
  const ns = IX.byDate.get(d) || [];
  const towns = uniq(ns.filter(n => n.k[0] === 't').map(n => n.k)).length;
  const raw = (Store.walks.get(d) || {}).sum ? 0 : 1;   // この日のことが、まだ (v2.23.1; was まだ書いていない日, which read wrong right after writing a memo)
  return { ns, towns, raw };
}
function renderDrawer() {
  const body = $('#dBody'), q = $('#dFilter').value.trim();
  ['list', 'walks', 'tags', 'group', 'photo'].forEach(t => { const b = $('#t_' + t); b.classList.toggle('on', dTab === t); b.setAttribute('aria-selected', dTab === t ? 'true' : 'false'); });
  tabBar();
  $('#dFilter').placeholder = dTab === 'list' ? '名前で絞り込み' : dTab === 'walks' || dTab === 'group' ? '散歩・メモを検索' : dTab === 'photo' ? '場所・メモを検索' : 'タグを検索';
  $('#dFilter').style.display = dTab === 'tags' && dTag ? 'none' : '';
  body.innerHTML = '';
  const frag = document.createDocumentFragment();
  const empty = s => { const d = document.createElement('div'); d.className = 'empty'; d.textContent = s; frag.appendChild(d); };
  if (dTab === 'list') {
    let rows = [];
    if (S.level === 'japan') rows = D.P.map(([pc, n, m]) => { const a = AG.pref.get(pc); return { n, c: a ? `${a.munis.size}/${m}` : `0/${m}`, f: a ? a.munis.size / m : 0, v: !!a, memo: IX.byPlace.has('p' + pc), go: () => { origin = null; go(pc); } }; });
    else if (S.level === 'pref') rows = D.pref[S.pc].feats.slice().sort((a, b) => a.c < b.c ? -1 : 1).map(f => { const a = AG.muni.get(f.c), T = D.pref[S.pc].T[f.c] || 0; return { n: f.n, c: `${a ? a.towns : 0}/${T}`, f: T && a ? a.towns / T : (a ? 1 : 0), v: !!a, memo: IX.byPlace.has('m' + f.c), go: () => { origin = null; go(f.c); } }; });
    else if (townData) rows = townData.towns.map((t, i) => ({ n: t.n, c: (IX.byPlace.get(t.k) || []).length || '', v: visK(t.k), go: () => selectTown(i, true) }));
    const unit = S.level === 'japan' ? '都道府県' : S.level === 'pref' ? '市区町村' : '町';
    let shown = rows.filter(r => !q || r.n.includes(q));
    if (!q && shown.some(r => r.v) && shown.some(r => !r.v)) {   // walked first; the others behind one line
      const rest = shown.filter(r => !r.v);
      shown = shown.filter(r => r.v);
      if (dMore) shown = shown.concat(rest);
      setTimeout(() => {
        const t = mkBtn(dMore ? `まだ歩いていない${unit}を、たたむ` : `まだ歩いていない${unit} ${rest.length} ▾`, 'more', () => { dMore = !dMore; renderDrawer(); });
        const vs = body.querySelectorAll('.li.v'); const last = vs[vs.length - 1];
        last ? last.after(t) : body.prepend(t);
      });
    }
    shown.slice(0, 3000).forEach(r => {
      const b = document.createElement('button'); b.className = 'li' + (r.v ? ' v' : '');
      b.innerHTML = `<span class="n"><i></i><span></span>${r.memo ? '<em>メモ</em>' : ''}</span><span class="c"></span>` + (r.f !== undefined ? `<span class="b"><i style="width:${Math.round(r.f * 100)}%"></i></span>` : '');
      b.querySelector('.n span').textContent = r.n; b.querySelector('.c').textContent = r.c;
      b.onclick = () => { Pane.leave(); r.go(); };
      frag.appendChild(b);
    });
  } else if (dTab === 'walks') {
    const days = walkDays();
    if (!q) {
      frag.appendChild(yearCal(days));
      const mh = Miles.hist(); if (mh) frag.appendChild(mh);   // v2.36.0 これまでの節目
    }
    const nraw = days.filter(d => walkStat(d).raw).length;
    const seg = document.createElement('div'); seg.className = 'seg';
    seg.innerHTML = `<button data-r="0">すべて ${days.length}</button><button data-r="1">この日のことが、まだ ${nraw}</button>`;
    seg.querySelectorAll('button').forEach(b => { b.classList.toggle('on', +b.dataset.r === +dRaw); b.onclick = () => { dRaw = !!+b.dataset.r; renderDrawer(); }; });
    frag.appendChild(seg);
    let month = '';
    const hit = d => {
      if (!q) return true;
      const w = Store.walks.get(d) || {};
      return (w.title || '').includes(q) || (w.sum || '').includes(q) || (w.tags || []).some(t => t.includes(q)) ||
        (IX.byDate.get(d) || []).some(n => (n.t || '').includes(q) || (n.x || '').includes(q) || (n.s && ((n.s.n || '') + (n.s.a || '')).includes(q)) || placeLabel(n.k).includes(q) || (n.tags || []).some(t => t.includes(q)));
    };
    const list = days.filter(d => (!dRaw || walkStat(d).raw) && hit(d));
    if (!list.length) empty(q ? '見つかりませんでした' : dRaw ? '「この日のこと」が、まだの日はありません。ぜんぶ書けています' : 'まだ散歩の記録はありません');
    list.forEach(d => {
      if (d.slice(0, 7) !== month) { month = d.slice(0, 7); const r = document.createElement('div'); r.className = 'rule'; r.textContent = month.replace('-', '.'); frag.appendChild(r); }
      const w = Store.walks.get(d) || {}, st = walkStat(d);
      const b = document.createElement('button'); b.className = 'walk' + (curWalk === d ? ' cur' : '');
      b.innerHTML = '<div class="d"><span></span><b></b></div><div class="ti"></div><div class="tags"></div>';
      b.querySelector('.d span').textContent = fmtDay(d);
      b.querySelector('.d b').textContent = (w.km ? fmtKm(w.km) + ' · ' : '') + `メモ ${st.ns.length}` + (st.towns ? ` · 町 ${st.towns}` : '');
      const ti = b.querySelector('.ti'); ti.textContent = w.title || autoTitle(d); ti.classList.toggle('auto', !w.title);
      const tg = b.querySelector('.tags');
      if (w.sum) { const s = el2('div', 'sm', w.sum.replace(/\s+/g, ' ').slice(0, 60)); b.insertBefore(s, tg); }
      (w.tags || []).forEach(t => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = '#' + t; tg.appendChild(s); });
      b.onclick = () => openWalk(d);
      frag.appendChild(b);
    });
  } else if (dTab === 'photo') {
    albumInto(frag, q);
  } else if (dTab === 'group') {
    if (!GR.on() || !GX) empty('グループに入っていません。設定からグループを作るか、招待リンクを開いてください。');
    else {
      if (GR.live().length > 1) {   // several groups: choose whose notes (the map follows)
        const pk = el2('div', 'pick gpick');
        GR.live().forEach(G => pk.appendChild(mkBtn(G.g.name, 'sc' + (GR.cur() === G ? ' on' : ''), () => { GR.view = G.gid; GR.saveView(); groupIndex(); paintGroup(); changed(); renderDrawer(); })));
        frag.appendChild(pk);
      }
      const me = GR.me(), key = n => n.by + '_' + n.id;
      const dayRows = GX.days.filter(w => !q || w.title.includes(q) || w.sum.includes(q) || GR.name(w.by).includes(q));
      const all = [...[...Store.notes.values()].filter(n => GR.isShared(n)).map(n => ({ ...n, by: me })), ...GX.feed]
        .filter(n => !q || (n.t || '').includes(q) || (n.x || '').includes(q) || placeLabel(n.k).includes(q) || GR.name(n.by).includes(q)).sort(newestFirst).slice(0, 200);
      // 「いっしょに行った」 with nothing of its own is an answer to a memo, not a memo: it shows as a dot on that memo's town
      const inList = new Set(all.map(key));
      const bare = n => n.w && n.w.y && !(n.t || n.x || shotCount(n) || noteLinks(n).length || n.s) && inList.has(n.w.u + '_' + n.w.i);
      const shown = all.filter(n => !bare(n));
      if (!shown.length && !dayRows.length) empty(q ? '見つかりませんでした' : `まだ「${GR.g.name}」に共有されたメモはありません。書くときの「共有」で「${GR.g.name}」を選ぶと、ここに出ます。`);
      const jn = u => ((GR.g.members || {})[u] || {}).joined || 0;   // the dots always in one order: who joined first
      const dots = uids => { const s = el2('span', 'gdots'); [...uids].sort((a, b) => jn(a) - jn(b)).forEach(u => { const i = document.createElement('i'); i.style.background = GR.color(u); i.title = GR.name(u); s.appendChild(i); }); return s; };
      const along = n => [n.by, ...(GX.together.get(key(n)) || [])];
      const days = [...new Set([...shown.map(n => n.d), ...dayRows.map(w => w.d)])].sort().reverse();
      for (const d of days) {
        const ns = shown.filter(n => n.d === d).sort(byTime), ws = dayRows.filter(w => w.d === d);   // a day reads from the morning
        const who = [...new Set([...ns.flatMap(along), ...ws.map(w => w.by)])];
        const h = el2('div', 'gday'); h.dataset.d = d; h.append(el2('span', '', fmtDay(d)), dots(who)); frag.appendChild(h);
        ws.forEach(w => {   // a shared day: its name, and how many towns it passed
          const b = mkBtn('', 'gwalk', () => openTheirDay(w.by, w.d));
          b.append(dots([w.by]), el2('span', 'gt', (w.title || '名前のない散歩') + (w.tw.length ? `（通った町 ${w.tw.length}）` : '') + ' ›'));
          frag.appendChild(b);
        });
        const blocks = [];
        ns.forEach(n => { const l = blocks[blocks.length - 1]; if (l && l.k === n.k) l.ns.push(n); else blocks.push({ k: n.k, ns: [n] }); });
        blocks.forEach(bl => {
          const box = el2('div', 'gblk'), ppl = [...new Set(bl.ns.flatMap(along))];
          const hd = mkBtn('', 'gpl', () => { Pane.leave(); jumpTo(bl.k); });
          hd.append(el2('span', 'tm', bl.ns[0].at || '--:--'), el2('span', 'pn', placeName(bl.k) || placeLabel(bl.k)));
          if (ppl.length > 1) { hd.append(dots(ppl), el2('span', 'gw', 'いっしょ')); }
          box.appendChild(hd);
          bl.ns.forEach(n => {
            const ln = mkBtn('', 'gln', () => { Pane.leave(); jumpTo(n.k, n.id, n.by); });
            const tx = el2('span', 'gt', n.t || n.x || withText(n) || (shotCount(n) ? '（写真だけ）' : bareNote(n) ? 'ここに来た' : '（メモなし）'));
            ln.append(dots([n.by]), tx); const mk = phMark(n); if (mk) ln.appendChild(mk);
            box.appendChild(ln);
          });
          frag.appendChild(box);
        });
      }
    }
  } else if (!dTag) {
    const tags = [...IX.tagN.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).filter(([t]) => !q || t.includes(normTag(q)));
    if (!tags.length) empty(q ? '見つかりませんでした' : 'まだタグはありません。メモに「#紅葉」のように書くか、PCのメモ編集でタグを付けられます。');
    const box = document.createElement('div'); box.className = 'tagcloud';
    tags.forEach(([t, c]) => { const b = mkBtn('', 'tagrow', () => openTag(t)); b.innerHTML = '<span></span><em></em>'; b.firstChild.textContent = '#' + t; b.lastChild.textContent = c; box.appendChild(b); });
    frag.appendChild(box);
  } else {
    const t = dTag;
    const head = document.createElement('div'); head.className = 'taghead';
    head.appendChild(mkBtn('← タグ', 'back', () => { dTag = null; if (HL && HL.kind === 'tag') setHighlight(null); renderDrawer(); }));
    const h = document.createElement('div'); h.className = 'big'; h.textContent = '#' + t; head.appendChild(h);
    const acts = document.createElement('div'); acts.className = 'acts';
    acts.appendChild(mkBtn('名前を変える', 'tag', () => {
      acts.innerHTML = '';
      const inp = document.createElement('input'); inp.className = 'tin'; inp.value = t;
      const ok = () => { const to = normTag(inp.value); if (!to || to === t) return renderDrawer(); const merge = IX.tagN.has(to); Store.renameTag(t, to); dTag = to; openTag(to); toast(merge ? `#${to} にまとめました` : `#${to} に変更しました`); };
      inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) ok(); if (e.key === 'Escape') renderDrawer(); };
      acts.appendChild(inp); acts.appendChild(mkBtn('OK', 'tag', ok)); inp.focus(); inp.select();
    }, '名前を変える（既にあるタグ名にするとまとめられます）'));
    const del = mkBtn('はずす', 'tag', () => {
      const ns = [...Store.notes.values()].filter(n => (n.tags || []).includes(t)).map(n => ({ ...n })), ws = [...Store.walks.values()].filter(w => (w.tags || []).includes(t)).map(w => ({ ...w }));
      Store.renameTag(t, ''); dTag = null; setHighlight(null); renderDrawer();
      toast(`#${t} を外しました`, 5200, ['もどす', () => {
        for (const n of ns) if (Store.notes.has(n.id)) Store.notes.set(n.id, cleanNote({ ...Store.notes.get(n.id), tags: n.tags, u: Date.now() }));
        for (const w of ws) if (Store.walks.has(w.d)) Store.walks.set(w.d, cleanWalk({ ...Store.walks.get(w.d), tags: w.tags, u: Date.now() }));
        Store.commit(); openTag(t); toast('もどしました');
      }]);
    }, 'このタグをすべてのメモから外す（メモは消えません）');
    acts.appendChild(del);
    head.appendChild(acts);
    frag.appendChild(head);
    const ws = [...Store.walks.values()].filter(w => (w.tags || []).includes(t)).sort((a, b) => a.d < b.d ? 1 : -1);
    const ns = [...Store.notes.values()].filter(n => (n.tags || []).includes(t)).sort(newestFirst);
    if (ws.length) {
      const r = document.createElement('div'); r.className = 'rule'; r.textContent = `散歩 ${ws.length}`; frag.appendChild(r);
      ws.forEach(w => { const b = document.createElement('button'); b.className = 'walk'; b.innerHTML = '<div class="d"><span></span></div><div class="ti"></div>'; b.querySelector('.d span').textContent = fmtDay(w.d); b.querySelector('.ti').textContent = w.title || autoTitle(w.d); b.onclick = () => openWalk(w.d); frag.appendChild(b); });
    }
    const r = document.createElement('div'); r.className = 'rule'; r.textContent = `メモ ${ns.length}`; frag.appendChild(r);
    ns.forEach(n => {
      const b = document.createElement('button'); b.className = 'mlog';
      b.innerHTML = '<span class="d"></span><span class="p"></span><span class="t"></span>';
      b.querySelector('.d').textContent = n.d.replace(/-/g, '.');
      b.querySelector('.p').textContent = placeLabel(n.k);
      b.querySelector('.t').textContent = n.t || n.x || '';
      const mk = phMark(n); if (mk) b.appendChild(mk);
      b.onclick = () => { Pane.leave(); jumpTo(n.k, n.id); };
      frag.appendChild(b);
    });
  }
  body.appendChild(frag);
}
/* ---------- 写真 (v2.21.0): every photo as an album, newest day first. Press → big (‹ › through them all) → 「このメモへ ›」 ---------- */
let albumHave = null, albumIO = null;   // the ids of photos kept on this device (others' group photos come from the cloud when seen)
function albumLoad(b) {
  const im = b.querySelector('img'), id = b.dataset.img; if (!im || !id) return;
  const now = Thumbs.memS.get(id); if (now) { im.src = now; im.className = 'on'; return; }   // already here: no fade again
  im.onload = () => im.classList.add('on');
  Thumbs.small(id).then(s => {
    if (s) { im.src = s; return; }
    im.remove(); b.classList.add('lk'); b.insertAdjacentHTML('afterbegin', PIC_MARK);   // a group photo that could not be read now: the photo mark, not a grey hole
  });
}
function albumInto(frag, q) {
  if (!albumHave) { Thumbs.keys().then(ks => { albumHave = new Set(ks); if (dTab === 'photo') renderDrawer(); }); return; }
  const me = GR.me(), theirs = GR.showing() && GX && GX.others ? [...GX.others.values()].flat() : [];
  const ns = [...Store.notes.values(), ...theirs].filter(n => n.d && (!q || capOf(n).includes(q))).sort(newestFirst);
  const days = new Map(); let away = 0;
  for (const n of ns) {
    const its = noteItems(n).filter(x => {   // a photo of mine that was put in on another device is not here: count it, don't show a hole
      if (!x.img || x.img.startsWith('g_') || albumHave.has(x.img) || Thumbs.mem.has(x.img)) return true;
      away++; return false;
    });
    if (!its.length) continue;
    if (!days.has(n.d)) days.set(n.d, []);
    days.get(n.d).push(...its);
  }
  const all = [...days.values()].flat();
  if (!all.length) frag.appendChild(el2('div', 'empty', q ? `「${q}」の写真はありません` : 'まだ写真がありません。メモに写真を入れると、ここに日ごとに並びます'));
  for (const [d, its] of days) {
    const towns = [...new Set(its.map(x => x.k))].map(placeName), h = el2('div', 'aday');
    h.append(el2('b', '', fmtDay(d)), el2('span', '', towns.slice(0, 2).join('・') + (towns.length > 2 ? ' ほか' : '')));
    const g = el2('div', 'agrid');
    for (const x of its) {
      const b = el2('button', 'at'); b.type = 'button'; b.setAttribute('aria-label', '写真 ' + x.cap);
      if (x.img) {
        const im = new Image(), now = Thumbs.memS.get(x.img); im.alt = ''; b.appendChild(im);
        if (now) { im.src = now; im.className = 'on'; } else b.dataset.img = x.img;   // drawn again after a sync: what is here shows at once
      }
      else {   // an Instagram / X post (its picture can't be shown here): the photo mark, and where it is — in words, not their logo (v2.24.1)
        const pp = photoPost(x.u), svc = pp && pp.svc === 'x' ? 'X' : 'Instagram';
        b.classList.add('lk'); b.innerHTML = PIC_MARK; b.appendChild(el2('span', 'svn', svc)); b.setAttribute('aria-label', `${svc} の写真 ${x.cap}`);
      }
      if (x.by && x.by !== me) { const i = document.createElement('i'); i.style.background = GR.color(x.by); b.appendChild(i); }
      b.onclick = () => IG.open(all, all.indexOf(x), true);
      g.appendChild(b);
    }
    frag.append(h, g);
  }
  if (away) frag.appendChild(el2('p', 'amiss', `ほか ${away} 枚は、べつの端末にあります（入れた端末で見られます）`));
  setTimeout(() => {   // load only what comes into view (the cloud is read only for photos you scroll to)
    const box = $('#dBody');
    if (!albumIO && 'IntersectionObserver' in window) albumIO = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { albumIO.unobserve(e.target); albumLoad(e.target); } }), { root: box, rootMargin: '400px 0px' });
    box.querySelectorAll('.at[data-img]').forEach(b => albumIO ? albumIO.observe(b) : albumLoad(b));
  });
}
function jumpTo(k, id, by) {   // id: the memo to show when the place opens (it is lit for a moment)
  pendingNote = id ? { id, by: by || null } : null;
  pendingSel = k;
  const h = k[0] === 'p' ? k.slice(1) : k.slice(1, 6);
  origin = null;
  if (location.hash.slice(1) === h) { pendingSel = null; selectByKey(k); } else go(h);
}
function openDrawer(tab) {
  if ($('#drawer').classList.contains('open') && dTab === tab) return closePanel('drawer');
  dTab = tab; $('#dFilter').value = ''; $('#dBody').classList.remove('swap');   // opening: the panel's own entrance, not the tab's
  renderDrawer();
  showDrawer();
}
function showDrawer() {
  if ($('#drawer').classList.contains('open')) return syncTools();
  Pane.before('drawer');
  $('#drawer').classList.add('open'); document.body.classList.add('drawer-open');
  syncTools(); Pane.after('drawer');
}

['list', 'walks', 'tags', 'group', 'photo'].forEach(t => $('#t_' + t).onclick = () => {
  const moved = dTab !== t;
  if (t === 'photo') albumHave = null;   // look again at which photos are on this device
  dTab = t; if (t !== 'tags') dTag = null; $('#dFilter').value = ''; renderDrawer(); syncTools();
  if (moved) { const b = $('#dBody'); b.classList.remove('swap'); void b.offsetWidth; b.classList.add('swap'); }   // the new list arrives softly
});
// the underline: as wide as the word, under the tab you are on
function tabBar() {
  const box = document.querySelector('#drawer .tabs'), bar = box && box.querySelector('.bar'), on = box && box.querySelector('button.on');
  if (!bar || !on) return;
  const bb = box.getBoundingClientRect(); if (!bb.width) return;
  const r = document.createRange(); r.selectNodeContents(on); const tr = r.getBoundingClientRect();
  const first = !bar.style.width;
  if (first) bar.style.transition = 'none';
  bar.style.width = Math.round(tr.width) + 'px';
  bar.style.transform = `translateX(${Math.round(tr.left - bb.left)}px)`;
  if (first) { void bar.offsetWidth; bar.style.transition = ''; }
}
addEventListener('resize', () => { const b = document.querySelector('#drawer .tabs .bar'); if (b) { b.style.width = ''; tabBar(); } });
$('#dFilter').oninput = () => renderDrawer();
$('#bList').onclick = () => openDrawer('list');
$('#bLog').onclick = () => { if ($('#drawer').classList.contains('open')) { Pane.clear(); closePanel('drawer'); } else openDrawer(dTab || 'walks'); };
$('#bUp').onclick = up;
const recCnt = () => `メモ ${Store.notes.size} 件・散歩 ${walkDays().length} 日`;
function whereText() {
  const cnt = recCnt(), m = $('#mSafe'), warn = !m.hidden && m.classList.contains('warn');   // v2.35.0: "in this browser" once — at the top, with the counts
  $('#mWhere').textContent = FB.user ? `記録はこの端末と、Googleアカウントのクラウドに保存されています（${cnt}）。スマホとPCで自動で同じになります。元の写真は、クラウドに送らず、この端末の中に置いています。`
    : FB.enabled() ? (warn ? '' : `記録は今、このブラウザの中だけに保存されています（${cnt}）。`) + '「Googleでログイン」をすると、クラウドにも保存されて、スマホとPCで同じになります（元の写真は、ログインしてもこの端末の中です）。'
    : warn ? 'スマホから PC へ移すときは、バックアップ →「バックアップから戻す」で。'
    : `記録はこのブラウザの中にあります（${cnt}）。ブラウザのデータを消すと消えるので、ときどき「バックアップする」を。スマホから PC へ移すときも、バックアップ →「バックアップから戻す」で。`;
}
/* v2.25.0 記録を守る. Safari on an iPhone deletes a site's records after 7 days without a visit; an app put on the
   home screen keeps its own (and is not deleted). So: ask the phone to keep the records (persist — no dialog in Safari
   or Chrome), say first in 設定 whether they are kept, and suggest the home screen once (twice at most) after the first town. */
function env() {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return { ua, ios, phone: ios || /Android/.test(ua), standalone: matchMedia('(display-mode: standalone)').matches || !!navigator.standalone, ff: /Firefox|FxiOS/.test(ua) };
}
const KEEP = 'sanpo-keep';   // {n: times the card was shown, at: which opening}
let launches = 1; try { launches = (+localStorage.getItem('sanpo-launch') || 0) + 1; localStorage.setItem('sanpo-launch', String(launches)); } catch (e) {}
let kept = false;
async function keepAsk() {
  const e = env(), st = navigator.storage;
  if (!st || !st.persist || !st.persisted) return kept = false;
  try { kept = await st.persisted(); if (!kept && (e.standalone || !e.ff)) kept = await st.persist(); } catch (x) { kept = false; }   // Firefox would ask with a dialog: not there
  return kept;
}
const keepSafe = () => env().standalone || kept;
function keepRead() { let s = { n: 0, at: 0 }; try { s = Object.assign(s, JSON.parse(localStorage.getItem(KEEP) || '{}')); } catch (e) {} return s; }
let keepN = 0;
function keepPill() {   // returns true when it came out (Notice: one card an opening)
  const p = $('#keepPill'); if (!p || !p.hidden) return false;
  const e = env(); if (!e.phone || keepSafe()) return false;
  if (!Store.notes.size && !Store.places.size) return false;   // nothing to keep yet
  const s = keepRead();
  if (s.n >= 2 || (s.n === 1 && launches - s.at < 3)) return false;   // the second (last) time: three openings later
  if (Notice.busy() || Notice.out()) return false;   // busy, or another card is out: Notice asks again (v2.31.0)
  const t = $('#keepTxt'); t.textContent = '';
  t.appendChild(el2('b', '', 'ホーム画面に、置きましょう')); t.appendChild(document.createElement('br'));
  t.appendChild(document.createTextNode(e.ios ? 'Safari のままだと、7日開かない間に記録が消えることがあります（iPhone のきまり）。ホーム画面から開けば、消えません。'
    : 'ホーム画面に置くと、記録が消えにくくなり、アプリのように開けます。'));
  keepN = s.n + 1;
  try { localStorage.setItem(KEEP, JSON.stringify({ n: keepN, at: launches })); } catch (x) {}
  p.hidden = false; return true;
}
$('#keepGo').onclick = () => {
  $('#keepPill').hidden = true; $('#bData').onclick();
  setTimeout(() => toA2hs(), 300);
};
$('#keepLater').onclick = () => { $('#keepPill').hidden = true; toast(keepN < 2 ? 'また今度、もう一度だけお知らせします' : '設定の「記録のありか」から、いつでも見られます', 3200); };
$('#firstKeep').onclick = () => { $('#bData').onclick(); setTimeout(() => $('#fbBox').scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); };
function keepFirst() {   // the app just put on the home screen opens empty (its records are kept apart from the browser's): show how to bring them
  const e = env(); $('#firstKeep').hidden = !(e.ios && e.standalone && FB.enabled() && !FB.user);
}
function safeText() { safeBox(); whereText(); }
function safeBox() {
  const e = env(), m = $('#mSafe'); m.textContent = ''; m.classList.remove('warn');
  if (keepSafe()) { m.hidden = false; m.appendChild(el2('b', '', '✓ この端末の記録は、守られています')); if (e.standalone) m.appendChild(document.createTextNode('（ホーム画面から開いています）')); return; }
  if (!e.phone) { m.hidden = true; return; }
  m.hidden = false; m.classList.add('warn');   // v2.34.0: the way first — why, small, under it
  m.appendChild(el2('b', '', e.ios ? 'ホーム画面に置くと、記録が消えなくなります。' : 'ホーム画面に置くと、記録が消えにくくなります。'));
  m.appendChild(document.createElement('br'));
  const go = el2('button', 'go', ''); go.type = 'button'; go.id = 'a2hsGo'; go.setAttribute('aria-controls', 'a2hsBox'); a2hsOpen(!$('#a2hsBox').classList.contains('shut'), go);   // v2.37.0: the steps open in place
  go.onclick = () => { const a = $('#a2hsBox'), on = a.classList.contains('shut'); a2hsOpen(on); if (on) growFrom(a, 0); };
  m.appendChild(go);
  m.appendChild(el2('span', 'sm', `いまはブラウザの中にあります（${recCnt()}）。` + (e.ios ? 'ブラウザのままだと、7日開かない間に消えることがあります（iPhone のきまり）。' : 'ブラウザのデータを消すと、記録も消えます。')));
}
function a2hsOpen(on, go) {   // v2.37.0: 記録のありか is short — the three steps open from 「置きかた ⌄」
  const a = $('#a2hsBox'); a.classList.toggle('shut', !on); go = go || $('#a2hsGo');
  if (go) { go.textContent = on ? '置きかた ⌃' : '置きかた ⌄'; go.setAttribute('aria-expanded', on ? 'true' : 'false'); }
}
function toA2hs() { a2hsOpen(true); const a = $('#a2hsBox'); a.scrollIntoView({ block: 'start', behavior: 'smooth' }); a.classList.remove('flash'); void a.offsetWidth; a.classList.add('flash'); }
function a2hsText() {
  const e = env();
  $('#a2hsBox').hidden = e.standalone || !e.phone; $('#a2hsBox').classList.add('shut');
  $('#mRest').open = !!e.standalone && !Store.places.size;   // the home-screen app, still empty: the way back is open
  safeText();
  if (e.standalone || !e.phone) return;
  const add = e.ios && /CriOS/.test(e.ua) ? 'アドレスバー右の共有ボタン（□に↑）→「ホーム画面に追加」→「追加」'
    : e.ios ? '共有ボタン（□に↑。見当たらなければ「…」の中）→「ホーム画面に追加」→「追加」'
    : '右上の︙ →「ホーム画面に追加」（または「アプリをインストール」）';
  $('#a2hs').textContent = ''; $('#a2hs').hidden = true;   // v2.34.0: said once, at the top of 記録のありか
  const steps = [];
  if (e.ios) {   // an iPhone keeps the home-screen app's records apart from the browser's: bring them over
    if (FB.enabled()) steps.push(FB.user ? 'Googleでログインしています（記録はクラウドにもあります）' : '下の「Googleでログイン」で、記録をクラウドにも置く');
    else steps.push('下の「バックアップする」で、記録をファイルにする');
  }
  steps.push(add);
  if (e.ios) steps.push(FB.enabled() ? 'ホーム画面のアイコンから開いて、もう一度「Googleでログイン」。記録がそのまま出ます' : 'ホーム画面のアイコンから開いて、「バックアップから戻す」');
  const ol = $('#a2hsSteps'); ol.textContent = ''; steps.forEach(t => ol.appendChild(el2('li', '', t)));
  $('#a2hsBox .rule').textContent = steps.length > 1 ? `ホーム画面に置く（${steps.length}つ）` : 'ホーム画面に置く';
  $('#a2hsNote').textContent = e.ios ? 'ホーム画面版は、記録の置き場所がブラウザと別です。写真もそのまま移すときは、「バックアップする（写真もいっしょに）」→ ホーム画面版で「バックアップから戻す」。' : '';
  $('#a2hsFold').hidden = !e.ios;   // folded: only for moving the photos too
}
function home() { ['ig', 'join', 'geo', 'modal', 'sheet', 'wsheet', 'drawer'].forEach(id => { if ($('#' + id).classList.contains('open')) closePanel(id, true); }); origin = null; go(''); }
$('#bHome').onclick = home; $('#brand').onclick = home;

/* ---------- walk (one day) ---------- */
let curWalk = null;
function openWalk(d) {
  Replay.stop();
  Pane.before('wsheet');
  if (S.sel) { select(null); }
  curWalk = d; editing = null;
  renderWalk();
  $('#wsheet').classList.add('open'); document.body.classList.add('wsheet-open');
  Pane.after('wsheet');
  const ns = IX.byDate.get(d) || [], w = Store.walks.get(d) || {};
  const keys = uniq([...ns.map(n => n.k), ...(w.tw || [])]);   // towns passed on the route count too
  setHighlight({ kind: 'walk', label: fmtDay(d) + 'の散歩', keys, route: ns, d, trk: !!w.trk });
  focusKeys(keys, true);
  if ($('#drawer').classList.contains('open')) renderDrawer();
}
function renderWalk() {
  const d = curWalk; if (!d || editing) return;
  const w = Store.walks.get(d) || {}, st = walkStat(d);
  $('#wEyebrow').textContent = fmtDay(d) + 'の散歩';
  const ti = $('#wTitle'); ti.textContent = w.title || autoTitle(d); ti.classList.toggle('auto', !w.title);
  const places = uniq(st.ns.map(n => n.k[0] === 'p' ? placeName(n.k) : placeName('m' + n.k.slice(1, 6))));
  $('#wStat').textContent = [w.km ? fmtKm(w.km) + (w.t0 && w.t1 ? ` ${w.t0}〜${w.t1}` : '') : '', places.join('・'), st.towns ? `町 ${st.towns}` : '', w.tw ? `通った町 ${w.tw.length}` : '', `メモ ${st.ns.length}`].filter(Boolean).join(' · ');
  Miles.chips(theirDay ? '' : d, $('#wMiles'));   // v2.35.0: この日、10の町 …
  const wt = $('#wTags'); wt.innerHTML = ''; wt.appendChild(tagChips(w.tags));
  const body = $('#wBody'); body.innerHTML = '';
  if (welcomeDay === d) {   // おかえり
    const all = dayTowns(d), fd = firstDays(), fresh = all.filter(k => fd.get(k) === d);
    const wl = el2('div', 'welcome');
    wl.appendChild(el2('div', 'wh', 'おかえりなさい'));
    const big = el2('div', 'big2', String(all.length)); big.appendChild(el2('small', '', '町を歩きました')); wl.appendChild(big);
    if (fresh.length) wl.appendChild(el2('p', 'fresh', `はじめての町 ${fresh.length}：` + fresh.slice(0, 8).map(k => placeName(k)).join('、') + (fresh.length > 8 ? ` ほか ${fresh.length - 8}` : '')));
    const bk = mkBtn('写真ごと、バックアップする', 'btn ghost', () => { $('#mPics').value = 'big'; (W < 720 && navigator.canShare ? $('#mShare') : $('#mDown')).onclick(); });
    wl.appendChild(bk); unbackedPhotos().then(n => { if (!n) bk.remove(); });   // only when photos are waiting
    body.appendChild(wl);
  }
  // summary
  const sum = document.createElement('div'); sum.className = 'wsum';
  if (w.sum) { const p = document.createElement('div'); p.className = 'dx'; p.textContent = w.sum; sum.appendChild(p); }
  const row = document.createElement('div'); row.className = 'wrow';
  row.appendChild(mkBtn(w.title || w.sum ? 'この日のことを、なおす' : 'この日のことを書く', w.title || w.sum ? 'tag' : 'btn ghost', () => editWalk(sum, d)));
  if (Replay.items(d).length > 1 || w.trk) row.appendChild(mkBtn('▶ たどる', w.title || w.sum ? 'tag' : 'btn ghost', () => Replay.start(d), 'この日の散歩を、メモの順にたどる'));
  sum.appendChild(row);
  body.appendChild(sum);
  if (GR.anyOn()) {   // この日を共有: the day, its memos and the towns passed (never the line)
    const row = el2('div', 'dayshare'), wt = w.tags || [], sel = G => G.gtags().some(t => wt.includes(t));
    shareChips(row, 'この日を共有', sel, G => {
      const cur = (Store.walks.get(d) || {}).tags || [];
      Store.putWalk(d, { tags: !G ? cur.filter(t => !GR.allTags().includes(t)) : sel(G) ? cur.filter(t => !G.gtags().includes(t)) : uniq([...cur, G.gtag()]) });
    });
    sum.appendChild(row);
    const to = GR.live().filter(sel);
    if (to.length) sum.appendChild(el2('p', 'shnote', `${to.map(gLabel).join('・')}にも見えます：名前・この日のこと・この日のメモ・通った町（道の線は出ません）`));
  }
  const r = document.createElement('div'); r.className = 'rule'; r.textContent = `メモ ${st.ns.length}`; photosBtn(r, st.ns); body.appendChild(r);
  if (!st.ns.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'この日のメモはありません。'; body.appendChild(e); }
  st.ns.forEach(n => body.appendChild(kesuOn(entryNode(n, { place: true, timeOnly: true }), n)));
}
function editWalk(node, d) {
  editing = 'walk';
  const w = Store.walks.get(d) || {};
  node.innerHTML = `<div class="edit"><label>タイトル</label><input class="wT" placeholder="${autoTitle(d)}">
    <label>まとめ</label><textarea class="wS big" placeholder="この日の散歩をふりかえって（コース、天気、印象に残ったこと…）"></textarea>
    <label>タグ</label><div class="wG"></div>
    <div class="row"><button class="btn wOk" type="button">保存</button><button class="btn ghost wNo" type="button">キャンセル</button>${w.trk ? '<button class="eDel wTrk" type="button">道のりをけす</button>' : ''}</div></div>`;
  const q = c => node.querySelector(c);
  q('.wT').value = w.title || ''; q('.wS').value = w.sum || '';
  const tg = tagInput(q('.wG'), w.tags);
  const save = () => { editing = null; const s = q('.wS').value.trim(); Store.putWalk(d, { title: q('.wT').value.trim(), sum: s, tags: uniq([...tg.get(), ...hashtags(s)]) }); toast('保存しました'); };
  q('.wOk').onclick = save;
  q('.wNo').onclick = () => { editing = null; renderWalk(); };
  editBar(node.querySelector('.edit'), save, () => q('.wNo').click());
  const wt = q('.wTrk');
  if (wt) wt.onclick = () => {
    const w0 = Store.walks.get(d) || {}, keep = { trk: w0.trk, km: w0.km, t0: w0.t0, t1: w0.t1, tw: w0.tw };
    editing = null; Store.putWalk(d, { trk: '', km: 0, t0: '', t1: '', tw: [] }); openWalk(d);
    toast('道のりを、けしました', 5200, ['もどす', () => { Store.putWalk(d, keep); openWalk(d); toast('もどしました'); }]);
  };
  q('.wS').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
  (W < 720 ? q('.wT') : q('.wS')).focus();
}
function openTag(t) {
  dTab = 'tags'; dTag = t; $('#dFilter').value = '';
  const keys = [];
  for (const n of Store.notes.values()) if ((n.tags || []).includes(t)) keys.push(n.k);
  for (const w of Store.walks.values()) if ((w.tags || []).includes(t)) for (const n of (IX.byDate.get(w.d) || [])) keys.push(n.k);
  setHighlight({ kind: 'tag', label: '#' + t, keys: uniq(keys) });
  renderDrawer(); showDrawer();
  focusKeys(uniq(keys), false);
}

/* ---------- 道のり (routes) — from another app's GPX, or recorded lightly while this app is open ----------
   Kept on the day's walk as an encoded line. Never copied to the group (a route shows where you live). */
const Poly = {
  num(v) { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); },
  enc(pts) { let o = '', a0 = 0, b0 = 0; for (const p of pts) { const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5); o += this.num(a - a0) + this.num(b - b0); a0 = a; b0 = b; } return o; },
  dec(s) {
    const out = []; let i = 0, a = 0, b = 0;
    while (i < s.length) {
      const v = [0, 0];
      for (let k = 0; k < 2; k++) { let r = 0, sh = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 0x1f) << sh; sh += 5; } while (c >= 0x20 && i < s.length); v[k] = r & 1 ? ~(r >> 1) : r >> 1; }
      a += v[0]; b += v[1]; out.push([a / 1e5, b / 1e5]);
    }
    return out;
  }
};
const segsOf = trk => String(trk || '').split(' ').filter(Boolean).map(x => Poly.dec(x));
const hav = (a, b) => { const r = Math.PI / 180, dla = (b[0] - a[0]) * r, dlo = (b[1] - a[1]) * r, h = Math.sin(dla / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dlo / 2) ** 2; return 12742e3 * Math.asin(Math.min(1, Math.sqrt(h))); };
const segKm = g => g.reduce((s, p, i) => i ? s + hav(g[i - 1], p) : 0, 0) / 1000;
const isOkiLL = (lat, lng) => lat < 27 && lat > 23.5 && lng > 122.5 && lng < 131.5;
const projLL = p => proj(p[1], p[0], isOkiLL(p[0], p[1]));
const hmOf = ms => { const x = new Date(ms); return String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0'); };
const ymdOf = ms => { const x = new Date(ms); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const fmtKm = km => (km < 10 ? km.toFixed(1) : Math.round(km)) + 'km';
const fmtDur = m => m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? (m % 60) + '分' : ''}` : `${Math.max(1, Math.round(m))}分`;
// keep a point every ~12m, then drop the ones a straight line already covers (±6m)
function thin(seg) {
  const a = []; for (const p of seg) if (!a.length || hav(a[a.length - 1], p) >= 12) a.push(p);
  if (seg.length > 1 && a[a.length - 1] !== seg[seg.length - 1]) a.push(seg[seg.length - 1]);
  if (a.length < 3) return a;
  const off = (p, s, e) => {
    const k = Math.cos(s[0] * Math.PI / 180) * 111320, m = 110540;
    const ax = (e[1] - s[1]) * k, ay = (e[0] - s[0]) * m, px = (p[1] - s[1]) * k, py = (p[0] - s[0]) * m, L = ax * ax + ay * ay;
    const t = L ? Math.max(0, Math.min(1, (px * ax + py * ay) / L)) : 0;
    return Math.hypot(px - t * ax, py - t * ay);
  };
  const keep = new Uint8Array(a.length); keep[0] = keep[a.length - 1] = 1;
  const st = [[0, a.length - 1]];
  while (st.length) {
    const [s0, e0] = st.pop(); let md = 0, mi = -1;
    for (let i = s0 + 1; i < e0; i++) { const d = off(a[i], a[s0], a[e0]); if (d > md) { md = d; mi = i; } }
    if (md > 6) { keep[mi] = 1; st.push([s0, mi], [mi, e0]); }
  }
  return a.filter((_, i) => keep[i]);
}
// which city / town is this point in (the same answer as the map's own town cells)
async function placeAt(lng, lat, hint) {
  if (hint && exactHits([hint.f], lng, lat, () => hint.pc === '47').length) return hint;
  for (const c of exactHits(D.japanFeats, lng, lat, f => f.c === '47').map(f => f.c)) {
    const P = await ensurePref(c), hit = exactHits(P.feats, lng, lat, () => c === '47')[0];
    if (hit) return { pc: c, mc: hit.c, f: hit };
  }
  return null;
}
async function townsPassed(segs, tick) {
  const out = new Set(); let hint = null, n = 0;
  for (const g of segs) for (let i = 0; i < g.length; i++) {
    const a = g[i], b = g[i + 1], steps = b ? Math.max(1, Math.round(hav(a, b) / 30)) : 1;   // look about every 30m
    for (let s = 0; s < steps; s++) {
      const lat = b ? a[0] + (b[0] - a[0]) * s / steps : a[0], lng = b ? a[1] + (b[1] - a[1]) * s / steps : a[1];
      const at = await placeAt(lng, lat, hint); if (!at) continue; hint = at;
      const towns = await ensureTowns(at.mc);
      if (!towns.length) { out.add('m' + at.mc); continue; }
      const p = proj(lng, lat, at.pc === '47'); let ti = -1, bd = Infinity;
      towns.forEach((t, j) => t.pts.forEach(q => { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2; if (d < bd) { bd = d; ti = j; } }));
      if (ti >= 0) out.add(towns[ti].k);
      if (tick && ++n % 25 === 0) tick(out.size);
    }
  }
  return [...out];
}
function saveRoute(d, segs, o) {
  const w = Store.walks.get(d) || {};
  const enc = segs.filter(g => g.length > 1).map(g => Poly.enc(g));
  if (!enc.length) return 0;
  const all = [...(o.replace ? [] : String(w.trk || '').split(' ').filter(Boolean)), ...enc];
  const km = segsOf(all.join(' ')).reduce((s, g) => s + segKm(g), 0);
  const ts = segs.flat().map(p => p[2]).filter(Boolean);
  let t0 = o.replace ? '' : w.t0, t1 = o.replace ? '' : w.t1;
  if (ts.length) { const a = hmOf(Math.min(...ts)), b = hmOf(Math.max(...ts)); if (!t0 || a < t0) t0 = a; if (!t1 || b > t1) t1 = b; }
  Store.putWalk(d, { trk: all.join(' '), km: +km.toFixed(2), t0, t1, tw: uniq([...(o.replace ? [] : (w.tw || [])), ...(o.towns || [])]) });
  if (o.visit && o.towns && o.towns.length) Store.setVisitedMany(o.towns);
  return km;
}
function trackPts(d) {   // projected pieces of a day's route
  const w = Store.walks.get(d); return w && w.trk ? segsOf(w.trk).map(g => g.map(projLL)) : [];
}
function drawTrack() {
  const segs = HL && HL.kind === 'walk' && HL.d ? trackPts(HL.d) : [];
  const line = segs.filter(g => g.length > 1).map(g => 'M' + g.map(p => f3(p[0]) + ' ' + f3(p[1])).join('L')).join('');
  const gaps = segs.slice(1).map((g, i) => { const a = segs[i][segs[i].length - 1], b = g[0]; return a && b ? `M${f3(a[0])} ${f3(a[1])}L${f3(b[0])} ${f3(b[1])}` : ''; }).join('');
  ['#track', '#trackHalo'].forEach(id => line ? $(id).setAttribute('d', line) : $(id).removeAttribute('d'));
  gaps ? $('#trackGap').setAttribute('d', gaps) : $('#trackGap').removeAttribute('d');
  if (line) $('#route').removeAttribute('d');   // the real route replaces the straight memo-to-memo line
}

/* the dialog every route step uses: one card, written in plain words */
function routeDlg(title, body, acts) {
  $('#routeDlg').classList.remove('ok');
  $('#rtTitle').textContent = title;
  const b = $('#rtBody'); b.innerHTML = ''; (Array.isArray(body) ? body : [body]).forEach(x => x && b.appendChild(typeof x === 'string' ? Object.assign(document.createElement('p'), { textContent: x }) : x));
  const a = $('#rtActs'); a.innerHTML = ''; acts.forEach(([t, cls, fn]) => a.appendChild(mkBtn(t, cls, fn)));
  $('#routeDlg').classList.add('open');
}
const closeRoute = () => $('#routeDlg').classList.remove('open', 'ok');
$('#routeDlg').addEventListener('click', e => { if (e.target.id === 'routeDlg') closeRoute(); });
const el2 = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
// shared last step: show the day(s), find the towns passed, ask before painting them
async function confirmRoute(days, title, onDone) {
  const rows = days.map(x => {
    const r = el2('div', 'rday');
    if (x.d) r.appendChild(el2('b', '', `${x.d.slice(5).replace('-', '/')}（${'日月火水木金土'[new Date(x.d + 'T12:00:00').getDay()]}）`));
    else { const i = el2('input'); i.type = 'date'; i.value = today(); i.onchange = () => { x.d = i.value; }; x.d = today(); r.append(el2('span', '', '日付の入っていない道のりです。何日の散歩ですか？'), i); }
    r.appendChild(el2('span', '', [fmtKm(x.km), x.t0 && x.t1 ? `${x.t0}〜${x.t1}` : ''].filter(Boolean).join(' · ')));
    const tw = el2('span', 'tw', '通った町を調べています…'); r.appendChild(tw); x.twEl = tw;
    if (x.d && (Store.walks.get(x.d) || {}).trk) r.appendChild(el2('span', '', 'この日の道のりに、足します'));
    return r;
  });
  const chk = el2('label', 'chk'); const cb = el2('input'); cb.type = 'checkbox'; cb.checked = true; chk.append(cb, el2('span', '', '通った町を「行った」にする'));
  let busy = true;
  routeDlg(title, [...rows, chk, el2('p', 'note', '道のりは自分だけのものです。グループには出しません（家の場所が分かってしまうため）。')], [
    ['のこす', 'btn', () => { if (busy) return toast('通った町を調べています。少しお待ちください'); closeRoute(); onDone(days, cb.checked); }],
    ['やめる', 'btn ghost', closeRoute]
  ]);
  for (const x of days) { try { x.towns = await townsPassed(x.segs, k => { x.twEl.textContent = `通った町 ${k}…`; }); } catch (e) { x.towns = []; } x.twEl.textContent = `通った町 ${x.towns.length}`; }
  busy = false;
}
function keepDays(days, visit, how) {
  let km = 0;
  for (const x of days) km += saveRoute(x.d, x.segs, { towns: x.towns, visit });
  if (!km) return toast('道のりが短すぎて、のこせませんでした');
  toast(`${how}道のり ${fmtKm(km)} を、のこしました`);
  openWalk(days[0].d);
}

/* ほかのアプリの道のり (GPX) */
function readGPX(text) {
  const x = new DOMParser().parseFromString(text, 'application/xml');
  if (x.querySelector('parsererror') || !x.querySelector('gpx')) return null;
  const pieces = [...x.querySelectorAll('trkseg'), ...x.querySelectorAll('rte')].map(g => [...g.querySelectorAll('trkpt, rtept')].map(p => {
    const t = p.querySelector('time'), ms = t ? Date.parse(t.textContent) : NaN;
    return [+p.getAttribute('lat'), +p.getAttribute('lon'), isNaN(ms) ? 0 : ms];
  }).filter(q => isFinite(q[0]) && isFinite(q[1]) && Math.abs(q[0]) <= 90)).filter(g => g.length > 1);
  const byDay = new Map();
  for (const g of pieces) {
    let cur = null, key = null;
    for (const q of g) { const k = q[2] ? ymdOf(q[2]) : ''; if (k !== key) { key = k; cur = []; (byDay.get(k) || byDay.set(k, []).get(k)).push(cur); } cur.push(q); }
  }
  return [...byDay.entries()].sort().map(([d, segs]) => {
    const th = segs.map(thin).filter(g => g.length > 1), ts = segs.flat().map(q => q[2]).filter(Boolean);
    return { d, segs: th, km: th.reduce((s, g) => s + segKm(g), 0), t0: ts.length ? hmOf(Math.min(...ts)) : '', t1: ts.length ? hmOf(Math.max(...ts)) : '' };
  }).filter(x => x.segs.length);
}
function importGPX(text) {
  const days = readGPX(text);
  if (!days) return toast('GPXファイルとして読めませんでした');
  if (!days.length) return toast('このファイルには道のりが入っていませんでした');
  confirmRoute(days.slice(0, 14), '道のりを読みこみました', (ds, visit) => keepDays(ds, visit, ''));
}
function pickGPX() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.hidden = true; document.body.appendChild(inp);
  inp.onchange = () => { const f = inp.files[0]; inp.remove(); if (f) f.text().then(importGPX); };
  inp.click();
}

/* さんぽ、はじめる — records only while this app is open (no extra battery); the closed stretches become straight lines */
const Rec = {
  K: 'sanpo-rec', st: null, wid: null, saved: 0,
  load() { try { this.st = JSON.parse(localStorage.getItem(this.K) || 'null'); } catch (e) { this.st = null; } },
  save(now) { if (!this.st) { try { localStorage.removeItem(this.K); } catch (e) {} return; } if (now || Date.now() - this.saved > 15000) { this.saved = Date.now(); try { localStorage.setItem(this.K, JSON.stringify(this.st)); } catch (e) {} } },
  pts() { return this.st ? this.st.segs.flat() : []; },
  km() { return this.st ? this.st.segs.reduce((s, g) => s + segKm(g), 0) : 0; },
  mins() { return this.st ? (Date.now() - this.st.t) / 6e4 : 0; },
  start() {
    this.st = { d: today(), t: Date.now(), segs: [[]] }; this.save(true);
    this.watch(); this.paint(); toast('さんぽ、はじめました。アプリを開いている間、道のりをのこします');
  },
  watch() {
    if (this.wid != null || !this.st || document.hidden || !navigator.geolocation) return;
    if (this.st.segs[this.st.segs.length - 1].length) this.st.segs.push([]);   // after a pause: a new piece
    this.wid = navigator.geolocation.watchPosition(p => this.add(p), e => { if (e.code === 1) { this.unwatch(); geoErr(e, () => this.watch()); } }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  },
  unwatch() { if (this.wid != null) navigator.geolocation.clearWatch(this.wid); this.wid = null; this.save(true); },
  add(p) {
    const c = p.coords; if (!this.st || !c || c.accuracy > 60) return;
    const g = this.st.segs[this.st.segs.length - 1], q = [+c.latitude.toFixed(6), +c.longitude.toFixed(6), Date.now()], last = g[g.length - 1];
    const xy = projLL(q); me = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, x: xy[0], y: xy[1], t: Date.now() }; drawMe(); this.follow();
    if (last && hav(last, q) < 10) return;
    g.push(q); this.save(); this.paint(); drawRec();
  },
  /* v2.32.0 さんぽ中、地図がついてくる: when いま ここ nears an edge, the map slides (same size, no swing) so you are back in the middle.
     Not within 20 s of a hand moving the map (you are looking somewhere), nor with a page, a question or a photo open. */
  follow() {
    if (!this.st || !me || document.hidden || anim || Date.now() - mapMoved < 20000) return;
    const b = document.body.classList;
    if (['first', 'sheet-open', 'wsheet-open', 'drawer-open', 'ig-open'].some(c => b.contains(c)) || $('#modal').classList.contains('open') || $('#routeDlg').classList.contains('open')) return;
    const [sx, sy] = toScreen(me.x, me.y), top = 130, bot = H - (W < 720 ? 190 : 120), mx = Math.min(80, W * .18);
    if (sx > mx && sx < W - mx && sy > top && sy < bot) return;
    flyTo({ cx: me.x, cy: me.y - ((top + bot) / 2 - H / 2) * V.s, s: V.s, flat: true }, 800);
  },
  paint() {
    const b = $('#recBtn'), on = !!this.st;
    b.classList.toggle('on', on); document.body.classList.toggle('rec', on);
    if (on !== this.was) { this.was = on; Next.soon(200); }   // 次は、となりの町 waits while you walk
    b.querySelector('span').innerHTML = on ? 'さんぽ中 <b></b>' : 'さんぽ<small>、はじめる</small>';
    if (on) b.querySelector('b').textContent = `${fmtKm(this.km())} · ${fmtDur(Math.round(this.mins()))}`;
    b.setAttribute('aria-label', on ? 'さんぽを、おわりにする' : 'さんぽの道のりを記録する');
  },
  clear() { this.unwatch(); this.st = null; this.save(true); this.paint(); drawRec(); },
  ask() {
    if (!this.st) {
      let seen = false; try { seen = !!localStorage.getItem('sanpo-rec-seen'); } catch (e) {}
      if (seen) return this.start();
      return routeDlg('さんぽの道のりを、のこします', [
        '電池をほとんど使わないように、このアプリを開いている間だけ記録します。',
        '画面を消したり、ほかのアプリを開いたりしていた間は、まっすぐの線でつなぎます。',
        el2('p', 'note', '道をきっちりのこしたい日は、記録アプリの道のり（GPXファイル）を、＋ の「道のり」から読みこめます。')
      ], [['はじめる', 'btn', () => { try { localStorage.setItem('sanpo-rec-seen', '1'); } catch (e) {} closeRoute(); this.start(); }], ['やめておく', 'btn ghost', closeRoute]]);
    }
    const big = el2('div', 'big2', fmtKm(this.km())); big.appendChild(el2('small', '', fmtDur(Math.round(this.mins()))));
    let armed = false;
    routeDlg('さんぽを、おわりにしますか？', [big], [
      ['おわる', 'btn', () => this.finish()],
      ['つづける', 'btn ghost', closeRoute],
      ['すてる', 'btn ghost', function () { if (!armed) { armed = true; this.textContent = 'ほんとに？（もう一度）'; return; } Rec.clear(); closeRoute(); toast('道のりを、すてました'); }]
    ]);
  },
  finish(quiet) {
    const st = this.st; if (!st) return;
    this.unwatch();
    const segs = st.segs.map(thin).filter(g => g.length > 1);
    if (!segs.length) { this.clear(); closeRoute(); return toast('道のりが短すぎて、のこせませんでした'); }
    const ts = segs.flat().map(q => q[2]);
    const day = { d: st.d, segs, km: segs.reduce((s, g) => s + segKm(g), 0), t0: hmOf(Math.min(...ts)), t1: hmOf(Math.max(...ts)) };
    if (quiet) { saveRoute(day.d, day.segs, {}); this.clear(); return toast(`前のさんぽの道のり ${fmtKm(day.km)} を、のこしました`); }
    confirmRoute([day], 'さんぽ、おつかれさまでした', (ds, visit) => { this.clear(); keepDays(ds, visit, ds[0].d === today() ? '今日の' : ''); if (ds[0].d === today()) setTimeout(() => okaeri(ds[0].d), 900); });
  }
};
function drawRec() {
  const g = Rec.st ? Rec.st.segs.filter(x => x.length > 1).map(x => 'M' + x.map(q => { const p = projLL(q); return f3(p[0]) + ' ' + f3(p[1]); }).join('L')).join('') : '';
  ['#recLine', '#recHalo'].forEach(id => g ? $(id).setAttribute('d', g) : $(id).removeAttribute('d'));
}
$('#recBtn').onclick = () => Rec.ask();
document.addEventListener('visibilitychange', () => { if (!Rec.st) return; if (document.hidden) Rec.unwatch(); else { Rec.watch(); Rec.paint(); } });
addEventListener('pagehide', () => Rec.save(true));
setInterval(() => { if (Rec.st && !document.hidden) Rec.paint(); }, 30000);

/* ---------- data modal ---------- */
let exportThumbs = {}, exportSmall = {};   // read when DATA opens, so saving/sharing stays inside the tap
const picMode = () => $('#mPics').value || 'big';
function exportJSON() { const m = picMode(); return JSON.stringify({ ...Store.dump(), thumbs: m === 'big' ? exportThumbs : m === 'small' ? exportSmall : {}, exported: new Date().toISOString() }, null, 1); }
const MB = n => n < 1e6 ? `${Math.max(.1, n / 1e6).toFixed(1)}MB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}MB`;
let lastOut = 0; try { lastOut = +localStorage.getItem('sanpo-exported') || 0; } catch (e) {}
function exported() {   // a file with the photos in it was made: remember which photos it holds
  if (picMode() === 'none') return;
  lastOut = Date.now();
  try {
    localStorage.setItem('sanpo-exported', String(lastOut));
    localStorage.setItem(BK_IDS, Object.keys(picMode() === 'small' ? exportSmall : exportThumbs).join(' '));
    localStorage.removeItem(BK_LATER);
  } catch (e) {}
  $('#bkPill').hidden = true;
  photoInfo();
}
const BK_IDS = 'sanpo-backed', BK_LATER = 'sanpo-backup-later';
const mdj = t => { const x = new Date(t); return `${x.getMonth() + 1}月${x.getDate()}日`; };
async function unbackedPhotos() {   // photos on this device that no backup holds yet
  const ks = await Thumbs.keys();
  let set = null; try { const v = localStorage.getItem(BK_IDS); if (v) set = new Set(v.split(' ')); } catch (e) {}
  if (set) return ks.filter(k => !set.has(k)).length;
  if (!lastOut) return ks.length;
  const after = new Set(); for (const x of Store.notes.values()) if (x.im && (+x.u || 0) > lastOut) x.im.forEach(i => after.add(i));   // before 2.7: the memos changed since
  return ks.filter(k => after.has(k)).length;
}
// once a month, when photos are waiting: a quiet card above the buttons (never while walking or writing)
async function backupPill() {   // returns true when it came out
  const p = $('#bkPill'); if (!p || !p.hidden) return false;
  let later = 0; try { later = +localStorage.getItem(BK_LATER) || 0; } catch (e) {}
  if (Date.now() - later < 7 * 864e5) return false;
  const MONTH = 30 * 864e5, n = await unbackedPhotos();
  if (!n) return false;
  if (lastOut && Date.now() - lastOut < MONTH) return false;
  if (!lastOut) {   // never backed up: once the first photo memo is a month old, or ten photos are waiting
    const ds = [...Store.notes.values()].filter(x => x.im && x.im.length).map(x => Date.parse(x.d + 'T12:00:00'));
    if (!(n >= 10 || (ds.length && Date.now() - Math.min(...ds) >= MONTH))) return false;
  }
  if (Notice.busy() || Notice.out()) return false;   // busy, or another card is out: Notice asks again (v2.31.0)
  const m = lastOut ? Math.max(1, Math.floor((Date.now() - lastOut) / MONTH)) : 0;
  $('#bkTxt').textContent = lastOut ? `前のバックアップから${m}か月たちました。まだの写真が${n}枚あります。` : `まだ一度もバックアップしていません。この端末にだけある写真が${n}枚あります。`;
  photoInfo();   // read the photos now, so one tap can save them
  p.hidden = false; return true;
}
$('#bkGo').onclick = () => {
  if (!Object.keys(exportThumbs).length) { $('#bData').onclick(); setTimeout(() => $('#mBackup').scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); return; }   // photos not read yet: open the backup in 設定
  $('#mPics').value = 'big';
  (W < 720 && navigator.canShare ? $('#mShare') : $('#mDown')).click();
};
$('#bkLater').onclick = () => {
  try { localStorage.setItem(BK_LATER, String(Date.now())); } catch (e) {}
  $('#bkPill').hidden = true; toast('1週間後に、もう一度お知らせします');
};
/* ---------- 月はじめのまとめ (v2.28.0) ----------
   The first time the app opens in a new month (by the 15th), once: how last month went — the days walked, the towns
   walked for the first time, memos, km. 「○月の町を見る」 lights that month's places on the map. Only after a month with a walk. */
const MON = 'sanpo-month';
function monthSum(m) {   // m: 'YYYY-MM'
  const days = walkDays().filter(d => d.startsWith(m)), keys = [];
  let memos = 0, km = 0;
  days.forEach(d => { const ns = IX.byDate.get(d) || []; memos += ns.length; ns.forEach(n => keys.push(n.k)); km += +(Store.walks.get(d) || {}).km || 0; });
  const first = new Map(), put = (k, d) => { const f = first.get(k); if (!f || d < f) first.set(k, d); };
  for (const n of Store.notes.values()) if (n.k && n.k[0] === 't' && n.d) put(n.k, n.d);
  for (const [k, p] of Store.places) if (k[0] === 't' && p.v && p.u) put(k, dayOf(p.u));
  const fresh = [...first].filter(([, d]) => d.startsWith(m)).map(([k]) => k);
  return { days: days.length, memos, km, towns: fresh.length, keys: uniq([...keys, ...fresh]) };
}
function monthPill(now) {   // returns true when it came out
  const p = $('#monPill'); if (!p || !p.hidden) return false;
  const t = typeof now === 'string' ? now : today(); if (+t.slice(8, 10) > 15) return false;   // 月はじめ: by the 15th
  let y = +t.slice(0, 4), mo = +t.slice(5, 7) - 1; if (!mo) { y--; mo = 12; }
  const m = `${y}-${String(mo).padStart(2, '0')}`;
  let seen = ''; try { seen = localStorage.getItem(MON) || ''; } catch (e) {}
  if (seen >= m) return false;
  const s = monthSum(m); if (!s.days) return false;
  if (Notice.busy() || Notice.out()) return false;   // busy, or another card is out: Notice asks again (v2.31.0)
  try { localStorage.setItem(MON, m); } catch (e) {}   // once
  const M = mo + '月', tx = $('#monTxt'); tx.textContent = '';
  tx.appendChild(el2('b', '', `${M}は、${s.days}日 歩きました`)); tx.appendChild(document.createElement('br'));
  tx.appendChild(el2('span', 'nums', [s.towns ? `新しい町 ${s.towns}` : '', s.memos ? `メモ ${s.memos}` : '', s.km ? fmtKm(s.km) : ''].filter(Boolean).join(' · ')));
  const go = $('#monGo'); go.textContent = `${M}の町を見る`;
  go.onclick = () => { p.hidden = true; const keys = s.keys.filter(k => okKey(k)); if (!keys.length) return; setHighlight({ kind: 'month', label: `${M}の散歩`, keys }); focusKeys(keys, false); fitTowns(keys); };
  p.hidden = false; return true;
}
function fitTowns(keys, n = 0) {   // all in one city: once it is open, come close to those towns (not past street level)
  const ts = keys.filter(k => k[0] === 't'), mc = ts.length === keys.length && uniq(ts.map(k => k.slice(1, 6)));
  if (!mc || mc.length !== 1) return;
  if (S.level !== 'muni' || S.mc !== mc[0] || !townData || anim) { if (n < 12) setTimeout(() => fitTowns(keys, n + 1), 400); return; }
  const b = [Infinity, Infinity, -Infinity, -Infinity], M = D.muni[mc[0]].bb;
  townData.towns.forEach(t => { if (!ts.includes(t.k) || !t.bb) return; b[0] = Math.min(b[0], Math.max(t.bb[0], M[0])); b[1] = Math.min(b[1], Math.max(t.bb[1], M[1])); b[2] = Math.max(b[2], Math.min(t.bb[2], M[2])); b[3] = Math.max(b[3], Math.min(t.bb[3], M[3])); });
  if (!isFinite(b[0])) return;
  const m = Math.max(b[2] - b[0], b[3] - b[1], 1.2) * .3;
  const T = fitView([b[0] - m, b[1] - m, b[2] + m, b[3] + m]);
  if (T.s < V.s) flyTo(T, 800);   // only closer
}
$('#monLater').onclick = () => { $('#monPill').hidden = true; Next.soon(300); };
/* ---------- お知らせは、開くたびに1枚まで (v2.31.0) ----------
   The cards at the bottom used to take turns, so one opening could bring two or three. Now an opening (starting
   the app, or coming back to it after 10 minutes away) brings at most one: the first, in this order, that has
   something to say — 記録を守る → バックアップ → おかえり → 月はじめのまとめ → 使い方 (v2.33.0). The others wait for the next opening.
   次は、となりの町 is not one of them: it belongs to a city's map, and steps aside while a card is out. */
const Notice = {
  done: false, away: 0, tries: 0,
  busy() { const b = document.body.classList; return b.contains('first') || b.contains('sheet-open') || b.contains('wsheet-open') || b.contains('drawer-open') || b.contains('rec') || !!Rec.st || $('#modal').classList.contains('open') || $('#guide').classList.contains('open') || this.undo(); },
  undo() { const t = $('#toast').classList; return t.contains('show') && t.contains('act'); },   // v2.31.1: a notice with もどす is up — a card would come under it
  out() { return ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].some(s => !$(s).hidden); },
  async run() {
    if (this.done) return;
    if (this.out()) { this.done = true; return; }
    if (Year.due()) { this.done = true; return; }   // v2.38.1: 元日の「○年のさんぽ」 is this opening's one card
    if (this.busy()) { if (++this.tries < 15) { clearTimeout(this.t); this.t = setTimeout(() => this.run(), this.undo() ? 6000 : 20000); } return; }   // writing, walking: later; もどす: once it is gone
    for (const f of [keepPill, backupPill, okaeriPill, monthPill, guidePill]) if (await f()) { this.done = true; if ($('#toast').classList.contains('show')) toastSpot(); return; }
  },
  soon(ms) { clearTimeout(this.t); this.t = setTimeout(() => this.run(), ms); }
};
keepAsk().then(() => { keepFirst(); Notice.soon(2500); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { Notice.away = Date.now(); return; }
  if (Notice.away && Date.now() - Notice.away > 10 * 6e4) { Notice.done = false; Notice.tries = 0; setTimeout(() => Year.check(), 1500); /* v2.38.1: left open over New Year's Eve */ if (!okaeriOn()) $('#okPill').hidden = true; }   // back after a while: a new opening (yesterday's おかえり goes)
  Notice.soon(1200);
});
/* ---------- 使い方 (v2.33.0) ----------
   Not a manual to read: the things to try, each coloured in once it is done — read from the records, nothing to tick.
   ぜんぶ やらなくて大丈夫. One is 「つぎは、これ」; pressing a row closes this and points at the button to press
   (an orange ring and a word, gone at the next touch or in 6 seconds). Below them, こまったとき, and the README.
   Reached from the top of 設定, and once (from the second day) as the opening's card, after the others. */
const GUIDE = 'sanpo-guide';   // { seen: ids coloured when last opened, card: 1 once its card came out, tadoru: 1 once ▶ たどる ran }
const Guide = {
  get() { let s = {}; try { s = JSON.parse(localStorage.getItem(GUIDE) || '{}') || {}; } catch (e) {} return s; },
  put(o) { try { localStorage.setItem(GUIDE, JSON.stringify(Object.assign(this.get(), o))); } catch (e) {} },
  mark(k) { if (!this.get()[k]) this.put({ [k]: 1 }); },
  items() {
    const sp = document.body.classList.contains('sp'), e = env(), ns = [...Store.notes.values()], ws = [...Store.walks.values()], g = this.get();
    const pic = n => (n.im && n.im.length) || (n.p && n.p.length);
    return [
      { id: 'nuru', first: 1, t: '町を、ぬる', d: sp ? '地図で町を押して「行った」に。◎ で、いまいる町へ。' : '地図で町を押して「行った」に。',
        ok: [...Store.places.values()].some(p => p.v) || ns.length > 0, go: () => sp ? this.point('#bLoc', 'ここで、いまいる町へ') : toast('地図で町を押して、「行った」に', 3200) },
      { id: 'nokosu', first: 1, t: 'ひとこと、のこす', d: (sp ? '下の' : '右下の') + ' ＋ で書く。何も書かずに押せば、時刻と場所だけ のこります。',
        ok: ns.length > 0, go: () => this.point('#fab', 'ここを押すと、書けます') },
      { id: 'sanpo', first: 1, on: sp, t: 'さんぽを、記録する', d: '下の「さんぽ」を押して歩くと、通った道が線で のこります。',
        ok: ws.some(w => w.trk) || !!Rec.st, go: () => this.point('#recBtn', 'ここを押すと、さんぽ がはじまります') },
      { id: 'shashin', t: '写真を、付ける', d: (sp ? '＋ の「撮る」「写真を選ぶ」。' : '＋ の「写真を選ぶ」。') + 'Instagram・X は「…」から、リンクで。',
        ok: ns.some(pic), go: () => this.writer(sp ? '#fCam' : '#fPick', sp ? 'ここで、すぐカメラ' : 'ここで、写真を選べます') },
      { id: 'yotta', t: '寄ったところを、付ける', d: '＋ の「寄ったところ」で、近くのお店や駅を押すだけ。',
        ok: ns.some(n => n.s), go: () => this.writer('#fShopT', 'ここで、近くのお店や駅が並びます') },
      { id: 'furikaeru', t: '一日を、ふりかえる', d: 'ノート → 散歩 で、その日をたどったり、書いたり。',
        ok: ws.some(w => w.title || w.sum) || !!g.tadoru, go: () => this.day() },
      { id: 'home', on: e.phone, t: 'ホーム画面に、置く', d: e.ios ? 'アプリのように開けて、記録も消えなくなります（iPhone）。' : 'アプリのように開けて、記録も消えにくくなります。',
        ok: e.standalone, go: () => this.setting(env().standalone || $('#a2hsBox').hidden ? '#mWhere' : '#a2hsBox') },
      { id: 'backup', t: 'バックアップする', d: (sp ? 'スマホを' : '端末を') + '替えても、なくしても、写真ごと元どおりに。',
        ok: lastOut > 0, go: () => this.setting('#mBackup') }
    ].filter(x => x.on !== false);
  },
  dots(box, its) { box.innerHTML = ''; its.forEach(x => box.appendChild(el2('i', x.ok ? 'on' : ''))); },
  entry() {   // the top of 設定
    const its = this.items(), n = its.filter(x => x.ok).length;
    this.dots($('#gEntryDots'), its);
    $('#gEntrySub').textContent = n === its.length ? 'ぜんぶ、色がつきました' : `やってみたことに、色がつきます　${n} / ${its.length}`;
  },
  render() {
    const its = this.items(), seen = this.get().seen || [], done = its.filter(x => x.ok), next = its.find(x => !x.ok);
    const lead = $('#gLead'); lead.textContent = '';
    lead.appendChild(document.createTextNode(next ? 'やってみたことに、色がつきます。' : 'ぜんぶ、色がつきました。'));
    lead.appendChild(el2('small', '', next ? 'ぜんぶ やらなくて大丈夫です。' : 'あとは、歩くだけです。'));
    this.dots($('#gDots'), its); $('#gCount').textContent = `${done.length} / ${its.length}`;
    const list = $('#gList'); list.innerHTML = '';
    [['まずは', its.filter(x => x.first)], ['なれてきたら', its.filter(x => !x.first)]].forEach(([h, xs]) => {
      list.appendChild(el2('div', 'gSec', h));
      xs.forEach(x => {
        const b = el2('button', 'gIt' + (x.ok ? ' done' : '') + (x === next ? ' next' : '') + (x.ok && !seen.includes(x.id) ? ' new' : ''));
        b.type = 'button'; b.dataset.id = x.id;
        b.appendChild(el2('span', 'm', x.ok ? '✓' : ''));
        const tx = el2('span', 'tx');
        if (x === next) tx.appendChild(el2('span', 'nl', 'つぎは、これ'));
        tx.appendChild(el2('b', '', x.t)); tx.appendChild(el2('span', 'dd', x.d)); b.appendChild(tx);
        b.appendChild(x === next ? el2('span', 'try', 'やってみる') : el2('span', 'nx', '›'));
        b.setAttribute('aria-label', x.t + (x.ok ? '（できました）' : '') + '。' + x.d);
        b.onclick = () => { closePanel('guide'); setTimeout(x.go, 260); };
        list.appendChild(b);
      });
    });
    this.put({ seen: done.map(x => x.id) });   // coloured now: no pop next time
  },
  open() {
    if ($('#modal').classList.contains('open')) closePanel('modal', true);
    $('#guidePill').hidden = true; this.unpoint();
    this.render(); $('#guide').classList.add('open'); document.body.classList.add('guide-open');
    $('#guide .card').scrollTop = 0;
  },
  point(sel, text) {   // an orange ring round the button and a word over it; it never takes the touch
    this.unpoint();
    const el = typeof sel === 'string' ? $(sel) : sel;
    if (!el || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') { toast(text, 3200); return; }   // not on the screen: say it instead
    if (el.closest('.panel, .card')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect(), pad = 6, ring = $('#gRing'), tip = $('#gTip');
    Object.assign(ring.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px', borderRadius: Math.min(30, r.height / 2 + pad) + 'px' });
    tip.textContent = text; ring.hidden = false; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight, cx = Math.max(12 + w / 2, Math.min(W - 12 - w / 2, r.left + r.width / 2)), up = r.top - pad - h - 14 > 8;
    tip.classList.toggle('below', !up);
    Object.assign(tip.style, { left: cx + 'px', top: (up ? r.top - pad - h - 12 : r.bottom + pad + 12) + 'px' });
    tip.style.setProperty('--tx', Math.round(r.left + r.width / 2 - (cx - w / 2)) + 'px');
    const off = () => this.unpoint();
    this.off = off; clearTimeout(this.t); this.t = setTimeout(off, 6000);
    setTimeout(() => { if (this.off === off) { addEventListener('pointerdown', off, true); addEventListener('resize', off); } }, 0);
    setTimeout(() => { if (this.off === off) addEventListener('scroll', off, true); }, 400);   // after its own scrollIntoView has settled
  },
  unpoint() {
    clearTimeout(this.t); $('#gRing').hidden = true; $('#gTip').hidden = true;
    if (this.off) { removeEventListener('pointerdown', this.off, true); removeEventListener('resize', this.off); removeEventListener('scroll', this.off, true); this.off = null; }
  },
  writer(sel, text) {   // ＋, then point inside the page that opens
    plus(); let n = 0; clearInterval(this.w);
    this.w = setInterval(() => {
      if (document.body.classList.contains('composing') && $('#sheet').classList.contains('open')) { clearInterval(this.w); setTimeout(() => this.point(sel, text), 520); }
      else if (++n > 48) clearInterval(this.w);   // no place yet (a question about the location is up): leave it
    }, 250);
  },
  day() {   // the latest day's page, and its この日のことを書く
    const d = walkDays()[0];
    if (!d) { openDrawer('walks'); return; }
    openWalk(d); setTimeout(() => this.point($('#wBody .wrow button'), 'ここで、この日のことを書けます'), 650);
  },
  setting(sel) {
    $('#bData').onclick();
    setTimeout(() => { if (sel === '#a2hsBox') return toA2hs(); const a = $(sel); a.scrollIntoView({ block: 'start', behavior: 'smooth' }); a.classList.remove('flash'); void a.offsetWidth; a.classList.add('flash'); }, 300);
  },
  day0() {   // the first day there is anything
    let d = '9999-99-99';
    for (const n of Store.notes.values()) if (n.d && n.d < d) d = n.d;
    for (const p of Store.places.values()) if (p.v && p.u) { const x = dayOf(p.u); if (x < d) d = x; }
    return d;
  }
};
function guidePill() {   // once, from the second day, after the other cards: what there is to try (true when it came out)
  const p = $('#guidePill'); if (!p || !p.hidden) return false;
  if (Guide.get().card) return false;
  const its = Guide.items(), left = its.filter(x => !x.ok).length;
  if (!left || left === its.length) return false;   // all done, or nothing yet
  if (Guide.day0() >= today()) return false;   // the first day has its own cards
  if (Notice.busy() || Notice.out()) return false;   // busy, or another card is out: Notice asks again
  Guide.put({ card: 1 });
  const t = $('#guideTxt'); t.textContent = '';
  t.appendChild(el2('b', '', 'このアプリで、できること')); t.appendChild(document.createElement('br'));
  t.appendChild(document.createTextNode(`あと ${left}つ あります。ぜんぶ でなくて大丈夫です。`));
  p.hidden = false; return true;
}
$('#gOpen').onclick = () => Guide.open();
$('#guideGo').onclick = () => Guide.open();
$('#guideLater').onclick = () => { $('#guidePill').hidden = true; toast('設定のいちばん上の「使い方」から、いつでも見られます', 3200); Next.soon(300); };
$('#guide').addEventListener('click', e => { if (e.target.id === 'guide') closePanel('guide'); });
async function photoInfo() {
  const es = (await Thumbs.entries()).filter(([, v]) => v.d);
  exportThumbs = {}; exportSmall = {}; let big = 0, small = 0;
  for (const [k, v] of es) { exportThumbs[k] = v.d; big += v.d.length; const sm = v.s || (v.d.length <= 20000 ? v.d : null); if (sm) { exportSmall[k] = sm; small += sm.length; } }
  const yet = await unbackedPhotos();
  const when = lastOut ? `最後のバックアップ：${mdj(lastOut)}。${yet ? `まだの写真が ${yet} 枚あります。` : ''}` : (es.length ? 'まだ一度もバックアップしていません。' : '');
  const inGroup = typeof GR !== 'undefined' && GR.anyOn();   // v2.23.1: since 2.19 a shared memo's photos go small to the group, so say so
  $('#mPhotos').textContent = `この端末の写真 ${es.length} 枚（約 ${MB(big)}）。` + (inGroup ? '自分だけのメモの写真は、どこにも送りません。グループに共有したメモの写真だけ、小さくして（1枚0.1MBほど）グループの人に送っています。' : '写真はどこにも送らず、この端末の中だけに置いています。') + when;
  const o = $('#mPics').options; o[0].textContent = `写真もいっしょに（約 ${MB(big)}）`; o[1].textContent = `写真は小さくして（約 ${MB(small)}）`;
  for (const [k, v] of es) if (!exportSmall[k]) Thumbs.small(k).then(sm => { if (sm) exportSmall[k] = sm; });   // old backups without a small copy
}
$('#verTxt').textContent = `SANPO LOG v${VERSION}（${VERSION_DATE}）`;
$('#bData2').onclick = () => $('#bData').onclick();
$('#bData').onclick = () => {
  const sp = W < 720;
  $('#mShare').textContent = 'バックアップする（保存先を選ぶ）';
  $('#mDown').textContent = sp ? 'この端末にダウンロード' : 'バックアップする';
  $('#mDown').classList.toggle('ghost', sp);
  photoInfo();
  if (FB.enabled() && !FB.sdk) FB.load().then(() => Sync.paint()).catch(() => {});
  Sync.paint();
  whereText(); a2hsText(); Guide.entry();
  $('#mText').value = '';
  $('#modal').classList.add('open');
};
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closePanel('modal'); });
$('#mDown').onclick = () => {
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([exportJSON()], { type: 'application/json' }));
    a.download = `sanpo-log-${today()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    toast('バックアップしました（保存されない場合は「コピー」を）'); exported();
  } catch (e) { toast('この環境では保存できません。「コピー」を使ってください'); }
};
$('#mCopy').onclick = async () => {
  const s = exportJSON();
  try { await navigator.clipboard.writeText(s); toast('コピーしました'); exported(); }
  catch (e) { $('#mText').value = s; $('#mText').select(); toast('下の欄を選択してコピーしてください'); }
};
function importText(s) {
  try {
    const o = JSON.parse(s);
    if (!o || (typeof o.r !== 'object' && typeof o.notes !== 'object' && typeof o.places !== 'object')) throw 0;
    const n = Store.absorb(o);
    Store.commit();   // the memos first: they are kept even if a photo can't be
    toast(Store.newer ? `メモ ${n} 件を戻しました（新しいアプリで作られた記録です。アプリを開き直すと、すべて読めます）` : `バックアップから、メモ ${n} 件を戻しました`, 4000);
    if (o.thumbs && typeof o.thumbs === 'object') (async () => {   // v2.39.0: photos join the ones already here (same name = the same photo); none here is removed
      let got = 0, lost = 0;
      for (const [id, d] of Object.entries(o.thumbs)) if (/^t[a-z0-9]{6,40}$/.test(id) && /^data:image\//.test(d)) { if (await Thumbs.put(id, d)) got++; else lost++; }
      if (got) refreshPanels();
      if (lost) toast(Thumbs.full ? `この端末の空きが足りず、写真 ${lost} 枚を戻せませんでした（メモは戻しています）` : `写真 ${lost} 枚を戻せませんでした（メモは戻しています）`, 6000);
    })(); closePanel('modal');
  } catch (e) { toast('読み込めませんでした（形式を確認してください）'); }
}
$('#mShare').onclick = async () => {
  try {
    const file = new File([exportJSON()], `sanpo-log-${today()}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'SANPO LOG' }); toast('バックアップしました'); exported(); }
    else $('#mDown').click();
  } catch (e) { if (e && e.name !== 'AbortError') toast('送れませんでした。「この端末にダウンロード」を使ってください'); }
};
let dragN = 0;
addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragN++; $('#drop').classList.add('on'); } });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#drop').classList.remove('on'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault(); dragN = 0; $('#drop').classList.remove('on');
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (f) f.text().then(t => /\.gpx$/i.test(f.name) || /<gpx[\s>]/.test(t.slice(0, 2000)) ? importGPX(t) : importText(t));
});
$('#mFile').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(importText); e.target.value = ''; };
$('#mPaste').onclick = () => importText($('#mText').value);

$('#ghConnect').onclick = async () => {
  const t = $('#ghToken').value.trim();
  if (!t) { toast('合鍵を貼り付けてください'); return; }
  $('#ghConnect').disabled = true; $('#ghConnect').textContent = '確認中…';
  const ok = await Sync.connect(t, $('#ghRepo').value);
  $('#ghConnect').disabled = false; $('#ghConnect').textContent = '接続する';
  if (ok) { $('#ghToken').value = ''; toast('GitHubと同期しました'); }
};
$('#ghNow').onclick = () => Sync.run();
$('#fbIn').onclick = () => {
  if (!FB.sdk) { toast('準備しています…もう一度押してください'); FB.load().catch(() => toast('Firebaseを読み込めませんでした')); return; }
  FB.signIn().catch(e => { FB.msg = e && e.code === 'auth/popup-closed-by-user' ? '' : 'ログインできませんでした（' + (e && e.code || 'error') + '）'; Sync.paint(); });
};
$('#fbOut').onclick = () => { FB.signOut(); toast('ログアウトしました（記録はこの端末に残っています）'); };
$('#grHomeAdd').onclick = async () => {   // 家の町 (v2.28.0): where you are now
  const b = $('#grHomeAdd'); if (b.disabled) return; b.disabled = true;
  try {
    const r = await locate();
    if (r.key[0] !== 't') { toast('町まで分かりませんでした。電波のいい所で、もう一度'); return; }
    Store.setHome(r.key, true); homePaint(true); toast(`${r.name} を、家の町にしました`, 3200);
  } catch (e) { geoErr(e, () => $('#grHomeAdd').click()); }
  finally { b.disabled = false; }
};
$('#grMake').onclick = async () => {
  const name = $('#grName').value.trim();
  if (!name) { $('#grName').focus(); toast('グループ名を入れてください'); return; }
  $('#grMake').disabled = true;
  try { await GR.create(name); $('#grName').value = ''; toast(`グループ「${name}」を作りました。招待リンクを送りましょう`, 3600); }
  catch (e) { toast(e && e.code === 'too-many' ? `グループは${GMAX}つまでです` : '作れませんでした（' + (e && e.code || 'error') + '）'); }
  finally { $('#grMake').disabled = false; }
};
$('#grInvite').onclick = async () => {
  const G = GR.boxG(); if (!G || !G.on()) return;
  const url = G.link(), text = `散歩の地図「${G.g.name}」に招待します。開いて「参加する」を押してください。`;
  if (navigator.share && (W < 720 || H < 520)) { try { await navigator.share({ title: 'SANPO LOG', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text + '\n' + url); toast('招待リンクをコピーしました。LINEやメールに貼って送ってください', 3600); }
  catch (e) { $('#mText').value = text + '\n' + url; $('#mText').select(); toast('下の欄の招待リンクをコピーして送ってください', 3600); }
};
$('#grLeave').onclick = () => {
  const b = $('#grLeave');
  if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '本当に抜ける？'; setTimeout(() => { b.classList.remove('arm'); b.textContent = 'このグループを抜ける'; }, 3000); return; }
  b.classList.remove('arm'); b.textContent = 'このグループを抜ける';
  GR.leave(GR.boxG()).catch(() => toast('抜けられませんでした。少しあとで試してください'));
};
$('#grGName').onchange = () => {
  const G = GR.boxG(), v = $('#grGName').value.trim(); if (!v || !G || !G.on() || v === G.g.name) return;
  G.renameGroup(v).then(() => toast(`グループ名を「${v}」にしました（タグも #${normTag(v)} になります）`, 3600)).catch(() => toast('変えられませんでした'));
};
$('#grMyName').onchange = () => { const G = GR.boxG(), v = $('#grMyName').value.trim(); if (v && G && G.on()) G.rename(v).then(() => toast('表示名を変えました')).catch(() => toast('変えられませんでした')); };
$('#gvMe').onclick = () => { GR.view = 'me'; GR.saveView(); groupIndex(); paintGroup(); changed(); };
$('#joinOk').onclick = () => {
  const gid = GR.pending(); if (!gid) return closePanel('join');
  if (FB.user) return GR.doJoin(gid);
  if (!FB.sdk) { toast('準備しています…もう一度押してください'); FB.load().catch(() => toast('読み込めませんでした')); return; }
  try { localStorage.setItem('sanpo-join-ok', '1'); } catch (e) {}
  closePanel('join');
  FB.signIn().catch(e => { try { localStorage.removeItem('sanpo-join-ok'); } catch (x) {} if (!(e && e.code === 'auth/popup-closed-by-user')) toast('ログインできませんでした'); setTimeout(() => GR.joinPending(), 300); });
};
$('#joinNo').onclick = () => { GR.clearPending(); closePanel('join'); };
$('#join').addEventListener('click', e => { if (e.target.id === 'join') closePanel('join'); });
$('#fbNow').onclick = () => FB.push();
$('#ghOff').onclick = () => { Sync.off(); toast('この端末の接続を解除しました（記録はこの端末に残っています）'); };
addEventListener('visibilitychange', () => {
  if (!Sync.on()) return;
  if (document.visibilityState === 'visible') { if (Date.now() - Sync.last > 20000) Sync.soon(0); }
  else if (Sync.t) Sync.soon(0);   // leaving the page with unsent changes: send now
});
addEventListener('online', () => { Sync.soon(0); FB.soon(0); });
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && FB.t) FB.soon(0); });

async function delNoteUndo(n) {   // けす: gone at once, with 5 seconds to take it back (photos too)
  editing = null;
  const keep = { ...n }, pics = [], to = GR.sharedTo(n).map(G => G.g.name);
  for (const id of n.im || []) { try { const d = await Thumbs.src(id); if (d) pics.push([id, d, await Thumbs.small(id)]); } catch (e) {} }
  Store.delNote(n.id); Thumbs.del(n.im);
  toast(to.length ? `メモをけしました（${to.join('・')}からも）` : 'メモをけしました', 5200, ['もどす', () => {
    Store.deleted.delete('n:' + keep.id);
    for (const [id, d, sm] of pics) Thumbs.put(id, d, false, sm || undefined);
    Store.putNote(keep); toast('もどしました');
  }]);
}

/* v2.35.0 節目のごほうび — the 10th town (30, 50, 100 …), a first new 市・区 or 都道府県, a whole 市・区: each once, on this device.
   A card after the town fills in, gone at the next touch or in 5 s; never during さんぽ or over おかえり (the day's page keeps them).
   What was reached before (v2.35.0 came in, another device, a sync) is put down quietly. */
const MS_N = [10, 30, 50, 100, 200, 300, 500, 1000, 1500, 2000, 3000, 5000];
const Miles = {
  KEY: 'sanpo-ms', t: 0, ht: 0, pd: null, pend: null, at: null,
  got() { try { const o = JSON.parse(localStorage.getItem(this.KEY) || 'null'); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; } },
  put(o) { try { localStorage.setItem(this.KEY, JSON.stringify(o)); } catch (e) {} },
  now() {   // all that is reached now, the biggest first: a whole 市・区, a 都道府県, a 市・区, a number of towns
    const ks = [...IX.visited], towns = ks.filter(k => k[0] === 't').length;
    const mcs = uniq(ks.filter(k => k[0] === 't' || k[0] === 'm').map(k => k.slice(1, 6))), pcs = uniq(ks.map(k => k.slice(1, 3)));
    const out = [];
    for (const mc of mcs) { const ts = D.towns[mc]; if (ts && ts.length && ts.every(t => isV(t.k))) out.push({ id: 'a:' + mc, mc, n: ts.length }); }
    pcs.forEach(pc => out.push({ id: 'p:' + pc, pc, first: pcs.length < 2, cnt: pcs.length }));
    mcs.forEach(mc => out.push({ id: 'c:' + mc, mc, first: mcs.length < 2, cnt: mcs.length }));
    MS_N.filter(n => towns >= n).reverse().forEach(n => out.push({ id: 'n:' + n, n }));
    return out;
  },
  name(x) { return x.mc ? ((D.muni[x.mc] || {}).n || '') : x.pc ? ((D.prefInfo[x.pc] || {}).n || '') : ''; },
  check(quiet) {
    if (!D.japanFeats) return;
    const poke = msPoke; msPoke = null;
    let o = this.got(); const seed = !o; if (!o) o = {};
    const fresh = this.now().filter(x => !o[x.id]);
    if (!fresh.length) { if (seed) this.put(o); return; }
    const loud = !quiet && !seed && poke && Date.now() - poke.t < 4000 ? poke : null, d = today();
    const k = loud ? loud.ks[loud.ks.length - 1] : '';
    const mine = x => !!loud && (x.mc ? loud.ks.some(q => q.slice(1, 6) === x.mc) : x.pc ? loud.ks.some(q => q.slice(1, 3) === x.pc) : true);
    let show = null;
    for (const x of fresh) {
      const ok = mine(x) && !x.first;   // the first 市・区 and 都道府県 are あなたの1町目's
      o[x.id] = ok ? { d, k, nm: this.name(x) } : { s: 1 };
      if (ok && !show) show = x;
    }
    this.put(o);
    if (show) { this.pend = { x: show, k, t: Date.now(), first: true }; this.pop(show); clearTimeout(this.t); this.t = setTimeout(() => this.next(), 1400); }   // after the town fills in
  },
  /* v2.36.0: not over what was just touched — while a page, the writer, a sheet or 設定 is open the card waits, and comes when it closes
     (10 minutes at most; the day's page keeps it anyway). Meanwhile the count at the top glows once. During さんぽ and over おかえり it is not shown. */
  busy() {
    const b = document.body.classList;
    return ['sheet-open', 'wsheet-open', 'drawer-open', 'ig-open', 'composing'].some(c => b.contains(c)) || this.yr() || $('#modal').classList.contains('open') || $('#routeDlg').classList.contains('open') || $('#guide').classList.contains('open');
  },
  yr() { const c = $('#msCard'); return !c.hidden && c.classList.contains('yr') && c.classList.contains('in'); },   // v2.38.1: 「○年のさんぽ」 is up — a 節目 waits for it
  side() {   // PC, and only a page at the side is open (the map stays in view)
    const b = document.body.classList;
    return !b.contains('sp') && ['sheet-open', 'wsheet-open', 'drawer-open'].some(c => b.contains(c)) && !['ig-open', 'composing'].some(c => b.contains(c))
      && !$('#modal').classList.contains('open') && !$('#routeDlg').classList.contains('open') && !$('#guide').classList.contains('open');
  },
  next() {
    const p = this.pend; clearTimeout(this.t); if (!p) return;
    const b = document.body.classList, first = p.first;
    if (Date.now() - p.t > 600000 || b.contains('rec') || b.contains('first') || (first && welcomeDay)) { this.pend = null; return; }
    p.first = false;
    if (first && this.side() && !this.yr()) { this.pend = null; return this.show(p.x, p.k, true); }   // v2.37.0: PC — the page is at the side, the map is in view: now
    if (this.busy()) { this.t = setTimeout(() => this.next(), 800); return; }
    this.pend = null;
    if (first) this.show(p.x, p.k); else this.t = setTimeout(() => this.show(p.x, p.k), 450);   // after a wait: a breath once the page has gone
  },
  pop(x) {   // the count at the top that moved — 町, 市区町村 or 県 — glows once
    const el = $({ n: '#cT', a: '#cT', c: '#cM', p: '#cP' }[x.id[0]]); if (!el) return;
    const d = el.parentElement; setTimeout(() => { d.classList.add('pop'); setTimeout(() => d.classList.remove('pop'), 1800); }, 350);
  },
  show(x, k, side) {
    const b = document.body.classList;
    if (b.contains('rec') || b.contains('first') || welcomeDay || (side ? !this.side() || this.yr() : this.busy())) return;   // the day's page has it
    const c = $('#msCard'), body = c.querySelector('.msb'), nm = this.name(x); body.textContent = '';
    const [, mo, da] = today().split('-'), cnt = n => n < 10 ? `${n}つ` : String(n), br = () => document.createElement('br');
    if (x.id[0] === 'n') {
      body.appendChild(el2('div', 'big', String(x.n)));
      body.appendChild(el2('h3', '', `${x.n}の町を、歩きました。`));
      const p = el2('p', '', `${+mo}月${+da}日` + (k && k[0] === 't' ? `、${placeName(k)}で。` : '。')), nx = MS_N.find(n => n > x.n);
      if (nx) p.append(br(), 'つぎの節目は、', el2('b', '', String(nx)), 'の町。');
      body.appendChild(p);
    } else if (x.id[0] === 'a') {
      const h = el2('h3', 'lt', ''); h.append(`${nm}を、`, br(), 'ぜんぶ歩きました。'); body.appendChild(h);
      body.appendChild(el2('div', 'ct', `${x.n} / ${x.n} の町`));
      body.appendChild(el2('p', '', `${x.n}の町が、ぜんぶ あなたの色に。`));
    } else {
      const h = el2('h3', 'lt', ''); h.append('はじめての', br(), `${nm}。`); body.appendChild(h);
      body.appendChild(el2('p', '', (x.id[0] === 'c' ? '歩いた市や区が、' : '歩いた都道府県が、') + cnt(x.cnt) + 'になりました。'));
    }
    c.classList.remove('yr'); c.querySelector('.lb').lastChild.textContent = '節目';
    c.style.left = ''; c.style.top = ''; c.hidden = false;
    this.at = side ? k || '' : null; if (side) this.place(c, k);   // the map may still be moving to the town: applyView keeps it beside
    void c.offsetWidth; c.classList.add('in');
    clearTimeout(this.ht); this.ht = setTimeout(() => this.hide(), 5000);
    setTimeout(() => { if (this.pd || c.hidden) return; this.pd = () => this.hide(); document.addEventListener('pointerdown', this.pd, { capture: true, once: true }); }, 60);
  },
  place(c, k) {   // v2.38.0 PC: over the map, beside the town — above it if there is room, else under it; never on it
    const pg = ['#sheet', '#wsheet', '#drawer'].map(q => $(q)).find(e => e.classList.contains('open')), r = pg && pg.getBoundingClientRect();
    if (!r || r.left <= 360) return;
    c.style.left = (r.left / 2) + 'px';
    const t = k && document.querySelector(`#map path[data-k="${k}"]`), h = c.offsetHeight, w = c.offsetWidth, H = innerHeight, m = 72, g = 14;
    if (!t) { c.style.top = '70%'; return; }
    const R = t.getBoundingClientRect(), up = R.top - g - h, dn = R.bottom + g, cy = Math.min(Math.max((R.top + R.bottom) / 2 - h / 2, m), H - m - h);
    let x = r.left / 2 - w / 2, y;
    if (up >= m) y = up; else if (dn + h <= H - m) y = dn;
    else if (R.left - g - w >= 12) { x = R.left - g - w; y = cy; } else if (R.right + g + w <= r.left - 12) { x = R.right + g; y = cy; }
    else y = (R.top + R.bottom) / 2 < H / 2 ? H - m - h : m;   // a town bigger than the map: at the edge with the most of the map
    c.style.left = (x + w / 2) + 'px'; c.style.top = (y + h / 2) + 'px';
  },
  hide() {
    const c = $('#msCard'); clearTimeout(this.ht); this.at = null;
    if (this.pd) { document.removeEventListener('pointerdown', this.pd, { capture: true }); this.pd = null; }
    if (c.hidden) return;
    c.classList.remove('in'); setTimeout(() => { if (!c.classList.contains('in')) c.hidden = true; }, 220);
  },
  label(id, v) { const nm = (v && v.nm) || ''; return id[0] === 'n' ? `${id.slice(2)}の町` : id[0] === 'a' ? `${nm}を、ぜんぶ` : `はじめての ${nm}`; },
  hist() {   // v2.36.0 これまでの節目 (ノート → 散歩): newest first; each opens its day
    const o = this.got() || {}, rank = { a: 0, p: 1, c: 2, n: 3 };
    const ids = Object.keys(o).filter(id => o[id] && o[id].d && !o[id].s && rank[id[0]] != null).sort((a, b) => o[b].d.localeCompare(o[a].d) || rank[a[0]] - rank[b[0]] || +b.slice(2) - +a.slice(2));
    if (!ids.length) return null;
    const box = el2('div', 'msHist', ''), line = el2('div', 'msLine', '');
    box.appendChild(el2('div', 'lab', `これまでの節目　${ids.length}`));
    ids.forEach(id => {
      const v = o[id], [, mo, da] = v.d.split('-'), t = this.label(id, v), bt = document.createElement('button'); bt.type = 'button';
      bt.append(document.createElement('i'), t, el2('em', '', `${+mo}.${+da}`)); bt.setAttribute('aria-label', `${t}（${+mo}月${+da}日）`);
      bt.onclick = () => openWalk(v.d); line.appendChild(bt);
    });
    box.appendChild(line); return box;
  },
  chips(d, box) {   // この日、10の町 · はじめての 台東区 · 墨田区を、ぜんぶ
    box.textContent = '';
    const o = (d && this.got()) || {}, rank = { a: 0, p: 1, c: 2, n: 3 };
    let ids = Object.keys(o).filter(id => o[id] && o[id].d === d && !o[id].s && rank[id[0]] != null).sort((a, b) => rank[a[0]] - rank[b[0]] || +b.slice(2) - +a.slice(2));
    ids = ids.filter((id, i) => id[0] !== 'n' || ids.findIndex(x => x[0] === 'n') === i);   // of the numbers, the biggest that day
    ids.forEach(id => {
      const nm = o[id].nm || '', t = id[0] === 'n' ? `この日、${id.slice(2)}の町` : id[0] === 'a' ? `${nm}を、ぜんぶ` : `はじめての ${nm}`;
      const s = document.createElement('span'); s.appendChild(document.createElement('i')); s.appendChild(document.createTextNode(t)); box.appendChild(s);
    });
    box.hidden = !ids.length;
  }
};
/* v2.38.0 元日に1回だけ: 「2026年のさんぽ」 — in January, the first open shows last year on one card (only if there was a walk). 「ふりかえる」 opens 散歩. */
const Year = {
  KEY: 'sanpo-yr',
  sum(Y, days) {
    const ds = days.filter(d => d.startsWith(Y + '-')), a = new Date(Y, 0, 1).getTime(), b = new Date(Y + 1, 0, 1).getTime();
    const at = pl => pl.vd || pl.u, yr = (k, pl, c) => pl && pl.v && k[0] === c && at(pl) >= a && at(pl) < b;   // v2.38.2: the day it became 行った, when known
    const ts = [...Store.places].filter(([k, pl]) => yr(k, pl, 't')).map(([k]) => k);
    const ms = [...Store.places].filter(([k, pl]) => yr(k, pl, 'm')).map(([k]) => k);
    const mo = {}; ds.forEach(d => { const m = +d.slice(5, 7); mo[m] = (mo[m] || 0) + 1; });
    const best = Object.keys(mo).sort((x, y) => mo[y] - mo[x] || x - y)[0];
    return { Y, days: ds.length, towns: ts.length, munis: uniq([...ts, ...ms].map(k => k.slice(1, 6))).length, best: best ? +best : 0 };
  },
  due(t = today(), days = walkDays()) {   // v2.38.1: the card is owed this opening — then it is the opening's one card (Notice waits for the next)
    if (t.slice(5, 7) !== '01') return null;
    const Y = +t.slice(0, 4) - 1; let seen = null; try { seen = localStorage.getItem(this.KEY); } catch (e) {}
    if (seen === String(Y) || document.body.classList.contains('first')) return null;
    const s = this.sum(Y, days); return s.days || s.towns ? s : null;
  },
  check(t = today(), days = walkDays(), n = 0) {
    const s = this.due(t, days); if (!s) return;
    const b = document.body.classList, Y = s.Y;
    if (b.contains('rec') || welcomeDay || Miles.busy() || !$('#msCard').hidden) { if (n < 60) setTimeout(() => this.check(t, days, n + 1), 2000); return; }
    try { localStorage.setItem(this.KEY, String(Y)); } catch (e) {}
    this.show(s);
  },
  show(s) {
    const c = $('#msCard'), body = c.querySelector('.msb'); body.textContent = '';
    c.querySelector('.lb').lastChild.textContent = `${s.Y}年のさんぽ`; c.classList.add('yr');
    const h = el2('h3', 'yh', '');
    if (s.towns) h.append('1年で、町を ', el2('b', '', String(s.towns)), ' ぬりました'); else h.append('1年で、', el2('b', '', String(s.days)), '日 歩きました');
    body.appendChild(h);
    const row = el2('div', 'ys', '');
    [[s.days + '日', '歩いた日'], [String(s.munis), '市・区'], [s.best ? s.best + '月' : '—', 'よく歩いた月']].forEach(([v, l]) => { const d = el2('div', '', ''); d.append(el2('b', '', v), el2('span', '', l)); row.appendChild(d); });
    body.appendChild(row);
    const acts = el2('div', 'acts', ''), go = el2('button', 'btn', 'ふりかえる'), x = el2('button', 'btn ghost', 'とじる'); go.type = x.type = 'button';
    go.onclick = () => { Miles.hide(); openDrawer('walks'); }; x.onclick = () => Miles.hide();
    acts.append(go, x); body.appendChild(acts);
    body.appendChild(el2('p', 'yf', `${s.Y + 1}年も、いっしょに歩きましょう`));
    Miles.at = null; c.style.left = ''; c.style.top = ''; c.hidden = false; void c.offsetWidth; c.classList.add('in');
    clearTimeout(Miles.ht);   // it stays until it is closed
    setTimeout(() => { if (Miles.pd || c.hidden) return; Miles.pd = e => { if (!c.contains(e.target)) Miles.hide(); }; document.addEventListener('pointerdown', Miles.pd, { capture: true }); }, 60);   // v2.38.1: a tap inside doesn't use it up
  },
};
$('#msCard .x').onclick = () => Miles.hide();
