// ==UserScript==
// @name         AdvancedPixivEN
// @namespace    https://pixiv.net/
// @version      5.3.0
// @description  Download images from Pixiv illustration/manga pages with automatic multi-page packaging and automatic Ugoira-to-GIF encoding / Unlock restricted browsing history links / PID quick search / Tag quick search
// @author       MCcreeper_0, DeepSeek, ChatGPT
// @match        https://www.pixiv.net/*
// @grant        GM_xmlhttpRequest
// @connect      i.pximg.net
// @connect      i-cf.pximg.net
// @connect      i-cn.pximg.net
// @connect      pximg.net
// @connect      *
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================
   * User Configuration
   * ========================================================= */

  // Multi-page archive format: 'zip' (default), 'tar' or '7z'
  // 7z requires the separate "AdvancedPixiv 7z High-Compression Extension"
  const ARCHIVE_FORMAT = 'zip'; // String: 'zip'/'tar'/'7z'

  // Whether to persist favorite tags to localStorage (if false, valid for current session only)
  const SAVE_TAG_FAVORITES = true; // Boolean: true/false / String: 'true'/'false'/'1'/'0'

  // Whether to show special tags in tag search (e.g. Original, AI-generated, R-18, etc.)
  const SHOW_SPECIAL_TAGS = false; // Boolean: true/false / String: 'true'/'false'/'1'/'0'

  // Whether to automatically encode Ugoira animations into GIF; if disabled, download the original
  // frame archive (.zip) and frame sequence info (.json) directly, for lossless encoding (e.g. webp) with other tools
  const ENCODE_UGOIRA_GIF = true; // Boolean: true/false / String: 'true'/'false'/'1'/'0'

  /* =========================================================
   * 外部 DOM 依赖
   * ========================================================= */

  const SELECTORS = {
    // 模块 A：下载（fiber 起点与 NEXT_DATA）
    fiberHosts: [
      'button.gtm-main-bookmark',
      'a[href^="/bookmark_add.php"]',
      '#__next',
    ],
    nextData: '#__NEXT_DATA__',
    nextRoot: '#__next',

    // 模块 B：历史记录
    historyPage: /\/history\.php/,
    historyHeader: '.history-header',
    historyTitle: '.history-header .title',
    historyTitleInner: '.title',
    historyTitleTrial: '.history-header .title > .trial',
    historyItem: '._history-item',
    historyItemLink: 'a._history-item',
    fixedContainer: '.ui-fixed-container',

    // 模块 C：PID 快捷搜索
    pidSearchInput: 'input.charcoal-text-field-input',
    pidDropdownText1: '珍藏册',
    pidDropdownText2: '插画·漫画',
    pidDropdownText3: '用户',
    pidItemClass: '.pxdl-pid-option',
    userPidItemClass: '.pxdl-user-pid-option',
    pidIconTag: 'pixiv-icon',
    pidButtonSpan: 'span',
    iconVisibleClass: 'visible',
    iconInvisibleClass: 'invisible',

    // 模块 D：作品内标签搜索
    tagStatsAnchors: [
      'a[href*="bookmark_detail.php"]',
      'img[src*="likeCount"]',
      'img[src*="viewCount"]',
    ],
    tagListAnchors: [
      'a.gtm-new-work-tag-event-click',
      'a[href^="/tags/"][href$="/artworks"]',
    ],
    primaryTagLinks: [
      'a.gtm-new-work-tag-event-click',
      'a[href^="/tags/"][href$="/artworks"]',
    ],
    translatedTagLinks: [
      'a.gtm-new-work-translate-tag-event-click',
    ],
    normalTagClass: 'gtm-new-work-tag-event-click',

    // 模块 D：官方「喜欢的标签」管理弹窗（界面 B）
    officialModalTitle: '.charcoal-modal-header-title',
    officialModalDialog: '.charcoal-modal-dialog',
    officialModalBackground: '.charcoal-modal-background',
    officialTagForm: 'form',
    officialModalBody: '.charcoal-modal-body',
    officialTagName: '.text-14.text-text1',
    officialTagTranslation: '.text-\\[10px\\].text-text3',
    officialTagTranslationFallback: '.text-\\[10px\\]',

    // 模块 D：官方「喜欢的标签」搜索界面弹窗（界面 A）
    officialModalPresentation: '[role="presentation"]',
    officialTagAnchor: 'a[href^="/tags/"]',

    // 模块 D：搜索面板中的标签工具栏
    searchTagToolbar: '.overflow-y-auto .justify-between',
  };

  const _fmt = String(ARCHIVE_FORMAT || '').toLowerCase();

  const FORMAT = (
    _fmt === 'tar' ||
    _fmt === 'zip' ||
    _fmt === '7z'
  ) ? _fmt : 'zip';

  const log = (...a) => console.log('[advanced-pixiv]', ...a);
  const warn = (...a) => console.warn('[advanced-pixiv]', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (_fmt !== FORMAT) {
    warn('Invalid ARCHIVE_FORMAT, falling back to zip:', ARCHIVE_FORMAT);
  }

  // SAVE_TAG_FAVORITES 规范化
  const PERSIST_TAG_FAVORITES = (() => {
    if (SAVE_TAG_FAVORITES === true || SAVE_TAG_FAVORITES === false) {
      return SAVE_TAG_FAVORITES;
    }
    const s = String(SAVE_TAG_FAVORITES).toLowerCase();
    if (s === 'false' || s === '0' || s === '') return false;
    if (s === 'true' || s === '1') return true;
    return true;
  })();

  if (typeof SAVE_TAG_FAVORITES !== 'boolean') {
    warn(
      'SAVE_TAG_FAVORITES is recommended to be a boolean. Current value:',
      SAVE_TAG_FAVORITES,
      '-> effective value:',
      PERSIST_TAG_FAVORITES
    );
  }

  // SHOW_SPECIAL_TAGS 规范化
  const SHOW_SPECIAL_TAGS_RESOLVED = (() => {
    if (SHOW_SPECIAL_TAGS === true || SHOW_SPECIAL_TAGS === false) {
      return SHOW_SPECIAL_TAGS;
    }
    const s = String(SHOW_SPECIAL_TAGS).toLowerCase();
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0' || s === '') return false;
    return false;
  })();

  if (typeof SHOW_SPECIAL_TAGS !== 'boolean') {
    warn(
      'SHOW_SPECIAL_TAGS is recommended to be a boolean. Current value:',
      SHOW_SPECIAL_TAGS,
      '-> effective value:',
      SHOW_SPECIAL_TAGS_RESOLVED
    );
  }

  // ENCODE_UGOIRA_GIF normalization (default true: auto-encode GIF)
  const ENCODE_UGOIRA_GIF_RESOLVED = (() => {
    if (ENCODE_UGOIRA_GIF === true || ENCODE_UGOIRA_GIF === false) {
      return ENCODE_UGOIRA_GIF;
    }
    const s = String(ENCODE_UGOIRA_GIF).toLowerCase();
    if (s === 'false' || s === '0') return false;
    if (s === 'true' || s === '1') return true;
    // Unrecognized: fall back to true (keep auto-encoding GIF)
    return true;
  })();

  if (typeof ENCODE_UGOIRA_GIF !== 'boolean') {
    warn(
      'ENCODE_UGOIRA_GIF is recommended to be a boolean. Current value:',
      ENCODE_UGOIRA_GIF,
      '-> effective value:',
      ENCODE_UGOIRA_GIF_RESOLVED
    );
  }

  /* =========================================================
   * 模块 A：下载功能
   * ========================================================= */

  const FAB_ID = 'pxdl-fab';
  const TASK_FAB_ID = 'pxdl-task-fab';
  const PANEL_ID = 'pxdl-task-panel';
  const MAX_CONCURRENT = 2;

  const DL_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3.5v10.5"/><path d="M7.5 9.5 12 14l4.5-4.5"/><path d="M4 16.5v3A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-3"/></svg>`;
  const LIST_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`;

  function isIllustLike(o, pid) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const id = o.illustId != null ? o.illustId : o.id != null ? o.id : o.illust_id;
    if (String(id) !== String(pid)) return false;
    const urls = o.urls || o.imageUrls;
    return !!(urls && typeof urls.original === 'string' && urls.original.length > 0);
  }

  let _nextDataCache;
  function getNextData() {
    if (_nextDataCache !== undefined) return _nextDataCache;
    const el = document.querySelector(SELECTORS.nextData);
    if (!el) return (_nextDataCache = null);
    try { _nextDataCache = JSON.parse(el.textContent); } catch (e) { _nextDataCache = null; }
    return _nextDataCache;
  }

  function deepFindIllust(root, pid) {
    if (!root) return null;
    const stack = [root], seen = new Set();
    while (stack.length) {
      const n = stack.pop();
      if (!n || typeof n !== 'object' || seen.has(n)) continue;
      seen.add(n);
      if (isIllustLike(n, pid)) return n;
      for (const k in n) { const v = n[k]; if (v && typeof v === 'object') stack.push(v); }
    }
    return null;
  }

  function getFiber(dom) {
    if (!dom) return null;
    for (const k in dom) {
      if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return dom[k];
    }
    for (const k in dom) {
      if (k.startsWith('__reactContainer$')) {
        const v = dom[k];
        if (v && v.current) return v.current;
        if (v) return v;
      }
    }
    return null;
  }

  function searchFiber(rootFiber, pid) {
    const stack = [rootFiber], seen = new Set();
    let budget = 80000;
    while (stack.length && budget-- > 0) {
      const f = stack.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      const props = f.memoizedProps;
      if (props && typeof props === 'object') {
        if (isIllustLike(props, pid)) return props;
        for (const key of ['illust', 'data', 'item', 'illustData', 'detail', 'illustDetail']) {
          if (isIllustLike(props[key], pid)) return props[key];
        }
      }
      if (f.child) stack.push(f.child);
      if (f.sibling) stack.push(f.sibling);
    }
    return null;
  }

  function findIllustInFiber(pid) {
    const hosts = [];
    for (const sel of SELECTORS.fiberHosts) {
      const el = document.querySelector(sel);
      if (el) hosts.push(el);
    }
    hosts.push(document.body);

    for (const host of hosts) {
      let fiber = getFiber(host);
      if (!fiber) continue;
      let depth = 0;
      while (fiber.return && depth++ < 2000) fiber = fiber.return;
      const found = searchFiber(fiber, pid);
      if (found) return found;
    }
    return null;
  }

  function masterToOriginal(url) {
    let u = String(url).split('?')[0].split('#')[0];
    u = u.replace(/\/c\/[^/]+\/img-master\//, '/img-original/');
    u = u.replace('/img-master/', '/img-original/');
    u = u.replace(/_master\d+(\.\w+)$/, '$1');
    return u;
  }

  function findIllustFromDom(pid) {
    const map = new Map();
    const re = new RegExp('/' + pid + '(?:_p(\\d+))?_master\\d+\\.[A-Za-z0-9]+');
    for (const img of document.querySelectorAll('img')) {
      const cands = [];
      if (img.currentSrc) cands.push(img.currentSrc);
      if (img.src) cands.push(img.src);
      const srcset = img.getAttribute('srcset');
      if (srcset) for (const part of srcset.split(',')) {
        const c = part.trim().split(/\s+/)[0]; if (c) cands.push(c);
      }
      const ds = img.getAttribute('data-src'); if (ds) cands.push(ds);
      for (const c of cands) {
        const m = String(c).match(re);
        if (!m) continue;
        const idx = m[1] ? parseInt(m[1], 10) : 0;
        if (!map.has(idx)) map.set(idx, masterToOriginal(c));
        break;
      }
    }
    if (!map.size) return null;
    const pages = [...map.keys()].sort((a, b) => a - b)
      .map((i) => ({ url: map.get(i), extGuess: true }));
    return { id: pid, illustId: pid, pageCount: pages.length, illustType: 0, _pages: pages, _fromDom: true };
  }

  function resolveIllust(pid) {
    let r = null;
    const nd = getNextData();
    if (nd) r = deepFindIllust(nd, pid);
    if (!r) r = findIllustInFiber(pid);
    if (!r) r = findIllustFromDom(pid);
    return r;
  }

  function isUgoiraIllust(illust) {
    if (!illust) return false;
    const t = illust.illustType != null ? illust.illustType : illust.type;
    if (t === 2 || t === 'ugoira') return true;
    const urls = [];
    if (illust.urls && typeof illust.urls === 'object') {
      for (const k in illust.urls) if (typeof illust.urls[k] === 'string') urls.push(illust.urls[k]);
    }
    if (typeof illust.originalImageUrl === 'string') urls.push(illust.originalImageUrl);
    for (const u of urls) {
      const clean = u.split('?')[0].toLowerCase();
      if (clean.endsWith('.zip')) return true;
      if (t == null && clean.includes('ugoira')) return true;
    }
    return false;
  }

  const ugoiraState = new Map();
  const ugoiraAttemptAt = new Map();
  const UGOIRA_PROBE_INTERVAL = 600;

  function detectUgoira(pid) {
    if (ugoiraState.has(pid)) return ugoiraState.get(pid);
    const now = Date.now();
    const last = ugoiraAttemptAt.get(pid) || 0;
    if (now - last < UGOIRA_PROBE_INTERVAL) return null;
    ugoiraAttemptAt.set(pid, now);
    let illust = null;
    try { illust = resolveIllust(pid); } catch (e) { illust = null; }
    if (!illust) return null;
    const isU = isUgoiraIllust(illust);
    ugoiraState.set(pid, isU);
    return isU;
  }

  function buildImagePages(illust) {
    if (illust._pages) return illust._pages;
    const original = illust.urls && illust.urls.original;
    const metaPages = Array.isArray(illust.metaPages) ? illust.metaPages : [];
    const count = Math.max(illust.pageCount || 0, metaPages.length || 0) || 1;
    const pages = [];
    for (let i = 0; i < count; i++) {
      const mp = metaPages[i];
      let url =
        (mp && mp.imageUrls && mp.imageUrls.original) ||
        (mp && mp.urls && mp.urls.original) ||
        (mp && mp.imageUrl) || null;
      if (!url) {
        if (typeof original !== 'string' || !original) continue;
        url = /_p\d+\./.test(original) ? original.replace(/_p\d+\./, `_p${i}.`) : original;
      }
      pages.push({ url });
    }
    return pages;
  }

  function fetchBinary(url, referer, task) {
    return new Promise((resolve, reject) => {
      const headers = { Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8' };
      if (referer) headers.Referer = referer;

      const state = { settled: false, req: null };

      const abortFn = () => {
        try {
          if (state.req && typeof state.req.abort === 'function') state.req.abort();
        } catch (e) { /* ignore */ }
      };

      const finish = (fn, val) => {
        if (state.settled) return;
        state.settled = true;
        if (task && task._abort === abortFn) task._abort = null;
        fn(val);
      };

      if (task) task._abort = abortFn;

      state.req = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        headers,
        timeout: 120000,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) finish(resolve, r.response);
          else finish(reject, Object.assign(new Error(`HTTP ${r.status} ${url}`), { status: r.status, url }));
        },
        onerror: () => finish(reject, Object.assign(new Error(`network error: ${url}`), { network: true, url })),
        ontimeout: () => finish(reject, Object.assign(new Error(`timeout: ${url}`), { network: true, url, timeout: true })),
        onabort: () => finish(reject, Object.assign(new Error(`abort: ${url}`), { aborted: true, url })),
      });

      if (task && task.canceled) abortFn();
    });
  }

  function extOf(url) {
    const clean = String(url).split('?')[0].split('#')[0];
    const m = clean.match(/\.([A-Za-z0-9]{1,6})$/);
    return m ? m[1].toLowerCase() : 'png';
  }

  function mimeOf(ext) {
    ext = ext.toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'webp') return 'image/webp';
    return 'application/octet-stream';
  }

  function candidateUrls(page, pid) {
    const list = [];
    const add = (u) => {
      if (!u || typeof u !== 'string') return;
      const clean = u.split('?')[0].split('#')[0];
      if (!/^https?:\/\//.test(clean)) return;
      if (!list.includes(clean)) list.push(clean);
    };
    if (page.url) {
      if (!page.extGuess) {
        add(page.url);
      } else {
        const base = page.url.replace(/\.[A-Za-z0-9]{1,6}$/, '');
        const bases = [base];
        if (!/_p\d+$/.test(base)) bases.push(base + '_p0');
        for (const b of bases) for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp']) add(`${b}.${ext}`);
      }
    }
    try {
      for (const e of performance.getEntriesByType('resource')) {
        const u = String(e.name);
        if (!u.includes(pid)) continue;
        if (/_master\d+|_square\d+|_custom\d+/i.test(u)) continue;
        if (!/\.(png|jpe?g|gif|webp)(\?|$)/i.test(u)) continue;
        add(u);
      }
    } catch (e) {}
    return list;
  }

  async function fetchPage(page, referer, pid, task) {
    if (!page || typeof page.url !== 'string' || !/^https?:\/\//.test(page.url)) {
      throw new Error('Invalid image URL: ' + String(page && page.url));
    }
    const urls = candidateUrls(page, pid);
    let lastErr;
    for (const u of urls) {
      if (task && task.canceled) throw Object.assign(new Error('canceled'), { aborted: true });
      try {
        const buf = await fetchBinary(u, referer, task);
        const ext = extOf(u);
        log('downloaded:', u, `(${ext}, ${buf.byteLength} bytes)`);
        return { buf, ext, url: u };
      } catch (e) {
        if (task && task.canceled) throw Object.assign(new Error('canceled'), { aborted: true });
        if (e && e.aborted) throw e;
        lastErr = e;
      }
    }
    throw lastErr || new Error('All candidate URLs failed');
  }

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // Native DEFLATE (deflate-raw) support probe: checked once, falls back to Store entirely if unavailable
  const DEFLATE_RAW_SUPPORTED = (() => {
    try {
      if (typeof CompressionStream === 'undefined') return false;
      new CompressionStream('deflate-raw');
      return true;
    } catch (e) {
      return false;
    }
  })();

  // Compress a single Uint8Array with native CompressionStream (deflate-raw); returns the compressed Uint8Array
  async function deflateRaw(bytes) {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const reader = cs.readable.getReader();
    const chunks = [];
    let total = 0;
    let ok = false;
    // Read concurrently with writing to avoid backpressure deadlock
    const readAll = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
    })();
    try {
      await writer.write(bytes);
      await writer.close();
      await readAll;
      ok = true;
    } finally {
      if (!ok) { try { reader.cancel(); } catch (e) { /* ignore */ } }
      try { reader.releaseLock(); } catch (e) { /* ignore */ }
      try { writer.releaseLock(); } catch (e) { /* ignore */ }
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  async function makeZip(entries) {
    const enc = new TextEncoder();
    const localChunks = [], centralChunks = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    for (const e of entries) {
      const nameBytes = enc.encode(e.name);
      let raw = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data);
      const size = raw.length;
      const crc = crc32(raw);

      // Always compress every file with DEFLATE (method 8); fall back to Store (method 0) only when unavailable or on compression failure
      let method = 0;
      let payload = raw;
      if (DEFLATE_RAW_SUPPORTED) {
        try {
          const z = await deflateRaw(raw);
          if (z) { method = 8; payload = z; }
        } catch (err) {
          // On compression error, safely fall back to Store so the whole ZIP task never fails
          log('DEFLATE compression failed, falling back to Store for this file:', e.name, err);
          method = 0;
          payload = raw;
        }
      }
      const compSize = payload.length;

      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, method, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, compSize, true); lh.setUint32(22, size, true);
      lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true);
      localChunks.push(new Uint8Array(lh.buffer), nameBytes, payload);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, compSize, true);
      ch.setUint32(24, size, true); ch.setUint16(28, nameBytes.length, true); ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      centralChunks.push(new Uint8Array(ch.buffer), nameBytes);

      offset += 30 + nameBytes.length + compSize;

      // Release this file's temporary references; compressed data already lives in localChunks
      payload = null;
      raw = null;
    }

    const cdStart = offset;
    let cdSize = 0;
    for (const c of centralChunks) cdSize += c.length;

    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(4, 0, true); eocd.setUint16(6, 0, true);
    eocd.setUint16(8, entries.length, true); eocd.setUint16(10, entries.length, true);
    eocd.setUint32(12, cdSize, true); eocd.setUint32(16, cdStart, true); eocd.setUint16(20, 0, true);

    return new Blob([...localChunks, ...centralChunks, new Uint8Array(eocd.buffer)], { type: 'application/zip' });
  }

  function makeTar(entries) {
    const enc = new TextEncoder();
    const BLOCK = 512;
    const chunks = [];
    const now = Math.floor(Date.now() / 1000);

    function writeOct(buf, offset, length, value) {
      const s = (value >>> 0).toString(8).padStart(length - 1, '0').slice(-(length - 1));
      for (let i = 0; i < length - 1; i++) buf[offset + i] = s.charCodeAt(i);
      buf[offset + length - 1] = 0;
    }

    for (const e of entries) {
      const nameBytes = enc.encode(e.name);
      const data = e.data;
      const header = new Uint8Array(BLOCK);

      header.set(nameBytes.subarray(0, 100), 0);
      writeOct(header, 100, 8, 0o644);
      writeOct(header, 108, 8, 0);
      writeOct(header, 116, 8, 0);
      writeOct(header, 124, 12, data.length);
      writeOct(header, 136, 12, now);
      for (let i = 148; i < 156; i++) header[i] = 0x20;
      header[156] = 0x30;
      header[257] = 0x75; header[258] = 0x73; header[259] = 0x74;
      header[260] = 0x61; header[261] = 0x72; header[262] = 0x00;
      header[263] = 0x30; header[264] = 0x30;

      let sum = 0;
      for (let i = 0; i < BLOCK; i++) sum += header[i];
      const cs = sum.toString(8).padStart(6, '0').slice(-6);
      for (let i = 0; i < 6; i++) header[148 + i] = cs.charCodeAt(i);
      header[154] = 0x00;
      header[155] = 0x20;

      chunks.push(header);
      chunks.push(data);

      const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
      if (pad) chunks.push(new Uint8Array(pad));
    }

    chunks.push(new Uint8Array(BLOCK * 2));
    return new Blob(chunks, { type: 'application/x-tar' });
  }

  /* =========================================================
   * Module A extension: 7z solid-compression messaging
   * Actual compression is performed by the separate AdvancedPixiv 7z extension
   * ========================================================= */

  const AP7Z_CHANNEL = 'advancedpixiv-7z-v1';
  let ap7zRequestSeq = 0;

  function make7zArchive(entries, task) {
    return new Promise((resolve, reject) => {
      if (task && task.canceled) {
        reject(Object.assign(new Error('canceled'), { aborted: true }));
        return;
      }

      const requestId = `ap7z-${Date.now()}-${++ap7zRequestSeq}`;
      let phase = 'probing';
      let timer = null;
      let settled = false;

      function send(type, extra, transfer) {
        const message = Object.assign({
          channel: AP7Z_CHANNEL,
          sender: 'main',
          type,
          requestId,
        }, extra || {});

        if (transfer && transfer.length) {
          window.postMessage(message, location.origin, transfer);
        } else {
          window.postMessage(message, location.origin);
        }
      }

      function cleanup() {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }

        window.removeEventListener('message', onMessage);

        if (task && task._abort === abortRequest) {
          task._abort = null;
        }
      }

      function finish(callback, value) {
        if (settled) return;

        settled = true;
        cleanup();
        callback(value);
      }

      function setTimer(ms, callback) {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(callback, ms);
      }

      // Safe to fall back to ZIP only before image data has been transferred.
      function fallbackToZip(reason) {
        try {
          send('cancel');
        } catch (error) {
          /* ignore */
        }

        if (task) {
          task.note = reason || '7z extension unavailable, falling back to ZIP';
          renderTasks();
        }

        finish(resolve, null);
      }

      function abortRequest() {
        try {
          send('cancel');
        } catch (error) {
          /* ignore */
        }

        finish(
          reject,
          Object.assign(new Error('canceled'), { aborted: true })
        );
      }

      function onMessage(event) {
        if (event.origin !== location.origin) return;

        const message = event.data;

        if (
          !message ||
          message.channel !== AP7Z_CHANNEL ||
          message.sender !== 'addon' ||
          message.requestId !== requestId
        ) {
          return;
        }

        // Extension is queuing or initializing.
        if (message.type === 'loading') {
          if (phase === 'probing') {
            phase = 'loading';

            setTimer(120000, () => {
              fallbackToZip('7z engine init timeout, falling back to ZIP');
            });
          }

          if (task) {
            task.note = message.stage || 'Initializing 7z engine';
            renderTasks();
          }

          return;
        }

        // Extension missing or initialization failed.
        if (message.type === 'unavailable') {
          if (phase === 'probing' || phase === 'loading') {
            fallbackToZip(
              (message.message || '7z extension unavailable') + ', falling back to ZIP'
            );
          } else {
            finish(
              reject,
              new Error(message.message || '7z extension unavailable')
            );
          }

          return;
        }

        // 7z engine ready: start transferring the original image data.
        if (message.type === 'ready' && phase === 'loading') {
          phase = 'compressing';

          if (task) {
            task.note = 'Transferring image data to 7z worker';
            renderTasks();
          }

          const files = [];
          const transfer = [];
          const transferredBuffers = new Set();

          try {
            for (const entry of entries) {
              if (
                !(entry.data instanceof Uint8Array) ||
                !entry.data.length
              ) {
                throw new Error(
                  'Invalid file data to compress: ' + entry.name
                );
              }

              const data = entry.data;
              let buffer;

              // Transfer the original ArrayBuffer directly when possible to avoid extra copies.
              // Otherwise (partial view or buffer already used) make a copy.
              if (
                data.byteOffset === 0 &&
                data.byteLength === data.buffer.byteLength &&
                !transferredBuffers.has(data.buffer)
              ) {
                buffer = data.buffer;
              } else {
                buffer = data.slice().buffer;
              }

              transferredBuffers.add(buffer);
              transfer.push(buffer);

              files.push({
                name: entry.name,
                data: buffer
              });
            }

            send('compress', { files }, transfer);

          } catch (error) {
            try {
              send('cancel');
            } catch (ignored) {
              /* ignore */
            }

            finish(reject, error);
            return;
          }

          if (task) {
            task.note = 'Running LZMA2 solid compression';
            renderTasks();
          }

          // Max compression time: 30 minutes.
          setTimer(30 * 60 * 1000, () => {
            try {
              send('cancel');
            } catch (error) {
              /* ignore */
            }

            finish(
              reject,
              new Error('7z compression exceeded 30 minutes, task aborted')
            );
          });

          return;
        }

        // Receive compression progress.
        if (message.type === 'progress' && phase === 'compressing') {
          if (task) {
            const percent = Number(message.percent);
            const stage = message.stage || 'Running LZMA2 solid compression';

            task.note = Number.isFinite(percent) && percent > 0
              ? `${stage} ${Math.min(100, Math.round(percent))}%`
              : stage;

            renderTasks();
          }

          return;
        }

        // Receive the compression result.
        if (message.type === 'result' && phase === 'compressing') {
          const buffer = message.buffer;

          if (
            !(buffer instanceof ArrayBuffer) ||
            buffer.byteLength < 32
          ) {
            finish(
              reject,
              new Error('7z extension returned invalid compressed data')
            );

            return;
          }

          // 7z file fixed signature: 37 7A BC AF 27 1C
          const signature = new Uint8Array(buffer, 0, 6);
          const expected = [
            0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c
          ];

          for (let i = 0; i < expected.length; i++) {
            if (signature[i] !== expected[i]) {
              finish(
                reject,
                new Error('Result is not a valid 7z file')
              );
              return;
            }
          }

          finish(resolve, {
            blob: new Blob(
              [buffer],
              { type: 'application/x-7z-compressed' }
            ),
            ext: '7z',
            mime: 'application/x-7z-compressed'
          });

          return;
        }

        // Error after compression started: report failure directly.
        // Do not fall back to ZIP using the already-transferred image data.
        if (message.type === 'error' && phase === 'compressing') {
          finish(
            reject,
            new Error(message.message || '7z compression failed')
          );
        }
      }

      if (task) task._abort = abortRequest;

      window.addEventListener('message', onMessage);

      // Ask whether the extension exists.
      send('probe');

      // No extension response within 2.5s means it is not installed.
      setTimer(2500, () => {
        if (phase === 'probing') {
          fallbackToZip('No 7z extension detected, falling back to ZIP');
        }
      });
    });
  }

  async function makeArchive(entries, task) {
    if (FORMAT === 'tar') {
      return { blob: makeTar(entries), ext: 'tar', mime: 'application/x-tar' };
    }

    if (FORMAT === '7z') {
      const archive = await make7zArchive(entries, task);

      // Extension not installed or WASM init failed: fall back to existing ZIP.
      if (archive) return archive;

      warn('7z extension unavailable, fell back to existing ZIP packaging');
    }

    return { blob: await makeZip(entries), ext: 'zip', mime: 'application/zip' };
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  }

  /* =========================================================
   * Module A extension: Ugoira -> GIF download
   * Reuses this module's existing crc32 / saveBlob / sleep / log, etc.
   * No external dependencies.
   * Special thanks to GPT for the ugoira download approach and test code.
   * ========================================================= */

  const UGOIRA_GIF_MAX_PIXELS = 40000000;
  const UGOIRA_GIF_YIELD_PIXELS = 300000;

  function throwIfCanceled(task) {
    if (task && task.canceled) throw Object.assign(new Error('canceled'), { aborted: true });
  }

  // Fetch ugoira metadata (original ZIP URL + frame list and delays)
  function fetchUgoiraMeta(pid) {
    return new Promise((resolve, reject) => {
      const url = `https://www.pixiv.net/ajax/illust/${encodeURIComponent(pid)}/ugoira_meta?lang=zh`;
      const state = { settled: false };
      const finish = (fn, val) => { if (state.settled) return; state.settled = true; fn(val); };
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'json',
        timeout: 120000,
        headers: {
          Accept: 'application/json, text/plain, */*',
          Referer: `https://www.pixiv.net/artworks/${pid}`,
        },
        onload: (r) => {
          if (r.status < 200 || r.status >= 300) {
            finish(reject, Object.assign(new Error(`HTTP ${r.status}`), { status: r.status }));
            return;
          }
          let result = r.response;
          if (!result || typeof result !== 'object') {
            try { result = JSON.parse(r.responseText || ''); }
            catch (e) { finish(reject, new Error('Ugoira metadata is not valid JSON')); return; }
          }
          if (!result || result.error || !result.body) {
            finish(reject, new Error((result && result.message) || 'Pixiv did not return ugoira metadata'));
            return;
          }
          const body = result.body;
          const zipUrl = body.originalSrc || body.src;
          if (typeof zipUrl !== 'string' || !/^https:\/\//i.test(zipUrl)) {
            finish(reject, new Error('No valid ugoira ZIP URL in metadata'));
            return;
          }
          if (!Array.isArray(body.frames) || body.frames.length === 0) {
            finish(reject, new Error('No valid frame list in metadata'));
            return;
          }
          finish(resolve, {
            pid,
            zipUrl,
            frames: body.frames.map((frame) => ({
              file: String(frame.file || ''),
              delay: Math.max(0, Number(frame.delay) || 0),
            })),
            mimeType: body.mime_type || '',
          });
        },
        onerror: () => finish(reject, Object.assign(new Error('Network request failed'), { network: true })),
        ontimeout: () => finish(reject, Object.assign(new Error('Request timed out'), { network: true, timeout: true })),
        onabort: () => finish(reject, Object.assign(new Error('Request aborted'), { aborted: true })),
      });
    });
  }

  // Download the ugoira ZIP resource (abortable via task cancellation)
  function downloadUgoiraZip(url, pid, task) {
    return new Promise((resolve, reject) => {
      const state = { settled: false, req: null };
      const abortFn = () => {
        try { if (state.req && typeof state.req.abort === 'function') state.req.abort(); }
        catch (e) { /* ignore */ }
      };
      const finish = (fn, val) => {
        if (state.settled) return;
        state.settled = true;
        if (task && task._abort === abortFn) task._abort = null;
        fn(val);
      };
      if (task) task._abort = abortFn;
      state.req = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: 120000,
        headers: {
          Accept: 'application/zip, application/octet-stream, */*',
          Referer: `https://www.pixiv.net/artworks/${pid}`,
        },
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) finish(resolve, new Uint8Array(r.response));
          else finish(reject, Object.assign(new Error(`HTTP ${r.status}`), { status: r.status }));
        },
        onerror: () => finish(reject, Object.assign(new Error('Network request failed'), { network: true })),
        ontimeout: () => finish(reject, Object.assign(new Error('Request timed out'), { network: true, timeout: true })),
        onabort: () => finish(reject, Object.assign(new Error('Request aborted'), { aborted: true })),
      });
      if (task && task.canceled) abortFn();
    });
  }

  // Parse the ZIP central directory (supports Store(0)/Deflate(8); no encryption or ZIP64)
  function parseZipDirectory(zipBytes) {
    if (!(zipBytes instanceof Uint8Array) || zipBytes.length < 22) {
      throw new Error('ZIP data too short or invalid');
    }

    const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
    const minOffset = Math.max(0, zipBytes.length - 22 - 0xffff);
    let eocdOffset = -1;

    for (let offset = zipBytes.length - 22; offset >= minOffset; offset -= 1) {
      if (view.getUint32(offset, true) === 0x06054b50) {
        const commentLength = view.getUint16(offset + 20, true);
        if (offset + 22 + commentLength === zipBytes.length) { eocdOffset = offset; break; }
      }
    }

    if (eocdOffset < 0) throw new Error('ZIP central directory end record not found');

    const diskNumber = view.getUint16(eocdOffset + 4, true);
    const centralDisk = view.getUint16(eocdOffset + 6, true);
    const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const centralSize = view.getUint32(eocdOffset + 12, true);
    const centralOffset = view.getUint32(eocdOffset + 16, true);

    if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount) {
      throw new Error('Multi-volume ZIP files are not supported');
    }
    if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new Error('ZIP64 ugoira archives are not supported yet');
    }
    if (centralOffset + centralSize > zipBytes.length) {
      throw new Error('ZIP central directory is out of bounds');
    }

    const decoder = new TextDecoder('utf-8');
    const entries = new Map();
    let offset = centralOffset;
    const centralEnd = centralOffset + centralSize;

    for (let index = 0; index < entryCount; index += 1) {
      if (offset + 46 > centralEnd || view.getUint32(offset, true) !== 0x02014b50) {
        throw new Error(`ZIP central directory corrupted (entry ${index + 1})`);
      }

      const flags = view.getUint16(offset + 8, true);
      const method = view.getUint16(offset + 10, true);
      const checksum = view.getUint32(offset + 16, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const uncompressedSize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const diskStart = view.getUint16(offset + 34, true);
      const localOffset = view.getUint32(offset + 42, true);
      const nameStart = offset + 46;
      const nextOffset = nameStart + nameLength + extraLength + commentLength;

      if (nextOffset > centralEnd) throw new Error('ZIP name or extra field exceeds central directory range');

      const name = decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLength));

      if (diskStart !== 0) throw new Error('Cross-disk ZIP entries are not supported');
      if (flags & 0x0001) throw new Error('Ugoira ZIP is encrypted and cannot be extracted');
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
        throw new Error('ZIP64 file entries are not supported yet');
      }

      if (!name.endsWith('/')) {
        if (localOffset + 30 > zipBytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
          throw new Error(`ZIP local file header corrupted: ${name}`);
        }
        const localNameLength = view.getUint16(localOffset + 26, true);
        const localExtraLength = view.getUint16(localOffset + 28, true);
        const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
        if (dataOffset + compressedSize > zipBytes.length) {
          throw new Error(`ZIP file data out of range: ${name}`);
        }
        entries.set(name, { name, flags, method, checksum, compressedSize, uncompressedSize, dataOffset });
      }

      offset = nextOffset;
    }

    if (entries.size === 0) throw new Error('No usable ugoira frames in ZIP');
    return entries;
  }

  // Native DEFLATE extraction (no third-party library)
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser does not support native DEFLATE decompression; please upgrade');
    }
    let decompressor;
    try { decompressor = new DecompressionStream('deflate-raw'); }
    catch (e) { throw new Error('This browser does not support deflate-raw; please upgrade Chrome / Edge'); }
    const stream = new Blob([compressedBytes]).stream().pipeThrough(decompressor);
    const outputBuffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(outputBuffer);
  }

  async function extractZipEntry(zipBytes, entry) {
    const compressedBytes = zipBytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    let output;
    if (entry.method === 0) output = compressedBytes.slice();
    else if (entry.method === 8) output = await inflateRaw(compressedBytes);
    else throw new Error(`Unsupported ZIP compression method ${entry.method}: ${entry.name}`);

    if (output.length !== entry.uncompressedSize) {
      output = null;
      throw new Error(`Decompressed length mismatch: ${entry.name}`);
    }
    if (crc32(output) !== entry.checksum) {
      output = null;
      throw new Error(`CRC32 checksum mismatch: ${entry.name}`);
    }
    return output;
  }

  function findZipEntry(entries, frameName) {
    const normalizedName = String(frameName || '').replace(/\\/g, '/');
    let entry = entries.get(normalizedName);
    if (entry) return entry;
    const baseName = normalizedName.split('/').pop();
    for (const [name, candidate] of entries) {
      if (name === baseName || name.endsWith(`/${baseName}`)) return candidate;
    }
    return null;
  }

  async function decodeFrame(frameBlob) {
    if (typeof createImageBitmap === 'function') return createImageBitmap(frameBlob);
    return new Promise((resolve, reject) => {
      const image = new Image();
      const objectUrl = URL.createObjectURL(frameBlob);
      image.onload = () => { URL.revokeObjectURL(objectUrl); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Failed to decode ugoira frame image')); };
      image.src = objectUrl;
    });
  }

  function getImageSize(image) {
    return {
      width: image.width || image.naturalWidth || 0,
      height: image.height || image.naturalHeight || 0,
    };
  }

  // GIF palette: 5-bit RGB histogram + Median Cut, per-frame local palette
  function getColorBoxStats(colorBox) {
    let minR = 31, minG = 31, minB = 31;
    let maxR = 0, maxG = 0, maxB = 0;
    let weight = 0;
    for (const color of colorBox.colors) {
      if (color.r < minR) minR = color.r;
      if (color.g < minG) minG = color.g;
      if (color.b < minB) minB = color.b;
      if (color.r > maxR) maxR = color.r;
      if (color.g > maxG) maxG = color.g;
      if (color.b > maxB) maxB = color.b;
      weight += color.count;
    }
    colorBox.minR = minR; colorBox.minG = minG; colorBox.minB = minB;
    colorBox.maxR = maxR; colorBox.maxG = maxG; colorBox.maxB = maxB;
    colorBox.weight = weight;
    colorBox.rangeR = maxR - minR; colorBox.rangeG = maxG - minG; colorBox.rangeB = maxB - minB;
    colorBox.maxRange = Math.max(colorBox.rangeR, colorBox.rangeG, colorBox.rangeB);
    colorBox.score = colorBox.maxRange * Math.sqrt(weight);
    return colorBox;
  }

  async function quantizeCanvas(context, width, height, task) {
    let imageData = context.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    const pixelCount = width * height;
    const histogram = new Uint32Array(32768);

    for (let pixel = 0, dataIndex = 0; pixel < pixelCount; pixel += 1, dataIndex += 4) {
      const red = pixels[dataIndex] >>> 3;
      const green = pixels[dataIndex + 1] >>> 3;
      const blue = pixels[dataIndex + 2] >>> 3;
      histogram[(red << 10) | (green << 5) | blue] += 1;
      if (pixel > 0 && pixel % UGOIRA_GIF_YIELD_PIXELS === 0) { throwIfCanceled(task); await sleep(0); }
    }

    let colors = [];
    for (let key = 0; key < histogram.length; key += 1) {
      const count = histogram[key];
      if (!count) continue;
      colors.push({ key, r: (key >>> 10) & 31, g: (key >>> 5) & 31, b: key & 31, count });
    }

    if (colors.length === 0) { imageData = null; throw new Error('Current ugoira frame has no valid pixels'); }

    let colorBoxes = [getColorBoxStats({ colors })];

    while (colorBoxes.length < 256) {
      let splitIndex = -1;
      let bestScore = -1;
      for (let index = 0; index < colorBoxes.length; index += 1) {
        const box = colorBoxes[index];
        if (box.colors.length < 2 || box.maxRange === 0) continue;
        if (box.score > bestScore) { bestScore = box.score; splitIndex = index; }
      }
      if (splitIndex < 0) break;

      const box = colorBoxes[splitIndex];
      let channel = 'r';
      if (box.rangeG > box.rangeR && box.rangeG >= box.rangeB) channel = 'g';
      else if (box.rangeB > box.rangeR && box.rangeB > box.rangeG) channel = 'b';

      box.colors.sort((a, b) => a[channel] - b[channel]);

      const halfWeight = box.weight / 2;
      let accumulated = 0;
      let cutIndex = 0;
      for (; cutIndex < box.colors.length - 1; cutIndex += 1) {
        accumulated += box.colors[cutIndex].count;
        if (accumulated >= halfWeight) { cutIndex += 1; break; }
      }
      cutIndex = Math.max(1, Math.min(cutIndex, box.colors.length - 1));

      const leftColors = box.colors.slice(0, cutIndex);
      const rightColors = box.colors.slice(cutIndex);
      colorBoxes.splice(splitIndex, 1, getColorBoxStats({ colors: leftColors }), getColorBoxStats({ colors: rightColors }));
      if (colorBoxes.length % 16 === 0) { throwIfCanceled(task); await sleep(0); }
    }

    const palette = new Uint8Array(colorBoxes.length * 3);
    const colorMap = new Uint8Array(32768);

    for (let paletteIndex = 0; paletteIndex < colorBoxes.length; paletteIndex += 1) {
      const box = colorBoxes[paletteIndex];
      let redSum = 0, greenSum = 0, blueSum = 0, total = 0;
      for (const color of box.colors) {
        redSum += (color.r * 8 + 4) * color.count;
        greenSum += (color.g * 8 + 4) * color.count;
        blueSum += (color.b * 8 + 4) * color.count;
        total += color.count;
        colorMap[color.key] = paletteIndex;
      }
      palette[paletteIndex * 3] = Math.round(redSum / total);
      palette[paletteIndex * 3 + 1] = Math.round(greenSum / total);
      palette[paletteIndex * 3 + 2] = Math.round(blueSum / total);
    }

    const indices = new Uint8Array(pixelCount);
    for (let pixel = 0, dataIndex = 0; pixel < pixelCount; pixel += 1, dataIndex += 4) {
      const key = ((pixels[dataIndex] >>> 3) << 10) | ((pixels[dataIndex + 1] >>> 3) << 5) | (pixels[dataIndex + 2] >>> 3);
      indices[pixel] = colorMap[key];
      if (pixel > 0 && pixel % UGOIRA_GIF_YIELD_PIXELS === 0) { throwIfCanceled(task); await sleep(0); }
    }

    imageData = null; colors = null; colorBoxes = null;
    return { indices, palette };
  }

  class GifDataBlockWriter {
    constructor(parts) { this.parts = parts; this.buffer = new Uint8Array(255); this.length = 0; }
    writeByte(value) {
      this.buffer[this.length] = value & 0xff;
      this.length += 1;
      if (this.length === 255) this.flush();
    }
    flush() {
      if (!this.length) return;
      const block = new Uint8Array(this.length + 1);
      block[0] = this.length;
      block.set(this.buffer.subarray(0, this.length), 1);
      this.parts.push(block);
      this.length = 0;
    }
    finish() { this.flush(); this.parts.push(new Uint8Array([0])); this.buffer = null; }
  }

  async function encodeGifLzw(indices, minCodeSize, dataWriter, task) {
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    const dictionary = new Map();
    let nextCode = endCode + 1;
    let codeSize = minCodeSize + 1;
    let bitBuffer = 0;
    let bitLength = 0;

    const writeCode = (code) => {
      bitBuffer = (bitBuffer | (code << bitLength)) >>> 0;
      bitLength += codeSize;
      while (bitLength >= 8) {
        dataWriter.writeByte(bitBuffer & 0xff);
        bitBuffer >>>= 8;
        bitLength -= 8;
      }
    };

    writeCode(clearCode);

    if (!indices.length) {
      writeCode(endCode);
      if (bitLength > 0) dataWriter.writeByte(bitBuffer & 0xff);
      dataWriter.finish();
      return;
    }

    let prefix = indices[0];
    for (let index = 1; index < indices.length; index += 1) {
      const suffix = indices[index];
      const key = (prefix << 8) | suffix;
      const foundCode = dictionary.get(key);
      if (foundCode !== undefined) {
        prefix = foundCode;
      } else {
        writeCode(prefix);
        if (nextCode < 4096) {
          dictionary.set(key, nextCode);
          nextCode += 1;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize += 1;
        } else {
          writeCode(clearCode);
          dictionary.clear();
          nextCode = endCode + 1;
          codeSize = minCodeSize + 1;
        }
        prefix = suffix;
      }
      if (index % UGOIRA_GIF_YIELD_PIXELS === 0) { throwIfCanceled(task); await sleep(0); }
    }

    writeCode(prefix);
    writeCode(endCode);
    if (bitLength > 0) dataWriter.writeByte(bitBuffer & 0xff);
    dataWriter.finish();
    dictionary.clear();
  }

  class GifWriter {
    constructor(width, height) {
      if (width > 65535 || height > 65535) throw new Error('GIF dimensions exceed format limit');
      this.width = width;
      this.height = height;
      this.parts = [];
      this.finished = false;
      this.parts.push(new TextEncoder().encode('GIF89a'));
      this.writeUint16(width);
      this.writeUint16(height);
      this.parts.push(new Uint8Array([0x70, 0x00, 0x00]));
      // NETSCAPE2.0: loop count 0 means infinite loop
      this.parts.push(new Uint8Array([
        0x21, 0xff, 0x0b,
        0x4e, 0x45, 0x54, 0x53, 0x43, 0x41,
        0x50, 0x45, 0x32, 0x2e, 0x30,
        0x03, 0x01, 0x00, 0x00, 0x00,
      ]));
    }
    writeUint16(value) {
      this.parts.push(new Uint8Array([value & 0xff, (value >>> 8) & 0xff]));
    }
    async addFrame(context, delay, task) {
      if (this.finished) throw new Error('GIF encoder already finished');
      let quantized = await quantizeCanvas(context, this.width, this.height, task);
      try {
        const colorCount = quantized.palette.length / 3;
        let tableSize = 2;
        let tableBits = 1;
        while (tableSize < colorCount && tableSize < 256) { tableSize <<= 1; tableBits += 1; }

        const table = new Uint8Array(tableSize * 3);
        table.set(quantized.palette);
        const minCodeSize = Math.max(2, tableBits);
        const delayCs = Math.max(2, Math.min(65535, Math.round((Number(delay) || 100) / 10)));

        // Graphic Control Extension
        this.parts.push(new Uint8Array([
          0x21, 0xf9, 0x04, 0x00,
          delayCs & 0xff, (delayCs >>> 8) & 0xff,
          0x00, 0x00,
        ]));
        // Image Descriptor (uses this frame's local palette)
        this.parts.push(new Uint8Array([
          0x2c,
          0x00, 0x00, 0x00, 0x00,
          this.width & 0xff, (this.width >>> 8) & 0xff,
          this.height & 0xff, (this.height >>> 8) & 0xff,
          0x80 | (tableBits - 1),
        ]));
        this.parts.push(table);
        this.parts.push(new Uint8Array([minCodeSize]));
        const dataWriter = new GifDataBlockWriter(this.parts);
        await encodeGifLzw(quantized.indices, minCodeSize, dataWriter, task);
      } finally {
        if (quantized) { quantized.indices = null; quantized.palette = null; quantized = null; }
      }
    }
    finish() {
      if (this.finished) throw new Error('GIF encoder already finished');
      this.finished = true;
      this.parts.push(new Uint8Array([0x3b]));
      const blob = new Blob(this.parts, { type: 'image/gif' });
      this.parts.length = 0;
      this.parts = null;
      return blob;
    }
    dispose() {
      if (this.parts) this.parts.length = 0;
      this.parts = null;
      this.finished = true;
    }
  }

  // Extract/decode/quantize/LZW-encode frame by frame without caching all frames
  async function convertUgoiraToGif(pid, meta, zipBytes, task) {
    let zipEntries = null;
    let canvas = null;
    let context = null;
    let firstImage = null;
    let gifWriter = null;
    let resultBlob = null;

    try {
      zipEntries = parseZipDirectory(zipBytes);

      const firstEntry = findZipEntry(zipEntries, meta.frames[0].file);
      if (!firstEntry) throw new Error(`First frame not found in ZIP: ${meta.frames[0].file}`);

      throwIfCanceled(task);
      let firstFrameData = await extractZipEntry(zipBytes, firstEntry);
      let firstFrameBlob = new Blob([firstFrameData], {
        type: /\.png$/i.test(firstEntry.name) ? 'image/png' : 'image/jpeg',
      });
      firstFrameData = null;
      firstImage = await decodeFrame(firstFrameBlob);
      firstFrameBlob = null;

      const imageSize = getImageSize(firstImage);
      const width = imageSize.width;
      const height = imageSize.height;

      if (!width || !height) throw new Error('Cannot determine ugoira frame size');
      if (width * height > UGOIRA_GIF_MAX_PIXELS) {
        throw new Error(`Ugoira resolution too large (${width}x${height}); conversion stopped to avoid browser OOM`);
      }

      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Cannot create GIF conversion canvas');

      gifWriter = new GifWriter(width, height);

      for (let index = 0; index < meta.frames.length; index += 1) {
        throwIfCanceled(task);
        const frame = meta.frames[index];
        let frameData = null;
        let frameBlob = null;
        let frameImage = null;

        if (task) {
          task.note = `Extracting & encoding GIF ${index + 1}/${meta.frames.length}`;
          renderTasks();
        }

        try {
          if (index === 0) {
            frameImage = firstImage;
            firstImage = null;
          } else {
            const frameEntry = findZipEntry(zipEntries, frame.file);
            if (!frameEntry) throw new Error(`Frame ${index + 1} not found in ZIP: ${frame.file}`);
            frameData = await extractZipEntry(zipBytes, frameEntry);
            frameBlob = new Blob([frameData], {
              type: /\.png$/i.test(frameEntry.name) ? 'image/png' : 'image/jpeg',
            });
            frameData = null;
            frameImage = await decodeFrame(frameBlob);
            frameBlob = null;
          }

          const frameSize = getImageSize(frameImage);
          if (frameSize.width !== width || frameSize.height !== height) {
            throw new Error(`Frame ${index + 1} size differs from first frame`);
          }

          // Use white as the background for transparent pixels to keep GIF stable
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, width, height);
          context.drawImage(frameImage, 0, 0, width, height);

          await gifWriter.addFrame(context, frame.delay, task);
        } finally {
          if (frameImage && typeof frameImage.close === 'function') frameImage.close();
          frameImage = null; frameBlob = null; frameData = null;
          context.clearRect(0, 0, width, height);
        }
      }

      throwIfCanceled(task);
      resultBlob = gifWriter.finish();
      gifWriter = null;
      log('GIF encoding finished:', { pid, frameCount: meta.frames.length, width, height, size: resultBlob.size });
      return resultBlob;
    } finally {
      if (firstImage && typeof firstImage.close === 'function') firstImage.close();
      firstImage = null;
      if (context && canvas) context.clearRect(0, 0, canvas.width, canvas.height);
      context = null;
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      canvas = null;
      if (gifWriter) gifWriter.dispose();
      gifWriter = null;
      if (zipEntries) zipEntries.clear();
      zipEntries = null;
      await sleep(0);
    }
  }

  // Ugoira download flow: download resource -> release queue slot -> encode GIF in background
  async function runUgoiraDownload(task, release) {
    const pid = task.pid;
    task.ugoira = true;
    task.note = 'Downloading ugoira resource';
    renderTasks();

    const meta = await fetchUgoiraMeta(pid);
    throwIfCanceled(task);

    let zipBytes = await downloadUgoiraZip(meta.zipUrl, pid, task);
    throwIfCanceled(task);
    task._abort = null;

    if (!zipBytes || zipBytes.length < 22 || !(zipBytes[0] === 0x50 && zipBytes[1] === 0x4b)) {
      zipBytes = null;
      throw new Error('Server response is not a valid ZIP; you may need to re-login or check artwork permissions');
    }

    // Config disables auto-encoding: download the original frame archive + frame sequence info (JSON)
    if (!ENCODE_UGOIRA_GIF_RESOLVED) {
      if (typeof release === 'function') release();
      const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
      zipBytes = null;
      saveBlob(zipBlob, `${pid}_ugoira.zip`);
      const info = {
        pid,
        ugoiraZip: meta.zipUrl,
        mimeType: meta.mimeType,
        frameCount: meta.frames.length,
        frames: meta.frames,
      };
      saveBlob(
        new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' }),
        `${pid}_ugoira_frames.json`
      );
      log('Ugoira raw resources downloaded:', pid, meta.frames.length);
      task.note = '';
      renderTasks();
      return;
    }

    // Resource downloaded: release the concurrency slot immediately so queued tasks can start;
    // GIF encoding continues within this task but no longer occupies the download queue.
    if (typeof release === 'function') release();

    const gifBlob = await (async () => {
      try {
        return await convertUgoiraToGif(pid, meta, zipBytes, task);
      } finally {
        zipBytes = null;
      }
    })();

    throwIfCanceled(task);
    saveBlob(gifBlob, `${pid}_ugoira.gif`);
    log('Ugoira GIF download finished:', pid, gifBlob.size);
    task.note = '';
    renderTasks();
  }

  const tasks = [];
  let runningCount = 0;
  let taskSeq = 0;

  function createTask(pid) {
    const t = {
      id: 't' + (++taskSeq) + '-' + Date.now(),
      pid,
      status: 'queued',
      progress: 0,
      total: 0,
      error: '',
      note: '',
      canceled: false,
      ugoira: false,
      _abort: null,
    };
    tasks.push(t);
    renderTasks();
    pump();
    return t;
  }

  function pump() {
    while (runningCount < MAX_CONCURRENT) {
      const task = tasks.find((t) => t.status === 'queued');
      if (!task) break;
      task.status = 'running';
      runningCount++;
      task._slotReleased = false;
      // Release a concurrency slot: can be called early once the resource download finishes;
      // the encoding phase then no longer occupies a download slot.
      const release = () => {
        if (task._slotReleased) return;
        task._slotReleased = true;
        runningCount--;
        renderTasks();
        pump();
      };
      task._releaseSlot = release;
      runTask(task, release).catch((e) => {
        console.error('[advanced-pixiv] Task error:', e);
        release();
      });
    }
    renderTasks();
  }

  async function runTask(task, release) {
    try {
      await runDownload(task, release);
      if (task.canceled) { task.status = 'canceled'; return; }
      task.status = 'done';
    } catch (e) {
      console.error('[advanced-pixiv] Task failed:', e);
      if (e && e.aborted) { task.status = 'canceled'; }
      else if (e && e.network) { task.status = 'failed'; task.error = 'Network error'; }
      else if (e && e.status === 403) { task.status = 'failed'; task.error = 'HTTP 403'; }
      else if (e && e.status === 404) { task.status = 'failed'; task.error = 'HTTP 404'; }
      else { task.status = 'failed'; task.error = (e && e.message) || 'Failed'; }
    } finally {
      task._abort = null;
      if (typeof release === 'function') release();
    }
  }

  function cancelTask(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    if (t.status === 'queued') {
      t.status = 'canceled';
      log('Canceled queued task:', t.pid);
    } else if (t.status === 'running' || t.status === 'canceling') {
      if (t.status === 'running') {
        t.canceled = true;
        t.status = 'canceling';
        log('Requested cancellation for running task:', t.pid);
      }
      if (typeof t._abort === 'function') {
        try { t._abort(); } catch (e) { /* ignore */ }
      }
    } else {
      return;
    }
    renderTasks();
    pump();
  }

  function retryTask(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    if (t.status !== 'failed') return;
    t.status = 'queued';
    t.progress = 0;
    t.total = 0;
    t.error = '';
    t.note = '';
    t.canceled = false;
    t.ugoira = false;
    t._abort = null;
    log('Retrying task:', t.pid);
    renderTasks();
    pump();
  }

  function clearFinished() {
    for (let i = tasks.length - 1; i >= 0; i--) {
      const s = tasks[i].status;
      if (s === 'done' || s === 'failed' || s === 'canceled') tasks.splice(i, 1);
    }
    renderTasks();
  }

  function activeTaskCount() {
    return tasks.filter((t) =>
      t.status === 'queued' || t.status === 'running' || t.status === 'canceling'
    ).length;
  }

  async function runDownload(task, release) {
    const pid = task.pid;
    const illust = resolveIllust(pid);
    if (!illust) throw new Error('Artwork data not found. Please refresh the page and try again');

    const referer = `https://www.pixiv.net/artworks/${pid}`;
    const ugoira = isUgoiraIllust(illust);
    log('task start:', pid, { ugoira, fromDom: !!illust._fromDom, format: FORMAT });

    // Ugoira: convert to GIF download (reuses the original download button)
    if (ugoira) {
      await runUgoiraDownload(task, release);
      return;
    }

    const pages = buildImagePages(illust);
    if (!pages.length) throw new Error('No image URLs resolved');
    task.total = pages.length;
    renderTasks();

    if (pages.length === 1) {
      task.note = 'Downloading';
      renderTasks();
      const { buf, ext } = await fetchPage(pages[0], referer, pid, task);
      if (task.canceled) return;
      saveBlob(new Blob([buf], { type: mimeOf(ext) }), `${pid}.${ext}`);
      task.progress = 1;
      task.note = '';
      renderTasks();
      return;
    }

    const entries = [];
    for (let i = 0; i < pages.length; i++) {
      if (task.canceled) return;
      task.note = `Downloading ${i + 1}/${pages.length}`;
      renderTasks();
      const { buf, ext } = await fetchPage(pages[i], referer, pid, task);
      entries.push({ name: `${pid}.p${i}.${ext}`, data: new Uint8Array(buf) });
      task.progress = i + 1;
      renderTasks();
      if (i < pages.length - 1) await sleep(150);
    }
    if (task.canceled) return;
    task.note = 'Packaging';
    renderTasks();
    const { blob, ext } = await makeArchive(entries, task);

    if (task.canceled) return;

    saveBlob(blob, `${pid}.${ext}`);
    task.note = '';
    renderTasks();
  }

  function injectStyles() {
    if (document.getElementById('pxdl-styles')) return;
    const style = document.createElement('style');
    style.id = 'pxdl-styles';
    style.textContent = `
      #${FAB_ID}, #${TASK_FAB_ID} {
        position: fixed; left: 16px; z-index: 2147483000;
        width: 48px; height: 48px;
        margin: 0; padding: 0;
        border: none; border-radius: 12px;
        background: rgba(20, 20, 22, 0.72);
        color: #fff; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
        transition: background-color 0.15s ease, transform 0.08s ease, opacity 0.15s ease;
        user-select: none; -webkit-user-select: none;
      }
      #${FAB_ID} { bottom: 16px; }
      #${TASK_FAB_ID} { bottom: 16px; }
      #${FAB_ID}:hover, #${TASK_FAB_ID}:hover { background: rgba(0, 150, 250, 0.85); }
      #${FAB_ID}:active, #${TASK_FAB_ID}:active { transform: scale(0.94); }
      #${FAB_ID}[data-hidden="1"] { display: none !important; }
      #${FAB_ID}[data-disabled="1"] {
        opacity: 0.42; cursor: not-allowed;
        background: rgba(20, 20, 22, 0.72);
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
      }
      #${FAB_ID}[data-disabled="1"]:hover { background: rgba(20, 20, 22, 0.72); }
      #${FAB_ID}[data-disabled="1"]:active { transform: none; }
      #${FAB_ID} svg, #${TASK_FAB_ID} svg {
        display: block; flex: none;
        fill: none; stroke: currentColor;
        stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round;
        pointer-events: none;
      }
      .pxdl-badge {
        position: absolute; top: -6px; right: -6px;
        min-width: 18px; height: 18px; padding: 0 4px;
        border-radius: 9px; background: #ff4060; color: #fff;
        font-size: 11px; line-height: 18px; text-align: center; font-weight: 600;
        box-shadow: 0 0 0 2px rgba(20,20,22,.9);
      }
      #${PANEL_ID} {
        position: fixed; left: 16px; z-index: 2147483000;
        width: 320px; border-radius: 12px;
        background: rgba(20, 20, 22, 0.92);
        color: #fff;
        box-shadow: 0 8px 24px rgba(0,0,0,.45);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex; flex-direction: column;
        overflow: hidden; font-size: 13px;
      }
      #${PANEL_ID}[data-hidden="1"] { display: none !important; }
      .pxdl-panel-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 12px;
        border-bottom: 1px solid rgba(255,255,255,.08);
        font-size: 13px; font-weight: 600;
      }
      .pxdl-panel-close {
        background: none; border: none; color: #fff; font-size: 20px;
        line-height: 1; cursor: pointer; padding: 0 4px;
      }
      .pxdl-list {
        list-style: none; margin: 0; padding: 6px 0;
        overflow-y: auto; flex: 1;
        min-height: 48px; max-height: 50vh;
      }
      .pxdl-list li {
        display: flex; align-items: center; gap: 8px;
        padding: 6px 12px; font-size: 12px;
      }
      .pxdl-list li[data-status="running"] .pxdl-status { color: #4fc3f7; }
      .pxdl-list li[data-status="canceling"] .pxdl-status { color: #ff9800; }
      .pxdl-list li[data-status="done"]    .pxdl-status { color: #66bb6a; }
      .pxdl-list li[data-status="failed"]  .pxdl-status { color: #ef5350; }
      .pxdl-list li[data-status="canceled"] .pxdl-status { color: #999; }
      .pxdl-pid { font-weight: 600; flex: none; }
      .pxdl-status { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .pxdl-task-cancel {
        flex: none;
        background: rgba(255,255,255,.1); border: none; color: #fff;
        border-radius: 4px; padding: 2px 8px; cursor: pointer; font-size: 11px;
        position: relative; z-index: 1;
      }
      .pxdl-task-cancel:hover { background: rgba(255,255,255,.2); }
      .pxdl-task-retry {
        flex: none;
        background: rgba(0, 150, 250, .25); border: none; color: #4fc3f7;
        border-radius: 4px; padding: 2px 8px; cursor: pointer; font-size: 11px;
        position: relative; z-index: 1;
      }
      .pxdl-task-retry:hover { background: rgba(0, 150, 250, .4); }
      .pxdl-panel-foot {
        padding: 8px 12px;
        border-top: 1px solid rgba(255,255,255,.08);
        display: flex; justify-content: flex-end;
      }
      .pxdl-clear {
        background: rgba(255,255,255,.1); border: none; color: #fff;
        border-radius: 4px; padding: 4px 10px; cursor: pointer; font-size: 12px;
      }
      .pxdl-clear:hover { background: rgba(255,255,255,.2); }
      .pxdl-empty { color: #999; justify-content: center; }
    `;
    document.head.appendChild(style);
  }

  function createDownloadFab() {
    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.title = 'Download image';
    btn.setAttribute('aria-label', 'Download image');
    btn.dataset.pid = '';
    btn.dataset.hidden = '1';
    btn.dataset.disabled = '0';
    btn.innerHTML = DL_ICON;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (btn.disabled) return;
      const pid = btn.dataset.pid;
      if (!pid) return;
      createTask(pid);
    });
    document.body.appendChild(btn);
    return btn;
  }

  function createTaskFab() {
    const btn = document.createElement('button');
    btn.id = TASK_FAB_ID;
    btn.type = 'button';
    btn.title = 'Download Tasks';
    btn.setAttribute('aria-label', 'Download Tasks');
    btn.innerHTML = LIST_ICON + `<span class="pxdl-badge" hidden>0</span>`;
    btn.addEventListener('click', () => togglePanel());
    document.body.appendChild(btn);
    return btn;
  }

  function createPanel() {
    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.dataset.hidden = '1';
    panel.innerHTML = `
      <div class="pxdl-panel-head">
        <span>Download Tasks</span>
        <button class="pxdl-panel-close" type="button" aria-label="Close">×</button>
      </div>
      <ul class="pxdl-list"><li class="pxdl-empty">No tasks</li></ul>
      <div class="pxdl-panel-foot">
        <button class="pxdl-clear" type="button">Clear completed</button>
      </div>
    `;
    panel.querySelector('.pxdl-panel-close').addEventListener('click', () => togglePanel(false));
    panel.querySelector('.pxdl-clear').addEventListener('click', () => clearFinished());

    const list = panel.querySelector('.pxdl-list');
    list.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;

      const cancelBtn = target.closest('.pxdl-task-cancel');
      if (cancelBtn) {
        const id = cancelBtn.dataset.taskId;
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        cancelTask(id);
        return;
      }

      const retryBtn = target.closest('.pxdl-task-retry');
      if (retryBtn) {
        const id = retryBtn.dataset.taskId;
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        retryTask(id);
        return;
      }
    });

    document.body.appendChild(panel);
    return panel;
  }

  function togglePanel(show) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const hidden = panel.dataset.hidden === '1';
    const nextHidden = typeof show === 'boolean' ? !show : !hidden;
    panel.dataset.hidden = nextHidden ? '1' : '0';
    if (!nextHidden) {
      _lastListKey = '';
      renderTasks();
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function statusText(t) {
    if (t.status === 'queued') return 'Queued';
    if (t.status === 'running') {
      if (t.note) return t.note;
      if (t.total > 1) return `${t.progress}/${t.total}`;
      return 'Downloading';
    }
    if (t.status === 'canceling') return 'Canceling…';
    if (t.status === 'done') return t.ugoira ? 'Completed' : 'Done';
    if (t.status === 'canceled') return 'Canceled';
    if (t.status === 'failed') return 'Failed: ' + (t.error || '');
    return t.status;
  }

  let _lastListKey = '';

  function renderTasks() {
    const fab = document.getElementById(TASK_FAB_ID);
    if (fab) {
      const badge = fab.querySelector('.pxdl-badge');
      const n = activeTaskCount();
      if (badge) {
        badge.textContent = String(n);
        badge.hidden = n === 0;
      }
    }

    const panel = document.getElementById(PANEL_ID);
    if (!panel || panel.dataset.hidden === '1') {
      _lastListKey = '';
      return;
    }

    const list = panel.querySelector('.pxdl-list');
    if (!list) return;

    const key = tasks.map((t) =>
      `${t.id}|${t.status}|${t.progress}/${t.total}|${t.note || ''}|${t.error || ''}|${t.ugoira ? 1 : 0}`
    ).join('\n');
    if (key === _lastListKey) return;
    _lastListKey = key;

    list.innerHTML = '';
    if (!tasks.length) {
      const li = document.createElement('li');
      li.className = 'pxdl-empty';
      li.textContent = 'No tasks';
      list.appendChild(li);
      return;
    }
    for (const t of tasks) {
      const li = document.createElement('li');
      li.dataset.status = t.status;
      li.innerHTML = `
        <span class="pxdl-pid">${escapeHtml(t.pid)}</span>
        <span class="pxdl-status">${escapeHtml(statusText(t))}</span>
      `;

      if (t.status === 'queued' || t.status === 'running' || t.status === 'canceling') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pxdl-task-cancel';
        b.textContent = 'Cancel';
        b.dataset.taskId = t.id;
        li.appendChild(b);
      } else if (t.status === 'failed') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pxdl-task-retry';
        b.textContent = 'Retry';
        b.dataset.taskId = t.id;
        b.title = 'Retry this artwork';
        li.appendChild(b);
      }

      list.appendChild(li);
    }
  }

  function currentPid() {
    const m = location.pathname.match(/\/artworks\/(\d+)/);
    return m ? m[1] : null;
  }

  function applyFabState(fab, { visible, pid, ugoira }) {
    fab.dataset.pid = visible ? pid : '';
    if (!visible) {
      fab.dataset.hidden = '1';
      fab.dataset.disabled = '0';
      fab.disabled = false;
      fab.title = 'Download image';
      fab.setAttribute('aria-label', 'Download image');
      return;
    }
    fab.dataset.hidden = '0';
    fab.dataset.disabled = '0';
    fab.disabled = false;
    if (ugoira === true) {
      fab.title = 'Download animation GIF';
      fab.setAttribute('aria-label', 'Download animation GIF');
    } else {
      fab.title = 'Download image';
      fab.setAttribute('aria-label', 'Download image');
    }
  }

  function updatePositions() {
    const pid = currentPid();
    const dlFab = document.getElementById(FAB_ID);
    const taskFab = document.getElementById(TASK_FAB_ID);

    if (dlFab) {
      if (pid) {
        const isU = detectUgoira(pid);
        applyFabState(dlFab, { visible: true, pid, ugoira: isU });
      } else {
        applyFabState(dlFab, { visible: false, pid: '', ugoira: null });
      }
    }

    let taskBottom = 16;
    if (taskFab) {
      taskBottom = pid ? 76 : 16;
      taskFab.style.bottom = taskBottom + 'px';
    }

    const panel = document.getElementById(PANEL_ID);
    if (panel) {
      panel.style.bottom = (taskBottom + 48 + 8) + 'px';
    }
  }

  function ensure() {
    if (!document.getElementById(FAB_ID)) createDownloadFab();
    if (!document.getElementById(TASK_FAB_ID)) createTaskFab();
    if (!document.getElementById(PANEL_ID)) createPanel();
    updatePositions();
    renderTasks();
  }

  /* =========================================================
   * 模块 B：历史记录解锁
   * ========================================================= */

  const HISTORY_ATTR = 'data-pxhr-unlocked';
  const TRIAL_TEXT = 'Trial Version - Unlocked';
  const HINT_ID = 'pxhr-novel-hint';
  const HINT_TEXT = 'Unlocking novel browsing history is not supported yet';

  const PID_RE = /(\d{5,12})(?:-[0-9a-z]+)?(?:_p\d+)?_master\d+\.(?:jpe?g|png|webp|gif)/i;

  function isHistoryPage() {
    return SELECTORS.historyPage.test(location.pathname);
  }

  function extractPid(src) {
    if (!src) return null;
    if (!/\/img-master\//i.test(src)) return null;
    const m = String(src).match(PID_RE);
    return m ? m[1] : null;
  }

  function collectLockedItems() {
    const out = [];
    const nodes = document.querySelectorAll(SELECTORS.historyItem);
    for (const el of nodes) {
      if (el.getAttribute(HISTORY_ATTR)) continue;
      if (el.tagName === 'A') continue;
      if (el.hasAttribute('href')) continue;
      const img = el.querySelector('img');
      if (!img) continue;
      const src = img.getAttribute('src') || img.currentSrc || img.src || '';
      if (!/\/img-master\//i.test(src)) continue;
      out.push(el);
    }
    return out;
  }

  function unlockOne(el) {
    const img = el.querySelector('img');
    if (!img) {
      el.setAttribute(HISTORY_ATTR, 'skip');
      return false;
    }
    const raw = img.getAttribute('src') || img.currentSrc || img.src || '';
    const pid = extractPid(raw);
    if (!pid) {
      warn('Could not parse pid, skipping:', raw);
      el.setAttribute(HISTORY_ATTR, 'fail');
      return false;
    }
    const a = document.createElement('a');
    a.href = `/artworks/${pid}`;
    a.rel = 'noreferrer';
    a.className = (el.className || '').replace(/\btrial\b/g, '').trim();

    const inlineStyle = el.getAttribute('style');
    if (inlineStyle) a.setAttribute('style', inlineStyle);

    a.style.cursor = 'pointer';
    a.setAttribute(HISTORY_ATTR, '1');

    while (el.firstChild) a.appendChild(el.firstChild);

    const innerImg = a.querySelector('img');
    if (innerImg) innerImg.style.opacity = '1';

    el.replaceWith(a);
    return true;
  }

  let _historyWarned = false;

  function scanHistory() {
    const items = collectLockedItems();
    let n = 0;
    for (const el of items) {
      try { if (unlockOne(el)) n++; } catch (e) { warn('Processing failed:', e); }
    }
    if (n) log(`Unlocked ${n} records`);

    if (!_historyWarned && items.length === 0) {
      const total = document.querySelectorAll(SELECTORS.historyItem).length;
      const alreadyUnlocked = document.querySelectorAll('[data-pxhr-unlocked="1"]').length;
      if (total > 0 && alreadyUnlocked === 0) {
        _historyWarned = true;
        warn(
          'No locked items detected. Pixiv may have changed its DOM structure. ' +
          'Run window.__PXHR__.debug() in the console and report the output to the script author.'
        );
      }
    }
    return n;
  }

  function disableHistoryPreview() {
    if (!isHistoryPage()) return;
    if (disableHistoryPreview._bound) return;
    disableHistoryPreview._bound = true;

    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const link = target.closest(SELECTORS.historyItemLink);
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href) return;

      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;

      e.preventDefault();
      location.href = href;
    }, true);

    document.addEventListener('auxclick', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      const link = target.closest(SELECTORS.historyItemLink);
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href) return;

      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (e.button === 1) {
        e.preventDefault();
        location.href = href;
      }
    }, true);
  }

  function findTitleTrial() {
    const direct = document.querySelector(SELECTORS.historyTitleTrial);
    if (direct) return direct;

    const title = document.querySelector(SELECTORS.historyTitle);
    if (!title) return null;
    const spans = title.querySelectorAll(':scope > span');
    for (let i = spans.length - 1; i >= 0; i--) {
      const t = (spans[i].textContent || '').trim();
      if (/尝试|試|trial/i.test(t)) return spans[i];
    }
    return null;
  }

  function tweakHeader() {
    const el = findTitleTrial();
    if (!el) return false;
    if (el.textContent === TRIAL_TEXT) return false;
    el.textContent = TRIAL_TEXT;
    el.setAttribute('data-pxhr-trial', '1');
    return true;
  }

  function addNovelHint() {
    const header = document.querySelector(SELECTORS.historyHeader);
    if (!header) return false;
    if (document.getElementById(HINT_ID)) return false;
    const hint = document.createElement('div');
    hint.id = HINT_ID;
    hint.textContent = HINT_TEXT;
    hint.style.cssText = [
      'display: block',
      'width: 100%',
      'box-sizing: border-box',
      'text-align: center',
      'font-size: 12px',
      'line-height: 1.6',
      'color: #888',
      'margin: 4px auto 8px',
      'user-select: none',
      '-webkit-user-select: none',
    ].join(';');
    const title = header.querySelector(SELECTORS.historyTitleInner);
    if (title && title.parentNode === header) {
      title.insertAdjacentElement('afterend', hint);
    } else {
      header.appendChild(hint);
    }
    return true;
  }

  function removeFixedBanner() {
    if (!isHistoryPage()) return 0;
    const nodes = document.querySelectorAll(SELECTORS.fixedContainer);
    let n = 0;
    nodes.forEach((el) => {
      try { el.remove(); n++; } catch (e) {}
    });
    if (n) log(`Removed ${n} ui-fixed-container elements`);
    return n;
  }

  function runHistory() {
    if (!isHistoryPage()) return;
    scanHistory();
    disableHistoryPreview();
    tweakHeader();
    addNovelHint();
    removeFixedBanner();
  }

  /* =========================================================
   * 模块 C：PID 快捷搜索
   * ========================================================= */

  const PLACEHOLDER_DEFAULT = 'Search illustrations, manga';
  const PLACEHOLDER_PID = 'Enter numeric PID to search illustrations';
  const PLACEHOLDER_USER_PID = 'Enter numeric PID to search users';
  let pidSearchMode = null;
  let isSimulatingClick = false;

  function getPidSearchInput() {
    return document.querySelector(SELECTORS.pidSearchInput);
  }

  function applyPidPlaceholder(delayMs) {
    setTimeout(() => {
      const input = getPidSearchInput();
      if (!input) return;
      if (pidSearchMode === 'illust') {
        input.placeholder = PLACEHOLDER_PID;
      } else if (pidSearchMode === 'user') {
        input.placeholder = PLACEHOLDER_USER_PID;
      }
    }, delayMs || 0);
  }

  function syncPidMenuUI(targetUl) {
    if (!targetUl) return;
    const illustPidBtn = targetUl.querySelector(SELECTORS.pidItemClass);
    const userPidBtn = targetUl.querySelector(SELECTORS.userPidItemClass);

    const setIcon = (btn, active) => {
      if (!btn) return;
      const icon = btn.querySelector(SELECTORS.pidIconTag);
      if (!icon) return;
      if (active) {
        icon.classList.remove(SELECTORS.iconInvisibleClass);
        icon.classList.add(SELECTORS.iconVisibleClass);
      } else {
        icon.classList.remove(SELECTORS.iconVisibleClass);
        icon.classList.add(SELECTORS.iconInvisibleClass);
      }
    };

    setIcon(illustPidBtn, pidSearchMode === 'illust');
    setIcon(userPidBtn, pidSearchMode === 'user');

    if (pidSearchMode === 'illust' || pidSearchMode === 'user') {
      const nativeBtns = targetUl.querySelectorAll(
        `button:not(${SELECTORS.pidItemClass}):not(${SELECTORS.userPidItemClass})`
      );
      nativeBtns.forEach((b) => {
        const i = b.querySelector(SELECTORS.pidIconTag);
        if (i) {
          i.classList.remove(SELECTORS.iconVisibleClass);
          i.classList.add(SELECTORS.iconInvisibleClass);
        }
      });
    }
  }

  function injectPidOption() {
    const uls = document.querySelectorAll('ul');
    let targetUl = null;
    for (const ul of uls) {
      if (
        ul.textContent.includes(SELECTORS.pidDropdownText1) &&
        ul.textContent.includes(SELECTORS.pidDropdownText2) &&
        ul.textContent.includes(SELECTORS.pidDropdownText3)
      ) {
        targetUl = ul;
        break;
      }
    }
    if (!targetUl) return;

    const illustPidClass = SELECTORS.pidItemClass.slice(1);
    const userPidClass = SELECTORS.userPidItemClass.slice(1);

    const nativeBtns = Array.from(targetUl.querySelectorAll('button')).filter(
      (b) => !b.classList.contains(illustPidClass) && !b.classList.contains(userPidClass)
    );
    if (nativeBtns.length < 4) return;

    const illustNativeBtn = nativeBtns.find((b) => (b.textContent || '').includes('插画·漫画'));
    const userNativeBtn = nativeBtns.find((b) => (b.textContent || '').includes('用户'));

    let illustPidBtn = targetUl.querySelector(SELECTORS.pidItemClass);
    if (!illustPidBtn && illustNativeBtn) {
      illustPidBtn = illustNativeBtn.cloneNode(true);
      illustPidBtn.classList.add(illustPidClass);
      illustPidBtn.removeAttribute('data-pid-reset-bound');

      const icon = illustPidBtn.querySelector(SELECTORS.pidIconTag);
      if (icon) {
        icon.classList.remove(SELECTORS.iconVisibleClass);
        icon.classList.add(SELECTORS.iconInvisibleClass);
      }

      const span = illustPidBtn.querySelector(SELECTORS.pidButtonSpan);
      if (span) span.textContent = 'Illustration/Manga: PID';

      illustPidBtn.addEventListener('click', (e) => {
        e.preventDefault();
        isSimulatingClick = true;
        try { illustNativeBtn.click(); } finally { isSimulatingClick = false; }
        pidSearchMode = 'illust';
        applyPidPlaceholder(20);
      });

      targetUl.appendChild(illustPidBtn);
    }

    let userPidBtn = targetUl.querySelector(SELECTORS.userPidItemClass);
    if (!userPidBtn && userNativeBtn) {
      userPidBtn = userNativeBtn.cloneNode(true);
      userPidBtn.classList.add(userPidClass);
      userPidBtn.removeAttribute('data-pid-reset-bound');

      const icon = userPidBtn.querySelector(SELECTORS.pidIconTag);
      if (icon) {
        icon.classList.remove(SELECTORS.iconVisibleClass);
        icon.classList.add(SELECTORS.iconInvisibleClass);
      }

      const span = userPidBtn.querySelector(SELECTORS.pidButtonSpan);
      if (span) span.textContent = 'User: PID';

      userPidBtn.addEventListener('click', (e) => {
        e.preventDefault();
        isSimulatingClick = true;
        try { userNativeBtn.click(); } finally { isSimulatingClick = false; }
        pidSearchMode = 'user';
        applyPidPlaceholder(20);
      });

      targetUl.appendChild(userPidBtn);
    }

    for (const b of nativeBtns) {
      if (b.dataset.pidResetBound) continue;
      b.dataset.pidResetBound = '1';
      b.addEventListener('click', () => {
        if (isSimulatingClick) return;
        pidSearchMode = null;
        const input = getPidSearchInput();
        if (input) {
          setTimeout(() => {
            if (
              pidSearchMode === null &&
              (input.placeholder === PLACEHOLDER_PID || input.placeholder === PLACEHOLDER_USER_PID)
            ) {
              input.placeholder = PLACEHOLDER_DEFAULT;
            }
          }, 10);
        }
      });
    }

    syncPidMenuUI(targetUl);
  }

  document.addEventListener('submit', (e) => {
    if (!pidSearchMode) return;
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;

    const input = form.querySelector(SELECTORS.pidSearchInput);
    if (!input) return;

    const val = input.value.trim();

    if (pidSearchMode === 'illust') {
      e.preventDefault();
      e.stopPropagation();
      if (/^\d+$/.test(val)) {
        log('Triggered artwork PID jump:', val);
        window.location.href = `https://www.pixiv.net/artworks/${val}`;
      } else {
        log('Invalid artwork PID format');
        alert('[AdvancedPixiv] Invalid artwork PID format');
      }
      return;
    }

    if (pidSearchMode === 'user') {
      e.preventDefault();
      e.stopPropagation();
      if (/^\d+$/.test(val)) {
        log('Triggered user PID jump:', val);
        window.location.href = `https://www.pixiv.net/users/${val}`;
      } else {
        log('Invalid user PID format');
        alert('[AdvancedPixiv] Invalid user PID format');
      }
      return;
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!pidSearchMode || e.key !== 'Enter') return;
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains('charcoal-text-field-input')) return;

    const val = input.value.trim();

    if (pidSearchMode === 'illust') {
      e.preventDefault();
      e.stopPropagation();
      if (/^\d+$/.test(val)) {
        log('Triggered artwork PID jump (keydown):', val);
        window.location.href = `https://www.pixiv.net/artworks/${val}`;
      } else {
        log('Invalid artwork PID format');
        alert('[AdvancedPixiv] Invalid artwork PID format');
      }
      return;
    }

    if (pidSearchMode === 'user') {
      e.preventDefault();
      e.stopPropagation();
      if (/^\d+$/.test(val)) {
        log('Triggered user PID jump (keydown):', val);
        window.location.href = `https://www.pixiv.net/users/${val}`;
      } else {
        log('Invalid user PID format');
        alert('[AdvancedPixiv] Invalid user PID format');
      }
      return;
    }
  }, true);

  /* =========================================================
   * 模块 D：作品内标签快捷搜索
   * ========================================================= */

  const TAG_STYLE_ID = 'pxtag-styles';
  const TAG_ENTRY_LI_ID = 'pxtag-entry-li';
  const TAG_ENTRY_LINK_ID = 'pxtag-entry-link';
  const TAG_POPUP_ID = 'pxtag-popup';
  const TAG_FAV_KEY = 'pxtag-favorites';
  const TAG_TRANS_SEP = '||';
  const TAG_FAV_PAGE_SIZE = 6;

  const TAG_ENTRY_STYLE = {
    color: 'rgb(61, 118, 153)',
    fontWeight: 'normal',
    textDecoration: 'none',
    cursor: 'pointer',
    fontSize: '14px',
    lineHeight: '1.4',
    display: 'inline-block',
    padding: '0 2px',
  };
  const TAG_ENTRY_TEXT = '#Search by Tag';

  let tagPopupOpen = false;
  let tagCurrentTags = [];
  let tagCurrentRating = '';
  let tagFavPage = 0;
  let tagPopupIsSearchContext = false;
  let tagSelected = new Set();
  let tagSessionFavs = [];
  let _saveTagFavWarned = false;

  function loadTagFavorites() {
    if (!PERSIST_TAG_FAVORITES) return [];
    try {
      const raw = localStorage.getItem(TAG_FAV_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter((x) => x && typeof x.name === 'string' && x.name);
    } catch (e) { return []; }
  }

  function saveTagFavorites() {
    if (!PERSIST_TAG_FAVORITES) return;
    try {
      localStorage.setItem(TAG_FAV_KEY, JSON.stringify(tagFavorites));
    } catch (e) {
      if (!_saveTagFavWarned) {
        _saveTagFavWarned = true;
        warn('Failed to write favorite tags to localStorage (this session will keep them in memory only):', e);
      }
    }
  }

  let tagFavorites = loadTagFavorites();

  function isFavoriteTag(name) {
    return tagFavorites.some((f) => f.name === name);
  }

  function currentTagNameSet() {
    return new Set(tagCurrentTags.map((t) => t.name));
  }

  function toggleFavoriteTag(item) {
    const idx = tagFavorites.findIndex((f) => f.name === item.name);
    if (idx >= 0) {
      tagFavorites.splice(idx, 1);
    } else {
      tagFavorites.push({ name: item.name, translation: item.translation || '' });
      const currentNames = currentTagNameSet();
      if (!currentNames.has(item.name) && !tagSessionFavs.some((f) => f.name === item.name)) {
        tagSessionFavs.push({ name: item.name, translation: item.translation || '' });
      }
    }
    saveTagFavorites();
  }

  function parseManualTagInput(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const idx = s.indexOf(TAG_TRANS_SEP);
    let name, translation;
    if (idx >= 0) {
      name = s.slice(0, idx).trim();
      translation = s.slice(idx + TAG_TRANS_SEP.length).trim();
    } else {
      name = s;
      translation = '';
    }
    if (!name) return null;
    return { name, translation };
  }

  function addFavoriteTagManual(raw) {
    const parsed = parseManualTagInput(raw);
    if (!parsed) return false;
    const { name, translation } = parsed;
    if (isFavoriteTag(name)) return false;
    tagFavorites.push({ name, translation });
    const currentNames = currentTagNameSet();
    if (!currentNames.has(name) && !tagSessionFavs.some((f) => f.name === name)) {
      tagSessionFavs.push({ name, translation });
    }
    saveTagFavorites();
    return true;
  }

  function looksLikeStatsRow(ul) {
    if (!ul) return false;
    for (const sel of SELECTORS.tagStatsAnchors) {
      if (ul.querySelector(sel)) return true;
    }
    return false;
  }

  function looksLikeTagList(ul) {
    if (!ul) return false;
    if (ul.querySelectorAll(':scope > li').length > 60) return false;
    for (const sel of SELECTORS.primaryTagLinks) {
      if (ul.querySelector(sel)) return true;
    }
    return false;
  }

  function isSpecialTagNode(a) {
    if (!a) return true;
    const text = (a.textContent || '').trim();
    if (/^(原创|オリジナル|Original|AI生成|AI-generated|R-18|R-18G)$/i.test(text)) return true;
    if (!a.classList.contains(SELECTORS.normalTagClass) && a.getAttribute('target') === '_blank') {
      return true;
    }
    return false;
  }

  function isSpecialTag(a) {
    if (!a) return true;
    if (SHOW_SPECIAL_TAGS_RESOLVED) return false;
    return isSpecialTagNode(a);
  }

  function findTagStatsRow() {
    for (const sel of SELECTORS.tagStatsAnchors) {
      const anchor = document.querySelector(sel);
      if (!anchor) continue;
      let ul = anchor.closest('ul');
      while (ul && !looksLikeStatsRow(ul)) ul = ul.parentElement?.closest('ul') || null;
      if (ul && looksLikeStatsRow(ul)) return ul;
    }
    return null;
  }

  function findTagListUl() {
    for (const sel of SELECTORS.tagListAnchors) {
      const anchors = document.querySelectorAll(sel);
      for (const anchor of anchors) {
        if (anchor.matches(SELECTORS.translatedTagLinks[0])) continue;
        let ul = anchor.closest('ul');
        while (ul && !looksLikeTagList(ul)) ul = ul.parentElement?.closest('ul') || null;
        if (ul && looksLikeTagList(ul)) return ul;
      }
    }
    return null;
  }

  function findPrimaryTagLinkIn(li, forceNormal) {
    for (const sel of SELECTORS.primaryTagLinks) {
      const a = li.querySelector(sel);
      if (!a) continue;
      if (forceNormal ? isSpecialTagNode(a) : isSpecialTag(a)) continue;
      return a;
    }
    return null;
  }

  function findTranslatedTagLinkIn(li) {
    for (const sel of SELECTORS.translatedTagLinks) {
      const a = li.querySelector(sel);
      if (a) return a;
    }
    return null;
  }

  function collectTagItems() {
    const ul = findTagListUl();
    if (!ul) return [];
    const out = [];
    for (const li of ul.querySelectorAll(':scope > li')) {
      const a = findPrimaryTagLinkIn(li);
      if (!a) continue;
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/tags\/(.+?)\/artworks/);
      if (!m) continue;
      let name;
      try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; }
      const display = (a.textContent || '').trim() || name;
      const transEl = findTranslatedTagLinkIn(li);
      const translation = transEl ? (transEl.textContent || '').trim() : '';
      out.push({ name, display, translation, href });
    }
    return out;
  }

  function buildTagEntryLi() {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.id = TAG_ENTRY_LINK_ID;
    a.setAttribute('role', 'button');
    a.setAttribute('tabindex', '0');
    a.textContent = TAG_ENTRY_TEXT;
    a.style.color = TAG_ENTRY_STYLE.color;
    a.style.fontWeight = TAG_ENTRY_STYLE.fontWeight;
    a.style.textDecoration = TAG_ENTRY_STYLE.textDecoration;
    a.style.cursor = TAG_ENTRY_STYLE.cursor;
    a.style.fontSize = TAG_ENTRY_STYLE.fontSize;
    a.style.lineHeight = TAG_ENTRY_STYLE.lineHeight;
    a.style.display = TAG_ENTRY_STYLE.display;
    a.style.padding = TAG_ENTRY_STYLE.padding;
    li.appendChild(a);
    li.id = TAG_ENTRY_LI_ID;
    return li;
  }

  function ensureTagEntryButton() {
    const statsRow = findTagStatsRow();
    if (!statsRow) return false;
    let li = document.getElementById(TAG_ENTRY_LI_ID);
    if (li && li.parentElement === statsRow) return true;
    if (li) li.remove();
    li = buildTagEntryLi();
    statsRow.appendChild(li);
    const a = li.querySelector('#' + TAG_ENTRY_LINK_ID);
    if (a) a.addEventListener('click', onTagEntryClick);
    return true;
  }

  function ensureSearchTagButton() {
    const containers = document.querySelectorAll(SELECTORS.searchTagToolbar);
    for (const parent of containers) {
      let titleEl = null;
      for (const child of parent.children) {
        if (child.tagName === 'DIV' && child.textContent.trim() === '喜欢的标签') {
          titleEl = child;
          break;
        }
      }

      if (!titleEl) continue;
      if (titleEl.parentElement.classList.contains('pxtag-title-wrapper')) continue;
      if (parent.querySelector('.pxtag-search-btn')) continue;

      const wrapper = document.createElement('div');
      wrapper.className = 'pxtag-title-wrapper';
      wrapper.style.cssText = 'display: flex; align-items: center; gap: 8px;';

      parent.insertBefore(wrapper, titleEl);
      wrapper.appendChild(titleEl);

      const a = document.createElement('a');
      a.className = 'pxtag-search-btn';
      a.setAttribute('role', 'button');
      a.setAttribute('tabindex', '0');
      a.textContent = TAG_ENTRY_TEXT;
      a.style.color = TAG_ENTRY_STYLE.color;
      a.style.fontWeight = TAG_ENTRY_STYLE.fontWeight;
      a.style.textDecoration = TAG_ENTRY_STYLE.textDecoration;
      a.style.cursor = TAG_ENTRY_STYLE.cursor;
      a.style.fontSize = TAG_ENTRY_STYLE.fontSize;
      a.style.lineHeight = TAG_ENTRY_STYLE.lineHeight;
      a.style.display = TAG_ENTRY_STYLE.display;
      a.style.padding = TAG_ENTRY_STYLE.padding;

      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        tagPopupIsSearchContext = true;
        if (tagPopupOpen) closeTagPopup();
        openTagPopup();
      });

      wrapper.appendChild(a);
    }
  }

  function onTagEntryClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (tagPopupOpen) closeTagPopup();
    else {
      tagPopupIsSearchContext = false;
      openTagPopup();
    }
  }

  function saveImportedTags(tags) {
    let added = 0;
    let skipped = 0;
    for (const t of tags) {
      if (isFavoriteTag(t.name)) {
        skipped++;
        continue;
      }
      tagFavorites.push({ name: t.name, translation: t.translation });
      added++;
    }

    if (added > 0) {
      saveTagFavorites();
      if (tagPopupOpen) {
        const currentNames = currentTagNameSet();
        for (const t of tags) {
          if (!currentNames.has(t.name) && !tagSessionFavs.some((f) => f.name === t.name)) {
            tagSessionFavs.push({ name: t.name, translation: t.translation });
          }
        }
        renderTagPanel();
      }
    }

    alert(`[AdvancedPixiv] Import complete: added ${added}, skipped ${skipped} duplicate tags.`);
  }

  function importOfficialTags(modal, isSearchModal) {
    const tags = [];

    if (isSearchModal) {
      const anchors = modal.querySelectorAll(SELECTORS.officialTagAnchor);
      for (const a of anchors) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^\/tags\/(.+?)\/?$/);
        if (!m) continue;
        let name;
        try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; }
        if (!name) continue;

        let translation = '';
        const textEls = Array.from(a.querySelectorAll('div, span')).filter(
          (el) => el.children.length === 0 && el.textContent.trim() !== ''
        );
        const texts = textEls.map((el) => el.textContent.trim());

        for (const text of texts) {
          const clean = text.startsWith('#') ? text.slice(1) : text;
          if (clean !== name) {
            translation = text;
            break;
          }
        }

        tags.push({ name, translation });
      }
    } else {
      const modalBody = modal.querySelector(SELECTORS.officialModalBody);
      if (modalBody) {
        const nameEls = modalBody.querySelectorAll(SELECTORS.officialTagName);
        for (const nameEl of nameEls) {
          let rawName = (nameEl.textContent || '').trim();
          if (rawName.startsWith('#')) rawName = rawName.slice(1);
          if (!rawName) continue;

          let translation = '';
          const parent = nameEl.parentElement;
          if (parent) {
            const transEl = parent.querySelector(SELECTORS.officialTagTranslation)
              || parent.querySelector(SELECTORS.officialTagTranslationFallback);
            if (transEl) translation = (transEl.textContent || '').trim();
          }
          tags.push({ name: rawName, translation });
        }
      }
    }

    if (!tags.length) {
      alert('[AdvancedPixiv] No tags could be parsed.');
      return;
    }

    saveImportedTags(tags);
  }

  function ensureImportButton() {
    if (document.querySelector('.pxtag-import-btn')) return;

    if (!document.body.textContent.includes('喜欢的标签') &&
        !document.body.textContent.includes('お気に入りタグ') &&
        !document.body.textContent.includes('favorite tags')) return;

    let titleEl = null;
    let modal = null;
    let isSearchModal = false;

    const h1s = document.querySelectorAll('h1, ' + SELECTORS.officialModalTitle);
    for (const h of h1s) {
      if (/喜欢的标签|favorite tags|お気に入りタグ/i.test(h.textContent || '')) {
        titleEl = h;

        if (h.closest(SELECTORS.officialModalPresentation)) {
          modal = h.closest(SELECTORS.officialModalPresentation);
          isSearchModal = true;
        } else if (h.closest(SELECTORS.officialModalBackground)) {
          modal = h.closest(SELECTORS.officialModalBackground);
          isSearchModal = false;
        } else {
          modal = h.closest(SELECTORS.officialModalDialog) || document.body;
        }
        break;
      }
    }

    if (!titleEl || !modal) return;
    if (modal.querySelector('.pxtag-import-btn')) return;

    const container = document.createElement('div');
    container.style.cssText = 'margin-top: 16px; padding: 0 16px 16px; box-sizing: border-box;';

    const btn = document.createElement('button');
    btn.className = 'pxtag-import-btn';
    btn.type = 'button';
    btn.textContent = 'Import favorites to AdvancedPixiv Tag Search';
    btn.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 40px;
      border-radius: 20px;
      background-color: #0096fa;
      color: #fff;
      border: none;
      font-size: 14px;
      font-weight: bold;
      cursor: pointer;
      transition: opacity 0.2s;
    `;
    btn.addEventListener('mouseenter', () => { btn.style.opacity = '0.8'; });
    btn.addEventListener('mouseleave', () => { btn.style.opacity = '1'; });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      importOfficialTags(modal, isSearchModal);
    });

    container.appendChild(btn);

    const form = modal.querySelector(SELECTORS.officialTagForm);
    if (form) {
      const section = form.querySelector('section');
      if (section) {
        container.style.padding = '16px';
        section.appendChild(container);
      } else {
        container.style.padding = '0';
        form.after(container);
      }
    } else {
      modal.appendChild(container);
    }
  }

  function injectTagStyles() {
    if (document.getElementById(TAG_STYLE_ID)) return;
    const s = document.createElement('style');
    s.id = TAG_STYLE_ID;
    s.textContent = `
      #${TAG_POPUP_ID} {
        position: absolute; z-index: 2147483000;
        min-width: 300px; max-width: 420px;
        max-height: 70vh;
        border-radius: 12px;
        background: rgba(20, 20, 22, 0.92);
        color: #fff;
        box-shadow: 0 8px 24px rgba(0,0,0,.45);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex; flex-direction: column;
        overflow: hidden; font-size: 13px;
        font-family: inherit;
      }
      #${TAG_POPUP_ID}[data-hidden="1"] { display: none !important; }
      .pxtag-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 12px;
        border-bottom: 1px solid rgba(255,255,255,.08);
        font-size: 13px; font-weight: 600;
      }
      .pxtag-close {
        background: none; border: none; color: #fff; font-size: 20px;
        line-height: 1; cursor: pointer; padding: 0 4px;
      }
      .pxtag-body {
        overflow-y: auto; flex: 1;
        padding: 4px 0 0;
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      .pxtag-body::-webkit-scrollbar {
        display: none;
        width: 0;
        height: 0;
      }
      .pxtag-empty { color: #888; padding: 12px; text-align: center; }
      .pxtag-group-title {
        font-size: 11px; color: #888;
        padding: 8px 12px 4px;
        letter-spacing: .5px;
        user-select: none; -webkit-user-select: none;
      }
      .pxtag-row {
        display: flex; align-items: center; gap: 8px;
        padding: 6px 12px;
      }
      .pxtag-row:hover { background: rgba(255,255,255,.06); }
      .pxtag-row input[type="checkbox"] { flex: none; cursor: pointer; }
      .pxtag-name { font-size: 13px; color: #fff; }
      .pxtag-trans { font-size: 12px; color: #888; margin-left: 6px; }
      .pxtag-fav-btn {
        flex: none; margin-left: auto;
        background: none; border: none;
        color: #777; cursor: pointer;
        font-size: 16px; line-height: 1;
        padding: 0 4px;
      }
      .pxtag-fav-btn:hover { color: #ffd24d; }
      .pxtag-fav-btn.active { color: #ffd24d; }
      .pxtag-page-row {
        display: flex; align-items: center; justify-content: center;
        gap: 8px;
        padding: 6px 12px;
        border-top: 1px solid rgba(255,255,255,.06);
      }
      .pxtag-page-btn {
        border: none; border-radius: 4px; padding: 3px 10px;
        cursor: pointer; font-size: 12px; color: #fff;
        background: rgba(255,255,255,.1);
      }
      .pxtag-page-btn:hover:not(:disabled) { background: rgba(255,255,255,.2); }
      .pxtag-page-btn:disabled { color: #666; cursor: not-allowed; background: rgba(255,255,255,.04); }
      .pxtag-page-indicator {
        font-size: 12px; color: #ccc;
        min-width: 40px; text-align: center;
      }
      .pxtag-add-row {
        display: flex; gap: 6px;
        padding: 8px 12px;
        border-top: 1px solid rgba(255,255,255,.06);
      }
      .pxtag-add-input {
        flex: 1; min-width: 0;
        background: rgba(255,255,255,.08);
        border: 1px solid rgba(255,255,255,.12);
        border-radius: 4px;
        color: #fff; font-size: 12px;
        padding: 4px 8px; outline: none;
      }
      .pxtag-add-input:focus { border-color: rgba(0,150,250,.6); }
      .pxtag-add-btn {
        flex: none;
        background: rgba(0,150,250,.85); border: none;
        color: #fff; border-radius: 4px;
        padding: 4px 10px; cursor: pointer; font-size: 12px;
      }
      .pxtag-add-btn:hover { background: rgba(0,150,250,1); }
      .pxtag-foot {
        padding: 8px 12px;
        border-top: 1px solid rgba(255,255,255,.08);
        display: flex; flex-direction: column; gap: 8px;
      }
      .pxtag-rating {
        display: flex; gap: 12px; font-size: 12px; color: #ccc;
      }
      .pxtag-rating label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
      .pxtag-actions { display: flex; justify-content: flex-end; gap: 8px; align-items: center; }
      .pxtag-clear, .pxtag-search {
        border: none; border-radius: 4px; padding: 4px 10px;
        cursor: pointer; font-size: 12px; color: #fff;
      }
      .pxtag-clear { background: rgba(255,255,255,.1); }
      .pxtag-clear:hover { background: rgba(255,255,255,.2); }
      .pxtag-clear-fav {
        border: none; border-radius: 4px; padding: 4px 10px;
        cursor: pointer; font-size: 12px; color: #ef5350;
        background: rgba(239,83,80,.15);
        margin-right: auto;
      }
      .pxtag-clear-fav:hover { background: rgba(239,83,80,.3); }
      .pxtag-clear-fav:disabled { color: #666; background: rgba(255,255,255,.06); cursor: not-allowed; }
      .pxtag-search { background: rgba(0,150,250,.85); }
      .pxtag-search:hover { background: rgba(0,150,250,1); }
      .pxtag-search:disabled { background: rgba(255,255,255,.1); color: #888; cursor: not-allowed; }
    `;
    document.head.appendChild(s);
  }

  function ensureTagPopup() {
    let p = document.getElementById(TAG_POPUP_ID);
    if (p) return p;
    injectTagStyles();
    p = document.createElement('div');
    p.id = TAG_POPUP_ID;
    p.dataset.hidden = '1';
    p.innerHTML = `
      <div class="pxtag-head">
        <span>Search by Tag</span>
        <button class="pxtag-close" type="button" aria-label="Close">×</button>
      </div>
      <div class="pxtag-body"></div>
      <div class="pxtag-foot">
        <div class="pxtag-rating">
          <label><input type="checkbox" data-rating="safe"> All Ages</label>
          <label><input type="checkbox" data-rating="r18"> R-18</label>
        </div>
        <div class="pxtag-actions">
          <button type="button" class="pxtag-clear-fav">Clear Favorites</button>
          <button type="button" class="pxtag-clear">Clear</button>
          <button type="button" class="pxtag-search" disabled>Search</button>
        </div>
      </div>
    `;
    document.body.appendChild(p);

    p.querySelector('.pxtag-close').addEventListener('click', closeTagPopup);
    p.querySelector('.pxtag-clear').addEventListener('click', () => {
      tagSelected.clear();
      p.querySelectorAll('.pxtag-body input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
      updateTagSearchButton();
    });
    p.querySelector('.pxtag-clear-fav').addEventListener('click', () => {
      if (!tagFavorites.length && !tagSessionFavs.length) return;
      if (!confirm('[AdvancedPixiv] Clear all favorite tags?')) return;
      tagFavorites = [];
      tagSessionFavs = [];
      tagFavPage = 0;
      try { localStorage.removeItem(TAG_FAV_KEY); } catch (e) { /* ignore */ }
      const currentNames = currentTagNameSet();
      for (const name of Array.from(tagSelected)) {
        if (!currentNames.has(name)) tagSelected.delete(name);
      }
      renderTagPanel();
    });
    p.querySelector('.pxtag-search').addEventListener('click', onTagSearch);

    p.querySelectorAll('.pxtag-rating input[data-rating]').forEach((cb) => {
      cb.checked = !!(tagCurrentRating && cb.dataset.rating === tagCurrentRating);
      cb.addEventListener('change', () => {
        const rating = cb.dataset.rating;
        if (cb.checked) {
          tagCurrentRating = rating;
          p.querySelectorAll('.pxtag-rating input[data-rating]').forEach((o) => {
            if (o !== cb) o.checked = false;
          });
        } else {
          tagCurrentRating = '';
        }
      });
    });

    document.addEventListener('mousedown', (e) => {
      if (!tagPopupOpen) return;
      const el = document.getElementById(TAG_POPUP_ID);
      if (!el) return;
      if (el.contains(e.target)) return;
      const entryLi = document.getElementById(TAG_ENTRY_LI_ID);
      if (entryLi && entryLi.contains(e.target)) return;
      closeTagPopup();
    }, true);

    return p;
  }

  function makeTagGroupTitle(text) {
    const d = document.createElement('div');
    d.className = 'pxtag-group-title';
    d.textContent = text;
    return d;
  }

  function makeTagRow(item) {
    const row = document.createElement('div');
    row.className = 'pxtag-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = item.name;
    cb.checked = tagSelected.has(item.name);
    cb.addEventListener('change', () => {
      if (cb.checked) tagSelected.add(item.name);
      else tagSelected.delete(item.name);
      updateTagSearchButton();
    });
    row.appendChild(cb);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'pxtag-name';
    nameSpan.textContent = item.display || item.name;
    row.appendChild(nameSpan);

    if (item.translation && item.translation !== (item.display || item.name)) {
      const trans = document.createElement('span');
      trans.className = 'pxtag-trans';
      trans.textContent = item.translation;
      row.appendChild(trans);
    }

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    const active = isFavoriteTag(item.name);
    favBtn.className = 'pxtag-fav-btn' + (active ? ' active' : '');
    favBtn.textContent = active ? '★' : '☆';
    favBtn.title = active ? 'Remove favorite' : 'Favorite this tag';
    favBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFavoriteTag(item);
      renderTagPanel();
    });
    row.appendChild(favBtn);

    return row;
  }

  function makePaginationRow(currentPage, totalPages) {
    const row = document.createElement('div');
    row.className = 'pxtag-page-row';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'pxtag-page-btn';
    prevBtn.textContent = 'Prev';
    prevBtn.disabled = currentPage <= 0;
    prevBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (tagFavPage > 0) {
        tagFavPage--;
        renderTagPanel();
      }
    });

    const indicator = document.createElement('span');
    indicator.className = 'pxtag-page-indicator';
    indicator.textContent = `${currentPage + 1} / ${totalPages}`;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'pxtag-page-btn';
    nextBtn.textContent = 'Next';
    nextBtn.disabled = currentPage >= totalPages - 1;
    nextBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (tagFavPage < totalPages - 1) {
        tagFavPage++;
        renderTagPanel();
      }
    });

    row.appendChild(prevBtn);
    row.appendChild(indicator);
    row.appendChild(nextBtn);
    return row;
  }

  function makeTagAddRow() {
    const row = document.createElement('div');
    row.className = 'pxtag-add-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pxtag-add-input';
    input.placeholder = 'Tag name||translation (optional)';

    const handleAdd = () => {
      const v = input.value;
      if (!addFavoriteTagManual(v)) return;
      input.value = '';
      const parsed = parseManualTagInput(v);
      if (parsed) {
        const currentNames = currentTagNameSet();
        const extraFavs = tagSessionFavs.filter((f) => !currentNames.has(f.name));
        const idx = extraFavs.findIndex((f) => f.name === parsed.name);
        if (idx >= 0) tagFavPage = Math.floor(idx / TAG_FAV_PAGE_SIZE);
      }
      renderTagPanel();
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAdd();
      }
    });

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pxtag-add-btn';
    btn.textContent = 'Add';
    btn.addEventListener('click', handleAdd);

    row.appendChild(input);
    row.appendChild(btn);
    return row;
  }

  function renderTagPanel() {
    const p = document.getElementById(TAG_POPUP_ID);
    if (!p) return;
    const body = p.querySelector('.pxtag-body');

    const prevInput = body.querySelector('.pxtag-add-input');
    const prevValue = prevInput ? prevInput.value : '';

    body.innerHTML = '';

    const currentNames = currentTagNameSet();
    const extraFavs = tagSessionFavs.filter((f) => !currentNames.has(f.name));

    if (tagCurrentTags.length) {
      body.appendChild(makeTagGroupTitle('Artwork Tags'));
      for (const t of tagCurrentTags) body.appendChild(makeTagRow(t));
    }

    if (extraFavs.length) {
      const totalPages = Math.max(1, Math.ceil(extraFavs.length / TAG_FAV_PAGE_SIZE));
      if (tagFavPage >= totalPages) tagFavPage = totalPages - 1;
      if (tagFavPage < 0) tagFavPage = 0;

      const title = totalPages > 1
        ? `Favorite Tags (${tagFavPage + 1} / ${totalPages})`
        : 'Favorite Tags';
      body.appendChild(makeTagGroupTitle(title));

      const start = tagFavPage * TAG_FAV_PAGE_SIZE;
      const pageItems = extraFavs.slice(start, start + TAG_FAV_PAGE_SIZE);
      for (const f of pageItems) {
        body.appendChild(makeTagRow({
          name: f.name,
          display: f.name,
          translation: f.translation || '',
        }));
      }

      if (totalPages > 1) {
        body.appendChild(makePaginationRow(tagFavPage, totalPages));
      }
    }

    if (!tagCurrentTags.length && !extraFavs.length) {
      const d = document.createElement('div');
      d.className = 'pxtag-empty';
      d.textContent = tagPopupIsSearchContext
        ? 'No favorite tags yet. Add tags from an artwork page or import official favorites first.'
        : 'This artwork has no searchable tags. You can add favorites below.';
      body.appendChild(d);
    }

    const addRow = makeTagAddRow();
    const newInput = addRow.querySelector('.pxtag-add-input');
    if (newInput && prevValue) newInput.value = prevValue;
    body.appendChild(addRow);

    updateTagSearchButton();
  }

  function updateTagSearchButton() {
    const p = document.getElementById(TAG_POPUP_ID);
    if (!p) return;
    const btn = p.querySelector('.pxtag-search');
    if (btn) {
      const n = tagSelected.size;
      btn.disabled = n === 0;
      btn.textContent = n > 0 ? `Search (${n})` : 'Search';
    }
    const clearFavBtn = p.querySelector('.pxtag-clear-fav');
    if (clearFavBtn) {
      clearFavBtn.disabled = tagFavorites.length === 0 && tagSessionFavs.length === 0;
    }
  }

  function openTagPopup() {
    const p = ensureTagPopup();
    if (tagPopupIsSearchContext) {
      tagCurrentTags = [];
    } else {
      tagCurrentTags = collectTagItems();
    }
    tagSelected.clear();
    tagFavPage = 0;
    const currentNames = currentTagNameSet();
    tagSessionFavs = tagFavorites
      .filter((f) => !currentNames.has(f.name))
      .map((f) => ({ name: f.name, translation: f.translation || '' }));
    renderTagPanel();

    const entryLi = document.getElementById(TAG_ENTRY_LI_ID);
    const rect = entryLi ? entryLi.getBoundingClientRect() : null;

    p.style.visibility = 'hidden';
    p.dataset.hidden = '0';
    const pr = p.getBoundingClientRect();

    let vLeft, vTop;
    if (rect) {
      vLeft = rect.left;
      vTop = rect.bottom + 6;
      if (vLeft + pr.width > window.innerWidth - 8) vLeft = window.innerWidth - pr.width - 8;
      if (vLeft < 8) vLeft = 8;
      if (vTop + pr.height > window.innerHeight - 8) {
        vTop = rect.top - pr.height - 6;
        if (vTop < 8) vTop = 8;
      }
    } else {
      vLeft = (window.innerWidth - pr.width) / 2;
      vTop = (window.innerHeight - pr.height) / 2;
    }
    p.style.left = `${vLeft + window.scrollX}px`;
    p.style.top = `${vTop + window.scrollY}px`;
    p.style.visibility = '';
    tagPopupOpen = true;
  }

  function closeTagPopup() {
    const p = document.getElementById(TAG_POPUP_ID);
    if (p) p.dataset.hidden = '1';
    tagPopupOpen = false;
  }

  function onTagSearch() {
    if (!tagSelected.size) return;
    const names = Array.from(tagSelected);
    const url = buildTagSearchUrl(names, tagCurrentRating);
    log('tag search navigate:', url);
    closeTagPopup();
    navigateSpa(url);
  }

  function buildTagSearchUrl(tagNames, rating) {
    let base;
    if (tagNames.length === 1) {
      const enc = encodeURIComponent(tagNames[0])
        .replace(/%28/g, '(')
        .replace(/%29/g, ')');
      base = `https://www.pixiv.net/tags/${enc}/artworks`;
    } else {
      const q = tagNames.map(encodeURIComponent).join('%20');
      base = `https://www.pixiv.net/search?q=${q}&s_mode=tag&type=artwork`;
    }
    if (rating === 'safe' || rating === 'r18') {
      base += (base.includes('?') ? '&' : '?') + `mode=${rating}`;
    }
    return base;
  }

  function navigateSpa(url) {
    const path = url.replace('https://www.pixiv.net', '');
    try {
      const router = findRouterInFiber();
      if (router && typeof router.push === 'function') {
        router.push(path);
        return;
      }
    } catch (e) {
      warn('router.push failed:', e);
    }
    warn('SPA router unavailable, falling back to location.href');
    location.href = url;
  }

  function findRouterInFiber() {
    const nextRoot = document.querySelector(SELECTORS.nextRoot);
    if (!nextRoot) return null;

    const fiberKey = Object.keys(nextRoot).find((k) =>
      k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$')
    );
    if (!fiberKey) return null;
    let root = nextRoot[fiberKey];
    if (root.current) root = root.current;

    const stack = [root];
    const seen = new Set();
    let budget = 50000;

    while (stack.length && budget-- > 0) {
      const node = stack.pop();
      if (!node || seen.has(node)) continue;
      seen.add(node);

      const props = node.memoizedProps;
      if (props && typeof props === 'object') {
        if (typeof props.push === 'function' && typeof props.replace === 'function') return props;
        if (props.value && typeof props.value.push === 'function') return props.value;
        if (props.router && typeof props.router.push === 'function') return props.router;
      }

      if (node.child) stack.push(node.child);
      if (node.sibling) stack.push(node.sibling);
    }
    return null;
  }

  /* =========================================================
   * 调度器
   * ========================================================= */

  let downloadScheduled = false;
  function scheduleDownload() {
    if (downloadScheduled) return;
    downloadScheduled = true;
    setTimeout(() => {
      downloadScheduled = false;
      ensure();
    }, 120);
  }

  let historyScheduled = false;
  function scheduleHistory() {
    if (!isHistoryPage()) return;
    if (historyScheduled) return;
    historyScheduled = true;
    setTimeout(() => {
      historyScheduled = false;
      runHistory();
    }, 150);
  }

  function schedulePidSearch() {
    injectPidOption();
  }

  function scheduleTagSearch() {
    ensureTagEntryButton();
    ensureImportButton();
    ensureSearchTagButton();
  }

  function scheduleAll() {
    scheduleDownload();
    scheduleHistory();
    schedulePidSearch();
    scheduleTagSearch();
  }

  new MutationObserver(scheduleAll).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  ['pushState', 'replaceState'].forEach((name) => {
    const orig = history[name];
    if (typeof orig !== 'function' || orig.__ap) return;
    const patched = function () {
      const r = orig.apply(this, arguments);
      if (tagPopupOpen) closeTagPopup();
      setTimeout(scheduleAll, 0);
      return r;
    };
    patched.__ap = true;
    history[name] = patched;
  });
  window.addEventListener('popstate', () => {
    if (tagPopupOpen) closeTagPopup();
    setTimeout(scheduleAll, 0);
  });

  window.addEventListener('beforeunload', (e) => {
    if (activeTaskCount() > 0) {
      e.preventDefault();
      e.returnValue = 'There are unfinished download tasks. Leaving will cancel them.';
      return e.returnValue;
    }
  });

  /* ---------- 启动 ---------- */

  injectStyles();
  scheduleAll();

  /* =========================================================
   * 调试接口
   * ========================================================= */

  window.__PIXIV_DL__ = {
    version: '5.3.0',
    archiveFormat: FORMAT,
    selectors: SELECTORS,
    tasks,
    makeZip, makeTar, makeArchive,
    createTask, cancelTask, retryTask, clearFinished, activeTaskCount,
    currentPid, resolveIllust, isUgoiraIllust, buildImagePages,
    detectUgoira, ugoiraState,
    diagnose(pid) {
      pid = pid || currentPid();
      const illust = resolveIllust(pid);
      const fab = document.getElementById(FAB_ID);
      return {
        pid,
        archiveFormat: FORMAT,
        fab: fab ? {
          hidden: fab.dataset.hidden,
          disabled: fab.dataset.disabled,
          title: fab.title,
        } : null,
        ugoira: ugoiraState.has(pid) ? ugoiraState.get(pid) : null,
        tasks: tasks.map((t) => ({
          pid: t.pid,
          status: t.status,
          note: t.note,
          progress: t.progress,
          total: t.total,
          error: t.error,
          ugoira: !!t.ugoira,
        })),
        illust: illust ? { fromDom: !!illust._fromDom, ugoira: isUgoiraIllust(illust), pageCount: illust.pageCount } : null,
      };
    },
  };

  window.__PXHR__ = {
    version: '5.3.0',
    selectors: SELECTORS,
    extractPid,
    scan: scanHistory,
    disableHistoryPreview,
    collectLockedItems,
    findTitleTrial,
    tweakHeader,
    addNovelHint,
    removeFixedBanner,
    runAll: runHistory,
    stats() {
      const trialEl = findTitleTrial();
      const hint = document.getElementById(HINT_ID);
      return {
        total: document.querySelectorAll(SELECTORS.historyItem).length,
        locked: collectLockedItems().length,
        unlocked: document.querySelectorAll('[data-pxhr-unlocked="1"]').length,
        skipped: document.querySelectorAll('[data-pxhr-unlocked="skip"], [data-pxhr-unlocked="fail"]').length,
        trialText: trialEl ? trialEl.textContent : null,
        hint: hint ? hint.textContent : null,
        hintAlign: hint ? getComputedStyle(hint).textAlign : null,
        fixedBanner: document.querySelectorAll(SELECTORS.fixedContainer).length,
      };
    },
    debug() {
      const items = Array.from(document.querySelectorAll(SELECTORS.historyItem));
      return {
        version: '5.3.0',
        url: location.href,
        historyHeaderExists: !!document.querySelector(SELECTORS.historyHeader),
        historyItemCount: items.length,
        lockedCount: collectLockedItems().length,
        unlockedCount: document.querySelectorAll('[data-pxhr-unlocked="1"]').length,
        samples: items.slice(0, 6).map((el) => ({
          tag: el.tagName,
          className: el.className,
          hasHref: el.hasAttribute('href'),
          hasImg: !!el.querySelector('img'),
          imgSrc: (el.querySelector('img') || {}).src || null,
        })),
      };
    },
  };

  window.__PIXIV_PID__ = {
    version: '5.3.0',
    mode: () => pidSearchMode,
  };

  window.__PIXIV_TAG__ = {
    version: '5.3.0',
    mode: () => ({
      visible: !!document.getElementById(TAG_ENTRY_LI_ID),
      open: tagPopupOpen,
      tagCount: tagCurrentTags.length,
      selectedCount: tagSelected.size,
      rating: tagCurrentRating,
      favorites: tagFavorites.length,
      persist: PERSIST_TAG_FAVORITES,
      showSpecial: SHOW_SPECIAL_TAGS_RESOLVED,
      isSearchContext: tagPopupIsSearchContext,
    }),
  };
})();
