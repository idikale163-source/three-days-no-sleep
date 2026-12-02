// ============================================================
// VECTOR MEMORY — 本地向量记忆引擎 (IndexedDB + OpenAI 兼容 Embedding API)
// · 向量数据 100% 存储在浏览器本地 IndexedDB (stm_vector_memory_v1)
// · 兼容 OpenAI / 硅基流动 / Ollama / One-API 等标准 /embeddings 接口
// · 无缝适配现有记忆总结：自动监听保存并后台向量化，对话时按语义召回 Top-K + 保留最新 N 条
// ============================================================
(function () {
  'use strict';

  var DB_NAME = 'stm_vector_memory_v1';
  var DB_VERSION = 1;
  var STORE_NAME = 'vectors';
  var CFG_KEY = 'stm_vectorMemoryConfig';

  var DEFAULT_CFG = {
    enabled: false,
    url: '',
    key: '',
    model: 'text-embedding-3-small',
    topK: 6,
    keepRecent: 3,
    minScore: 0.25,
    autoIndex: true,
    models: []
  };

  var _dbPromise = null;
  var _indexingBusy = false;
  var _bgTimer = null;

  function loadConfig() {
    var cfg = Object.assign({}, DEFAULT_CFG);
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          Object.assign(cfg, parsed);
        }
      }
    } catch (e) {}
    if (!Array.isArray(cfg.models)) cfg.models = [];
    cfg.topK = Math.max(1, Math.min(30, parseInt(cfg.topK, 10) || 6));
    cfg.keepRecent = Math.max(0, Math.min(20, isNaN(parseInt(cfg.keepRecent, 10)) ? 3 : parseInt(cfg.keepRecent, 10)));
    cfg.minScore = Math.max(0, Math.min(0.95, isNaN(parseFloat(cfg.minScore)) ? 0.25 : parseFloat(cfg.minScore)));
    return cfg;
  }

  function saveConfig(partial) {
    var cfg = Object.assign(loadConfig(), partial || {});
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    } catch (e) {}
    return cfg;
  }

  function getEffectiveEndpoint(cfg) {
    cfg = cfg || loadConfig();
    var mainCfg = (typeof apiConfig !== 'undefined' && apiConfig) ? apiConfig : {};
    var baseUrl = (cfg.url || mainCfg.url || '').trim().replace(/\/+$/, '');
    var apiKey = (cfg.key || mainCfg.key || '').trim();
    var model = (cfg.model || 'text-embedding-3-small').trim();
    return { baseUrl: baseUrl, apiKey: apiKey, model: model };
  }

  // ---- Lightweight deterministic hash to detect memory content edits ----
  function hashText(str) {
    var s = String(str || '');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + '_' + s.length;
  }

  function recordKey(charId, memId) {
    return String(charId || '') + '::' + String(memId || '');
  }

  // ---- Local IndexedDB Storage ----
  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve, reject) {
      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
          var db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            var store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('byChar', 'charId', { unique: false });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      } catch (err) {
        reject(err);
      }
    });
    return _dbPromise;
  }

  async function idbGetByChar(charId) {
    try {
      var db = await openDB();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var idx = tx.objectStore(STORE_NAME).index('byChar');
        var req = idx.getAll(String(charId || ''));
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) {
      return [];
    }
  }

  async function idbPutMany(records) {
    if (!records || !records.length) return;
    var db = await openDB();
    await new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE_NAME, 'readwrite');
      var store = tx.objectStore(STORE_NAME);
      for (var i = 0; i < records.length; i++) {
        store.put(records[i]);
      }
      tx.oncomplete = resolve;
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbDeleteKeys(keys) {
    if (!keys || !keys.length) return;
    var db = await openDB();
    await new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE_NAME, 'readwrite');
      var store = tx.objectStore(STORE_NAME);
      for (var i = 0; i < keys.length; i++) {
        store.delete(keys[i]);
      }
      tx.oncomplete = resolve;
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbClearAll() {
    var db = await openDB();
    await new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = resolve;
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbCountAll() {
    try {
      var db = await openDB();
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = function () { resolve(req.result || 0); };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) {
      return 0;
    }
  }

  // ---- Vector Math ----
  function normalizeVector(arr) {
    var sum = 0;
    for (var i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
    var norm = Math.sqrt(sum);
    if (!norm || !isFinite(norm)) return arr.slice();
    var out = new Array(arr.length);
    for (var j = 0; j < arr.length; j++) out[j] = arr[j] / norm;
    return out;
  }

  function cosineSim(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return 0;
    var dot = 0;
    for (var i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot;
  }

  // ---- OpenAI-Compatible /embeddings API ----
  async function fetchEmbeddings(texts, overrideCfg) {
    var ep = getEffectiveEndpoint(overrideCfg);
    if (!ep.baseUrl || !ep.model) {
      throw new Error('请先配置向量 API Base URL 和 Embedding 模型');
    }
    var cleanTexts = texts.map(function (t) {
      var s = String(t || '').trim();
      return s.length > 4000 ? s.slice(0, 4000) : (s || ' ');
    });

    var url = ep.baseUrl + '/embeddings';
    var headers = { 'Content-Type': 'application/json' };
    if (ep.apiKey) headers['Authorization'] = 'Bearer ' + ep.apiKey;

    var results = [];
    var chunkSize = 16;
    for (var start = 0; start < cleanTexts.length; start += chunkSize) {
      var chunk = cleanTexts.slice(start, start + chunkSize);
      var resp = await fetch(url, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          model: ep.model,
          input: chunk.length === 1 ? chunk[0] : chunk
        })
      });
      if (!resp.ok) {
        var errTxt = '';
        try { errTxt = await resp.text(); } catch (e) {}
        throw new Error('向量接口错误 (' + resp.status + '): ' + errTxt.slice(0, 120));
      }
      var data = await resp.json();
      if (!data || !Array.isArray(data.data) || data.data.length !== chunk.length) {
        throw new Error('向量接口返回格式不兼容 OpenAI /embeddings');
      }
      var sorted = data.data.slice().sort(function (a, b) { return (a.index || 0) - (b.index || 0); });
      for (var k = 0; k < sorted.length; k++) {
        var emb = sorted[k] && sorted[k].embedding;
        if (!Array.isArray(emb) || emb.length === 0) {
          throw new Error('返回的向量数组为空');
        }
        results.push(normalizeVector(emb));
      }
    }
    return results;
  }

  // ---- Index Sync for a Character's Memories ----
  async function syncCharMemories(charId, memoriesList, onProgress) {
    var cfg = loadConfig();
    var ep = getEffectiveEndpoint(cfg);
    if (!ep.baseUrl || !ep.model) return { total: 0, indexed: 0, added: 0 };

    var mems = memoriesList || (typeof getMemories === 'function' ? getMemories(charId) : []);
    if (!mems || !mems.length) return { total: 0, indexed: 0, added: 0 };

    var existing = await idbGetByChar(charId);
    var map = {};
    for (var i = 0; i < existing.length; i++) {
      map[existing[i].key] = existing[i];
    }

    var toEmbed = [];
    var validKeys = {};
    for (var j = 0; j < mems.length; j++) {
      var m = mems[j];
      if (!m || !m.id || !m.content) continue;
      var k = recordKey(charId, m.id);
      validKeys[k] = true;
      var h = hashText(m.content);
      var rec = map[k];
      if (!rec || rec.hash !== h || rec.model !== ep.model || !Array.isArray(rec.vector)) {
        toEmbed.push({ key: k, mem: m, hash: h });
      }
    }

    // Prune orphan vectors whose memory was deleted (only when scanning full character memory list)
    if (!memoriesList) {
      var orphans = [];
      for (var p = 0; p < existing.length; p++) {
        if (!validKeys[existing[p].key]) orphans.push(existing[p].key);
      }
      if (orphans.length) {
        try { await idbDeleteKeys(orphans); } catch (e) {}
      }
    }

    if (toEmbed.length > 0) {
      var texts = toEmbed.map(function (item) { return item.mem.content; });
      var vecs = await fetchEmbeddings(texts, cfg);
      var newRecs = [];
      for (var n = 0; n < toEmbed.length; n++) {
        newRecs.push({
          key: toEmbed[n].key,
          charId: String(charId),
          memId: String(toEmbed[n].mem.id),
          hash: toEmbed[n].hash,
          model: ep.model,
          dim: vecs[n].length,
          vector: vecs[n],
          updatedAt: Date.now()
        });
      }
      await idbPutMany(newRecs);
    }

    if (typeof onProgress === 'function') {
      onProgress({ total: mems.length, added: toEmbed.length });
    }
    return { total: mems.length, indexed: mems.length, added: toEmbed.length };
  }

  // ---- Build Clean Semantic Query From Recent Chat Messages ----
  function extractQueryFromChat(chat, fallbackText) {
    if (fallbackText && String(fallbackText).trim()) return String(fallbackText).trim();
    if (!chat || !Array.isArray(chat.messages) || chat.messages.length === 0) return '';
    var parts = [];
    for (var i = chat.messages.length - 1; i >= 0 && parts.length < 4; i--) {
      var msg = chat.messages[i];
      if (!msg || !msg.content) continue;
      if (msg.role !== 'user' && msg.role !== 'assistant') continue;
      var txt = String(msg.content)
        .replace(/__bl_json__[\s\S]*/g, '')
        .replace(/__sticker__[^\n]*/g, '')
        .replace(/__fakeimg__[^\n]*/g, '')
        .replace(/\[系统[^\]]*\]/g, '')
        .trim();
      if (txt) parts.unshift(txt.slice(0, 320));
    }
    return parts.join('\n').trim();
  }

  // ---- Core Retrieval: Top-K Semantic Older Memories + Latest N Chronological Memories ----
  async function selectMemoriesForPrompt(charId, scope, queryText, baseMemories) {
    var mems = Array.isArray(baseMemories) ? baseMemories : [];
    var cfg = loadConfig();
    if (!cfg.enabled || mems.length === 0) {
      return { memories: mems, usedVector: false, scores: {} };
    }

    var ep = getEffectiveEndpoint(cfg);
    if (!ep.baseUrl || !ep.model) {
      return { memories: mems, usedVector: false, scores: {} };
    }

    var keepN = Math.min(cfg.keepRecent, mems.length);
    var olderPart = keepN > 0 ? mems.slice(0, mems.length - keepN) : mems.slice();
    var recentPart = keepN > 0 ? mems.slice(mems.length - keepN) : [];

    // If total older memories already fit within topK, return all while syncing vectors in background
    if (olderPart.length <= cfg.topK) {
      if (cfg.autoIndex) {
        syncCharMemories(charId, mems).catch(function () {});
      }
      return { memories: mems, usedVector: false, scores: {} };
    }

    var q = String(queryText || '').trim();
    if (!q) {
      return { memories: mems, usedVector: false, scores: {} };
    }

    try {
      // Ensure vectors exist for olderPart
      await syncCharMemories(charId, olderPart);
      var cached = await idbGetByChar(charId);
      var vecMap = {};
      for (var i = 0; i < cached.length; i++) {
        if (cached[i].model === ep.model && Array.isArray(cached[i].vector)) {
          vecMap[cached[i].memId] = cached[i].vector;
        }
      }

      var qVecArr = await fetchEmbeddings([q], cfg);
      var qVec = qVecArr[0];

      var scored = [];
      for (var j = 0; j < olderPart.length; j++) {
        var m = olderPart[j];
        var v = vecMap[String(m.id)];
        if (!v) continue;
        var sc = cosineSim(qVec, v);
        if (sc >= cfg.minScore) {
          scored.push({ mem: m, score: sc, origIdx: j });
        }
      }

      scored.sort(function (a, b) { return b.score - a.score; });
      var topPicked = scored.slice(0, cfg.topK);
      // Restore chronological order so character reads timeline naturally
      topPicked.sort(function (a, b) { return a.origIdx - b.origIdx; });

      var scoreMap = {};
      var finalList = [];
      for (var t = 0; t < topPicked.length; t++) {
        scoreMap[String(topPicked[t].mem.id)] = topPicked[t].score;
        finalList.push(topPicked[t].mem);
      }
      for (var r = 0; r < recentPart.length; r++) {
        finalList.push(recentPart[r]);
      }

      return {
        memories: finalList,
        usedVector: true,
        recalledCount: topPicked.length,
        recentCount: recentPart.length,
        totalCandidates: mems.length,
        scores: scoreMap
      };
    } catch (err) {
      console.warn('[VectorMemory] 向量检索回退为全量记忆：', err);
      return { memories: mems, usedVector: false, scores: {}, error: err && err.message };
    }
  }

  // ---- Background Auto-Index Hook on cbyd21_Data.saveMemories ----
  function scheduleBackgroundSync() {
    var cfg = loadConfig();
    if (!cfg.enabled || !cfg.autoIndex) return;
    var ep = getEffectiveEndpoint(cfg);
    if (!ep.baseUrl || !ep.model) return;
    clearTimeout(_bgTimer);
    _bgTimer = setTimeout(async function () {
      if (_indexingBusy || typeof charMemories === 'undefined') return;
      _indexingBusy = true;
      try {
        var ids = Object.keys(charMemories || {});
        for (var i = 0; i < ids.length; i++) {
          await syncCharMemories(ids[i]);
        }
        refreshSettingsStats();
        if (typeof _memoryDetailCharId !== 'undefined' && _memoryDetailCharId) {
          refreshDetailStatus(_memoryDetailCharId);
        }
      } catch (e) {
        console.warn('[VectorMemory] 后台向量化失败：', e);
      } finally {
        _indexingBusy = false;
      }
    }, 1200);
  }

  function installSaveHook() {
    if (typeof cbyd21_Data !== 'undefined' && cbyd21_Data && typeof cbyd21_Data.saveMemories === 'function' && !cbyd21_Data._vecHooked) {
      var origSave = cbyd21_Data.saveMemories;
      cbyd21_Data.saveMemories = function () {
        var res = origSave.apply(this, arguments);
        scheduleBackgroundSync();
        return res;
      };
      cbyd21_Data._vecHooked = true;
    }
  }

  // ---- Settings Page UI Handlers ----
  function fillVectorSettingsForm() {
    var cfg = loadConfig();
    var elEn = document.getElementById('vecMemEnabled');
    var elSt = document.getElementById('vecMemStatus');
    var elUrl = document.getElementById('vecApiUrl');
    var elKey = document.getElementById('vecApiKey');
    var elMod = document.getElementById('vecApiModel');
    var elK = document.getElementById('vecTopK');
    var elKL = document.getElementById('vecTopKLabel');
    var elRec = document.getElementById('vecKeepRecent');
    var elRecL = document.getElementById('vecKeepRecentLabel');
    var elMin = document.getElementById('vecMinScore');
    var elMinL = document.getElementById('vecMinScoreLabel');
    var elAuto = document.getElementById('vecAutoIndex');

    if (elEn) elEn.checked = !!cfg.enabled;
    if (elSt) elSt.textContent = cfg.enabled ? '开启' : '关闭';
    if (elUrl) elUrl.value = cfg.url || '';
    if (elKey) elKey.value = cfg.key || '';
    if (elMod) elMod.value = cfg.model || 'text-embedding-3-small';
    if (elK) elK.value = cfg.topK;
    if (elKL) elKL.textContent = cfg.topK + ' 条';
    if (elRec) elRec.value = cfg.keepRecent;
    if (elRecL) elRecL.textContent = cfg.keepRecent + ' 条';
    if (elMin) elMin.value = cfg.minScore;
    if (elMinL) elMinL.textContent = Number(cfg.minScore).toFixed(2);
    if (elAuto) elAuto.checked = cfg.autoIndex !== false;

    renderVectorModelDropdown(cfg);
    refreshSettingsStats();
  }

  function renderVectorModelDropdown(cfg) {
    var wrap = document.getElementById('vecModelSelectWrap');
    var sel = document.getElementById('vecModelSelect');
    if (!wrap || !sel) return;
    if (!cfg.models || !cfg.models.length) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'block';
    sel.innerHTML = '';
    for (var i = 0; i < cfg.models.length; i++) {
      var opt = document.createElement('option');
      opt.value = cfg.models[i];
      opt.textContent = cfg.models[i];
      if (cfg.models[i] === cfg.model) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function saveVectorSettingsFromForm(silent) {
    var elEn = document.getElementById('vecMemEnabled');
    var elSt = document.getElementById('vecMemStatus');
    var elUrl = document.getElementById('vecApiUrl');
    var elKey = document.getElementById('vecApiKey');
    var elMod = document.getElementById('vecApiModel');
    var elK = document.getElementById('vecTopK');
    var elRec = document.getElementById('vecKeepRecent');
    var elMin = document.getElementById('vecMinScore');
    var elAuto = document.getElementById('vecAutoIndex');
    if (!elEn) return loadConfig();

    var cfg = saveConfig({
      enabled: !!elEn.checked,
      url: elUrl ? elUrl.value.trim() : '',
      key: elKey ? elKey.value.trim() : '',
      model: elMod ? (elMod.value.trim() || 'text-embedding-3-small') : 'text-embedding-3-small',
      topK: elK ? parseInt(elK.value, 10) : 6,
      keepRecent: elRec ? parseInt(elRec.value, 10) : 3,
      minScore: elMin ? parseFloat(elMin.value) : 0.25,
      autoIndex: elAuto ? !!elAuto.checked : true
    });
    if (elSt) elSt.textContent = cfg.enabled ? '开启' : '关闭';
    if (!silent && typeof showToast === 'function') {
      showToast('向量记忆设置已保存');
    }
    return cfg;
  }

  async function refreshSettingsStats() {
    var box = document.getElementById('vecCacheStats');
    if (!box) return;
    var count = await idbCountAll();
    var totalMems = 0;
    if (typeof charMemories !== 'undefined' && charMemories) {
      var ks = Object.keys(charMemories);
      for (var i = 0; i < ks.length; i++) {
        totalMems += (charMemories[ks[i]] || []).length;
      }
    }
    box.textContent = '本地 IndexedDB 已缓存向量：' + count + ' 条 / 当前总记忆：' + totalMems + ' 条';
  }

  async function fetchVectorModels() {
    var cfg = saveVectorSettingsFromForm(true);
    var ep = getEffectiveEndpoint(cfg);
    if (!ep.baseUrl) {
      if (typeof showToast === 'function') showToast('请先填写向量 API Base URL 或主 API');
      return;
    }
    var btn = document.getElementById('vecFetchModelsBtn');
    if (btn) { btn.disabled = true; btn.textContent = '拉取中...'; }
    try {
      var headers = {};
      if (ep.apiKey) headers['Authorization'] = 'Bearer ' + ep.apiKey;
      var resp = await fetch(ep.baseUrl + '/models', { method: 'GET', headers: headers });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var json = await resp.json();
      var raw = Array.isArray(json) ? json : (Array.isArray(json.data) ? json.data : []);
      var ids = raw.map(function (m) { return typeof m === 'string' ? m : (m && m.id); }).filter(Boolean);
      // Prioritize embedding models at top of list
      ids.sort(function (a, b) {
        var ae = /embed|bge|m3e|e5|gte|text-embedding/i.test(a) ? 0 : 1;
        var be = /embed|bge|m3e|e5|gte|text-embedding/i.test(b) ? 0 : 1;
        return ae !== be ? ae - be : a.localeCompare(b);
      });
      if (!ids.length) throw new Error('未返回模型列表');
      var nextModel = ids.indexOf(cfg.model) >= 0 ? cfg.model : ids[0];
      cfg = saveConfig({ models: ids, model: nextModel });
      var elMod = document.getElementById('vecApiModel');
      if (elMod) elMod.value = nextModel;
      renderVectorModelDropdown(cfg);
      if (typeof showToast === 'function') showToast('已拉取 ' + ids.length + ' 个模型（Embedding 模型已置顶）');
    } catch (e) {
      if (typeof showToast === 'function') showToast('拉取失败：' + (e && e.message || '请检查地址或跨域'));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '拉取模型'; }
    }
  }

  async function testVectorConnection() {
    var cfg = saveVectorSettingsFromForm(true);
    var statusEl = document.getElementById('vecConnStatus');
    if (statusEl) { statusEl.textContent = '正在测试 Embedding 接口...'; statusEl.style.color = 'var(--text-muted)'; }
    var t0 = Date.now();
    try {
      var vecs = await fetchEmbeddings(['向量记忆连接测试'], cfg);
      var ms = Date.now() - t0;
      var msg = '连接成功 · 向量维度 ' + vecs[0].length + ' 维 · 耗时 ' + ms + 'ms';
      if (statusEl) { statusEl.textContent = msg; statusEl.style.color = 'var(--accent)'; }
      if (typeof showToast === 'function') showToast(msg);
    } catch (e) {
      var errMsg = '连接失败：' + (e && e.message || '未知错误');
      if (statusEl) { statusEl.textContent = errMsg; statusEl.style.color = '#e11d48'; }
      if (typeof showToast === 'function') showToast(errMsg);
    }
  }

  async function indexAllMemoriesNow() {
    if (_indexingBusy) {
      if (typeof showToast === 'function') showToast('正在建索引中，请稍候...');
      return;
    }
    var cfg = saveVectorSettingsFromForm(true);
    var ep = getEffectiveEndpoint(cfg);
    if (!ep.baseUrl || !ep.model) {
      if (typeof showToast === 'function') showToast('请先配置向量 API 地址与模型');
      return;
    }
    _indexingBusy = true;
    var btn = document.getElementById('vecIndexAllBtn');
    var statusEl = document.getElementById('vecConnStatus');
    if (btn) { btn.disabled = true; btn.textContent = '索引中...'; }
    try {
      var ids = Object.keys(typeof charMemories !== 'undefined' ? (charMemories || {}) : {});
      var totalAdded = 0, totalMems = 0;
      for (var i = 0; i < ids.length; i++) {
        if (statusEl) statusEl.textContent = '正在向量化角色 ' + (i + 1) + ' / ' + ids.length + '...';
        var r = await syncCharMemories(ids[i]);
        totalAdded += r.added;
        totalMems += r.total;
      }
      var doneMsg = '索引完成：共 ' + totalMems + ' 条记忆（本次新增/更新 ' + totalAdded + ' 条向量）';
      if (statusEl) { statusEl.textContent = doneMsg; statusEl.style.color = 'var(--accent)'; }
      if (typeof showToast === 'function') showToast(doneMsg);
      refreshSettingsStats();
    } catch (e) {
      var errMsg = '索引中断：' + (e && e.message || '未知错误');
      if (statusEl) { statusEl.textContent = errMsg; statusEl.style.color = '#e11d48'; }
      if (typeof showToast === 'function') showToast(errMsg);
    } finally {
      _indexingBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '一键向量化全部现有记忆'; }
    }
  }

  async function clearVectorCache() {
    if (typeof customConfirm === 'function') {
      var ok = await customConfirm('确定清空本地 IndexedDB 向量缓存？（不会删除任何文字记忆，之后可随时重新建索引）');
      if (!ok) return;
    }
    await idbClearAll();
    refreshSettingsStats();
    if (typeof showToast === 'function') showToast('已清空本地向量缓存');
  }

  // ---- Memory Detail Page Vector Status & Semantic Search Tester ----
  async function refreshDetailStatus(charId) {
    var badge = document.getElementById('memDetailVectorStatus');
    if (!badge || !charId) return;
    var cfg = loadConfig();
    var ep = getEffectiveEndpoint(cfg);
    var mems = typeof getMemories === 'function' ? getMemories(charId) : [];
    var cached = await idbGetByChar(charId);
    var validSet = {};
    for (var i = 0; i < cached.length; i++) {
      if (cached[i].model === ep.model) validSet[cached[i].memId] = cached[i].hash;
    }
    var hit = 0;
    for (var j = 0; j < mems.length; j++) {
      if (validSet[String(mems[j].id)] === hashText(mems[j].content)) hit++;
    }
    badge.textContent = (cfg.enabled ? '向量记忆已开启' : '向量记忆未开启') + ' · 已索引 ' + hit + ' / ' + mems.length + ' 条';
  }

  async function indexCurrentCharFromDetail() {
    var cid = typeof _memoryDetailCharId !== 'undefined' ? _memoryDetailCharId : null;
    if (!cid) return;
    var btn = document.getElementById('memDetailVecIndexBtn');
    if (btn) { btn.disabled = true; btn.textContent = '向量化中...'; }
    try {
      var r = await syncCharMemories(cid);
      await refreshDetailStatus(cid);
      if (typeof showToast === 'function') showToast('当前角色索引完成（新增/更新 ' + r.added + ' 条）');
    } catch (e) {
      if (typeof showToast === 'function') showToast('向量化失败：' + (e && e.message || '请先在设置中配置向量 API'));
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚡ 建向量索引'; }
    }
  }

  async function testSearchFromDetail() {
    var cid = typeof _memoryDetailCharId !== 'undefined' ? _memoryDetailCharId : null;
    var inp = document.getElementById('memDetailVecQuery');
    var out = document.getElementById('memDetailVecResults');
    if (!cid || !inp || !out) return;
    var q = (inp.value || '').trim();
    if (!q) {
      if (typeof showToast === 'function') showToast('请输入一句测试搜索词');
      return;
    }
    out.style.display = 'block';
    out.innerHTML = '<div style="font-size:11px;color:var(--text-muted);padding:6px 0">正在进行语义向量检索...</div>';
    try {
      var mems = typeof getMemories === 'function' ? getMemories(cid) : [];
      if (!mems.length) { out.innerHTML = '<div style="font-size:11px;color:var(--text-muted)">当前角色暂无记忆</div>'; return; }
      await syncCharMemories(cid, mems);
      var cfg = loadConfig();
      var ep = getEffectiveEndpoint(cfg);
      var cached = await idbGetByChar(cid);
      var vecMap = {};
      for (var i = 0; i < cached.length; i++) {
        if (cached[i].model === ep.model) vecMap[cached[i].memId] = cached[i].vector;
      }
      var qv = (await fetchEmbeddings([q], cfg))[0];
      var list = mems.map(function (m) {
        var v = vecMap[String(m.id)];
        return { mem: m, score: v ? cosineSim(qv, v) : 0 };
      }).sort(function (a, b) { return b.score - a.score; }).slice(0, cfg.topK);

      if (!list.length) {
        out.innerHTML = '<div style="font-size:11px;color:var(--text-muted)">未匹配到相关记忆</div>';
        return;
      }
      out.innerHTML = list.map(function (item, idx) {
        var safe = String(item.mem.content || '').replace(/</g, '&lt;').slice(0, 140);
        return '<div style="padding:8px 10px;border-radius:8px;background:var(--bg-primary);border:1px solid var(--border-soft);margin-bottom:6px;font-size:11px;line-height:1.5">' +
          '<div style="display:flex;justify-content:space-between;margin-bottom:3px;color:var(--accent);font-weight:600">' +
          '<span>#' + (idx + 1) + ' 语义召回</span><span>相似度 ' + (item.score * 100).toFixed(1) + '%</span></div>' +
          '<div style="color:var(--text-secondary)">' + safe + (item.mem.content.length > 140 ? '…' : '') + '</div></div>';
      }).join('');
      await refreshDetailStatus(cid);
    } catch (e) {
      out.innerHTML = '<div style="font-size:11px;color:#e11d48;padding:4px 0">检索失败：' + String(e && e.message || e).replace(/</g, '&lt;') + '</div>';
    }
  }

  // ---- Expose Global API ----
  window.cbyd21_VectorMemory = {
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    fillSettingsForm: fillVectorSettingsForm,
    saveSettingsFromForm: saveVectorSettingsFromForm,
    fetchModels: fetchVectorModels,
    testConnection: testVectorConnection,
    indexAllMemories: indexAllMemoriesNow,
    clearCache: clearVectorCache,
    syncCharMemories: syncCharMemories,
    extractQueryFromChat: extractQueryFromChat,
    selectMemoriesForPrompt: selectMemoriesForPrompt,
    refreshDetailStatus: refreshDetailStatus,
    indexCurrentCharFromDetail: indexCurrentCharFromDetail,
    testSearchFromDetail: testSearchFromDetail
  };

  // Install hook once DOM & main script are ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      installSaveHook();
      fillVectorSettingsForm();
    });
  } else {
    installSaveHook();
    fillVectorSettingsForm();
  }
})();
