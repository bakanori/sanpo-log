"""SANPO LOG — the checks that run before every publish (GitHub Actions: .github/workflows/pages.yml).

If any check fails, the site is not published and the last good version stays online.
Run locally:  python3 tools/build_site.py && python3 tests/smoke_test.py   (needs: pip install playwright; python -m playwright install chromium)
Set CHROME=/path/to/chrome to use an installed Chrome instead of Playwright's own.
"""
import asyncio, os, re, subprocess, sys, time
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.environ.get('SITE', os.path.join(ROOT, '_site'))
PORT = int(os.environ.get('PORT', '8799'))
FAILS, PASSES = [], []

def said(e):   # a page error, with where it happened (the first lines of its stack)
    st = [l.strip() for l in (getattr(e, 'stack', '') or '').splitlines()[1:4]]
    return str(e) + (' @ ' + ' | '.join(st) if st else '')

def check(name, ok, got=None):
    (PASSES if ok else FAILS).append(name)
    print(('  ok   ' if ok else '  FAIL ') + name + ('' if ok else f'   got: {got!r}'))

INIT = """try { localStorage.setItem('sanpo-started', '1'); if (!localStorage.getItem('sanpo-guide')) localStorage.setItem('sanpo-guide', '{"card":1}'); } catch (e) {}   // 使い方's card: only in its own check
window.hexRgb = h => { const v = parseInt(h.slice(1), 16); return `rgb(${v >> 16}, ${v >> 8 & 255}, ${v & 255})`; };
window.__opened = []; window.open = u => { window.__opened.push(u); return null; };
window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => window.__clip, writeText: async () => {} } });"""
NO_FIREBASE = 'var firebaseConfig = null;'   # the checks never talk to the real cloud

async def page(b, phone, base):
    ctx = await b.new_context(viewport={'width': 393, 'height': 852} if phone else {'width': 1366, 'height': 860}, is_mobile=phone, has_touch=phone, accept_downloads=True)
    await ctx.add_init_script("try { localStorage.getItem('sanpo-yr') || localStorage.setItem('sanpo-yr', String(new Date().getFullYear() - 1)); } catch (e) {}")   # v2.38.1: in January, last year's card is not in the way (its own check sets it)
    await ctx.route('**/firebase-config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=NO_FIREBASE))
    await ctx.add_init_script(INIT)
    m = await ctx.new_page(); errs = []
    m.on('pageerror', lambda e: errs.append(said(e)))
    return ctx, m, errs

async def app(b, phone, base):
    tag = 'phone' if phone else 'pc'
    ctx, m, errs = await page(b, phone, base)
    await m.goto(base + '/index.html'); await m.wait_for_timeout(2500)
    v = await m.evaluate('VERSION')
    check(f'{tag}: opens (v{v})', bool(v) and await m.evaluate("() => document.querySelectorAll('#gPref path').length") >= 47)
    await m.goto(base + '/index.html#14204'); await m.wait_for_timeout(3500)
    n = await m.evaluate("() => document.querySelectorAll('#gCells path').length")
    check(f'{tag}: a city opens down to its towns', n > 100, n)
    # write a memo in a town
    await m.evaluate("() => jumpTo(D.towns['14204'].find(t => t.n === '小町二丁目').k)"); await m.wait_for_timeout(1500)
    await m.click('#fab'); await m.wait_for_timeout(500)
    w = await m.evaluate("() => [$('#sheet').classList.contains('writing'), $('#cWhen').textContent, $('#cWhere').textContent, [...document.querySelectorAll('#fTools .tl')].filter(b => b.offsetParent).map(b => b.textContent.replace(/ ▾/, '')), getComputedStyle($('#fab')).display]")
    tools = (['撮る'] if phone else []) + ['写真を選ぶ', '寄ったところ', '…']   # 撮る: a phone's camera (v2.22.0); …: the links and GPX (v2.34.0)
    check(f'{tag}: ＋ on a town\'s page: いつ・どこ on top, ' + '・'.join(tools), w == [True, '今日', '小町二丁目', tools, 'none'], w)
    await m.fill('#fText', 'テストの散歩 #テスト'); await m.click('#fSave'); await m.wait_for_timeout(900)
    r = await m.evaluate("() => { const x = [...Store.notes.values()].find(n => n.t.startsWith('テストの散歩')); return x && [placeName(x.k), x.tags, document.querySelectorAll('#sEntries .entry').length, $('#sheet').classList.contains('writing'), $('#sheet').classList.contains('open')]; }")
    check(f'{tag}: a memo is kept in its town, with its tag; back on the page', bool(r) and r[0] == '小町二丁目' and 'テスト' in r[1] and r[2] >= 1 and not r[3] and r[4], r)
    # なおす
    await m.evaluate("() => document.querySelector('#sEntries .entry .ed').click()"); await m.wait_for_timeout(300)
    r = await m.evaluate("() => [...document.querySelectorAll('.edit .ftools .tl')].map(b => b.textContent.split('：')[0].replace(/ \\d+/, ''))")
    check(f'{tag}: なおす has the same chips as writing (写真 · 日付 · 場所)', r == ['写真 ▾', '日付', '場所'], r)
    r = await m.evaluate("() => [...document.querySelectorAll('.edit .ePhotoBox .pbtns button')].map(b => b.textContent.trim())")
    check(f'{tag}: なおす → 写真: 撮る · 写真を選ぶ · Instagram・X', r == ['撮る', '写真を選ぶ', 'Instagram・X のリンクを貼る'], r)
    await m.fill('.edit .eT', 'テストの散歩（なおした）'); await m.evaluate("() => document.querySelector('.edit .eS').click()"); await m.wait_for_timeout(500)
    check(f'{tag}: なおす changes the memo', await m.evaluate("() => [...Store.notes.values()].some(n => n.t === 'テストの散歩（なおした）')"))
    # けす: gone at once, もどす within 5 seconds
    await m.evaluate("() => document.querySelector('#sEntries .entry .ed').click()"); await m.wait_for_timeout(300)
    await m.evaluate("() => document.querySelector('.edit .eDel').click()"); await m.wait_for_timeout(600)
    gone = await m.evaluate("() => ![...Store.notes.values()].some(n => n.t === 'テストの散歩（なおした）') && $('#toast').textContent.includes('もどす')")
    await m.click('#toast .tact'); await m.wait_for_timeout(600)
    check(f'{tag}: けす is at once, and もどす brings it back', gone and await m.evaluate("() => [...Store.notes.values()].some(n => n.t === 'テストの散歩（なおした）')"))
    # けす beside なおす (v2.17.0): always there, on a phone too; no sliding anywhere; もどす
    r = await m.evaluate("() => { const e = document.querySelector('#sEntries .entry.own'), k = e && e.querySelector('.acts .kesu'); return [!!k && getComputedStyle(k).display !== 'none' && getComputedStyle(k).opacity === '1' && k.getBoundingClientRect().width > 0, e ? [...e.querySelectorAll('.acts button')].map(b => b.textContent) : [], document.querySelectorAll('.swd, .swdel').length]; }")
    await m.click('#sEntries .entry.own .acts .kesu'); await m.wait_for_timeout(700)
    gone = await m.evaluate("() => ![...Store.notes.values()].some(n => n.t === 'テストの散歩（なおした）') && $('#toast').textContent.includes('もどす')")
    await m.click('#toast .tact'); await m.wait_for_timeout(600)
    check(f'{tag}: けす beside なおす, always there (no sliding); もどす', r[0] and r[1][-2:] == ['なおす', 'けす'] and r[2] == 0 and gone and await m.evaluate("() => [...Store.notes.values()].some(n => n.t === 'テストの散歩（なおした）')"), [r, gone])
    # v2.24.0: a memo reads words first — when, the words, photos, 寄ったところ, tags — and its buttons are one row at the bottom, all alike, no word broken
    r = await m.evaluate("""() => { const e = document.querySelector('#sEntries .entry.own'); if (!e) return null;
      const kids = [...e.children].map(c => c.className.split(' ')[0]), bs = [...e.querySelectorAll('.acts button')];
      return [kids, bs.map(b => b.textContent), new Set(bs.map(b => Math.round(b.getBoundingClientRect().top))).size,
        bs.every(b => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().height <= 46), bs.map(b => getComputedStyle(b).borderTopWidth).every(w => w === '0px')]; }""")
    ok = bool(r) and r[0][0] == 'meta' and r[0][-1] == 'acts' and r[0].index('t') < r[0].index('acts') and r[1][-3:] == ['写真を足す', 'なおす', 'けす'] and r[2] == 1 and r[3] and r[4]
    check(f'{tag}: a memo reads words first; its buttons are one row at the bottom, all alike', ok, r)
    # an Instagram link pasted into the memo becomes a photo mark
    await m.evaluate("() => { plus(); const e = new Event('paste', { bubbles: true, cancelable: true }); e.clipboardData = { getData: () => 'https://www.instagram.com/p/TEST12345/' }; $('#fText').dispatchEvent(e); }"); await m.wait_for_timeout(400)
    check(f'{tag}: a pasted Instagram link becomes a photo (and its button comes out of …)', await m.evaluate("() => parseLinks($('#fLinks').value).length === 1 && $('#fLinkT').textContent === 'Instagram・X のリンク 1' && $('#fTools').classList.contains('more') && !!$('#fLinkT').offsetParent"))
    # 撮る (v2.22.0): the camera at once (capture), one shot; it keeps its file → one line offers スマホのアルバムにも保存 (the phone's share screen)
    r = await m.evaluate("""async () => {
      const real = HTMLInputElement.prototype.click, catchFile = fn => { let g = null; HTMLInputElement.prototype.click = function () { if (this.type === 'file') g = this; else real.call(this); }; fn(); HTMLInputElement.prototype.click = real; return g; };
      const got = catchFile(() => $('#fCam').click()), a = [!!got && got.getAttribute('capture') === 'environment', !!got && !got.multiple];
      const c = document.createElement('canvas'); c.width = 1200; c.height = 900; c.getContext('2d').fillRect(0, 0, 1200, 900);
      const f = new File([await new Promise(r => c.toBlob(r, 'image/jpeg', .9))], 'image.jpg', { type: 'image/jpeg' }), dt = new DataTransfer(); dt.items.add(f);
      got.files = dt.files; got.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 1500));
      let shared = null; navigator.canShare = () => true; navigator.share = async o => { shared = o; };
      const note = $('#fCamNote'); a.push(formThumbs.length, !!note && note.textContent.includes('アプリの中だけ'));
      if (note) note.querySelector('button').click(); await new Promise(r => setTimeout(r, 200));
      a.push(!!shared && shared.files.length === 1 && shared.files[0].size === f.size);
      const pick = catchFile(() => $('#fPick').click()); a.push(!!pick && !pick.hasAttribute('capture') && pick.multiple);
      formThumbs = []; paintFormThumbs(); a.push(!$('#fCamNote')); return a; }""")
    check(f'{tag}: 撮る opens the camera at once (one shot); the shot is in, with スマホのアルバムにも保存 (its whole file, by the share screen); 写真を選ぶ opens the photos', r == [True, True, 1, True, True, True, True], r)
    # 近くの場所 (v2.23.0): 寄ったところ opens only that, with the places near the memo (OpenStreetMap via Photon) and my own from before; one press puts it on
    r = await m.evaluate("""async () => {
      const k = D.towns['14204'].find(t => t.n === '小町二丁目').k, P = [35.3215, 139.5520], F = (n, key, v, a, b) => ({ geometry: { coordinates: [P[1] + b, P[0] + a] }, properties: { name: n, osm_key: key, osm_value: v } });
      const FIX = { features: [F('カフェ小町', 'amenity', 'cafe', .0003, .0002), F('駐車場A', 'amenity', 'parking', .0001, .0001), F('鎌倉駅', 'building', 'train_station', .0006, .0004), F('鎌倉', 'railway', 'station', .0006, .0005),
        F('道', 'highway', 'footway', .0001, 0), F('和菓子屋', 'shop', 'confectionery', -.0004, .0001), F('遠くの寺', 'amenity', 'place_of_worship', .01, .01)] };
      const real = window.fetch; let calls = 0;
      window.fetch = async (u, o) => String(u).includes('photon.komoot.io') ? (calls++, await new Promise(r => setTimeout(r, 50)), new Response(JSON.stringify(FIX), { headers: { 'Content-Type': 'application/json' } })) : real(u, o);
      Store.putNote({ id: 'nearb', k, d: '2026-11-01', at: '10:00', t: '前の店', s: { n: '前の店' }, loc: [P[0] + .0002, P[1] + .0003, 8] });
      setFormLoc([P[0], P[1], 10]); $('#fShopT').click();
      const wait = [$('#fShopT').getAttribute('aria-expanded'), $('#fWhereBox').querySelectorAll('.ng.wait .nsk').length];   // v2.23.1: the room is kept while they come; 寄ったところ is dark while open
      await new Promise(r => setTimeout(r, 700));
      const box = $('#fWhereBox'), groups = () => [...box.querySelectorAll('.ng')].map(g => [g.querySelector('.nk').textContent, [...g.querySelectorAll('.np')].map(b => b.firstChild.textContent)]);
      const a = [box.classList.contains('shoponly'), getComputedStyle($('#fScope')).display === 'none', groups()];
      [...box.querySelectorAll('.np')].find(b => b.firstChild.textContent === '和菓子屋').click(); await new Promise(r => setTimeout(r, 900));
      a.push([formShop && formShop.n, !!formShop && /google\.com\/maps\/search/.test(formShop.u), !!formLoc && Math.abs(formLoc[0] - (P[0] - .0004)) < .00001]);
      box.querySelector('.shx').click(); await new Promise(r => setTimeout(r, 600));
      a.push(box.querySelectorAll('.np').length, calls);
      window.fetch = async (u, o) => String(u).includes('photon.komoot.io') ? Promise.reject(new TypeError('offline')) : real(u, o);
      setFormLoc([P[0] + .003, P[1] + .003, 10]); box.classList.remove('open'); $('#fShopT').click(); await new Promise(r => setTimeout(r, 700));
      a.push(groups().map(g => g[0]), (box.querySelector('.ng.none .nc') || {}).textContent, wait);
      window.fetch = real; Store.delNote('nearb'); setFormLoc(null); $('#fText').value = ''; paintWbar(); box.classList.remove('open', 'shoponly'); return a; }""")
    ok = r[:2] == [True, True] and r[2] == [['前に寄ったところ', ['前の店']], ['近くの場所', ['カフェ小町', '和菓子屋', '鎌倉駅']]] and r[3] == ['和菓子屋', True, True] and r[4] == 4 and r[5] == 1 and r[6] == ['前に寄ったところ', '近くの場所'] and r[7] == 'いまは、近くの場所を出せませんでした' and r[8] == ['true', 8]
    check(f'{tag}: 寄ったところ → only that; the places near (nearest first, no parking / paths, one station), mine from before; one press puts it on; はずす brings them back; no signal: mine from before, and it says so; the room is kept while they come', ok, r)
    # a shop: the address finds the town
    r = await m.evaluate("async () => { const p = parseShop('喫茶テスト\\n日本、〒248-0006 神奈川県鎌倉市小町２丁目１０−１１\\nhttps://maps.app.goo.gl/test'); const k = await addrKey(p.a); return [p.n, p.u, k && placeName(k.key)]; }")
    check(f'{tag}: a copied shop finds its town', r == ['喫茶テスト', 'https://maps.app.goo.gl/test', '小町二丁目'], r)
    # ノート: its tabs; a place from it opens in the same panel with ‹ ノート, and ‹ brings ノート back as it was; × closes
    await m.evaluate("() => closePanel('sheet')"); await m.wait_for_timeout(400)
    await m.click('#bLog'); await m.wait_for_timeout(600)
    await m.click('#t_list'); await m.wait_for_timeout(300)
    await m.fill('#dFilter', '小町'); await m.wait_for_timeout(300)
    await m.evaluate("() => [...document.querySelectorAll('#dBody .li')].find(b => b.textContent.includes('小町二丁目')).click()"); await m.wait_for_timeout(1800)
    r = await m.evaluate("() => [['drawer', 'sheet', 'wsheet'].filter(id => $('#' + id).classList.contains('open')).join(), $('#sheet .back').hidden ? '' : $('#sheet .back').textContent.trim()]")
    check(f'{tag}: a place from ノート opens in the one panel, with ‹ ノート', r == ['sheet', '‹ ノート'], r)
    await m.click('#sheet .back'); await m.wait_for_timeout(600)
    check(f'{tag}: ‹ brings ノート back as it was', await m.evaluate("() => $('#drawer').classList.contains('open') && !$('#sheet').classList.contains('open') && dTab === 'list' && $('#dFilter').value === '小町'"))
    if not phone:
        check('pc: ノート is on the right, where the pages open', await m.evaluate("() => { const r = $('#drawer').getBoundingClientRect(); return Math.round(r.right) === innerWidth && r.left > innerWidth / 2; }"))
    await m.click('#drawer [data-close=drawer]'); await m.wait_for_timeout(500)
    check(f'{tag}: ノート closes with ×', await m.evaluate("() => !$('#drawer').classList.contains('open') && $('#bLog').textContent === 'ノート'"))
    if phone:
        r = await m.evaluate("""() => ['#bLog', '#fab', '#recBtn'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round((r.top + r.bottom) / 2), Math.round(r.width), Math.round(r.height)]; })""")
        check('phone: one row at the bottom — ノート · ＋ · さんぽ (＋ round, in the middle)', r[0][1] < r[1][0] and r[1][1] < r[2][0] and r[2][1] <= 393 and abs(r[0][2] - r[1][2]) <= 1 and abs(r[1][2] - r[2][2]) <= 1 and r[1][3] == r[1][4] >= 56, r)
    # backup: words in 設定, the card when photos wait
    await m.evaluate("() => $('#bData').onclick()"); await m.wait_for_timeout(600)
    w = await m.evaluate("() => [$('#mBackup h4').textContent, $('#mDown').textContent]")
    check(f'{tag}: 設定 says バックアップ', w[0] == 'バックアップ', w)
    # v2.23.1: the words say what really happens — where photos go (alone / in a group), この日のことが、まだ, and ✓ 行った as a state once there are memos
    r = await m.evaluate("""async () => { const a = [$('#mBackup p').textContent.startsWith('写真は、この端末の中だけ。') && !$('#mRest').open && !!$('#mRest #mFile')];
      await photoInfo(); a.push($('#mPhotos').textContent.includes('写真はどこにも送らず'));
      const o = GR.anyOn; GR.anyOn = () => true; await photoInfo(); a.push($('#mPhotos').textContent.includes('グループに共有したメモの写真だけ、小さくして')); GR.anyOn = o; await photoInfo();
      closePanel('modal'); await new Promise(r => setTimeout(r, 300));
      Store.putNote({ id: 'itta1', k: 'm14204', d: '2026-11-02', t: 'いった' }); selectByKey('m14204'); await new Promise(r => setTimeout(r, 700));
      const t = $('#sToggle'), cs = getComputedStyle(t); a.push([t.disabled, t.classList.contains('on'), cs.backgroundColor, cs.borderTopColor]);
      Store.delNote('itta1'); await new Promise(r => setTimeout(r, 300)); a.push(t.disabled); closePanel('sheet'); await new Promise(r => setTimeout(r, 300));
      openDrawer('walks'); await new Promise(r => setTimeout(r, 600)); a.push(($('#dBody .seg button[data-r="1"]') || {}).textContent || ''); closePanel('drawer'); await new Promise(r => setTimeout(r, 300));
      return a; }""")
    ok = r[:3] == [True, True, True] and r[3] == [True, True, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'] and r[4] is False and r[5].startswith('この日のことが、まだ')
    check(f'{tag}: the words say what happens — photos (alone / in a group), この日のことが、まだ; ✓ 行った is a state once there are memos', ok, r)
    # v2.25.0 記録を守る: on an iPhone in the browser, the home-screen card comes (twice at most), 設定 says whether the records are kept
    r = await m.evaluate("""async () => { const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
      const ua0 = Object.getOwnPropertyDescriptor(navigator, 'userAgent'); Object.defineProperty(navigator, 'userAgent', { get: () => IOS, configurable: true });
      const kept0 = kept; kept = false; localStorage.removeItem('sanpo-keep'); keepTries = 99; const a = [];
      const tidy = () => ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id)); tidy(); $('#okPill').hidden = true; $('#bkPill').hidden = true;
      await new Promise(r => setTimeout(r, 1200)); $('#keepPill').hidden = true; localStorage.removeItem('sanpo-keep');
      keepPill(); a.push([!$('#keepPill').hidden, $('#keepTxt').textContent.includes('7日開かない間に'), [...$('#keepPill').querySelectorAll('button')].every(b => b.getBoundingClientRect().height >= 44)]);
      $('#keepLater').click(); a.push($('#keepPill').hidden);
      keepPill(); a.push($('#keepPill').hidden);   // not again at once
      localStorage.setItem('sanpo-keep', JSON.stringify({ n: 1, at: launches - 3 })); keepPill(); a.push(!$('#keepPill').hidden);   // three openings later: once more
      $('#keepGo').click(); await new Promise(r => setTimeout(r, 700));
      a.push([$('#modal').classList.contains('open'), !$('#a2hsBox').hidden, $('#mSafe').classList.contains('warn'), $('#a2hsSteps').children.length, $('#a2hsBox').getBoundingClientRect().top < innerHeight]);
      closePanel('modal'); await new Promise(r => setTimeout(r, 1100)); a.push($('#keepPill').hidden);   // never a third time
      Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true }); safeText(); a.push($('#mSafe').textContent.startsWith('✓ この端末の記録は、守られています'));
      delete navigator.standalone; if (ua0) Object.defineProperty(navigator, 'userAgent', ua0); else delete navigator.userAgent;
      kept = kept0; keepTries = 0; return a; }""")
    ok = r[0] == [True, True, True] and r[1:4] == [True, True, True] and r[4] == [True, True, True, 3, True] and r[5] is True and r[6] is True
    check(f'{tag}: 記録を守る — the home-screen card comes twice at most; 設定 says whether the records are kept', ok, r)
    # v2.26.0 読める・押せる: on every main screen, no words under 12px, words at 4.5:1 or more (3:1 when large), and on a phone every place to press is 44px or more
    r = await m.evaluate("""async (phone) => {
      const lum = c => { const m = c.match(/[\\d.]+/g); if (!m) return null; const [r, g, b, a] = m.map(Number); const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return { L: .2126 * f(r) + .7152 * f(g) + .0722 * f(b), a: a === undefined ? 1 : a }; };
      const bgOf = e => { for (let x = e; x; x = x.parentElement) { const l = lum(getComputedStyle(x).backgroundColor); if (l && l.a > .5) return l; } return lum('rgb(255,255,255)'); };
      const vis = e => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > .3; };
      const bad = { small: [], low: [], taps: [] }; let texts = 0, taps = 0;
      const look = where => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), seen = new Set();
        while (w.nextNode()) { const t = w.currentNode, s = t.textContent.trim(), e = t.parentElement; if (!s || !e || seen.has(e) || !vis(e) || e.closest('svg')) continue; seen.add(e); texts++;
          const cs = getComputedStyle(e), fs = parseFloat(cs.fontSize), fg = lum(cs.color), bg = bgOf(e), cr = (Math.max(fg.L, bg.L) + .05) / (Math.min(fg.L, bg.L) + .05);
          if (fs < 12) bad.small.push(where + ':' + s.slice(0, 10) + ' ' + fs);
          if (cr < (fs >= 24 || (fs >= 18.66 && +cs.fontWeight >= 700) ? 3 : 4.5)) bad.low.push(where + ':' + s.slice(0, 10) + ' ' + cr.toFixed(2)); }
        if (!phone) return;
        document.querySelectorAll('button, a[href], input, select, textarea, summary').forEach(e => { if (!vis(e)) return; taps++; const r = e.getBoundingClientRect(); let wd = r.width, ht = r.height;
          for (const ps of ['::before', '::after']) { const a = getComputedStyle(e, ps); if (a.content === 'none' || a.position !== 'absolute') continue; const tp = parseFloat(a.top), bt = parseFloat(a.bottom), l = parseFloat(a.left), rt = parseFloat(a.right);
            if (!isNaN(tp) && !isNaN(bt)) ht = Math.max(ht, r.height - tp - bt); if (!isNaN(l) && !isNaN(rt)) wd = Math.max(wd, r.width - l - rt); }
          if (wd < 43.5 || ht < 43.5) bad.taps.push(where + ':' + (e.getAttribute('aria-label') || e.textContent || e.placeholder || e.tagName).trim().slice(0, 10) + ' ' + Math.round(wd) + 'x' + Math.round(ht)); });
      };
      const wait = ms => new Promise(r => setTimeout(r, ms)), tidy = () => ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      tidy(); $('#keepPill').hidden = true; $('#bkPill').hidden = true; $('#okPill').hidden = true; await wait(500); look('map');
      const n = [...Store.notes.values()].find(x => x.k && x.k[0] === 't' && x.t) || [...Store.notes.values()][0];
      selectByKey(n.k); await wait(900); look('place');
      tidy(); await wait(300);
      for (const t of ['list', 'walks', 'tags', 'photo']) { openDrawer(t); await wait(700); look('note-' + t); }
      tidy(); openWalk(n.d); await wait(900); look('day');
      tidy(); $('#bData').click(); await wait(700); look('settings');
      tidy(); if ($('#hlbar').classList.contains('on')) $('#hlbar button').click(); await wait(300);
      return [texts, taps, bad.small.slice(0, 5), bad.low.slice(0, 5), bad.taps.slice(0, 5)]; }""", tag == 'phone')
    ok = r[0] > 100 and not r[2] and not r[3] and not r[4]
    check(f'{tag}: 読める・押せる — no words under 12px, none too faint' + (', every place to press 44px' if tag == 'phone' else ''), ok, r)
    # v2.27.0 次は、となりの町: in a city with a walked town, the not-yet towns that touch one (3 at most), dotted on the map;
    # one press opens that town; not on a walk; × puts it away until one more town of the city is walked
    r = await m.evaluate("""async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), tidy = () => ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      tidy(); $('#keepPill').hidden = true; $('#bkPill').hidden = true; $('#okPill').hidden = true; localStorage.removeItem('sanpo-next-off');
      if (location.hash !== '#14204') { go('14204'); await wait(3000); }
      Next.sig = '?'; Next.update(); await wait(400);
      const a = [], rows = [...document.querySelectorAll('#nextList .nx')], T = townData, walked = T.towns.map((t, i) => isV(t.k) ? i : -1).filter(i => i >= 0);
      a.push([getComputedStyle($('#nextCard')).display !== 'none', rows.length >= 1 && rows.length <= 3, Next.pick().every(x => !isV(x.k) && walked.some(w => T.adj[w].has(x.i))), !!$('#nextEdge').getAttribute('d'), rows.filter(b => b.getClientRects().length).every(b => b.getBoundingClientRect().height >= 44)]);
      const k = Next.pick()[0].k; rows[0].click(); await wait(1300);
      a.push([$('#sheet').classList.contains('open'), !!S.sel && S.sel.key === k, getComputedStyle($('#nextCard')).display]);
      tidy(); await wait(800);
      Rec.st = { d: today(), t: Date.now(), segs: [[]] }; Rec.paint(); await wait(500);
      a.push(getComputedStyle($('#nextCard')).display);
      Rec.st = null; Rec.paint(); await wait(600);
      $('#nextX').click(); await wait(300);
      a.push([$('#nextCard').hidden, !$('#nextEdge').getAttribute('d')]);
      Store.setVisited(k, true); await wait(900);
      a.push(!$('#nextCard').hidden && !Next.pick().some(x => x.k === k));
      Store.setVisited(k, false); localStorage.removeItem('sanpo-next-off'); await wait(600);
      return a; }""")
    ok = r[0] == [True] * 5 and r[1][:2] == [True, True] and r[1][2] == 'none' and r[2] == 'none' and r[3] == [True, True] and r[4] is True
    check(f'{tag}: 次は、となりの町 — the not-yet towns that touch a walked one (3 at most), dotted; one press opens it; not on a walk; × puts it away until one more town', ok, r)
    # v2.29.0 線路と駅: only on the map of a city, only inside it — lines, stations; their names when close; nothing to press
    r = await m.evaluate("""async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      if (location.hash !== '#14204') { go('14204'); await wait(3000); }
      flyTo(fitView(D.muni['14204'].bb), 10); await wait(700);
      const a = [Rail.mc, !!$('#railLine').getAttribute('d'), Rail.sts.length > 3, getComputedStyle($('#railLine')).pointerEvents, getComputedStyle($('#railSt')).pointerEvents];
      a.push(document.querySelectorAll('#gLabel text.st').length);   // the whole city: no names yet
      const s = Rail.sts.find(x => x.n === '鎌倉') || Rail.sts[0];
      flyTo({ cx: s.x, cy: s.y, s: V.s / 6 }, 10); await wait(700);
      const names = [...document.querySelectorAll('#gLabel text.st')].map(t => t.textContent);
      a.push(names.length > 0 && names.every(n => n.endsWith('駅')), names.includes('鎌倉駅'));
      go('13101'); await wait(3500); flyTo({ cx: V.cx, cy: V.cy, s: 12 / (1113.2 * Math.cos(townData.towns[0].ll[1] * Math.PI / 180)) }, 10); await wait(700);   // v2.31.0: many stations: from afar (12 m a pixel) their dots wait
      const q = [Rail.sts.length > 20, $('#gTown').classList.contains('stq'), getComputedStyle($('#railSt')).display];
      const t = Rail.sts[0]; flyTo({ cx: t.x, cy: t.y, s: V.s / 5 }, 10); await wait(700); q.push($('#gTown').classList.contains('stq'), getComputedStyle($('#railSt')).display);
      a.push(q.join());
      go('14'); await wait(2500);
      a.push([Rail.mc, !!$('#railLine').getAttribute('d')]);
      go('14204'); await wait(2500);
      return a; }""")
    check(f'{tag}: 線路と駅 — only on the map of a city: its lines and stations (many: dots wait until close), names when close, nothing to press', r[:5] == ['14204', True, True, 'none', 'none'] and r[5] == 0 and r[6] and r[7] and r[8] == 'true,true,none,false,inline' and r[9] == [None, False], r)
    # v2.30.0 いま ここ: a bubble over where you are (it moves with the map, names keep clear, nothing to press); さっき ここ after 10 minutes
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      const t = D.towns['14204'][12], [x, y] = t.pts[0], keep = me;
      me = { lat: t.ll[1], lng: t.ll[0], acc: 20, x, y, t: Date.now() }; drawMe(); flyTo({ cx: x, cy: y, s: V.s / 4 }, 10); await wait(700);
      const box = () => $('#here span').getBoundingClientRect(), [sx, sy] = toScreen(x, y), b = box();
      const hit = [...document.querySelectorAll('#gLabel text')].some(e => { const q = e.getBoundingClientRect(); return q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top; });
      const a = [$('#here').hidden, $('#here b').textContent + '|' + ($('#here em').textContent === t.n), Math.abs(b.left + b.width / 2 - sx) < 2 && b.bottom < sy, getComputedStyle($('#here')).pointerEvents, hit];
      flyTo({ cx: V.cx + 40 * V.s, cy: V.cy, s: V.s }, 10); await wait(300);
      a.push(Math.abs(box().left + box().width / 2 - toScreen(x, y)[0]) < 2);   // moves with the map
      me.t = Date.now() - 11 * 6e4; placeHere(); a.push([$('#here b').textContent, $('#here').classList.contains('old')]);
      me = null; drawMe(); a.push($('#here').hidden);
      me = keep; drawMe(); return a; }""")
    check(f'{tag}: いま ここ — a bubble over where you are with its town, moving with the map, names keep clear, nothing to press; さっき ここ after 10 minutes', r == [False, 'いま ここ|true', True, 'none', False, True, ['さっき ここ', True], True], r)
    # v2.31.0 お知らせは開くたびに1枚まで: in order 記録を守る → バックアップ → おかえり → 月はじめ; the first with something to say, then none
    # until the next opening (back after 10 minutes); while writing or walking, it waits
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), real = [keepPill, backupPill, okaeriPill, monthPill], calls = [];
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      ['#keepPill', '#bkPill', '#okPill', '#monPill'].forEach(s => $(s).hidden = true);
      keepPill = () => { calls.push('keep'); return false; };
      backupPill = async () => { calls.push('backup'); $('#bkPill').hidden = false; return true; };
      okaeriPill = () => { calls.push('okaeri'); $('#okPill').hidden = false; return true; };
      monthPill = () => { calls.push('month'); $('#monPill').hidden = false; return true; };
      const a = [];
      try {
        Notice.done = false; await Notice.run(); a.push(calls.join());
        $('#bkPill').hidden = true; await Notice.run(); a.push(calls.join());   // put away: nothing more this opening
        Notice.away = Date.now() - 11 * 6e4; document.dispatchEvent(new Event('visibilitychange')); await wait(1500); a.push(calls.join());   // a new opening
        $('#bkPill').hidden = true; Notice.done = false; calls.length = 0; jumpTo(D.towns['14204'][4].k); await wait(900);
        await Notice.run(); a.push(calls.join() || 'waits');   // a page open: it waits
        closePanel('sheet'); await wait(1300); a.push(calls.join());   // closed: now
      } finally { [keepPill, backupPill, okaeriPill, monthPill] = real; ['#keepPill', '#bkPill', '#okPill', '#monPill'].forEach(s => $(s).hidden = true); Notice.done = true; }
      return a; }""")
    check(f'{tag}: お知らせは開くたびに1枚まで — 記録を守る → バックアップ → おかえり → 月はじめ, the first with something to say; the next opening again; waits while a page is open', r == ['keep,backup', 'keep,backup', 'keep,backup,keep,backup', 'waits', 'keep,backup'], r)
    # v2.32.0 さんぽ中、地図がついてくる: いま ここ near an edge → the map slides (same size); not right after a hand moved it; not with a page open
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [];
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true)); await wait(500);
      const real = Rec.st, realMe = me, mm = mapMoved;
      const at = (sx, sy) => { const [x, y] = toWorld(sx, sy), [lng, lat] = unproj(x, y); return { coords: { latitude: lat, longitude: lng, accuracy: 8 } }; };
      try {
        Rec.st = { d: today(), t: Date.now(), segs: [[]] };
        mapMoved = 0; const s0 = V.s; Rec.add(at(W - 12, H / 2)); await wait(1200);
        let [sx, sy] = toScreen(me.x, me.y); a.push(sx > 60 && sx < W - 60 && sy > 120 && sy < H - 120, Math.abs(V.s / s0 - 1) < 1e-6);
        mapMoved = Date.now(); Rec.add(at(W - 12, H / 2 + 40)); await wait(1200);
        [sx] = toScreen(me.x, me.y); a.push(sx > W - 30);
        mapMoved = 0; selectTown(0, false); await wait(900); Rec.add(at(W - 12, H / 2 - 40)); await wait(1200);
        [sx] = toScreen(me.x, me.y); a.push(sx > W - 30);
        closePanel('sheet', true); await wait(400);
      } finally { Rec.st = real; me = realMe; mapMoved = mm; Rec.save(true); Rec.paint(); drawRec(); drawMe(); }
      return a; }""")
    check(f'{tag}: さんぽ中、地図がついてくる — near an edge the map slides (same size); not right after a hand moved it, nor with a page open', r == [True, True, True, True], r)
    # v2.32.0 2本指で、写真だけ拡大: two fingers zoom the photo; one finger moves it while big; 「もとの大きさに」; a double tap in and back; the next photo comes at its own size
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [];
      const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d');
      g.fillStyle = '#8ab'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#c33'; g.fillRect(300, 250, 200, 100);
      const src = c.toDataURL('image/jpeg', .8); await Thumbs.put('tzoom1', src, false, src); await Thumbs.put('tzoom2', src, false, src);
      IG.open([{ img: 'tzoom1', cap: 'a' }, { img: 'tzoom2', cap: 'b' }], 0); await wait(900);
      const im = $('#ig .igImg'), r0 = im.getBoundingClientRect(), cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
      const pe = (t, id, x, y) => im.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: id === 1 }));
      const tap2 = async () => { for (let k = 0; k < 2; k++) { pe('pointerdown', 1, cx, cy); pe('pointerup', 1, cx, cy); await wait(120); } };
      pe('pointerdown', 1, cx - 30, cy); pe('pointerdown', 2, cx + 30, cy);
      for (let k = 1; k <= 6; k++) { pe('pointermove', 1, cx - 30 - 12 * k, cy); pe('pointermove', 2, cx + 30 + 12 * k, cy); }
      pe('pointerup', 1, cx - 102, cy); pe('pointerup', 2, cx + 102, cy); await wait(100);
      a.push(PZ.s > 2 && PZ.s <= 4, !$('#ig .igzoom').hidden, /scale\\(/.test(im.style.transform));
      const x1 = PZ.x; pe('pointerdown', 1, cx, cy); pe('pointermove', 1, cx + 40, cy); pe('pointerup', 1, cx + 40, cy);
      a.push(PZ.x > x1);
      $('#ig .igzoom').click(); await wait(50); a.push(PZ.s === 1, im.style.transform === '', $('#ig .igzoom').hidden);
      await tap2(); a.push(Math.round(PZ.s * 10) / 10); await tap2(); a.push(PZ.s);
      await tap2(); IG.step(1); await wait(600); a.push(PZ.s, $('#ig .igImg').style.transform, $('#ig .igzoom').hidden);
      closePanel('ig', true); await wait(300); a.push(PZ.el === null);
      await Thumbs.del(['tzoom1', 'tzoom2']);   // leave no practice photos (the backup card counts them)
      return a; }""")
    check(f'{tag}: 2本指で、写真だけ拡大 — zoom, move while big, もとの大きさに, double tap in and back, the next photo at its own size', r == [True, True, True, True, True, True, True, 2.5, 1, 1, '', True, True], r)
    # v2.36.0 節目は、ひと息ついたときに: 行った on a town's page makes the count at the top glow, and the card waits while the page is open,
    # then comes when it closes; one that waited over 10 minutes is let go (the day keeps it). これまでの節目 in ノート → 散歩: newest first,
    # each opens its day
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [];
      const tidy = () => ['sheet', 'wsheet', 'drawer', 'modal', 'guide'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true));
      tidy(); await wait(400); ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].forEach(s => $(s).hidden = true); $('#toast').classList.remove('show', 'act');
      if (location.hash !== '#14204') { go('14204'); await wait(3000); }
      const ms0 = localStorage.getItem('sanpo-ms'), places0 = new Map(Store.places), N0 = MS_N.slice(), c = $('#msCard'), pc = !document.body.classList.contains('sp'), side0 = Miles.side;
      try {
        localStorage.removeItem('sanpo-ms'); Miles.check(true); await wait(300);
        const T = [...IX.visited].filter(k => k[0] === 't').length, rest = () => townData.towns.filter(t => !isV(t.k));
        MS_N.splice(0, MS_N.length, T + 1, T + 2);
        const K = rest()[0].k; selectByKey(K); await wait(900); $('#sToggle').click(); await wait(800);
        a.push($('#cT').parentElement.classList.contains('pop'));
        await wait(1600);
        if (pc) { const R = c.getBoundingClientRect(), Q = document.querySelector(`#map path[data-k="${K}"]`).getBoundingClientRect(); const SL = $('#sheet').getBoundingClientRect().left, big = (Q.bottom - Q.top) * (Math.min(Q.right, SL) - Math.max(Q.left, 0)) > .4 * innerHeight * SL;   // a town bigger than the map can't be missed
          a.push(!c.hidden && R.right <= SL + 1 && R.left >= 0 && (big || R.bottom <= Q.top + 1 || R.top >= Q.bottom - 1 || R.right <= Q.left + 1 || R.left >= Q.right - 1), !Miles.pend); }   // v2.38.0: never on the town   // v2.37.0: PC — now, over the map
        else a.push(c.hidden, !!Miles.pend);
        closePanel('sheet'); await wait(1800);
        a.push(!c.hidden, !!c.querySelector('.big') && c.querySelector('.big').textContent === String(T + 1));
        Miles.hide(); await wait(300); Miles.side = () => false;   // the wait itself, on either
        selectByKey(rest()[0].k); await wait(900); $('#sToggle').click(); await wait(1700);
        a.push(c.hidden, !!Miles.pend); if (Miles.pend) Miles.pend.t -= 11 * 60000;
        closePanel('sheet'); await wait(1800); a.push(c.hidden, !Miles.pend);
        openDrawer('walks'); await wait(900);
        const h = document.querySelector('#drawer .msHist'), bs = h ? [...h.querySelectorAll('button')] : [];
        a.push(!!h && h.querySelector('.lab').textContent === 'これまでの節目　2', bs.map(b => b.childNodes[1].textContent).join('|') === `${T + 2}の町|${T + 1}の町`);
        const o0 = window.openWalk; let got = null; window.openWalk = d => { got = d; };
        try { if (bs[0]) bs[0].click(); } finally { window.openWalk = o0; }
        a.push(got === today());
        tidy(); await wait(300);
      } finally {
        MS_N.splice(0, MS_N.length, ...N0); Store.places = places0; Store.commit();
        if (ms0 == null) localStorage.removeItem('sanpo-ms'); else localStorage.setItem('sanpo-ms', ms0);
        Miles.side = side0; Miles.pend = null; Miles.hide(); await wait(500); tidy(); if (HL) setHighlight(null); await wait(300);
      }
      return a; }""")
    check(f'{tag}: 節目は、ひと息ついたときに — 行った makes the count glow, the card waits for the page to close, a long wait is let go; これまでの節目 in ノート → 散歩, newest first, opens its day', r == [True] * 12, r)
    # v2.38.0 元日に1回だけ: in January the first open shows last year on one card — its numbers, ふりかえる opens 散歩; once a year;
    # not outside January, not with no walk that year
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [];
      const tidy = () => ['sheet', 'wsheet', 'drawer', 'modal', 'guide'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true));
      tidy(); Miles.hide(); await wait(500); const c = $('#msCard'), y0 = localStorage.getItem('sanpo-yr'), D3 = ['2026-05-03', '2026-05-10', '2026-07-01', '2025-12-30'];
      try {
        localStorage.removeItem('sanpo-yr');
        Year.check('2027-02-01', D3); await wait(300); a.push(c.hidden);
        Year.check('2031-01-02', []); await wait(300); a.push(c.hidden && localStorage.getItem('sanpo-yr') == null);
        Year.check('2027-01-02', D3); await wait(400);
        const t = c.textContent, R = c.getBoundingClientRect();
        a.push(!c.hidden && c.classList.contains('yr') && t.includes('2026年のさんぽ') && t.includes('3日') && t.includes('5月') && t.includes('2027年も'));
        a.push(R.top >= 0 && R.bottom <= innerHeight && localStorage.getItem('sanpo-yr') === '2026');
        const go = [...c.querySelectorAll('.btn')].find(b => b.textContent === 'ふりかえる'); a.push(!!go && go.getBoundingClientRect().height >= 44);
        go.click(); await wait(900); a.push($('#drawer').classList.contains('open') && dTab === 'walks' && c.classList.contains('in') === false);
        tidy(); await wait(500);
        Year.check('2027-01-03', D3); await wait(400); a.push(c.hidden || !c.classList.contains('in'));
        // v2.38.1: a tap inside, then outside, closes it; Esc closes it; a 節目 waits for it; it is the opening's one card
        localStorage.removeItem('sanpo-yr'); Year.check('2027-01-02', D3); await wait(400);
        const tap = el => { const R = el.getBoundingClientRect(), o = { bubbles: true, clientX: R.left + 5, clientY: R.top + 5, pointerId: 1 }; el.dispatchEvent(new PointerEvent('pointerdown', o)); };
        tap(c.querySelector('.ys')); await wait(100); const up1 = c.classList.contains('in'); tap($('#map')); await wait(400); a.push(up1 && !c.classList.contains('in'));
        localStorage.removeItem('sanpo-yr'); Year.check('2027-01-02', D3); await wait(400);
        a.push(Year.due('2027-01-02', D3) === null);   // once shown, not owed again
        Miles.pend = { x: { id: 'n:10', n: 10 }, k: '', t: Date.now(), first: true }; Miles.next(); await wait(900); const kept = c.classList.contains('yr');
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(300); const shut = !c.classList.contains('in');
        await wait(1500); a.push(kept && shut && !c.hidden && !c.classList.contains('yr'));
        Miles.pend = null; Miles.hide(); await wait(400);
        localStorage.removeItem('sanpo-yr'); const d0 = Notice.done, o0 = Notice.out(); Notice.done = false; ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].forEach(q => $(q).hidden = true);
        const due0 = Year.due; Year.due = () => ({ Y: 2026 }); await Notice.run(); a.push(Notice.done && !Notice.out()); Year.due = due0; Notice.done = d0;
      } finally { if (y0 == null) localStorage.removeItem('sanpo-yr'); else localStorage.setItem('sanpo-yr', y0); Miles.hide(); tidy(); await wait(400); }
      return a; }""")
    check(f'{tag}: 元日に1回だけ — in January, last year on one card (its numbers); ふりかえる opens 散歩; once a year; not in February, not with no walk; a tap outside or Esc closes it, a 節目 waits for it, it is the opening\'s one card', r == [True] * 11, r)
    # v2.39.0 写真の点検: 8 photos when writing too (was 6); a full device keeps the memo's words and says so; an unreadable photo is told
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [];
      const c = document.createElement('canvas'); c.width = 400; c.height = 300; c.getContext('2d').fillRect(0, 0, 400, 300); const d = c.toDataURL('image/jpeg', .8);
      formThumbs = []; addFormPhotos(Array.from({ length: 10 }, () => ({ d, s: d }))); a.push(formThumbs.length === 8 && PIC_MAX === 8);
      $('#fPick').click(); await wait(100); a.push($('#toast').textContent.includes('8枚まで')); formThumbs = []; paintFormThumbs();
      const put0 = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { throw new DOMException('full', 'QuotaExceededError'); };
      let ids; try { ids = await saveThumbs([{ d, s: d }]); } finally { IDBObjectStore.prototype.put = put0; }
      a.push(ids.length === 0 && Thumbs.full && $('#toast').textContent.includes('空きが足りず') && $('#toast').textContent.includes('メモの文は、のこしています'));
      const id = Thumbs.newId(); a.push(await Thumbs.put(id, d, false, d) === true && await Thumbs.src(id) === d); await Thumbs.del([id]);
      return a; }""")
    check(f'{tag}: 写真の点検 — 8 photos when writing too; a full device keeps the memo and says so in Japanese; a stored photo reads back', r == [True] * 4, r)
    # v2.38.2 行った日を残す: the day a place became 行った is kept (vd) — through edits, a backup and sync — and 「○年のさんぽ」 counts by it
    r = await m.evaluate("""async () => { const a = [], places0 = new Map(Store.places);
      try {
        const k = townData.towns.find(t => !isV(t.k)).k, t0 = Date.now();
        Store.setVisited(k, true); const v1 = Store.places.get(k).vd; a.push(v1 >= t0 && v1 <= Date.now());
        Store.setHome(k, true); Store.setVisited(k, true); a.push(Store.places.get(k).vd === v1 && Store.places.get(k).u >= v1);
        a.push(cleanPlace(JSON.parse(JSON.stringify(Store.dump().places[k]))).vd === v1);
        Store.setVisited(k, false); a.push(!('vd' in Store.places.get(k)) && !('vd' in cleanPlace({ v: false, vd: 5 })));
        const d26 = new Date(2026, 5, 1).getTime(), d27 = new Date(2027, 0, 1, 12).getTime();
        Store.places.set(k, { ...Store.places.get(k), v: true, vd: d26, u: d27 });
        const s26 = Year.sum(2026, []), s27 = Year.sum(2027, []); Store.places.set(k, { ...Store.places.get(k), vd: undefined });
        const s26b = Year.sum(2026, []);
        a.push(s26.towns === s26b.towns + 1 && s27.towns >= 0 && Year.sum(2027, []).towns === s27.towns + 1);
      } finally { Store.places = places0; Store.save(); reindex(); changed(); }
      return a; }""")
    check(f'{tag}: 行った日を残す — the day a place became 行った stays through edits and a backup, goes with 行ってない, and 「○年のさんぽ」 counts by it', r == [True] * 5, r)
    # v2.35.0 節目のごほうび: what was reached before says nothing; the next number of towns makes one card (gone at a touch); during さんぽ
    # no card, yet the day keeps it; near the end of a 市・区 次は says のこり N, and the whole of it makes one card; the day's page keeps
    # them (ぜんぶ first, then the biggest number). And: 記録のありか says "in this browser" once; ＋ has a white rim; on a phone the dot is
    # a light, not a button; ほか 2 opens with a motion
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [], sp = document.body.classList.contains('sp');
      const tidy = () => ['sheet', 'wsheet', 'drawer', 'modal', 'guide'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true));
      tidy(); await wait(400); ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].forEach(s => $(s).hidden = true); $('#toast').classList.remove('show', 'act');
      if (location.hash !== '#14204') { go('14204'); await wait(3000); }
      const ms0 = localStorage.getItem('sanpo-ms'), places0 = new Map(Store.places), N0 = MS_N.slice(), c = $('#msCard');
      try {
        localStorage.removeItem('sanpo-ms'); Miles.check(true); await wait(1700);
        a.push(c.hidden, Object.values(Miles.got()).every(v => v.s === 1));
        const T = [...IX.visited].filter(k => k[0] === 't').length, rest = () => townData.towns.filter(t => !isV(t.k));
        MS_N.splice(0, MS_N.length, T + 2, T + 5);
        Store.setVisitedMany(rest().slice(0, 2).map(t => t.k)); await wait(1800);
        a.push(!c.hidden, c.querySelector('.big').textContent === String(T + 2), c.querySelector('h3').textContent === `${T + 2}の町を、歩きました。`, c.querySelector('p').textContent.includes(`つぎの節目は、${T + 5}の町。`));
        document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await wait(400); a.push(c.hidden);
        document.body.classList.add('rec');
        Store.setVisitedMany(rest().slice(0, 3).map(t => t.k)); await wait(1800);
        const g5 = Miles.got()['n:' + (T + 5)]; a.push(c.hidden, !!g5 && g5.d === today());
        document.body.classList.remove('rec');
        const r0 = rest(); Store.setVisitedMany(r0.slice(0, r0.length - 3).map(t => t.k)); await wait(1800); Miles.hide(); await wait(300);
        localStorage.removeItem('sanpo-next-off'); Next.sig = '?'; Next.update(); await wait(600);
        const lb = $('#nextList .nx .lb'); a.push(!$('#nextCard').hidden && !!lb && lb.textContent === 'のこり 3');
        const nm = D.muni[townData.mc].n, n = townData.towns.length;
        Store.setVisitedMany(rest().map(t => t.k)); await wait(1800);
        a.push(!c.hidden, !!c.querySelector('h3.lt') && c.querySelector('h3.lt').textContent === `${nm}を、ぜんぶ歩きました。`, !!c.querySelector('.ct') && c.querySelector('.ct').textContent === `${n} / ${n} の町`);
        $('#msCard .x').click(); await wait(400); a.push(c.hidden);
        openWalk(today()); await wait(1200);
        const chips = [...$('#wMiles').children].map(x => x.textContent);
        a.push(!$('#wMiles').hidden && chips.join('|') === `${nm}を、ぜんぶ|この日、${T + 5}の町`);
        tidy(); setHighlight(null); await wait(400);
      } finally {
        MS_N.splice(0, MS_N.length, ...N0); Store.places = places0; Store.commit();
        if (ms0 == null) localStorage.removeItem('sanpo-ms'); else localStorage.setItem('sanpo-ms', ms0);
        document.body.classList.remove('rec'); Miles.hide(); await wait(500); tidy(); if (HL) setHighlight(null); await wait(300);
      }
      const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
      const ua0 = Object.getOwnPropertyDescriptor(navigator, 'userAgent'), kept0 = kept; Object.defineProperty(navigator, 'userAgent', { get: () => IOS, configurable: true }); kept = false;
      try {
        $('#bData').onclick(); await wait(400); a2hsText();
        a.push($('#mSafe .sm').textContent.startsWith('いまはブラウザの中にあります（メモ '), !$('#mWhere').textContent.includes('ブラウザの中'));
      } finally { if (ua0) Object.defineProperty(navigator, 'userAgent', ua0); else delete navigator.userAgent; kept = kept0; tidy(); await wait(300); a2hsText(); }
      a.push(getComputedStyle($('#fab')).boxShadow.startsWith('rgb(255, 255, 255) 0px 0px 0px 3px'));
      const br = $('#brand');
      a.push(sp ? getComputedStyle(br).pointerEvents === 'none' && br.getAttribute('aria-hidden') === 'true' && br.tabIndex === -1 : getComputedStyle(br).pointerEvents !== 'none' && !br.hasAttribute('aria-hidden'));
      localStorage.removeItem('sanpo-next-off'); Next.sig = '?'; Next.update(); await wait(600);
      if (!$('#nextCard').hidden && !$('#nextMore').hidden) { $('#nextMore').click(); a.push($('#nextCard').style.transition.includes('height')); await wait(300); $('#nextMore').click(); await wait(200); }
      else a.push('no next');
      return a; }""")
    check(f'{tag}: 節目 — quiet for what was there, one card for the next number (gone at a touch), none during さんぽ, のこり N, a whole 市・区, the day keeps them; 記録のありか says it once; ＋ rimmed; the dot a light on a phone; ほか opens with a motion', r == [True] * 20, r)
    # v2.34.0 軽く・解決から・静かに: ＋ says the place once (どこ), its tools are one row (the links and GPX under 「…」, named for what they do);
    # 記録のありか starts with the way (grey, why under it small, the steps, moving the photos folded); 次は、となりの町 is one line (ほか 2 opens
    # the three, たたむ folds them); on a PC the counts have a soft white behind them
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [], sp = document.body.classList.contains('sp');
      const tidy = () => ['sheet', 'wsheet', 'drawer', 'modal', 'guide'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true));
      tidy(); await wait(400); ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].forEach(s => $(s).hidden = true); $('#toast').classList.remove('show', 'act');
      // ＋
      const said = [], t0 = window.toast, g0 = window.getPos; window.toast = (s, ms, act) => { said.push(s); return t0(s, ms, act); };
      $('#fLinks').value = ''; paintLinks();   // a fresh page: no link left in the draft
      window.getPos = async () => ({ lat: 35.3197, lng: 139.5528, acc: 20 });   // 鎌倉 小町, as if the phone said so
      try { plus(); for (let i = 0; i < 40 && !document.body.classList.contains('composing'); i++) await wait(150); await wait(600); } finally { window.toast = t0; window.getPos = g0; }
      const vis = [...document.querySelectorAll('#fTools .tl')].filter(b => b.offsetParent);
      a.push(document.body.classList.contains('composing') && (!sp || said.some(s => s.startsWith('現在地を確認'))), !said.some(s => s.startsWith('いまの場所')), !($('#toast').classList.contains('show') && $('#toast').textContent.startsWith('現在地を確認')));
      a.push(vis.map(b => b.textContent).join('・'), new Set(vis.map(b => Math.round(b.getBoundingClientRect().top))).size, $('#fMore').getAttribute('aria-expanded'));
      $('#fMore').click(); await wait(200);
      const vis2 = [...document.querySelectorAll('#fTools .tl')].filter(b => b.offsetParent), L = $('#fLinkT').getBoundingClientRect(), M = $('#fMore').getBoundingClientRect();
      a.push(vis2.slice(-2).map(b => b.textContent).join('・'), L.top > M.bottom - 2, $('#fMore').getAttribute('aria-expanded'));
      $('#fMore').click(); await wait(200); a.push(!$('#fLinkT').offsetParent && !$('#fGpxT').offsetParent);
      $('#cX').click(); await wait(500); tidy(); await wait(300);
      // 記録のありか, as an iPhone in the browser sees it
      const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
      const ua0 = Object.getOwnPropertyDescriptor(navigator, 'userAgent'), kept0 = kept; Object.defineProperty(navigator, 'userAgent', { get: () => IOS, configurable: true }); kept = false;
      try {
        $('#bData').onclick(); await wait(400); a2hsText();
        const m = $('#mSafe'), bg = getComputedStyle(m).backgroundColor;
        a.push(m.querySelector('b').textContent, m.querySelector('.go').textContent, m.querySelector('.sm').textContent.includes('7日開かない間に'), bg !== 'rgb(255, 241, 232)' && bg === 'rgb(241, 240, 236)');
        a.push($('#a2hs').hidden, $('#a2hsBox .rule').textContent, $('#a2hsSteps').children.length, !$('#a2hsFold').hidden && !$('#a2hsFold').open && $('#a2hsNote').textContent.includes('バックアップから戻す'));
        a.push($('#a2hsBox').offsetHeight === 0 && m.querySelector('.go').getAttribute('aria-expanded') === 'false');
        m.querySelector('.go').click(); await wait(700); const B = $('#a2hsBox').getBoundingClientRect(); const M = m.getBoundingClientRect(); a.push(B.top >= M.bottom - 2 && B.top < M.bottom + 60 && B.height > 100 && m.querySelector('.go').textContent === '置きかた ⌃');   // v2.37.0: opens in place, right under
      } finally { if (ua0) Object.defineProperty(navigator, 'userAgent', ua0); else delete navigator.userAgent; kept = kept0; tidy(); await wait(300); a2hsText(); }
      // 次は、となりの町
      localStorage.removeItem('sanpo-next-off'); if (location.hash !== '#14204') { go('14204'); await wait(3000); }
      Next.sig = '?'; Next.update(); await wait(500);
      const c = $('#nextCard'), rows = () => [...document.querySelectorAll('#nextList .nx')].filter(b => b.getClientRects().length), n = $('#nextList').children.length;
      a.push(!c.hidden && c.classList.contains('fold'), rows().length, c.getBoundingClientRect().height < 70, rows()[0].textContent.startsWith('次は'), n < 2 || $('#nextMore').textContent === `ほか ${n - 1}`);
      if (n > 1) { $('#nextMore').click(); await wait(200); a.push(rows().length === n, $('#nextMore').textContent, c.querySelector('.hd>span').getClientRects().length > 0); $('#nextMore').click(); await wait(200); a.push(rows().length); }
      else a.push(true, 'たたむ', true, 1);
      // a PC: a soft white behind the counts
      const bf = getComputedStyle($('#stats'), '::before');
      a.push(sp ? true : bf.content !== 'none' && bf.backgroundImage.startsWith('radial-gradient') && bf.pointerEvents === 'none');
      return a; }""")
    want = [True, True, True, ('撮る・' if phone else '') + '写真を選ぶ・寄ったところ・…', 1, 'false', 'Instagram・X のリンク・ほかのアプリの道のり（GPX）', True, 'true', True,
            'ホーム画面に置くと、記録が消えなくなります。', '置きかた ⌄', True, True, True, 'ホーム画面に置く（3つ）', 3, True, True, True,
            True, 1, True, True, True, True, 'たたむ', True, 1, True]
    check(f'{tag}: 軽く・解決から・静かに — ＋ says the place once, its tools in one row (… opens the links and GPX); 記録のありか starts with the way; 次は、となりの町 is one line (ほか opens, たたむ folds); a PC\'s counts stay clear', r == want, r)
    # v2.33.0 使い方: the top of 設定; the things to try, coloured in from the records, one つぎは、これ; a row closes it and points at its
    # button (a ring and a word that never take the touch, gone at the next touch); こまったとき; Esc closes; once, from the second day, as a card
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), a = [], sp = document.body.classList.contains('sp');
      ['sheet', 'wsheet', 'drawer', 'modal', 'guide'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true)); await wait(400);
      ['#keepPill', '#bkPill', '#okPill', '#monPill', '#guidePill'].forEach(s => $(s).hidden = true); $('#toast').classList.remove('show', 'act');
      $('#bData').onclick(); await wait(300);
      const top = $('#modal .card .mbox'), its = Guide.items();
      a.push(top.id === 'mGuide' && top.querySelector('h4').textContent === '使い方', $('#gEntryDots').children.length === its.length);
      $('#gOpen').click(); await wait(500);
      a.push(!$('#modal').classList.contains('open') && $('#guide').classList.contains('open'));
      const want = ['nuru', 'nokosu', sp ? 'sanpo' : '', 'shashin', 'yotta', 'furikaeru', env().phone ? 'home' : '', 'backup'].filter(Boolean);
      let rows = [...document.querySelectorAll('#gList .gIt')];
      a.push(rows.map(b => b.dataset.id).join() === want.join());
      a.push(rows.every((b, i) => b.classList.contains('done') === its[i].ok), rows.find(b => b.dataset.id === 'nokosu').classList.contains('done'));   // from the records
      const nx = rows.filter(b => b.classList.contains('next'));
      a.push(nx.length === 1 && nx[0] === rows.find(b => !b.classList.contains('done')) && !!nx[0].querySelector('.try') && rows.filter(b => b.querySelector('.try')).length === 1);
      a.push($('#gCount').textContent === `${its.filter(x => x.ok).length} / ${its.length}`, document.querySelectorAll('#gDots .on').length === its.filter(x => x.ok).length);
      // a memo with a photo link and a place it stopped at colours in 写真 and 寄ったところ
      Store.putNote({ id: 'guide1', k: D.towns['14204'][2].k, d: today(), t: '使い方', p: ['https://www.instagram.com/p/guidetest/'], s: { n: '小町通り' } });
      Guide.render(); rows = [...document.querySelectorAll('#gList .gIt')];
      a.push(['shashin', 'yotta'].every(id => rows.find(b => b.dataset.id === id).classList.contains('done')));
      Store.delNote('guide1');
      // こまったとき, and the README
      a.push(document.querySelectorAll('#guide details.gQ').length, $('#guide .gMore').href.startsWith('https://github.com/bakanori/sanpo-log'));
      // a row: the guide closes and the button is pointed at
      Guide.render(); document.querySelector('#gList .gIt[data-id=nokosu]').click(); await wait(700);
      const R = $('#gRing').getBoundingClientRect(), F = $('#fab').getBoundingClientRect(), Tp = $('#gTip').getBoundingClientRect();
      a.push(!$('#guide').classList.contains('open'), !$('#gRing').hidden && R.left < F.left && R.right > F.right && R.top < F.top && R.bottom > F.bottom, Tp.bottom < F.top, $('#gTip').textContent);
      a.push(getComputedStyle($('#gRing')).pointerEvents === 'none' && getComputedStyle($('#gTip')).pointerEvents === 'none');
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await wait(50);
      a.push($('#gRing').hidden && $('#gTip').hidden);   // gone at the next touch
      Guide.open(); await wait(300); up(); a.push($('#guide').classList.contains('open'));   // Esc
      // the card: once, from the second day (the first day has its own), only when something is left and something is done
      const real0 = Guide.day0; localStorage.removeItem('sanpo-guide'); Notice.done = false;
      try {
        Guide.day0 = () => today(); a.push(guidePill());
        Guide.day0 = () => '2020-01-01'; a.push(guidePill(), !$('#guidePill').hidden, /^このアプリで、できることあと \\d+つ あります。/.test($('#guideTxt').textContent), Notice.out());
        $('#guideGo').click(); await wait(400); a.push($('#guidePill').hidden, $('#guide').classList.contains('open'));
        closePanel('guide'); a.push(guidePill());   // once
      } finally { Guide.day0 = real0; Guide.put({ card: 1 }); $('#guidePill').hidden = true; closePanel('guide', true); clearTimeout(Notice.t); Notice.done = true; }
      return a; }""")
    check(f'{tag}: 使い方 — at the top of 設定; coloured in from the records, one つぎは、これ; a row points at its button (gone at the next touch); こまったとき; Esc; the card once, from the second day', r == [True] * 10 + [4, True, True, True, True, 'ここを押すと、書けます', True, True, False, False, True, True, True, True, True, True, False], r)
    # v2.31.2 iPhone: two fingers zoom the map only — never the whole screen (pages, cards and questions keep their size)
    r = await m.evaluate("""() => { const t = s => { const e = $(s); return e ? getComputedStyle(e).touchAction : null; };
      return [t('#map'), t('body'), t('#sheet'), t('#sheet .pbody'), t('#modal'), t('#bkPill'), t('#fab')]; }""")
    check(f'{tag}: 2本指 — the map zooms by itself; the whole screen never zooms (pages, cards, questions)', r == ['none'] + ['pan-x pan-y'] * 6, r)
    # v2.31.1 お知らせとカード: the notice comes just above a card (a phone) or at the top (a PC), never over its buttons; a card waits while もどす is up
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), real = [keepPill, backupPill, okaeriPill, monthPill], a = [];
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true)); await wait(400);
      ['#keepPill', '#bkPill', '#okPill', '#monPill'].forEach(s => $(s).hidden = true);
      try {
        $('#bkPill').hidden = false; await wait(600);
        toast('写真を1枚けしました', 8000, ['もどす', () => {}]); await wait(500);
        const t = $('#toast').getBoundingClientRect(), c = $('#bkPill').getBoundingClientRect(), b = $('#bkLater').getBoundingClientRect(), u = $('#toast .tact').getBoundingClientRect();
        const on = (r, sel) => { const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && !!e.closest(sel); };
        a.push(t.bottom <= c.top + 1, on(b, '#bkLater'), on(u, '#toast'));   // above the card; the card's あとで and the notice's もどす can both be pressed
        $('#bkPill').hidden = true; keepPill = () => false; okaeriPill = () => false; monthPill = () => false;
        let calls = 0; backupPill = async () => { if (Notice.busy() || Notice.out()) return false; calls++; $('#bkPill').hidden = false; return true; };
        Notice.done = false; Notice.tries = 0; await Notice.run(); a.push(calls);   // もどす is up: the card waits
        $('#toast').classList.remove('show', 'act'); await Notice.run(); a.push(calls, !$('#bkPill').hidden);   // gone: now
      } finally { clearTimeout(Notice.t); [keepPill, backupPill, okaeriPill, monthPill] = real; ['#keepPill', '#bkPill', '#okPill', '#monPill'].forEach(s => $(s).hidden = true); $('#toast').classList.remove('show', 'act'); Notice.done = true; }
      return a; }""")
    check(f'{tag}: お知らせとカード — the notice comes above a card, never over its buttons; a card waits while もどす is up', r == [True, True, True, 0, 1, True], r)

    # v2.28.0 月はじめのまとめ: early in a month, once — last month's days, new towns, memos; 「○月の町を見る」 lights them on the map
    r = await m.evaluate("""async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), T = D.towns['14204'], now = '2031-02-03';
      ['sheet', 'wsheet', 'drawer', 'modal'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id));
      ['#keepPill', '#bkPill', '#okPill', '#monPill'].forEach(s => $(s).hidden = true); localStorage.removeItem('sanpo-month');
      Store.putNote({ id: 'mo1', k: T[40].k, d: '2031-01-05', t: '一月の朝' }); Store.putNote({ id: 'mo2', k: T[41].k, d: '2031-01-05', t: 'パン' }); Store.putNote({ id: 'mo3', k: T[40].k, d: '2031-01-20', t: 'また' });
      await wait(300); monthPill(now);
      const a = [!$('#monPill').hidden, $('#monTxt').textContent, $('#monGo').textContent];
      $('#monGo').click(); await wait(400);
      a.push([$('#hlbar').classList.contains('on'), $('#hlbar span').textContent]);
      $('#hlbar button').click(); monthPill(now); a.push($('#monPill').hidden);   // once
      $('#monPill').hidden = true; localStorage.removeItem('sanpo-month'); monthPill('2031-02-20'); a.push($('#monPill').hidden);   // not after the 15th
      ['mo1', 'mo2', 'mo3'].forEach(id => Store.delNote ? Store.delNote(id) : Store.notes.delete(id)); Store.commit(); localStorage.setItem('sanpo-month', '2031-01');
      return a; }""")
    ok = r[0] and r[1] == '1月は、2日 歩きました新しい町 2 · メモ 3' and r[2] == '1月の町を見る' and r[3] == [True, '1月の散歩 · 2'] and r[4] and r[5]
    check(f'{tag}: 月はじめのまとめ — once, early in the month: the days, new towns and memos of the month before; its towns light up on the map', ok, r)
    # v2.28.0 ここ、だけ のこす: with nothing written the button says so, and keeps when and where; the memo reads 「ここに来た」
    r = await m.evaluate("""async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), k = D.towns['14204'][7].k;
      jumpTo(k); await wait(1200); plus(); await wait(500);
      $('#fText').value = ''; $('#fLinks').value = ''; formThumbs = []; setFormShop(null); paintFormThumbs(); paintLinks(); await wait(100);   // what earlier checks left in the form
      const a = [$('#fSave').textContent]; $('#fText').value = 'あ'; $('#fText').dispatchEvent(new Event('input')); a.push($('#fSave').textContent);
      $('#fText').value = ''; $('#fText').dispatchEvent(new Event('input')); $('#fSave').click(); await wait(900);
      const n = [...Store.notes.values()].find(x => x.k === k && !x.t);
      a.push([!!n && !!n.d && (!!n.at || n.d !== today()), [...document.querySelectorAll('#sEntries .entry .t.bare')].map(e => e.textContent)]);
      if (n) Store.delNote ? Store.delNote(n.id) : (Store.notes.delete(n.id), Store.commit());
      closePanel('sheet'); await wait(300); return a; }""")
    check(f'{tag}: ここ、だけ のこす — nothing written: the button says so, and keeps when and where; the memo reads ここに来た', r[0] == 'ここ、だけ のこす' and r[1] == 'のこす' and r[2][0] and r[2][1] == ['ここに来た'], r)
    # v2.29.0 この写真だけ けす: looking at a photo of my memo, one press takes only that one off (the next comes); もどす puts it back
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
      const c = i => { const cv = document.createElement('canvas'); cv.width = 400; cv.height = 300; const g = cv.getContext('2d'); g.fillStyle = ['#a33', '#3a3', '#33a'][i]; g.fillRect(0, 0, 400, 300); return cv.toDataURL('image/jpeg', .8); };
      const ids = await saveThumbs([c(0), c(1), c(2)]), k = D.towns['14204'][9].k;
      Store.putNote({ id: 'pd1', k, d: today(), t: '三枚', im: ids, p: ['https://www.instagram.com/p/DAbc999xyz/'] });
      IG.open(noteItems(Store.notes.get('pd1')), 1); await wait(300);
      const a = [$('#igDel').hidden, $('#igDel').textContent];
      $('#igDel').click(); await wait(400);
      const n1 = Store.notes.get('pd1');
      a.push([n1.im.join() === [ids[0], ids[2]].join(), n1.t, IG.list.length, IG.list[IG.i].img === ids[2], !!(await Thumbs.src(ids[1]))]);
      $('#toast .tact').click(); await wait(400);
      a.push([Store.notes.get('pd1').im.join() === ids.join(), !!(await Thumbs.src(ids[1])), IG.list.length]);
      IG.open(noteItems(Store.notes.get('pd1')), 3); await wait(200); a.push($('#igDel').textContent); $('#igDel').click(); await wait(300);
      a.push([(Store.notes.get('pd1').p || []).length, Store.notes.get('pd1').im.length]);
      closePanel('ig', true); await Thumbs.del(Store.notes.get('pd1').im); Store.delNote('pd1'); await wait(200);
      return a; }""")
    ok = r[0] is False and r[1] == 'この写真だけ けす' and r[2] == [True, '三枚', 3, True, False] and r[3] == [True, True, 4] and r[4] == 'この写真をはずす' and r[5] == [0, 3]
    check(f'{tag}: この写真だけ けす — one photo off its memo from the big view (the memo and the others stay), もどす puts it back; a post is taken off', ok, r)
    if not phone:   # v2.27.0: ＋ is no longer on top of 設定 (the row 日本 · ノート · 設定 sits beside it), with a page open too
        r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          const look = () => { const f = $('#fab').getBoundingClientRect(); return ['#bHome', '#bLog', '#bData'].some(s => hit(f, $(s).getBoundingClientRect())); };
          const a = [look()]; selectByKey(D.towns['14204'][5].k); await wait(900); a.push(look()); closePanel('sheet'); await wait(600); return a; }""")
        check('pc: ＋ is beside 日本 · ノート · 設定, not on top of 設定 (a page open too)', r == [False, False], r)
    await m.evaluate("""async () => { const px = 'data:image/jpeg;base64,/9j/4AAQ'; for (const id of ['ttesta1', 'ttestb2']) await Thumbs.put(id, px, false, px);
      Store.putNote({ id: 'old1', k: D.towns['14204'][3].k, d: '2025-01-01', t: '昔', im: ['ttesta1', 'ttestb2'] }); $('#bkPill').hidden = true;
      $('#toast').classList.remove('show', 'act'); await backupPill(); }"""); await m.wait_for_timeout(400)   # (a もどす still up would make it wait: v2.31.1)
    check(f'{tag}: the backup card appears when photos wait', await m.evaluate("() => !$('#bkPill').hidden && $('#bkTxt').textContent.includes('2枚')"))
    await m.click('#bkLater'); await m.wait_for_timeout(300)
    check(f'{tag}: あとで puts it away for a week', await m.evaluate("async () => { await backupPill(); return $('#bkPill').hidden; }"))
    # おかえり is the day's own page (no separate window), and says バックアップ when photos wait
    await m.evaluate("() => okaeri()"); await m.wait_for_timeout(900)
    t = await m.evaluate("() => ($('#wBody .welcome') || {}).innerText || ''")
    check(f'{tag}: おかえり opens the day page, and says バックアップ', await m.evaluate("() => $('#wsheet').classList.contains('open') && !$('#routeDlg').classList.contains('open') && !$('#wBody .addday')") and 'おかえりなさい' in t and 'バックアップする' in t and 'ファイル' not in t, t[-120:])
    await m.evaluate("() => closePanel('wsheet')"); await m.wait_for_timeout(300)
    # the record format
    r = await m.evaluate("() => { const v = Store.dump().v; const n = Store.absorb({ app: 'sanpo-log', v: 2, notes: { old2: { id: 'old2', k: 'p13', d: '2024-05-05', t: '第2版', u: 1 } } }); return [v, n, !!Store.notes.get('old2')]; }")
    check(f'{tag}: records are 第3版 and old ones still open', r == [3, 1, True], r)
    # phone: the sheet comes up to 8/10 of the screen
    if phone:
        await m.evaluate("() => jumpTo(D.towns['14204'][3].k)"); await m.wait_for_timeout(1500)
        h = await m.evaluate("() => Math.round($('#sheet').getBoundingClientRect().top / innerHeight * 100)")
        check('phone: the sheet opens to 8/10', 15 <= h <= 25, h)
    # ＋ on a day's page (v2.18.0): いつ is that day; 寄ったところ → the copied place; のこす → back on the day's page with it
    await m.evaluate("""() => { window.open = u => { (window.__opened = window.__opened || []).push(u); return null; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => '喫茶ひなた\\n日本、〒248-0006 神奈川県鎌倉市小町２丁目１０−１１\\nhttps://maps.app.goo.gl/AbCdEf123?g_st=ic', writeText: async () => {} } });
      ['sheet', 'drawer'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true)); openWalk(today()); }""")
    await m.wait_for_timeout(700)
    r0 = await m.evaluate("() => [!document.querySelector('#wBody .addday'), $('#wsheet').classList.contains('open')]")
    await m.click('#fab'); await m.wait_for_timeout(2200)
    r = await m.evaluate("() => [$('#sheet').classList.contains('writing'), $('#cWhen').textContent, [...document.querySelectorAll('#fTools .tl')].filter(b => b.offsetParent).map(b => b.textContent.replace(/ ▾/, ''))]")
    await m.click('#fShopT'); await m.wait_for_timeout(300)
    await m.evaluate("() => document.querySelector('#fWhereBox .shpaste').click()"); await m.wait_for_timeout(1800)
    await m.click('#fSave'); await m.wait_for_timeout(1500)
    r2 = await m.evaluate("() => [$('#sheet').classList.contains('writing'), $('#wsheet').classList.contains('open'), [...Store.notes.values()].some(n => n.t === '喫茶ひなた' && n.d === today() && placeName(n.k) === '小町二丁目' && n.s), !!document.querySelector('#wBody .shop')]")
    check(f'{tag}: ＋ on a day\'s page: いつ is the day, 写真をまとめて; 寄ったところ → のこす → back on the day with it', r0 == [True, True] and r[0] and r[1] == '今日' and [re.sub(r' \d+$', '', x) for x in r[2]] == ['写真をまとめて', '寄ったところ', '…'] and r2 == [False, True, True, True], [r0, r, r2])
    await m.evaluate("() => closePanel('wsheet', true)"); await m.wait_for_timeout(300)
    # ⌂ (v2.14.0): back to the Japan map from the map's own buttons; the top row only shows, 設定 is its one framed button
    await m.evaluate("() => ['ig', 'modal', 'sheet', 'wsheet', 'drawer'].forEach(id => $('#' + id).classList.contains('open') && closePanel(id, true))")
    await m.goto(base + '/index.html#14204'); await m.wait_for_timeout(2500)
    r = await m.evaluate("""phone => { const h = $('#bHome').getBoundingClientRect(), l = $('#bLoc').getBoundingClientRect(), g = $('#bLog').getBoundingClientRect();
      return [$('#namePre').textContent, getComputedStyle($('#crumb')).display, h.width > 0, phone ? Math.round(h.right) <= Math.round(l.left) && Math.abs(h.bottom - l.bottom) < 2 : Math.round(h.right) <= Math.round(g.left) && $('#bHome').textContent.trim() === '日本',
        phone ? getComputedStyle($('#bData2')).borderTopWidth : '1px']; }""", phone)
    await m.click('#bHome'); await m.wait_for_timeout(1800)
    back = await m.evaluate("() => S.level === 'japan' && location.hash === '' && getComputedStyle($('#bHome')).display !== 'none'")
    # on the Japan map ⌂ stays (v2.14.1): moved or zoomed, it brings the whole of Japan back into view
    v0 = await m.evaluate("() => [V.cx, V.cy, V.s].map(x => Math.round(x * 1000))")
    await m.evaluate("() => flyTo({ cx: V.cx + 300, cy: V.cy - 200, s: V.s / 3 }, 10)"); await m.wait_for_timeout(500)
    await m.click('#bHome'); await m.wait_for_timeout(1600)
    v1 = await m.evaluate("() => [V.cx, V.cy, V.s].map(x => Math.round(x * 1000))")
    check(f'{tag}: ⌂ ({"next to ◎" if phone else "next to ノート"}) goes back to the Japan map, and is there from the start; the top row only shows', r == ['神奈川県', 'none', True, True, '1px'] and back and v1 == v0, [r, back, v0, v1])
    check(f'{tag}: no errors on the page', not errs, errs)
    await ctx.close()

async def offline(b, base):
    ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
    await ctx.add_init_script("try { localStorage.getItem('sanpo-yr') || localStorage.setItem('sanpo-yr', String(new Date().getFullYear() - 1)); } catch (e) {}")   # v2.38.1: in January, last year's card is not in the way (its own check sets it)
    await ctx.add_init_script(INIT)
    m = await ctx.new_page(); errs = []; phase = ['online']
    m.on('pageerror', lambda e: errs.append(phase[0] + ': ' + said(e)))
    await m.goto(base + '/index.html#14204'); await m.wait_for_timeout(3000)
    await m.evaluate("async () => { await navigator.serviceWorker.ready; }")
    await m.reload(); await m.wait_for_timeout(2500)
    await ctx.set_offline(True); phase[0] = 'offline'
    await m.evaluate('window.__before = 1')
    await m.reload(); await m.wait_for_timeout(3500)   # a real fresh open, with no signal
    check('offline: the page really opened again', await m.evaluate('window.__before !== 1'))
    n = await m.evaluate("() => document.querySelectorAll('#gCells path').length")
    check('offline: opens again without a signal', n > 100, n)
    phase[0] = 'offline jump'
    await m.evaluate("() => jumpTo('m13106')"); await m.wait_for_timeout(2500)
    check('offline: an area never opened says so and stays put', await m.evaluate("() => location.hash === '#14204' && S.level === 'muni'"))
    check('offline: no errors on the page', not errs, errs)
    await ctx.close()

FSMOCK = open(os.path.join(ROOT, 'tests', 'fsmock.js'), encoding='utf-8').read()   # an in-memory stand-in for Firebase (no real cloud)

async def together(b, base):   # a group: わたしも行った on someone's memo
    ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
    await ctx.add_init_script("try { localStorage.getItem('sanpo-yr') || localStorage.setItem('sanpo-yr', String(new Date().getFullYear() - 1)); } catch (e) {}")   # v2.38.1: in January, last year's card is not in the way (its own check sets it)
    await ctx.route('**/firebase-config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body='var firebaseConfig = { apiKey: "test", projectId: "demo" };'))
    await ctx.add_init_script(INIT + "\nwindow.__MOCKUSER = { uid: 'u1', displayName: 'たろう' }; try { localStorage.setItem('sanpo-fb', '1'); } catch (e) {}\n" + FSMOCK)
    m = await ctx.new_page(); errs = []; m.on('pageerror', lambda e: errs.append(said(e)))
    await m.goto(base + '/index.html#14204'); await m.wait_for_timeout(3000)
    await m.evaluate("async () => { await GR.create('散歩部'); }"); await m.wait_for_timeout(2000)
    await m.evaluate("""() => { const M = window.__FBMOCK, gid = GR.gid, g = JSON.parse(JSON.stringify(M.__store.get('groups/' + gid)));
      g.members.u2 = { name: 'はなこ', c: 1, joined: Date.now() }; M.__write('groups/' + gid, g);
      const id = (Date.now() - 3 * 864e5).toString(36) + 'hhhh';
      M.__write(`groups/${gid}/notes/u2_${id}`, { id, k: D.towns['14204'][22].k, d: '2026-11-10', t: 'はなこのメモ', tags: ['散歩部'], u: Date.now(), by: 'u2' }); }""")
    await m.wait_for_timeout(1200)
    await m.evaluate("selectTown(22, false)"); await m.wait_for_timeout(1000)
    btn = '#sEntries .entry.other .also .pgo'
    check('group: a member\'s memo has わたしも行った', await m.evaluate(f"() => [...document.querySelectorAll('{btn}')].map(b => b.textContent).join() === 'わたしも行った'"))
    await m.click(btn); await m.wait_for_timeout(400)
    await m.click('#rtActs button:first-child'); await m.wait_for_timeout(1600)
    r = await m.evaluate("""() => { const n = [...Store.notes.values()].find(x => x.w && x.w.u === 'u2'), doc = n && window.__FBMOCK.__store.get('groups/' + GR.gid + '/notes/u1_' + n.id);
      return [!!n && n.d === '2026-11-10' && n.w.y === 1, !!doc && !!doc.w, townNodes[22].style.fill === hexRgb(deep(GR.color('u2'))), $('#sStat').textContent.includes('あなた')]; }""")
    check('group: いっしょ is kept as my memo, and shared', r[0] and r[1], r)
    check('group: the town keeps the first one\'s colour, deeper for two', r[2] and r[3], r)
    await m.click(btn); await m.wait_for_timeout(400)
    await m.evaluate("() => [...document.querySelectorAll('#rtActs button')].find(b => b.textContent === '取り消す').click()"); await m.wait_for_timeout(1200)
    check('group: 取り消す takes it back', await m.evaluate("() => ![...Store.notes.values()].some(x => x.w) && townNodes[22].style.fill === hexRgb(GR.color('u2'))"))
    await m.click(btn); await m.wait_for_timeout(400)
    await m.evaluate("() => [...document.querySelectorAll('#rtActs button')].find(b => b.textContent === '別の日に行った').click()"); await m.wait_for_timeout(300)
    await m.evaluate("() => { document.querySelector('#rtBody input[type=date]').value = '2025-05-01'; [...document.querySelectorAll('#rtActs button')].find(b => b.textContent === 'のこす').click(); }"); await m.wait_for_timeout(1500)
    check('group: another, earlier day makes the town mine', await m.evaluate("() => townNodes[22].style.fill === hexRgb(deep(GR.color('u1'))) && $('#sStat').textContent.indexOf('あなた') < $('#sStat').textContent.indexOf('はなこ')"))
    # a day shared with the group: its towns passed are coloured, and it can be read from ノート → あなたと (never the line)
    await m.evaluate("""() => { const M = window.__FBMOCK, ts = D.towns['14204'];
      M.__write(`groups/${GR.gid}/walks/u2_2026-11-23`, { d: '2026-11-23', title: 'ニトリ、サイゼリア', sum: '昼飲み', tags: ['散歩部'], tw: [ts[30].k, ts[31].k], u: Date.now(), by: 'u2' }); }""")
    await m.wait_for_timeout(1200)
    await m.evaluate("() => { closePanel('sheet'); openDrawer('group'); }"); await m.wait_for_timeout(700)
    tabs = await m.evaluate("() => [...document.querySelectorAll('#drawer .tabs button')].filter(b => !b.hidden).map(b => b.textContent)")
    check('group: ノート begins with あなたと (before 場所)', tabs == ['あなたと', '場所', '散歩', 'タグ', '写真'] and await m.evaluate("() => $('#t_group').classList.contains('on')"), tabs)
    await m.evaluate("""() => { const M = window.__FBMOCK, id = 'ph' + Date.now();
      M.__write(`groups/${GR.gid}/notes/u2_${id}`, { id, k: D.towns['14204'][23].k, d: '2026-11-24', t: 'はなこの写真', ph: 2, tags: ['散歩部'], u: Date.now(), by: 'u2' }); }""")
    await m.wait_for_timeout(1200); await m.evaluate("() => renderDrawer()"); await m.wait_for_timeout(300)
    r = await m.evaluate("() => [...document.querySelectorAll('#dBody .gln')].map(b => [b.querySelector('.gt').textContent, (b.querySelector('.phn') || {}).textContent || ''])")
    check('group: a memo with photos says 写真 2 in あなたと (and only that one)', ['はなこの写真', '写真 2'] in r and ['はなこのメモ', ''] in r, r)
    # group photos (v2.19.0): a shared memo's photos go to the group, small; members see them; they go with the memo
    pid = await m.evaluate("""async () => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const g = c.getContext('2d');
      for (let i = 0; i < 300; i++) { g.fillStyle = `hsl(${i * 37 % 360},70%,${30 + i % 40}%)`; g.fillRect(Math.random() * 1600, Math.random() * 1200, 120, 90); }
      const big = c.toDataURL('image/jpeg', .9), t = await makeThumb(await (await fetch(big)).blob()), id = Thumbs.newId(); await Thumbs.put(id, t.d, false, t.s);
      Store.putNote({ id: 'gp1', k: D.towns['14204'][24].k, d: today(), t: '写真つき', im: [id], tags: ['散歩部'] }); return id; }""")
    await m.wait_for_timeout(4500)
    r = await m.evaluate(f"""() => {{ const M = window.__FBMOCK.__store, p = M.get('groups/' + GR.gid + '/pics/u1_{pid}'), n = M.get('groups/' + GR.gid + '/notes/u1_gp1');
      return [!!p && p.by === 'u1' && /^data:image\\/jpeg/.test(p.d) && p.d.length < 400000, p ? p.d.length : 0, n && n.pi, n && n.pz && n.pz['{pid}'] > 0, !!n && !n.im]; }}""")
    check('group photos: a shared memo\'s photo goes to the group (small, < 400 KB), the memo says so', r[0] and r[2] == [pid] and r[3] and r[4], r)
    await m.evaluate("""async () => { const M = window.__FBMOCK, gid = GR.gid, c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); g.fillStyle = '#3a6'; g.fillRect(0, 0, 640, 480);
      const d = c.toDataURL('image/jpeg', .8), s = c.toDataURL('image/jpeg', .5);
      M.__write(`groups/${gid}/pics/u2_tq1`, { by: 'u2', n: 'hq1', d, s, u: Date.now() });
      M.__write(`groups/${gid}/notes/u2_hq1`, { id: 'hq1', k: D.towns['14204'][25].k, d: '2026-11-24', t: 'はなこの海', ph: 2, pi: ['tq1'], pz: { tq1: d.length }, tags: ['散歩部'], u: Date.now(), by: 'u2' }); }""")
    await m.wait_for_timeout(1200); await m.evaluate("() => { closePanel('drawer'); selectTown(25, false); }"); await m.wait_for_timeout(1800)
    r = await m.evaluate("""async () => { const e = [...document.querySelectorAll('#sEntries .entry.other')].find(x => x.textContent.includes('はなこの海')), im = e && e.querySelector('.thumbs img');
      return [!!im && /^data:image/.test(im.src || ''), e ? e.querySelector('.phnote').textContent : '', (await Thumbs.keys()).some(k => k.startsWith('g_')), !!(await Thumbs.src('g_u2_tq1'))]; }""")
    check('group photos: a member\'s shared photo shows on their memo (ほか 1 枚 stays with them); kept here, not in backups', r == [True, 'ほか 1 枚は、本人の手もとに', False, True], r)
    await m.evaluate("() => [...document.querySelectorAll('#sEntries .entry.other')].find(x => x.textContent.includes('はなこの海')).querySelector('.thumbs img').click()"); await m.wait_for_timeout(900)
    r = await m.evaluate("() => { const im = $('#igBox img'); const o = [IG.on(), !!im && /^data:image/.test(im.src || ''), $('#igL').textContent]; closePanel('ig', true); return o; }")
    check('group photos: tapping it opens the big view', r[0] and r[1] and r[2] == '', r)
    r = await m.evaluate("""async () => { const u = [...document.querySelectorAll('#sStat .wu')], h = u.find(x => x.textContent.includes('はなこ')), b = h && h.querySelector('.wph');
      const o = [u.length, !!b && b.getAttribute('aria-label'), !!b && /^data:image/.test(b.querySelector('img').src || ''), [...document.querySelectorAll('#sStat .wu')].some(x => x.textContent.includes('あなた'))];
      if (b) { b.click(); await new Promise(r => setTimeout(r, 700)); o.push(IG.on(), IG.list.length, IG.list.every(x => x.by === 'u2')); closePanel('ig', true); } return o; }""")
    check('group photos: by はなこ in ここを歩いた人, her photo, small; it opens hers (none by あなた)', r == [1, 'はなこの写真を見る（1枚）', True, False, True, 1, True], r)
    # 写真 (v2.21.0): the album — every photo by day; press → big → 「このメモへ ›」 lights that memo
    await m.evaluate("() => { Store.putNote({ id: 'away1', k: D.towns['14204'][26].k, d: today(), t: 'べつの端末で', im: ['tzznothere1'] }); closePanel('sheet'); closePanel('drawer'); openDrawer('photo'); }"); await m.wait_for_timeout(1500)
    r = await m.evaluate("""() => { const ts = [...document.querySelectorAll('#dBody .agrid .at')], o = ts.find(b => b.querySelector('i'));
      return [$('#t_photo').classList.contains('on'), ts.length >= 2, !!o, document.querySelectorAll('#dBody .aday').length >= 1, (document.querySelector('#dBody .amiss') || {}).textContent || '']; }""")
    check('album: ノート → 写真 shows the photos by day (a member\'s with their dot); one only on another device is counted, not a hole', r == [True, True, True, True, 'ほか 1 枚は、べつの端末にあります（入れた端末で見られます）'], r)
    r = await m.evaluate("""async () => { const o = [...document.querySelectorAll('#dBody .agrid .at')].find(b => b.querySelector('i')); o.click(); await new Promise(r => setTimeout(r, 700));
      const a = [IG.on(), !$('#igMemo').hidden, $('#igCap').textContent.includes('はなこの海')]; $('#igMemo').click(); await new Promise(r => setTimeout(r, 900));
      const e = document.querySelector('#sEntries .entry.lit'); return a.concat([IG.on(), $('#sheet').classList.contains('open') && S.sel && S.sel.key === D.towns['14204'][25].k, !!e && e.dataset.by === 'u2']); }""")
    check('album: a photo opens big with 「このメモへ ›」, which opens its place and lights that memo', r == [True, True, True, False, True, True], r)
    # v2.24.1: an Instagram / X post (its picture can't be shown in the album) says where it is — in words, not a logo
    r = await m.evaluate("""async () => { closePanel('sheet'); Store.putNote({ id: 'igw1', k: D.towns['14204'][26].k, d: today(), t: 'いんすた', p: ['https://www.instagram.com/p/DAbc123xyz/', 'https://x.com/a/status/1234567890'] });
      openDrawer('photo'); await new Promise(r => setTimeout(r, 700));
      const a = [...document.querySelectorAll('#dBody .agrid .at.lk')].map(b => [(b.querySelector('.svn') || {}).textContent, b.getAttribute('aria-label').split(' ')[0], !b.querySelector('img')]);
      Store.delNote('igw1'); closePanel('drawer'); await new Promise(r => setTimeout(r, 300)); return a; }""")
    check('album: an Instagram / X post says where it is, in words (no logo)', sorted(map(tuple, r)) == [('Instagram', 'Instagram', True), ('X', 'X', True)], r)
    await m.evaluate("() => { Store.delNote('away1'); IG.open([{ img: 'tzznothere2', cap: 'x', k: D.towns['14204'][25].k }], 0); }"); r = await m.evaluate("() => { const h = $('#igMemo').hidden; closePanel('ig', true); return h; }")
    check('album: from a memo (not the album) the viewer has no 「このメモへ」', r is True, r)
    r = await m.evaluate("""async () => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#4a7'; g.fillRect(0, 0, 800, 600);
      const id = Thumbs.newId(); await Thumbs.put(id, c.toDataURL('image/jpeg', .9), false, c.toDataURL('image/jpeg', .3)); Thumbs.mem.delete(id); Thumbs.memS.delete(id);
      const s = await Thumbs.small(id); return [!!s, Thumbs.memS.has(id), Thumbs.mem.has(id)]; }""")
    check('album: a long list reads only the small copies (the sharp ones stay out of memory)', r == [True, True, False], r)
    # v2.29.0 この写真だけ けす: one photo of a shared memo goes off the group too (the other stays); a member's photo has no けす
    r = await m.evaluate(f"""async () => {{ const wait = ms => new Promise(r => setTimeout(r, ms)), M = window.__FBMOCK.__store;
      const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 800, 600);
      const [id2] = await saveThumbs([c.toDataURL('image/jpeg', .8)]), n = Store.notes.get('gp1'); Store.putNote({{ ...n, im: [...n.im, id2] }}); await wait(3500);
      const a = [M.has('groups/' + GR.gid + '/pics/u1_' + id2)];
      IG.open(noteItems(Store.notes.get('gp1')), 1); await wait(300); a.push(!$('#igDel').hidden);
      $('#igDel').click(); await wait(200); const said = $('#toast').textContent; await wait(3500);
      a.push([M.has('groups/' + GR.gid + '/pics/u1_' + id2), M.has('groups/' + GR.gid + '/pics/u1_{pid}'), Store.notes.get('gp1').im.length, said.includes('散歩部からも')]);
      closePanel('ig', true);
      IG.open([{{ img: 'g_u2_zz', cap: 'x', nid: 'zz', by: 'u2', k: n.k }}], 0); a.push($('#igDel').hidden); closePanel('ig', true);
      return a; }}""")
    check('group photos: この写真だけ けす on a shared memo → that one off the group too, the other stays; none on the photo of a member', r == [True, True, [False, True, 1, True], True], r)
    await m.evaluate("() => Store.delNote('gp1')"); await m.wait_for_timeout(3500)
    r = await m.evaluate(f"() => {{ const M = window.__FBMOCK.__store; return [M.has('groups/' + GR.gid + '/pics/u1_{pid}'), M.has('groups/' + GR.gid + '/notes/u1_gp1')]; }}")
    check('group photos: a memo gone → its photo gone from the group too', r == [False, False], r)
    st = await m.evaluate("() => { grPaintBox(); return $('#grState').textContent; }")
    check('group photos: 設定 says how many MB the group\'s photos take', bool(re.search(r'人・写真 \d+\.\d MB', st)) and '無料の枠 1,000 MB' in st, st)
    await m.evaluate("() => { closePanel('sheet'); openDrawer('group'); }"); await m.wait_for_timeout(700)
    # あなたと by day (v2.17.0): newest day first; a いっしょ with nothing of its own is a dot on the town, not a line; no 「あなたと、いっしょに」
    hid = await m.evaluate("() => [...GR.docs.notes.values()].find(x => x.t === 'はなこのメモ').id")
    tid = await m.evaluate(f"() => {{ const id = 'tg' + Date.now().toString(36); Store.putNote({{ id, k: D.towns['14204'][22].k, d: '2026-11-10', w: {{ u: 'u2', i: '{hid}', y: 1 }}, tags: ['散歩部'] }}); return id; }}")
    await m.wait_for_timeout(1500); await m.evaluate("() => renderDrawer()"); await m.wait_for_timeout(300)
    r = await m.evaluate("""() => { const days = [...document.querySelectorAll('#dBody .gday')].map(h => h.dataset.d);
      const blk = [...document.querySelectorAll('#dBody .gblk')].find(b => b.textContent.includes('はなこのメモ'));
      return [days, blk && blk.querySelectorAll('.gpl .gdots i').length, blk && blk.querySelector('.gpl').textContent.includes('いっしょ'), blk && [...blk.querySelectorAll('.gln .gt')].map(x => x.textContent), $('#dBody').innerText.includes('あなたと、いっしょに')]; }""")
    check('group: あなたと by day, newest first; いっしょ is two dots on the town, not a line', r[0] == sorted(r[0], reverse=True) and '2026-11-10' in r[0] and len(set(r[0])) == len(r[0]) and r[1] == 2 and r[2] and r[3] == ['はなこのメモ'] and not r[4], r)
    # a line opens its memo: the town, and that memo lit for a moment
    await m.evaluate("() => [...document.querySelectorAll('#dBody .gln')].find(b => b.textContent.includes('はなこのメモ')).click()"); await m.wait_for_timeout(700)
    r = await m.evaluate(f"() => [S.sel && S.sel.key === D.towns['14204'][22].k, [...document.querySelectorAll('#sEntries .entry.lit')].map(e => e.dataset.id)]")
    check('group: a line in あなたと opens its town, with that memo lit', r[0] and r[1] == [hid], r)
    await m.evaluate(f"() => {{ Store.delNote('{tid}'); closePanel('sheet'); openDrawer('group'); }}"); await m.wait_for_timeout(700)
    ok = await m.evaluate("() => townNodes[30].style.fill === hexRgb(GR.color('u2')) && [...document.querySelectorAll('#dBody .gwalk')].some(b => b.textContent.includes('ニトリ、サイゼリア'))")
    await m.evaluate("() => [...document.querySelectorAll('#dBody .gwalk')].find(b => b.textContent.includes('ニトリ、サイゼリア')).click()"); await m.wait_for_timeout(1200)
    check('group: a shared day shows its towns, and opens to read (no line)', ok and await m.evaluate("() => $('#wTitle').textContent === 'ニトリ、サイゼリア' && !$('#track').getAttribute('d') && $('#wBody').innerText.includes('通った町 2')"))
    # a second group: the switch, and 共有 when writing goes only where chosen
    await m.evaluate("() => closePanel('wsheet')"); await m.wait_for_timeout(300)
    await m.evaluate("async () => { await GR.create('家族'); }"); await m.wait_for_timeout(1500)
    check('group: two groups at once, each in the switch', await m.evaluate("() => [...document.querySelectorAll('#grp .gseg button')].map(b => b.textContent).join('/') === '自分/散歩部/家族'"))
    await m.evaluate("() => { localStorage.removeItem('sanpo-share'); selectTown(5, false); }"); await m.wait_for_timeout(900)
    await m.evaluate("() => { plus(); [...document.querySelectorAll('#fShare .shc')].find(b => b.textContent === '家族').click(); }"); await m.wait_for_timeout(200)
    await m.fill('#fText', '家族だけ'); await m.click('#fSave'); await m.wait_for_timeout(2500)
    r = await m.evaluate("""() => { const n = [...Store.notes.values()].find(x => x.t === '家族だけ'), M = window.__FBMOCK.__store, [a, b] = GR.gids();
      return [M.has('groups/' + a + '/notes/u1_' + n.id), M.has('groups/' + b + '/notes/u1_' + n.id)]; }""")
    check('group: 共有 sends a memo only to the group chosen', r == [False, True], r)
    # v2.28.0 家の町: a town set as home never goes to a group — its memos come off (even one chosen to share), a shared day leaves it out of the towns passed
    r = await m.evaluate("""async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), n = [...Store.notes.values()].find(x => x.t === '家族だけ'), M = window.__FBMOCK.__store, [, b] = GR.gids(), k = n.k, G = GR.list.get(b);
      const d = '2026-11-20', k6 = D.towns['14204'][6].k; Store.putWalk(d, { tw: [k, k6], tags: [G.gtag()] }); await wait(2500);
      const a0 = [M.has('groups/' + b + '/notes/u1_' + n.id), (M.get('groups/' + b + '/walks/u1_' + d) || {}).tw];
      Store.setHome(k, true); await wait(2500);
      const a1 = [M.has('groups/' + b + '/notes/u1_' + n.id), (M.get('groups/' + b + '/walks/u1_' + d) || {}).tw, G.isShared(n)];
      selectTown(5, false); await wait(600); plus(); await wait(400);
      const lab = $('#fSave').textContent, note = $('#fShare').textContent; $('#cX').click(); await wait(300);
      $('#bData').click(); await wait(700); const box = [!$('#grHome').hidden, $('#grHomeList').textContent.includes(D.towns['14204'][5].n)]; closePanel('modal'); await wait(300);
      Store.setHome(k, false); Store.putWalk(d, { tw: [], tags: [] }); closePanel('sheet'); await wait(2500); return [a0[0], JSON.stringify(a0[1]) === JSON.stringify([k, k6]), a1[0], JSON.stringify(a1[1]) === JSON.stringify([k6]), a1[2], lab, note.includes('家の町なので'), box]; }""")
    check('group: 家の町 — never to a group: its memos come off (even one chosen), a shared day leaves it out; 設定 shows it', r == [True, True, False, True, False, 'ここ、だけ のこす', True, [True, True]], r)
    # けす (v2.17.0): a line of あなたと opens my memo (lit); けす is beside なおす on my own memos only; it goes from the group too (and says so)
    await m.evaluate("() => { GR.view = GR.gids()[1]; GR.saveView(); groupIndex(); paintGroup(); changed(); closePanel('sheet'); openDrawer('group'); }"); await m.wait_for_timeout(800)
    rows = await m.evaluate("() => [[...document.querySelectorAll('#dBody .gln .gt')].map(b => b.textContent), document.querySelectorAll('#dBody .swd, #dBody .kesu').length]")
    await m.evaluate("() => [...document.querySelectorAll('#dBody .gln')].find(b => b.textContent.includes('家族だけ')).click()"); await m.wait_for_timeout(700)
    lit = await m.evaluate("() => { const e = document.querySelector('#sEntries .entry.lit'); return !!e && e.textContent.includes('家族だけ'); }")
    await m.evaluate("() => document.querySelector('#sEntries .entry.lit .acts .kesu').click()"); await m.wait_for_timeout(2500)
    r = await m.evaluate("() => { const M = window.__FBMOCK.__store, b = GR.gids()[1]; return [$('#toast').textContent, [...Store.notes.values()].some(x => x.t === '家族だけ'), [...M.keys()].some(k => k.startsWith('groups/' + b + '/notes/u1_'))]; }")
    await m.evaluate("() => { GR.view = GR.gids()[0]; GR.saveView(); groupIndex(); paintGroup(); changed(); Pane.leave(); selectTown(22, false); }"); await m.wait_for_timeout(1200)
    theirs = await m.evaluate("() => [document.querySelectorAll('#sEntries .entry.other').length, document.querySelectorAll('#sEntries .entry.other .kesu').length]")
    check('group: けす from a line of あなたと → my memo, lit → けす; only on my own memos; gone from the group too', rows == [['家族だけ'], 0] and lit and '家族からも' in r[0] and not r[1] and not r[2] and theirs[0] > 0 and theirs[1] == 0, [rows, lit, r, theirs])
    check('group: no errors on the page', not errs, errs)
    await ctx.close()

def parts():   # v2.12.0~: the page is index.html + its parts (css/, js/), each named by its content (?v=)
    import re, hashlib
    html = open(os.path.join(SITE, 'index.html'), encoding='utf-8').read()
    got = re.findall(r'(?:href|src)="((?:css|js)/[\w-]+\.(?:css|js))\?v=([0-9a-f]+)"', html)
    def same(f, v):
        p = os.path.join(SITE, f)
        return os.path.exists(p) and len(v) >= 8 and hashlib.sha256(open(p, 'rb').read()).hexdigest().startswith(v)
    bad = [f for f, v in got if not same(f, v)]
    check('files: every part of the page is there, and its ?v= matches what is in it', len(got) >= 9 and not bad, bad or got)

async def main():
    parts()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1'], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            kw = {'args': ['--no-sandbox']}
            if os.environ.get('CHROME'): kw['executable_path'] = os.environ['CHROME']
            b = await p.chromium.launch(**kw)
            base = f'http://127.0.0.1:{PORT}'
            for phone in (True, False):
                await app(b, phone, base)
            await together(b, base)
            await offline(b, f'http://localhost:{PORT}')   # the offline copy needs a secure address (localhost counts)
            await b.close()
    finally:
        srv.terminate()
    print(f'\n{len(PASSES)} passed, {len(FAILS)} failed')
    if FAILS: sys.exit(1)

asyncio.run(main())
