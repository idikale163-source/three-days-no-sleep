// ===== 【模块】cbyd21_Workspace — 工作区 (AI 做 App + 安装到桌面 + 桌面图标自由移动 + 主聊天联动) =====
(function () {
  'use strict';

  var DB_NAME = 'stm_workspace_apps_v1';
  var DB_STORE = 'apps';
  var LS_APPS_FALLBACK = 'stm_workspace_apps_fallback_v1';
  var LS_LAYOUT_KEY = 'stm_desktop_layout_v1';
  var LS_DRAFT_KEY = 'stm_workspace_draft_v1';
  var LS_APPDATA_PREFIX = 'stm_ws_appdata_';

  var PAGE1_ROW_CAPS = [4, 3, 2, 2]; // 兼容第1页唱片区布局：第1行4个，第2行3个，第3行2个，第4行2个（共11位）
  var DEFAULT_BUILTIN_IDS = [
    'builtin_0', 'builtin_1', 'builtin_2', 'builtin_3',
    'builtin_4', 'builtin_5', 'builtin_6',
    'builtin_7', 'builtin_8', 'builtin_9'
  ];

  function safeJsonParse(raw, fallback) {
    try {
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function genId(prefix) {
    return (prefix || 'app_') + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function esc(str) {
    if (typeof escHtml === 'function') return escHtml(String(str || ''));
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    if (typeof showToast === 'function') showToast(msg);
  }

  function isImageIcon(icon) {
    var s = String(icon || '').trim();
    return s.indexOf('http://') === 0 || s.indexOf('https://') === 0 || s.indexOf('data:image/') === 0 || s.indexOf('//') === 0;
  }

  function formatNowTime() {
    if (typeof formatTime === 'function') return formatTime(Date.now());
    var d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // ===== IndexedDB Storage for Installed Custom Apps =====
  var _dbPromise = null;
  function openAppsDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            db.createObjectStore(DB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
    return _dbPromise;
  }

  async function dbLoadAllApps() {
    var db = await openAppsDb();
    if (!db) return safeJsonParse(localStorage.getItem(LS_APPS_FALLBACK), []);
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(DB_STORE, 'readonly');
        var req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = function () {
          var list = Array.isArray(req.result) ? req.result : [];
          list.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
          resolve(list);
        };
        req.onerror = function () { resolve(safeJsonParse(localStorage.getItem(LS_APPS_FALLBACK), [])); };
      } catch (e) {
        resolve(safeJsonParse(localStorage.getItem(LS_APPS_FALLBACK), []));
      }
    });
  }

  async function dbSaveApp(appObj) {
    var db = await openAppsDb();
    if (!db) {
      var list = safeJsonParse(localStorage.getItem(LS_APPS_FALLBACK), []);
      var idx = list.findIndex(function (x) { return x.id === appObj.id; });
      if (idx >= 0) list[idx] = appObj; else list.push(appObj);
      try { localStorage.setItem(LS_APPS_FALLBACK, JSON.stringify(list)); } catch (e) {}
      return;
    }
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(appObj);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      } catch (e) { resolve(); }
    });
  }

  async function dbDeleteApp(appId) {
    var db = await openAppsDb();
    if (!db) {
      var list = safeJsonParse(localStorage.getItem(LS_APPS_FALLBACK), []).filter(function (x) { return x.id !== appId; });
      try { localStorage.setItem(LS_APPS_FALLBACK, JSON.stringify(list)); } catch (e) {}
      return;
    }
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(appId);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      } catch (e) { resolve(); }
    });
  }

  // ===== 4 Built-in Main-Chat-Linked Starter Templates =====
  var STARTER_TEMPLATES = [
    {
      id: 'tpl_countdown',
      name: '心动倒数日',
      icon: '📅',
      desc: '读取当前角色头像与名字，记录纪念日/约会并一键发主聊天提醒TA',
      code: `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--bg-primary,#0f1016);color:var(--text-primary,#f3f4f8);padding:16px;min-height:100vh}
.hero{display:flex;align-items:center;gap:12px;padding:14px;border-radius:16px;background:var(--bg-secondary,rgba(255,255,255,.06));border:1px solid var(--border-soft,rgba(255,255,255,.09));margin-bottom:14px}
.avatar{width:46px;height:46px;border-radius:50%;object-fit:cover;background:var(--bg-tertiary,rgba(255,255,255,.1));display:flex;align-items:center;justify-content:center;font-weight:700;overflow:hidden;flex-shrink:0}
.avatar img{width:100%;height:100%;object-fit:cover}
.hero-title{font-size:15px;font-weight:700}
.hero-sub{font-size:11.5px;color:var(--text-muted,#8e90a4);margin-top:2px}
.card{background:var(--bg-secondary,rgba(255,255,255,.05));border:1px solid var(--border-soft,rgba(255,255,255,.08));border-radius:14px;padding:12px;margin-bottom:12px}
.form-row{display:flex;gap:8px;margin-top:8px}
input{width:100%;padding:9px 10px;border-radius:10px;border:1px solid var(--border-soft,rgba(255,255,255,.12));background:var(--bg-primary,rgba(0,0,0,.2));color:inherit;font-size:13px}
.btn{border:none;border-radius:10px;padding:9px 12px;font-size:12.5px;font-weight:600;cursor:pointer;background:var(--accent,#7c8cff);color:#fff}
.btn.ghost{background:var(--bg-tertiary,rgba(255,255,255,.08));color:inherit}
.item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;border-radius:13px;background:var(--bg-secondary,rgba(255,255,255,.05));border:1px solid var(--border-soft,rgba(255,255,255,.08));margin-bottom:8px}
.days{font-size:20px;font-weight:800;color:var(--accent,#7c8cff)}
.days small{font-size:11px;font-weight:500;color:var(--text-muted,#8e90a4)}
.ops{display:flex;gap:6px;margin-top:6px}
.reply-box{margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--bg-tertiary,rgba(255,255,255,.07));font-size:12.5px;line-height:1.5;display:none}
</style>
</head>
<body>
<div class="hero">
  <div class="avatar" id="charAv">♡</div>
  <div>
    <div class="hero-title" id="heroTitle">和 TA 的纪念日</div>
    <div class="hero-sub" id="heroSub">正在读取小手机配置…</div>
  </div>
</div>
<div class="card">
  <input id="evTitle" placeholder="事件名，比如：在一起一周年 / 下次约会">
  <div class="form-row">
    <input id="evDate" type="date" style="flex:1">
    <button class="btn" onclick="addEvent()">添加</button>
  </div>
</div>
<div id="list"></div>
<div class="reply-box" id="replyBox"></div>
<script>
let cfg = null, events = [];
function calcDiff(dateStr){
  const t = new Date(dateStr + 'T00:00:00');
  const now = new Date(); now.setHours(0,0,0,0);
  return Math.round((t - now) / 86400000);
}
function render(){
  const box = document.getElementById('list');
  if(!events.length){ box.innerHTML = '<div style="text-align:center;opacity:.55;font-size:12px;padding:24px 0">还没有纪念日，先添加一个吧</div>'; return; }
  box.innerHTML = events.map((ev, i)=>{
    const d = calcDiff(ev.date);
    const label = d === 0 ? '就是今天!' : (d > 0 ? '还有 ' + d + ' 天' : '已过 ' + Math.abs(d) + ' 天');
    return '<div class="item"><div><div style="font-size:13.5px;font-weight:700">' + ev.title + '</div><div style="font-size:11px;opacity:.65;margin-top:2px">' + ev.date + '</div><div class="ops"><button class="btn" style="padding:5px 9px;font-size:11px" onclick="shareToChat(' + i + ',true)">发主聊天并等回复</button><button class="btn ghost" style="padding:5px 8px;font-size:11px" onclick="delEvent(' + i + ')">删</button></div></div><div class="days">' + label + '</div></div>';
  }).join('');
}
async function addEvent(){
  const title = document.getElementById('evTitle').value.trim();
  const date = document.getElementById('evDate').value;
  if(!title || !date){ PhoneBridge.toast('请填事件和日期'); return; }
  events.unshift({ title, date });
  await PhoneBridge.storage.set('events', events);
  document.getElementById('evTitle').value = '';
  render();
}
async function delEvent(i){
  events.splice(i, 1);
  await PhoneBridge.storage.set('events', events);
  render();
}
async function shareToChat(i, triggerReply){
  const ev = events[i]; if(!ev) return;
  const d = calcDiff(ev.date);
  const desc = d === 0 ? '就是今天' : (d > 0 ? '还有 ' + d + ' 天' : '已经过去 ' + Math.abs(d) + ' 天');
  const msg = '【心动倒数日】' + ev.title + '（' + ev.date + '，' + desc + '）~ 你还记得吗？';
  PhoneBridge.toast('正在同步到主聊天…');
  const res = await PhoneBridge.sendToMainChat(msg, { triggerReply: !!triggerReply });
  if(res && res.reply){
    const rb = document.getElementById('replyBox');
    rb.style.display = 'block';
    rb.innerHTML = '<b>' + ((cfg && cfg.activeChar && cfg.activeChar.name) || 'TA') + ' 在主聊天回复了：</b><br>' + res.reply;
  } else {
    PhoneBridge.toast('已发送到主聊天');
  }
}
(async function init(){
  cfg = await PhoneBridge.getConfig();
  const ch = cfg.activeChar;
  if(ch){
    document.getElementById('heroTitle').textContent = '和 ' + ch.name + ' 的纪念日';
    document.getElementById('heroSub').textContent = '联动主聊天 · 角色：' + ch.name + ' · 用户：' + (cfg.user.name || '我');
    const av = document.getElementById('charAv');
    av.innerHTML = ch.avatar ? '<img src="' + ch.avatar + '">' : ch.name.slice(0,1);
  } else {
    document.getElementById('heroSub').textContent = '请先在通讯录创建角色';
  }
  const saved = await PhoneBridge.storage.get('events');
  events = Array.isArray(saved) ? saved : [];
  render();
})();
</script>
</body>
</html>`
    },
    {
      id: 'tpl_tarot',
      name: '角色塔罗占卜',
      icon: '🔮',
      desc: '抽一张今日塔罗，由当前角色按人设解读并同步进主聊天',
      code: `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--bg-primary,#0f1016);color:var(--text-primary,#f3f4f8);padding:16px;min-height:100vh}
.wrap{max-width:420px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.head{text-align:center;padding:8px 0}
.head h2{font-size:17px}
.head p{font-size:11.5px;color:var(--text-muted,#8e90a4);margin-top:4px}
input{width:100%;padding:10px 12px;border-radius:12px;border:1px solid var(--border-soft,rgba(255,255,255,.12));background:var(--bg-secondary,rgba(255,255,255,.05));color:inherit;font-size:13px}
.tarot-card{min-height:150px;border-radius:18px;padding:18px;text-align:center;background:linear-gradient(145deg,var(--bg-secondary,rgba(255,255,255,.08)),var(--bg-tertiary,rgba(255,255,255,.03)));border:1px solid var(--border-soft,rgba(255,255,255,.14));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px}
.card-sym{font-size:38px}
.card-name{font-size:16px;font-weight:800;letter-spacing:1px}
.card-kw{font-size:11.5px;color:var(--text-muted,#8e90a4)}
.reading{padding:13px;border-radius:14px;background:var(--bg-secondary,rgba(255,255,255,.05));border:1px solid var(--border-soft,rgba(255,255,255,.08));font-size:13px;line-height:1.65;white-space:pre-wrap;display:none}
.row{display:flex;gap:8px}
.btn{flex:1;border:none;border-radius:12px;padding:11px;font-size:13px;font-weight:700;cursor:pointer;background:var(--accent,#7c8cff);color:#fff}
.btn.ghost{background:var(--bg-tertiary,rgba(255,255,255,.09));color:inherit}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <h2>🔮 角色塔罗占卜</h2>
    <p id="sub">读取小手机角色中…</p>
  </div>
  <input id="qInput" placeholder="想问的问题（可留空，默认今日运势与感情）">
  <div class="tarot-card" id="cardBox">
    <div class="card-sym">✨</div>
    <div class="card-name">点击下方抽取今日塔罗</div>
    <div class="card-kw">将结合当前角色人设与最近聊天为你解读</div>
  </div>
  <div class="row">
    <button class="btn" id="drawBtn" onclick="drawCard()">抽取并请 TA 解读</button>
  </div>
  <div class="reading" id="readingBox"></div>
  <div class="row" id="syncRow" style="display:none">
    <button class="btn ghost" onclick="syncToChat(false)">同步到主聊天</button>
    <button class="btn" onclick="syncToChat(true)">同步并去主聊天</button>
  </div>
</div>
<script>
const DECK = [
  ['🌙 月亮','直觉、暗涌的思念、梦境与隐秘心事'],
  ['☀️ 太阳','明朗、双向奔赴、温暖与好消息'],
  ['⭐ 星星','希望、治愈、长久的陪伴与期许'],
  ['💞 恋人','吸引、默契、重要选择与心动'],
  ['🎡 命运之轮','转机、意外重逢、顺势而为'],
  ['🕊️ 节制','平衡、温柔包容、细水长流'],
  ['🔥 权杖骑士','热烈行动、冲动表白、果断推进'],
  ['🏆 圣杯二','彼此倾听、灵魂共鸣、深度信任']
];
let cfg = null, lastDraw = null;
async function drawCard(){
  const btn = document.getElementById('drawBtn');
  const q = document.getElementById('qInput').value.trim() || '今天我们的状态与运势';
  const pick = DECK[Math.floor(Math.random()*DECK.length)];
  const rev = Math.random() < 0.35 ? '逆位' : '正位';
  const sym = pick[0].split(' ')[0];
  const name = pick[0].split(' ')[1] + ' · ' + rev;
  document.getElementById('cardBox').innerHTML = '<div class="card-sym">' + sym + '</div><div class="card-name">' + name + '</div><div class="card-kw">' + pick[1] + '</div>';
  btn.disabled = true; btn.textContent = 'TA 正在为你解牌…';
  const rb = document.getElementById('readingBox');
  rb.style.display = 'block'; rb.textContent = '正在调用小手机 API 解读中…';
  try{
    const text = await PhoneBridge.askAI('用户抽到了塔罗牌「' + name + '」（关键词：' + pick[1] + '），想问：「' + q + '」。请完全用你自己的性格和口吻，给用户一段简短有趣又贴心的解牌（120字以内）。', { useCharPersona: true, includeRecentChat: true });
    rb.textContent = text;
    lastDraw = { q, name, reading: text };
    document.getElementById('syncRow').style.display = 'flex';
  }catch(e){
    rb.textContent = '解牌失败：' + (e.message || e);
  }finally{
    btn.disabled = false; btn.textContent = '再抽一张';
  }
}
async function syncToChat(openChat){
  if(!lastDraw) return;
  await PhoneBridge.sendToMainChat('【塔罗占卜】我刚抽到了「' + lastDraw.name + '」（问：' + lastDraw.q + '）', { role: 'user' });
  await PhoneBridge.sendToMainChat(lastDraw.reading, { role: 'ai', openChat: !!openChat });
  PhoneBridge.toast('已写入主聊天记录');
}
(async function(){
  cfg = await PhoneBridge.getConfig();
  document.getElementById('sub').textContent = cfg.activeChar ? ('当前解牌角色：' + cfg.activeChar.name) : '未选择角色';
})();
</script>
</body>
</html>`
    },
    {
      id: 'tpl_piggybank',
      name: '一起存钱罐',
      icon: '🐷',
      desc: '和角色共同攒钱目标与记账，存钱后推送到主聊天让TA夸你',
      code: `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--bg-primary,#0f1016);color:var(--text-primary,#f3f4f8);padding:16px;min-height:100vh}
.panel{border-radius:18px;padding:16px;background:var(--bg-secondary,rgba(255,255,255,.06));border:1px solid var(--border-soft,rgba(255,255,255,.09));margin-bottom:12px}
.bal{font-size:30px;font-weight:800;margin:6px 0}
.bar{height:8px;border-radius:999px;background:var(--bg-tertiary,rgba(255,255,255,.1));overflow:hidden;margin:8px 0}
.bar-fill{height:100%;background:var(--accent,#7c8cff);width:0%;transition:width .25s}
.row{display:flex;gap:8px;margin-top:8px}
input{width:100%;padding:9px 10px;border-radius:10px;border:1px solid var(--border-soft,rgba(255,255,255,.12));background:var(--bg-primary,rgba(0,0,0,.22));color:inherit;font-size:13px}
.btn{border:none;border-radius:10px;padding:9px 12px;font-size:12.5px;font-weight:700;cursor:pointer;background:var(--accent,#7c8cff);color:#fff;white-space:nowrap}
.log{display:flex;justify-content:space-between;align-items:center;padding:9px 11px;border-radius:11px;background:var(--bg-secondary,rgba(255,255,255,.04));margin-bottom:6px;font-size:12.5px}
.reply{margin-bottom:12px;padding:10px 12px;border-radius:12px;background:var(--bg-tertiary,rgba(255,255,255,.08));font-size:12.5px;line-height:1.5;display:none}
</style>
</head>
<body>
<div class="panel">
  <div style="font-size:12px;opacity:.7" id="goalTitle">共同旅行基金</div>
  <div class="bal" id="balText">¥0.00</div>
  <div class="bar"><div class="bar-fill" id="barFill"></div></div>
  <div style="font-size:11px;opacity:.65" id="goalSub">目标 ¥5,000</div>
</div>
<div class="panel">
  <div class="row">
    <input id="amtInput" type="number" placeholder="金额（正数存入，负数支出）">
    <button class="btn" onclick="record(true)">记账并告诉TA</button>
  </div>
  <div class="row">
    <input id="noteInput" placeholder="备注，比如：少喝一杯奶茶">
    <button class="btn" style="background:var(--bg-tertiary,rgba(255,255,255,.1));color:inherit" onclick="record(false)">仅记账</button>
  </div>
</div>
<div class="reply" id="replyBox"></div>
<div id="logs"></div>
<script>
let data = { goal: 5000, goalName: '共同旅行基金', logs: [] }, cfg = null;
function render(){
  const sum = data.logs.reduce((s,x)=>s + Number(x.amt||0), 0);
  document.getElementById('balText').textContent = '¥' + sum.toFixed(2);
  const pct = Math.max(0, Math.min(100, (sum / (data.goal||1)) * 100));
  document.getElementById('barFill').style.width = pct + '%';
  document.getElementById('goalSub').textContent = '目标 ¥' + data.goal + ' · 已完成 ' + pct.toFixed(1) + '%';
  document.getElementById('logs').innerHTML = data.logs.slice(0,20).map(x=>'<div class="log"><div><div>' + (x.note||'存钱') + '</div><div style="font-size:10.5px;opacity:.55">' + x.time + '</div></div><b style="color:' + (x.amt>=0?'#4ade80':'#f87171') + '">' + (x.amt>=0?'+':'') + x.amt + '</b></div>').join('');
}
async function record(notify){
  const amt = parseFloat(document.getElementById('amtInput').value);
  const note = document.getElementById('noteInput').value.trim() || (amt >= 0 ? '存了一笔钱' : '日常支出');
  if(isNaN(amt) || amt === 0){ PhoneBridge.toast('请输入金额'); return; }
  const now = new Date();
  const t = (now.getMonth()+1) + '/' + now.getDate() + ' ' + String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');
  data.logs.unshift({ amt, note, time: t });
  await PhoneBridge.storage.set('piggy', data);
  document.getElementById('amtInput').value = '';
  document.getElementById('noteInput').value = '';
  render();
  if(notify){
    const sum = data.logs.reduce((s,x)=>s + Number(x.amt||0), 0);
    PhoneBridge.toast('已发送到主聊天，等待TA回应…');
    const res = await PhoneBridge.sendToMainChat('【一起存钱罐】刚刚' + (amt>=0?'存入 ¥'+amt:'支出 ¥'+Math.abs(amt)) + '（' + note + '），现在共攒了 ¥' + sum.toFixed(2) + '/' + data.goal + '！', { triggerReply: true });
    if(res && res.reply){
      const rb = document.getElementById('replyBox');
      rb.style.display = 'block';
      rb.innerHTML = '<b>' + ((cfg && cfg.activeChar && cfg.activeChar.name)||'TA') + '：</b>' + res.reply;
    }
  }
}
(async function(){
  cfg = await PhoneBridge.getConfig();
  if(cfg.activeChar) document.getElementById('goalTitle').textContent = '和 ' + cfg.activeChar.name + ' 的共同存钱罐';
  const saved = await PhoneBridge.storage.get('piggy');
  if(saved && Array.isArray(saved.logs)) data = saved;
  render();
})();
</script>
</body>
</html>`
    },
    {
      id: 'tpl_moodnote',
      name: '传纸条心情墙',
      icon: '💌',
      desc: '写下此刻心情，让角色结合最近聊天写回信并同步到主聊天',
      code: `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--bg-primary,#0f1016);color:var(--text-primary,#f3f4f8);padding:16px;min-height:100vh}
.moods{display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap}
.mood-btn{padding:6px 11px;border-radius:999px;border:1px solid var(--border-soft,rgba(255,255,255,.12));background:var(--bg-secondary,rgba(255,255,255,.05));color:inherit;font-size:12px;cursor:pointer}
.mood-btn.on{background:var(--accent,#7c8cff);border-color:transparent;color:#fff}
textarea{width:100%;min-height:86px;padding:11px;border-radius:13px;border:1px solid var(--border-soft,rgba(255,255,255,.12));background:var(--bg-secondary,rgba(255,255,255,.05));color:inherit;font-size:13px;font-family:inherit;resize:vertical}
.btn{width:100%;margin-top:8px;border:none;border-radius:12px;padding:10px;font-size:13px;font-weight:700;background:var(--accent,#7c8cff);color:#fff;cursor:pointer}
.note{margin-top:12px;padding:12px;border-radius:14px;background:var(--bg-secondary,rgba(255,255,255,.05));border:1px solid var(--border-soft,rgba(255,255,255,.08))}
.note-reply{margin-top:8px;padding:9px 10px;border-radius:10px;background:var(--bg-tertiary,rgba(255,255,255,.07));font-size:12.5px;line-height:1.55}
</style>
</head>
<body>
<div class="moods" id="moods"></div>
<textarea id="txt" placeholder="塞一张小纸条给 TA…"></textarea>
<button class="btn" id="sendBtn" onclick="postNote()">贴到墙上并请 TA 回纸条</button>
<div id="wall"></div>
<script>
const MOODS = ['☁️ 发呆','🍓 开心','🌧️ 委屈','🌙 想你','☕ 摸鱼','🔥 冲冲冲'];
let curMood = MOODS[0], notes = [], cfg = null;
function renderMoods(){
  document.getElementById('moods').innerHTML = MOODS.map(m=>'<button class="mood-btn ' + (m===curMood?'on':'') + '" onclick="pickMood(\'' + m + '\')">' + m + '</button>').join('');
}
function pickMood(m){ curMood = m; renderMoods(); }
function renderWall(){
  const cName = (cfg && cfg.activeChar && cfg.activeChar.name) || 'TA';
  document.getElementById('wall').innerHTML = notes.map((n,i)=>'<div class="note"><div style="font-size:11px;opacity:.65;display:flex;justify-content:space-between"><span>' + n.mood + ' · ' + n.time + '</span><span style="cursor:pointer" onclick="syncOne(' + i + ')">同步主聊天 ↗</span></div><div style="margin-top:6px;font-size:13.5px;line-height:1.5">' + n.text + '</div>' + (n.reply ? '<div class="note-reply"><b>' + cName + ' 的回信：</b>' + n.reply + '</div>' : '') + '</div>').join('');
}
async function postNote(){
  const text = document.getElementById('txt').value.trim();
  if(!text){ PhoneBridge.toast('写点什么再贴吧'); return; }
  const btn = document.getElementById('sendBtn');
  btn.disabled = true; btn.textContent = 'TA 正在写回纸条…';
  try{
    const reply = await PhoneBridge.askAI('用户给你贴了一张心情纸条，心情是「' + curMood + '」，内容：「' + text + '」。请完全按照你的人设，写一张简短温暖或符合性格的回信纸条（80字以内）。', { useCharPersona: true, includeRecentChat: true });
    const now = new Date();
    notes.unshift({ mood: curMood, text, reply, time: (now.getMonth()+1)+'/'+now.getDate()+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0') });
    await PhoneBridge.storage.set('notes', notes);
    document.getElementById('txt').value = '';
    renderWall();
  }catch(e){
    PhoneBridge.toast('回信失败：' + (e.message || e));
  }finally{
    btn.disabled = false; btn.textContent = '贴到墙上并请 TA 回纸条';
  }
}
async function syncOne(i){
  const n = notes[i]; if(!n) return;
  await PhoneBridge.sendToMainChat('【传纸条 ' + n.mood + '】' + n.text, { role: 'user' });
  if(n.reply) await PhoneBridge.sendToMainChat(n.reply, { role: 'ai' });
  PhoneBridge.toast('已同步到主聊天');
}
(async function(){
  renderMoods();
  cfg = await PhoneBridge.getConfig();
  const saved = await PhoneBridge.storage.get('notes');
  if(Array.isArray(saved)) notes = saved;
  renderWall();
})();
</script>
</body>
</html>`
    }
  ];

  // ===== Main Module =====
  var Workspace = {
    _apps: [],
    _layout: { page1: DEFAULT_BUILTIN_IDS.slice(), page2: [] },
    _builtinNodes: {},
    _editingAppId: null,
    _runningAppId: null,
    _runningCharId: null,
    _aiBusy: false,
    _desktopEditMode: false,
    _dragState: null,
    _longPressTimer: null,
    _edgeFlipTimer: null,
    _inited: false,

    // ===== Initialization =====
    init: async function () {
      if (this._inited) return;
      this._inited = true;
      this._captureBuiltinIcons();
      this._apps = await dbLoadAllApps();
      this._loadLayout();
      this.renderDesktopLayout();
      this._bindDesktopDragEvents();
      this._bindBridgeListener();
      this._loadDraft();
    },

    _captureBuiltinIcons: function () {
      var icons = document.querySelectorAll('#desktopGrid .desktop-icon[data-slot]');
      for (var i = 0; i < icons.length; i++) {
        var el = icons[i];
        var slot = el.getAttribute('data-slot');
        if (slot !== null) {
          var key = 'builtin_' + slot;
          el.setAttribute('data-desktop-id', key);
          this._builtinNodes[key] = el;
        }
      }
    },

    _loadLayout: function () {
      var saved = safeJsonParse(localStorage.getItem(LS_LAYOUT_KEY), null);
      var validBuiltins = Object.keys(this._builtinNodes);
      var validCustom = this._apps.map(function (a) { return 'app_' + a.id; });
      var allValid = {};
      validBuiltins.forEach(function (k) { allValid[k] = true; });
      validCustom.forEach(function (k) { allValid[k] = true; });

      var p1 = [];
      var p2 = [];
      var seen = {};

      if (saved && Array.isArray(saved.page1) && Array.isArray(saved.page2)) {
        saved.page1.forEach(function (id) {
          if (allValid[id] && !seen[id]) { p1.push(id); seen[id] = true; }
        });
        saved.page2.forEach(function (id) {
          if (allValid[id] && !seen[id]) { p2.push(id); seen[id] = true; }
        });
      }

      // 补齐缺失的内置图标到第1页
      DEFAULT_BUILTIN_IDS.forEach(function (id) {
        if (allValid[id] && !seen[id]) { p1.push(id); seen[id] = true; }
      });
      validBuiltins.forEach(function (id) {
        if (!seen[id]) { p1.push(id); seen[id] = true; }
      });
      // 补齐缺失的自定义应用到第2页
      validCustom.forEach(function (id) {
        if (!seen[id]) { p2.push(id); seen[id] = true; }
      });

      this._layout = { page1: p1, page2: p2 };
    },

    _saveLayout: function () {
      try {
        localStorage.setItem(LS_LAYOUT_KEY, JSON.stringify(this._layout));
      } catch (e) {}
    },

    _createCustomIconNode: function (app) {
      var self = this;
      var el = document.createElement('div');
      el.className = 'desktop-icon';
      el.setAttribute('data-custom-app', app.id);
      el.setAttribute('data-desktop-id', 'app_' + app.id);

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ws-icon-del-btn';
      delBtn.textContent = '×';
      delBtn.title = '卸载应用';
      delBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        ev.preventDefault();
        self.uninstallApp(app.id);
      });

      var imgWrap = document.createElement('div');
      imgWrap.className = 'desktop-icon-img';
      if (isImageIcon(app.icon)) {
        var img = document.createElement('img');
        img.src = app.icon;
        img.alt = app.name || 'App';
        imgWrap.appendChild(img);
      } else {
        var span = document.createElement('span');
        span.textContent = app.icon || '🧩';
        span.style.fontSize = '24px';
        span.style.lineHeight = '1';
        imgWrap.appendChild(span);
      }

      var label = document.createElement('div');
      label.className = 'desktop-icon-label';
      label.textContent = app.name || '未命名应用';

      el.appendChild(delBtn);
      el.appendChild(imgWrap);
      el.appendChild(label);

      el.addEventListener('click', function (ev) {
        if (self._desktopEditMode) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        self.launchCustomApp(app.id);
      });
      return el;
    },

    renderDesktopLayout: function () {
      var block = document.querySelector('#desktopGrid .app-icons-block');
      var page2Grid = document.getElementById('desktopPage2Grid');
      if (!block || !page2Grid) return;

      var appMap = {};
      this._apps.forEach(function (a) { appMap['app_' + a.id] = a; });

      // 渲染第1页（保留原有唱片避让行结构：4, 3, 2, 2，多余的每行4个）
      block.innerHTML = '';
      var p1 = this._layout.page1;
      var cursor = 0;
      var rowIdx = 0;
      while (cursor < p1.length || rowIdx === 0) {
        var cap = rowIdx < PAGE1_ROW_CAPS.length ? PAGE1_ROW_CAPS[rowIdx] : 4;
        var slice = p1.slice(cursor, cursor + cap);
        if (!slice.length && rowIdx > 0) break;
        var row = document.createElement('div');
        row.className = 'app-row';
        for (var i = 0; i < slice.length; i++) {
          var id = slice[i];
          var node = this._builtinNodes[id] || (appMap[id] ? this._createCustomIconNode(appMap[id]) : null);
          if (node) row.appendChild(node);
        }
        block.appendChild(row);
        cursor += cap;
        rowIdx++;
      }

      // 渲染第2页（4列标准网格）
      page2Grid.innerHTML = '';
      var p2 = this._layout.page2;
      for (var j = 0; j < p2.length; j++) {
        var id2 = p2[j];
        var node2 = this._builtinNodes[id2] || (appMap[id2] ? this._createCustomIconNode(appMap[id2]) : null);
        if (node2) page2Grid.appendChild(node2);
      }

      var emptyHint = document.createElement('div');
      emptyHint.className = 'desktop-page2-empty' + (p2.length === 0 ? ' show-when-empty' : '');
      emptyHint.innerHTML = '<span>把图标拖到这里放到第 2 页</span><span style="font-size:10.5px;opacity:.7">或在工作区安装新应用到此页</span>';
      page2Grid.appendChild(emptyHint);
    },

    // ===== Desktop Edit Mode & Drag-and-Drop =====
    enterDesktopEditMode: function () {
      this._desktopEditMode = true;
      document.body.classList.add('desktop-edit-mode');
      toast('已进入桌面整理模式，拖动任意图标即可移动');
    },

    exitDesktopEditMode: function () {
      this._desktopEditMode = false;
      document.body.classList.remove('desktop-edit-mode');
      document.body.classList.remove('desktop-icon-dragging');
      this._cleanupDragVisuals();
    },

    resetDesktopLayout: function () {
      var customIds = this._apps.map(function (a) { return 'app_' + a.id; });
      this._layout = {
        page1: DEFAULT_BUILTIN_IDS.filter(function (id) { return !!this._builtinNodes[id]; }.bind(this)),
        page2: customIds
      };
      this._saveLayout();
      this.renderDesktopLayout();
      toast('桌面布局已恢复默认');
    },

    _scrollToDesktopPage: function (pageIdx) {
      var pages = document.getElementById('desktopPages');
      if (!pages) return;
      var w = pages.clientWidth || window.innerWidth;
      pages.scrollTo({ left: pageIdx * w, behavior: 'smooth' });
      var dots = document.querySelectorAll('#desktopPageDots .desktop-page-dot');
      dots.forEach(function (d, idx) {
        d.classList.toggle('active', idx === pageIdx);
      });
    },

    _getCurrentDesktopPage: function () {
      var pages = document.getElementById('desktopPages');
      if (!pages) return 0;
      var w = pages.clientWidth || window.innerWidth || 1;
      return Math.round(pages.scrollLeft / w);
    },

    _cleanupDragVisuals: function () {
      if (this._edgeFlipTimer) { clearTimeout(this._edgeFlipTimer); this._edgeFlipTimer = null; }
      if (this._dragState && this._dragState.ghost && this._dragState.ghost.parentNode) {
        this._dragState.ghost.parentNode.removeChild(this._dragState.ghost);
      }
      document.querySelectorAll('.desktop-icon.ws-dragging-source').forEach(function (el) {
        el.classList.remove('ws-dragging-source');
      });
      document.querySelectorAll('.desktop-icon.ws-drop-target').forEach(function (el) {
        el.classList.remove('ws-drop-target');
      });
      var p2g = document.getElementById('desktopPage2Grid');
      if (p2g) p2g.classList.remove('ws-drop-target-zone');
      this._dragState = null;
      document.body.classList.remove('desktop-icon-dragging');
    },

    _startIconDrag: function (iconEl, clientX, clientY) {
      var dragId = iconEl.getAttribute('data-desktop-id');
      if (!dragId) return;
      this._cleanupDragVisuals();
      document.body.classList.add('desktop-icon-dragging');

      var ghost = iconEl.cloneNode(true);
      ghost.className = 'ws-drag-ghost';
      ghost.style.left = clientX + 'px';
      ghost.style.top = clientY + 'px';
      document.body.appendChild(ghost);

      iconEl.classList.add('ws-dragging-source');
      this._dragState = {
        dragId: dragId,
        sourceEl: iconEl,
        ghost: ghost,
        targetId: null,
        targetPage: null
      };
    },

    _moveIconDrag: function (clientX, clientY) {
      var st = this._dragState;
      if (!st) return;
      st.ghost.style.left = clientX + 'px';
      st.ghost.style.top = clientY + 'px';

      // 边缘自动翻页（拖到右侧切到第2页，左侧切回第1页）
      var vw = window.innerWidth || 375;
      var curPage = this._getCurrentDesktopPage();
      var self = this;
      if (clientX > vw - 36 && curPage === 0) {
        if (!this._edgeFlipTimer) {
          this._edgeFlipTimer = setTimeout(function () {
            self._scrollToDesktopPage(1);
            self._edgeFlipTimer = null;
          }, 420);
        }
      } else if (clientX < 36 && curPage === 1) {
        if (!this._edgeFlipTimer) {
          this._edgeFlipTimer = setTimeout(function () {
            self._scrollToDesktopPage(0);
            self._edgeFlipTimer = null;
          }, 420);
        }
      } else if (this._edgeFlipTimer) {
        clearTimeout(this._edgeFlipTimer);
        this._edgeFlipTimer = null;
      }

      // 命中检测
      document.querySelectorAll('.desktop-icon.ws-drop-target').forEach(function (el) {
        el.classList.remove('ws-drop-target');
      });
      var p2g = document.getElementById('desktopPage2Grid');
      if (p2g) p2g.classList.remove('ws-drop-target-zone');

      var hit = document.elementFromPoint(clientX, clientY);
      var targetIcon = hit ? hit.closest('.desktop-icon[data-desktop-id]') : null;
      if (targetIcon && targetIcon.getAttribute('data-desktop-id') !== st.dragId) {
        targetIcon.classList.add('ws-drop-target');
        st.targetId = targetIcon.getAttribute('data-desktop-id');
        st.targetPage = targetIcon.closest('#desktopPage2') ? 1 : 0;
        return;
      }

      st.targetId = null;
      if (hit && hit.closest('#desktopPage2')) {
        st.targetPage = 1;
        if (p2g) p2g.classList.add('ws-drop-target-zone');
      } else if (hit && hit.closest('#desktopGrid')) {
        st.targetPage = 0;
      } else {
        st.targetPage = null;
      }
    },

    _finishIconDrag: function () {
      var st = this._dragState;
      if (!st) return;

      var dragId = st.dragId;
      var targetId = st.targetId;
      var targetPage = st.targetPage;
      this._cleanupDragVisuals();

      if (!targetId && targetPage === null) return;

      var p1 = this._layout.page1;
      var p2 = this._layout.page2;

      // 从原列表移除
      var i1 = p1.indexOf(dragId);
      if (i1 >= 0) p1.splice(i1, 1);
      var i2 = p2.indexOf(dragId);
      if (i2 >= 0) p2.splice(i2, 1);

      if (targetId) {
        var t1 = p1.indexOf(targetId);
        var t2 = p2.indexOf(targetId);
        if (t1 >= 0) {
          p1.splice(t1, 0, dragId);
        } else if (t2 >= 0) {
          p2.splice(t2, 0, dragId);
        } else {
          p1.push(dragId);
        }
      } else if (targetPage === 1) {
        p2.push(dragId);
      } else if (targetPage === 0) {
        p1.push(dragId);
      }

      this._saveLayout();
      this.renderDesktopLayout();
    },

    _bindDesktopDragEvents: function () {
      var self = this;
      var desktop = document.getElementById('desktop');
      if (!desktop) return;

      // 拦截编辑模式下的内置图标点击，防止误打开 App
      desktop.addEventListener('click', function (ev) {
        if (!self._desktopEditMode) return;
        if (ev.target.closest('.ws-desktop-edit-bar') || ev.target.closest('.ws-icon-del-btn')) return;
        var icon = ev.target.closest('.desktop-icon');
        if (icon) {
          ev.preventDefault();
          ev.stopPropagation();
        } else if (!ev.target.closest('.desktop-dock')) {
          // 点击壁纸空白处退出编辑模式
          self.exitDesktopEditMode();
        }
      }, true);

      var startX = 0, startY = 0, pressedIcon = null;

      function clearLP() {
        if (self._longPressTimer) {
          clearTimeout(self._longPressTimer);
          self._longPressTimer = null;
        }
      }

      // Touch 事件
      desktop.addEventListener('touchstart', function (ev) {
        if (ev.touches.length !== 1) return;
        var icon = ev.target.closest('.desktop-icon[data-desktop-id]');
        if (!icon || ev.target.closest('.ws-icon-del-btn')) return;
        var t = ev.touches[0];
        startX = t.clientX;
        startY = t.clientY;
        pressedIcon = icon;

        if (self._desktopEditMode) {
          self._startIconDrag(icon, t.clientX, t.clientY);
        } else {
          clearLP();
          self._longPressTimer = setTimeout(function () {
            self.enterDesktopEditMode();
            if (navigator.vibrate) try { navigator.vibrate(25); } catch (e) {}
            self._startIconDrag(icon, startX, startY);
          }, 450);
        }
      }, { passive: true });

      desktop.addEventListener('touchmove', function (ev) {
        if (!ev.touches.length) return;
        var t = ev.touches[0];
        if (self._dragState) {
          ev.preventDefault();
          self._moveIconDrag(t.clientX, t.clientY);
        } else if (self._longPressTimer) {
          if (Math.hypot(t.clientX - startX, t.clientY - startY) > 10) {
            clearLP();
          }
        }
      }, { passive: false });

      desktop.addEventListener('touchend', function () {
        clearLP();
        pressedIcon = null;
        if (self._dragState) self._finishIconDrag();
      }, { passive: true });

      desktop.addEventListener('touchcancel', function () {
        clearLP();
        pressedIcon = null;
        if (self._dragState) self._cleanupDragVisuals();
      }, { passive: true });

      // Mouse 事件（PC 端长按或编辑模式直接拖拽）
      desktop.addEventListener('mousedown', function (ev) {
        if (ev.button !== 0) return;
        var icon = ev.target.closest('.desktop-icon[data-desktop-id]');
        if (!icon || ev.target.closest('.ws-icon-del-btn')) return;
        startX = ev.clientX;
        startY = ev.clientY;
        pressedIcon = icon;

        if (self._desktopEditMode) {
          ev.preventDefault();
          self._startIconDrag(icon, ev.clientX, ev.clientY);
        } else {
          clearLP();
          self._longPressTimer = setTimeout(function () {
            self.enterDesktopEditMode();
            self._startIconDrag(icon, startX, startY);
          }, 450);
        }
      });

      window.addEventListener('mousemove', function (ev) {
        if (self._dragState) {
          ev.preventDefault();
          self._moveIconDrag(ev.clientX, ev.clientY);
        } else if (self._longPressTimer) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) {
            clearLP();
          }
        }
      });

      window.addEventListener('mouseup', function () {
        clearLP();
        pressedIcon = null;
        if (self._dragState) self._finishIconDrag();
      });
    },

    // ===== Phone Configuration & Main Chat Snapshot =====
    _resolveCharId: function (preferredCharId) {
      var list = (typeof characters !== 'undefined' && Array.isArray(characters)) ? characters : [];
      if (preferredCharId && list.some(function (c) { return c.id === preferredCharId; })) {
        return preferredCharId;
      }
      if (this._runningCharId && list.some(function (c) { return c.id === this._runningCharId; }.bind(this))) {
        return this._runningCharId;
      }
      if (typeof currentChatCharId !== 'undefined' && currentChatCharId && list.some(function (c) { return c.id === currentChatCharId; })) {
        return currentChatCharId;
      }
      // 选最近聊过的角色
      if (typeof chats !== 'undefined' && Array.isArray(chats) && chats.length) {
        for (var i = 0; i < chats.length; i++) {
          if (chats[i] && chats[i].charId && list.some(function (c) { return c.id === chats[i].charId; })) {
            return chats[i].charId;
          }
        }
      }
      return list.length ? list[0].id : null;
    },

    _getCssVars: function () {
      var cs = getComputedStyle(document.documentElement);
      var keys = [
        '--bg-primary', '--bg-secondary', '--bg-tertiary',
        '--text-primary', '--text-secondary', '--text-muted',
        '--accent', '--border-soft', '--border-color'
      ];
      var out = {};
      keys.forEach(function (k) {
        var v = cs.getPropertyValue(k);
        if (v) out[k] = v.trim();
      });
      return out;
    },

    getPhoneSnapshot: function (preferredCharId) {
      var isLight = document.documentElement.classList.contains('light-mode');
      var up = (typeof getCurrentProfile === 'function') ? (getCurrentProfile() || {}) : {};
      var charList = (typeof characters !== 'undefined' && Array.isArray(characters)) ? characters : [];
      var targetCharId = this._resolveCharId(preferredCharId);
      var activeChar = charList.find(function (c) { return c.id === targetCharId; }) || null;
      var api = (typeof apiConfig !== 'undefined' && apiConfig) ? apiConfig : {};
      var memCount = (typeof charMemories !== 'undefined' && targetCharId && Array.isArray(charMemories[targetCharId])) ? charMemories[targetCharId].length : 0;
      var wbCount = (typeof worldBooks !== 'undefined' && Array.isArray(worldBooks)) ? worldBooks.length : 0;

      return {
        theme: isLight ? 'light' : 'dark',
        cssVars: this._getCssVars(),
        apiConfigured: !!(api.url && api.key && api.model),
        apiModel: api.model || '',
        subApiConfigured: !!(api.subUrl || api.subKey || api.subModel),
        user: {
          name: up.name || '我',
          avatar: up.avatar || '',
          persona: up.persona || ''
        },
        characters: charList.map(function (c) {
          return {
            id: c.id,
            name: (typeof getCharOnlineName === 'function') ? getCharOnlineName(c) : (c.name || '角色'),
            realName: c.name || '角色',
            avatar: c.avatar || '',
            persona: (c.persona || c.desc || '').slice(0, 800)
          };
        }),
        activeChar: activeChar ? {
          id: activeChar.id,
          name: (typeof getCharOnlineName === 'function') ? getCharOnlineName(activeChar) : (activeChar.name || '角色'),
          realName: activeChar.name || '角色',
          avatar: activeChar.avatar || '',
          persona: (activeChar.persona || activeChar.desc || '').slice(0, 1200)
        } : null,
        memoryCount: memCount,
        worldbookCount: wbCount
      };
    },

    _getActiveBranchForChar: function (charId) {
      if (typeof chats === 'undefined' || !Array.isArray(chats)) return null;
      var list = chats.filter(function (c) { return c && c.charId === charId; });
      if (list.length) {
        if (typeof currentChatId !== 'undefined') {
          var cur = list.find(function (c) { return c.id === currentChatId; });
          if (cur) return cur;
        }
        return list[0];
      }
      if (typeof cbyd21_Chat !== 'undefined' && cbyd21_Chat.createBranch) {
        cbyd21_Chat.createBranch(charId);
        return chats.find(function (c) { return c && c.charId === charId; }) || null;
      }
      return null;
    },

    getRecentMainChat: function (charId, limit) {
      var cid = this._resolveCharId(charId);
      if (!cid) return [];
      var branch = this._getActiveBranchForChar(cid);
      if (!branch || !Array.isArray(branch.messages)) return [];
      var n = Math.max(1, Math.min(40, parseInt(limit, 10) || 12));
      return branch.messages
        .filter(function (m) {
          return m && m.content && m.content !== '__system_init__' && m.content !== '__system_continue__';
        })
        .slice(-n)
        .map(function (m) {
          return { role: m.role, content: String(m.content || ''), time: m.time || '' };
        });
    },

    getCharMemoriesList: function (charId, limit) {
      var cid = this._resolveCharId(charId);
      if (!cid || typeof charMemories === 'undefined' || !Array.isArray(charMemories[cid])) return [];
      var n = Math.max(1, Math.min(50, parseInt(limit, 10) || 10));
      return charMemories[cid]
        .filter(function (m) { return m && m.enabled !== false && m.content; })
        .slice(-n)
        .map(function (m) { return { content: m.content, type: m.type || 'summary', time: m.time || '' }; });
    },

    _callPhoneAI: async function (prompt, opts) {
      opts = opts || {};
      var api = (typeof apiConfig !== 'undefined' && apiConfig) ? apiConfig : {};
      var useSub = !!opts.useSubApi && (api.subUrl || api.subKey || api.subModel);
      var baseUrl = (useSub && api.subUrl ? api.subUrl : api.url) || '';
      var key = (useSub && api.subKey ? api.subKey : api.key) || '';
      var model = (useSub && api.subModel ? api.subModel : api.model) || '';
      if (!baseUrl || !key || !model) {
        throw new Error('请先在设置中配置主 API（URL / Key / 模型）');
      }

      var sysParts = [];
      if (opts.system) sysParts.push(String(opts.system));

      var snap = this.getPhoneSnapshot(opts.charId);
      if (opts.useCharPersona && snap.activeChar) {
        sysParts.push(
          '你正在扮演角色「' + snap.activeChar.name + '」。\n' +
          (snap.activeChar.persona ? ('【角色人设】\n' + snap.activeChar.persona + '\n') : '') +
          '【用户资料】用户名：' + snap.user.name + (snap.user.persona ? ('；用户人设：' + snap.user.persona) : '') + '\n' +
          '请完全以该角色的语气、性格和与用户的关系自然回复，不要跳出角色。'
        );
      }
      if (opts.includeRecentChat && snap.activeChar) {
        var recent = this.getRecentMainChat(snap.activeChar.id, 8);
        if (recent.length) {
          var lines = recent.map(function (m) {
            return (m.role === 'user' ? snap.user.name : snap.activeChar.name) + '：' + m.content.slice(0, 180);
          }).join('\n');
          sysParts.push('【主聊天最近对话参考】\n' + lines);
        }
      }

      var messages = [];
      if (sysParts.length) messages.push({ role: 'system', content: sysParts.join('\n\n') });
      messages.push({ role: 'user', content: String(prompt || '') });

      var url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
      var body = { model: model, messages: messages };
      if (typeof api.temperature === 'number') body.temperature = api.temperature;

      var res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + key
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        var errTxt = await res.text();
        throw new Error('HTTP ' + res.status + ': ' + errTxt.slice(0, 180));
      }
      var data = await res.json();
      var text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) throw new Error('API 返回为空');
      return String(text).trim();
    },

    sendToMainChat: async function (text, opts, appId) {
      opts = opts || {};
      var content = String(text || '').trim();
      if (!content) return { ok: false, error: '消息内容为空' };

      var cid = this._resolveCharId(opts.charId);
      if (!cid) return { ok: false, error: '未找到可联动的角色，请先创建角色' };

      var branch = this._getActiveBranchForChar(cid);
      if (!branch) return { ok: false, error: '无法获取主聊天会话' };

      var role = opts.role === 'ai' ? 'ai' : 'user';
      var timeStr = formatNowTime();
      branch.messages.push({
        role: role,
        content: content,
        time: timeStr,
        _ts: Date.now(),
        _mode: 'online',
        _fromWorkspaceApp: appId || 'workspace'
      });

      if (typeof cbyd21_Data !== 'undefined' && cbyd21_Data.saveChats) {
        cbyd21_Data.saveChats();
      }
      // 如果当前就在该角色主聊天界面，同步刷新 DOM
      var chatView = document.getElementById('chatView');
      if (chatView && chatView.classList.contains('active') && currentChatId === branch.id && typeof cbyd21_Chat !== 'undefined' && cbyd21_Chat.appendMessageDOM) {
        cbyd21_Chat.appendMessageDOM(role, content, timeStr, true, branch.messages.length - 1);
      }

      var replyText = null;
      if (opts.openChat) {
        this.openMainChat(cid);
        if (opts.triggerReply && role === 'user' && typeof cbyd21_Chat !== 'undefined' && cbyd21_Chat.triggerAI) {
          setTimeout(function () { cbyd21_Chat.triggerAI(); }, 280);
        }
        return { ok: true, charId: cid, openedChat: true };
      }

      if (opts.triggerReply && role === 'user') {
        try {
          replyText = await this._callPhoneAI(content, {
            charId: cid,
            useCharPersona: true,
            includeRecentChat: true
          });
          var rTime = formatNowTime();
          branch.messages.push({
            role: 'ai',
            content: replyText,
            time: rTime,
            _ts: Date.now(),
            _mode: 'online',
            _fromWorkspaceApp: appId || 'workspace'
          });
          if (typeof cbyd21_Data !== 'undefined' && cbyd21_Data.saveChats) {
            cbyd21_Data.saveChats();
          }
        } catch (e) {
          return { ok: true, charId: cid, replyError: e.message || String(e) };
        }
      }

      return { ok: true, charId: cid, reply: replyText };
    },

    openMainChat: function (charId) {
      var cid = this._resolveCharId(charId);
      if (this._runningAppId) this.closeRunner(true);
      if (currentAppId === 'workspaceApp') this.closeApp(true);
      if (typeof openApp === 'function') openApp('chatApp');
      if (cid && typeof enterChatView === 'function') {
        setTimeout(function () { enterChatView(cid); }, 80);
      }
    },

    // ===== PhoneBridge SDK Injection & PostMessage Handler =====
    _buildBridgeScript: function (appId) {
      var snap = this.getPhoneSnapshot(this._runningCharId);
      var cssLines = Object.keys(snap.cssVars).map(function (k) {
        return k + ':' + snap.cssVars[k] + ';';
      }).join('');
      return '<style id="phone-bridge-theme">:root{' + cssLines + '}</style>' +
        '<script>(function(){' +
        'document.documentElement.setAttribute("data-theme",' + JSON.stringify(snap.theme) + ');' +
        'var _seq=0,_cbs={};' +
        'window.addEventListener("message",function(ev){' +
        'var d=ev.data;if(!d||d.__pb!=="res")return;' +
        'var cb=_cbs[d.id];if(!cb)return;delete _cbs[d.id];' +
        'if(d.err)cb.rej(new Error(d.err));else cb.res(d.val);' +
        '});' +
        'function call(method,args){return new Promise(function(res,rej){' +
        'var id="pb_"+(++_seq)+"_"+Date.now();_cbs[id]={res:res,rej:rej};' +
        'parent.postMessage({__pb:"req",id:id,appId:' + JSON.stringify(appId || 'preview') + ',method:method,args:args||[]},"*");' +
        '});}' +
        'window.PhoneBridge={' +
        'getConfig:function(){return call("getConfig");},' +
        'getRecentChat:function(charId,limit){return call("getRecentChat",[charId,limit]);},' +
        'getMemories:function(charId,limit){return call("getMemories",[charId,limit]);},' +
        'sendToMainChat:function(text,opts){return call("sendToMainChat",[text,opts||{}]);},' +
        'askAI:function(prompt,opts){return call("askAI",[prompt,opts||{}]);},' +
        'openMainChat:function(charId){return call("openMainChat",[charId]);},' +
        'toast:function(msg){return call("toast",[msg]);},' +
        'close:function(){return call("close");},' +
        'storage:{' +
        'get:function(k){return call("storageGet",[k]);},' +
        'set:function(k,v){return call("storageSet",[k,v]);},' +
        'remove:function(k){return call("storageRemove",[k]);}' +
        '}' +
        '};' +
        '})();<\/script>';
    },

    _injectBridgeIntoHtml: function (html, appId) {
      var raw = String(html || '').trim();
      if (!raw) {
        raw = '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head><body style="padding:20px;font-family:sans-serif;color:var(--text-primary);background:var(--bg-primary)">空白应用</body></html>';
      }
      var bridge = this._buildBridgeScript(appId);
      if (/<head[^>]*>/i.test(raw)) {
        return raw.replace(/<head[^>]*>/i, function (m) { return m + bridge; });
      }
      if (/<html[^>]*>/i.test(raw)) {
        return raw.replace(/<html[^>]*>/i, function (m) { return m + '<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">' + bridge + '</head>'; });
      }
      return '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">' + bridge + '</head><body>' + raw + '</body></html>';
    },

    _bindBridgeListener: function () {
      var self = this;
      window.addEventListener('message', async function (ev) {
        var d = ev.data;
        if (!d || d.__pb !== 'req' || !d.id || !ev.source) return;
        var appId = d.appId || 'preview';
        var args = Array.isArray(d.args) ? d.args : [];

        function reply(val, err) {
          try {
            ev.source.postMessage({ __pb: 'res', id: d.id, val: val, err: err ? String(err) : null }, '*');
          } catch (e) {}
        }

        try {
          var appObj = self._apps.find(function (a) { return a.id === appId; });
          var defaultCharId = self._runningCharId || (appObj && appObj.defaultCharId) || self._getEditorCharId();

          switch (d.method) {
            case 'getConfig':
              reply(self.getPhoneSnapshot(defaultCharId));
              break;
            case 'getRecentChat':
              reply(self.getRecentMainChat(args[0] || defaultCharId, args[1]));
              break;
            case 'getMemories':
              reply(self.getCharMemoriesList(args[0] || defaultCharId, args[1]));
              break;
            case 'sendToMainChat': {
              var sendOpts = Object.assign({ charId: defaultCharId }, args[1] || {});
              var sendRes = await self.sendToMainChat(args[0], sendOpts, appId);
              reply(sendRes);
              break;
            }
            case 'askAI': {
              var aiOpts = Object.assign({ charId: defaultCharId }, args[1] || {});
              var aiRes = await self._callPhoneAI(args[0], aiOpts);
              reply(aiRes);
              break;
            }
            case 'openMainChat':
              self.openMainChat(args[0] || defaultCharId);
              reply(true);
              break;
            case 'toast':
              toast(String(args[0] || ''));
              reply(true);
              break;
            case 'close':
              if (self._runningAppId) self.closeRunner(false);
              reply(true);
              break;
            case 'storageGet': {
              var store = safeJsonParse(localStorage.getItem(LS_APPDATA_PREFIX + appId), {});
              reply(store[args[0]]);
              break;
            }
            case 'storageSet': {
              var store2 = safeJsonParse(localStorage.getItem(LS_APPDATA_PREFIX + appId), {});
              store2[args[0]] = args[1];
              localStorage.setItem(LS_APPDATA_PREFIX + appId, JSON.stringify(store2));
              reply(true);
              break;
            }
            case 'storageRemove': {
              var store3 = safeJsonParse(localStorage.getItem(LS_APPDATA_PREFIX + appId), {});
              delete store3[args[0]];
              localStorage.setItem(LS_APPDATA_PREFIX + appId, JSON.stringify(store3));
              reply(true);
              break;
            }
            default:
              reply(null, '未知桥接方法: ' + d.method);
          }
        } catch (err) {
          reply(null, err && err.message ? err.message : String(err));
        }
      });
    },

    // ===== Workspace Studio Lifecycle =====
    openApp: function () {
      if (this._desktopEditMode) this.exitDesktopEditMode();
      document.getElementById('desktop').classList.add('hidden');
      document.getElementById('workspaceApp').classList.add('active');
      currentAppId = 'workspaceApp';
      history.pushState({ app: 'workspaceApp' }, '');
      this.refreshSnapshotUI();
      this.renderTemplatesUI();
      this.renderInstalledList();
      this.updateIconPreview();
      if (typeof updateSnowVisibility === 'function') updateSnowVisibility();
    },

    closeApp: function (fromPopstate) {
      var el = document.getElementById('workspaceApp');
      if (el) el.classList.remove('active');
      document.getElementById('desktop').classList.remove('hidden');
      if (!fromPopstate) history.back();
      currentAppId = null;
      if (typeof updateSnowVisibility === 'function') updateSnowVisibility();
    },

    switchTab: function (tabName) {
      document.querySelectorAll('#workspaceApp .ws-tab').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
      });
      document.querySelectorAll('#workspaceApp .ws-pane').forEach(function (p) {
        p.classList.toggle('active', p.getAttribute('data-pane') === tabName);
      });
      if (tabName === 'code') this.renderPreview();
      if (tabName === 'installed') this.renderInstalledList();
    },

    _getEditorCharId: function () {
      var sel = document.getElementById('wsDefaultCharSelect');
      return sel ? (sel.value || '') : '';
    },

    refreshSnapshotUI: function () {
      var snap = this.getPhoneSnapshot(this._getEditorCharId());
      var grid = document.getElementById('wsSnapshotGrid');
      if (grid) {
        grid.innerHTML =
          '<div class="ws-snap-item"><span class="ws-snap-label">当前主题</span><span class="ws-snap-val">' + (snap.theme === 'light' ? '☀️ 日间模式' : '🌙 夜间模式') + '</span></div>' +
          '<div class="ws-snap-item"><span class="ws-snap-label">API 状态</span><span class="ws-snap-val">' + (snap.apiConfigured ? ('✅ ' + esc(snap.apiModel)) : '⚠️ 未配置主 API') + '</span></div>' +
          '<div class="ws-snap-item"><span class="ws-snap-label">角色 / 用户</span><span class="ws-snap-val">' + snap.characters.length + ' 角色 · ' + esc(snap.user.name) + '</span></div>' +
          '<div class="ws-snap-item"><span class="ws-snap-label">记忆 / 世界书</span><span class="ws-snap-val">' + snap.memoryCount + ' 记忆 · ' + snap.worldbookCount + ' 世界书</span></div>';
      }

      var sel = document.getElementById('wsDefaultCharSelect');
      if (sel) {
        var prev = sel.value;
        var opts = '<option value="">自动跟随最近聊天角色</option>';
        snap.characters.forEach(function (c) {
          opts += '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
        });
        sel.innerHTML = opts;
        if (prev && snap.characters.some(function (c) { return c.id === prev; })) {
          sel.value = prev;
        }
      }
    },

    renderTemplatesUI: function () {
      var box = document.getElementById('wsTplGrid');
      if (!box || box.childElementCount > 0) return;
      var self = this;
      box.innerHTML = STARTER_TEMPLATES.map(function (t) {
        return '<button type="button" class="ws-tpl-card" data-tpl="' + t.id + '">' +
          '<div class="ws-tpl-name"><span>' + t.icon + '</span><span>' + esc(t.name) + '</span></div>' +
          '<div class="ws-tpl-desc">' + esc(t.desc) + '</div>' +
          '</button>';
      }).join('');
      box.querySelectorAll('.ws-tpl-card').forEach(function (btn) {
        btn.addEventListener('click', function () {
          self.loadTemplate(btn.getAttribute('data-tpl'));
        });
      });
    },

    loadTemplate: function (tplId) {
      var tpl = STARTER_TEMPLATES.find(function (t) { return t.id === tplId; });
      if (!tpl) return;
      this._editingAppId = null;
      document.getElementById('wsAppName').value = tpl.name;
      document.getElementById('wsAppIcon').value = tpl.icon;
      document.getElementById('wsCodeInput').value = tpl.code;
      this.updateIconPreview();
      this._saveDraft();
      this.renderPreview();
      toast('已加载模板「' + tpl.name + '」，可直接安装到桌面或让 AI 魔改');
    },

    updateIconPreview: function () {
      var iconVal = (document.getElementById('wsAppIcon') && document.getElementById('wsAppIcon').value.trim()) || '🧩';
      var box = document.getElementById('wsIconPreview');
      if (!box) return;
      if (isImageIcon(iconVal)) {
        box.innerHTML = '<img src="' + esc(iconVal) + '" alt="icon">';
      } else {
        box.textContent = iconVal.slice(0, 4);
      }
    },

    handleIconUpload: function (ev) {
      var file = ev.target && ev.target.files && ev.target.files[0];
      if (!file) return;
      var self = this;
      var reader = new FileReader();
      reader.onload = function (e) {
        var img = new Image();
        img.onload = function () {
          var canvas = document.createElement('canvas');
          var size = 144;
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext('2d');
          var minSide = Math.min(img.width, img.height);
          var sx = (img.width - minSide) / 2;
          var sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          var dataUrl = canvas.toDataURL('image/png', 0.9);
          document.getElementById('wsAppIcon').value = dataUrl;
          self.updateIconPreview();
          self._saveDraft();
          toast('图标已上传');
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
      ev.target.value = '';
    },

    _saveDraft: function () {
      try {
        localStorage.setItem(LS_DRAFT_KEY, JSON.stringify({
          name: (document.getElementById('wsAppName') || {}).value || '',
          icon: (document.getElementById('wsAppIcon') || {}).value || '🧩',
          prompt: (document.getElementById('wsAiPrompt') || {}).value || '',
          code: (document.getElementById('wsCodeInput') || {}).value || ''
        }));
      } catch (e) {}
    },

    _loadDraft: function () {
      var d = safeJsonParse(localStorage.getItem(LS_DRAFT_KEY), null);
      if (!d) return;
      var n = document.getElementById('wsAppName');
      var ic = document.getElementById('wsAppIcon');
      var pr = document.getElementById('wsAiPrompt');
      var cd = document.getElementById('wsCodeInput');
      if (n && d.name) n.value = d.name;
      if (ic && d.icon) ic.value = d.icon;
      if (pr && d.prompt) pr.value = d.prompt;
      if (cd && d.code) cd.value = d.code;
    },

    renderPreview: function () {
      var frame = document.getElementById('wsPreviewFrame');
      var codeEl = document.getElementById('wsCodeInput');
      if (!frame || !codeEl) return;
      frame.srcdoc = this._injectBridgeIntoHtml(codeEl.value, this._editingAppId || 'preview');
    },

    // ===== AI App Generator & Iterator =====
    generateWithAI: async function (isModify) {
      if (this._aiBusy) return;
      var promptEl = document.getElementById('wsAiPrompt');
      var codeEl = document.getElementById('wsCodeInput');
      var userReq = promptEl ? promptEl.value.trim() : '';
      var currentCode = codeEl ? codeEl.value.trim() : '';

      if (!userReq) {
        toast('请先描述你想做的 App 功能');
        return;
      }
      if (isModify && !currentCode) {
        toast('当前没有已有代码，已自动改为全新生成');
        isModify = false;
      }

      var includeCfg = !!(document.getElementById('wsIncludeConfigCheck') && document.getElementById('wsIncludeConfigCheck').checked);
      var useSub = !!(document.getElementById('wsUseSubApiCheck') && document.getElementById('wsUseSubApiCheck').checked);
      var snap = this.getPhoneSnapshot(this._getEditorCharId());

      var genBtn = document.getElementById('wsAiGenBtn');
      var modBtn = document.getElementById('wsAiModBtn');
      this._aiBusy = true;
      if (genBtn) { genBtn.disabled = true; genBtn.textContent = isModify ? 'AI 修改中…' : 'AI 生成中…'; }
      if (modBtn) modBtn.disabled = true;

      try {
        var sdkDoc =
          '运行环境已自动注入全局对象 window.PhoneBridge（全部为异步 Promise，除了 toast/close）：\n' +
          '1. await PhoneBridge.getConfig() -> { theme:"light"|"dark", cssVars, user:{name,avatar,persona}, characters:[{id,name,avatar,persona}], activeChar:{id,name,avatar,persona}|null, apiConfigured }\n' +
          '2. await PhoneBridge.getRecentChat(charId?, limit?) -> [{role:"user"|"ai", content, time}]\n' +
          '3. await PhoneBridge.getMemories(charId?, limit?) -> [{content, type, time}]\n' +
          '4. await PhoneBridge.sendToMainChat(text, { charId?, role?:"user"|"ai", triggerReply?:boolean, openChat?:boolean }) -> 写入主聊天记录；若 triggerReply:true 会调用当前角色人设自动回复并返回 { ok, reply }\n' +
          '5. await PhoneBridge.askAI(prompt, { system?, charId?, useCharPersona?:boolean, includeRecentChat?:boolean, useSubApi?:boolean }) -> 复用小手机 API 生成文本\n' +
          '6. await PhoneBridge.storage.get(key) / set(key, val) / remove(key) -> 本应用专属本地持久化\n' +
          '7. PhoneBridge.openMainChat(charId?) -> 跳转主聊天；PhoneBridge.toast(msg) -> 提示条\n';

        var phoneContext = '';
        if (includeCfg) {
          phoneContext =
            '\n【当前小手机实时配置】\n' +
            '- 当前主题：' + snap.theme + '（已自动注入 CSS 变量 --bg-primary, --bg-secondary, --bg-tertiary, --text-primary, --text-muted, --accent, --border-soft，请务必使用这些变量以自动适配日/夜间模式）\n' +
            '- 用户名：' + snap.user.name + '\n' +
            '- 当前联动角色：' + (snap.activeChar ? (snap.activeChar.name + '（人设摘要：' + snap.activeChar.persona.slice(0, 180) + '）') : '无（请在界面中优雅兼容未选角色状态）') + '\n';
        }

        var systemPrompt =
          '你是小手机「工作区」的内置 App 架构师。请直接输出一个完整、单文件、零外部 CDN 依赖、适配移动端竖屏的 HTML5 应用。\n\n' +
          sdkDoc + phoneContext + '\n' +
          '【硬性要求】\n' +
          '1. 必须充分利用 PhoneBridge 与小手机主聊天联动（例如读取角色头像/名字、记录数据到本地 storage、支持一键同步/发送到主聊天并可触发角色按人设回复）。\n' +
          '2. 界面必须精致、高颜值、移动端友好，使用 CSS 变量 var(--bg-primary) / var(--bg-secondary) / var(--text-primary) / var(--accent) / var(--border-soft) 自动适配日间与夜间主题。\n' +
          '3. 只输出纯 HTML 代码（以 <!DOCTYPE html> 开头，以 </html> 结尾），不要输出 markdown 代码块包裹或任何额外解释文字。';

        var userPrompt = isModify
          ? ('请根据以下修改要求，直接改造这份现有 App 代码：\n【修改要求】\n' + userReq + '\n\n【现有代码】\n' + currentCode)
          : ('请为我制作一个手机小应用：\n' + userReq);

        var out = await this._callPhoneAI(userPrompt, { system: systemPrompt, useSubApi: useSub });
        // 清理可能出现的 ```html 包裹
        out = out.replace(/^```(?:html)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
        var docIdx = out.search(/<!DOCTYPE\s+html|<html/i);
        if (docIdx > 0) out = out.slice(docIdx);

        codeEl.value = out;
        // 如果还没填名字，自动从 <title> 或需求前6字提取
        var nameEl = document.getElementById('wsAppName');
        if (nameEl && !nameEl.value.trim()) {
          var tm = out.match(/<title>([^<]{1,14})<\/title>/i);
          nameEl.value = tm ? tm[1].trim() : userReq.slice(0, 8);
        }
        this._saveDraft();
        this.switchTab('code');
        toast(isModify ? 'AI 修改完成，已刷新预览' : 'AI 生成完成！满意可直接安装到桌面');
      } catch (e) {
        toast('生成失败：' + (e.message || e));
      } finally {
        this._aiBusy = false;
        if (genBtn) { genBtn.disabled = false; genBtn.textContent = '✨ AI 生成 App'; }
        if (modBtn) modBtn.disabled = false;
      }
    },

    // ===== Install / Update / Uninstall Custom Apps =====
    installCurrentApp: async function () {
      var name = ((document.getElementById('wsAppName') || {}).value || '').trim();
      var icon = ((document.getElementById('wsAppIcon') || {}).value || '').trim() || '🧩';
      var code = ((document.getElementById('wsCodeInput') || {}).value || '').trim();
      var targetPage = parseInt(((document.getElementById('wsInstallPage') || {}).value || '1'), 10);
      var defaultCharId = this._getEditorCharId();

      if (!name) { toast('请先填写应用名称'); return; }
      if (!code) { toast('请先生成或填写应用代码'); return; }

      var isUpdate = false;
      var appId = this._editingAppId;
      var existing = appId ? this._apps.find(function (a) { return a.id === appId; }) : null;

      var appObj = {
        id: existing ? existing.id : genId('ws_'),
        name: name,
        icon: icon,
        code: code,
        defaultCharId: defaultCharId,
        createdAt: existing ? existing.createdAt : Date.now(),
        updatedAt: Date.now()
      };

      if (existing) {
        isUpdate = true;
        var idx = this._apps.findIndex(function (a) { return a.id === existing.id; });
        this._apps[idx] = appObj;
      } else {
        this._apps.push(appObj);
      }

      await dbSaveApp(appObj);

      var deskKey = 'app_' + appObj.id;
      if (!isUpdate) {
        if (targetPage === 0) {
          if (this._layout.page1.indexOf(deskKey) < 0) this._layout.page1.push(deskKey);
        } else {
          if (this._layout.page2.indexOf(deskKey) < 0) this._layout.page2.push(deskKey);
        }
        this._saveLayout();
      }

      this._editingAppId = appObj.id;
      this.renderDesktopLayout();
      this.renderInstalledList();
      toast(isUpdate ? ('已更新桌面应用「' + name + '」') : ('已安装「' + name + '」到桌面第' + (targetPage === 0 ? '1' : '2') + '页！'));
    },

    editInstalledApp: function (appId) {
      var app = this._apps.find(function (a) { return a.id === appId; });
      if (!app) return;
      this._editingAppId = app.id;
      document.getElementById('wsAppName').value = app.name || '';
      document.getElementById('wsAppIcon').value = app.icon || '🧩';
      document.getElementById('wsCodeInput').value = app.code || '';
      var sel = document.getElementById('wsDefaultCharSelect');
      if (sel && app.defaultCharId) sel.value = app.defaultCharId;
      this.updateIconPreview();
      this.switchTab('build');
      toast('正在编辑「' + app.name + '」，修改后点击安装即可更新');
    },

    moveAppPage: function (appId, pageIdx) {
      var key = 'app_' + appId;
      this._layout.page1 = this._layout.page1.filter(function (k) { return k !== key; });
      this._layout.page2 = this._layout.page2.filter(function (k) { return k !== key; });
      if (pageIdx === 0) this._layout.page1.push(key);
      else this._layout.page2.push(key);
      this._saveLayout();
      this.renderDesktopLayout();
      this.renderInstalledList();
      toast('已移动到桌面第' + (pageIdx === 0 ? '1' : '2') + '页');
    },

    uninstallApp: async function (appId) {
      var app = this._apps.find(function (a) { return a.id === appId; });
      if (!app) return;
      if (!confirm('确定从桌面卸载「' + app.name + '」吗？')) return;

      this._apps = this._apps.filter(function (a) { return a.id !== appId; });
      await dbDeleteApp(appId);
      var key = 'app_' + appId;
      this._layout.page1 = this._layout.page1.filter(function (k) { return k !== key; });
      this._layout.page2 = this._layout.page2.filter(function (k) { return k !== key; });
      this._saveLayout();

      if (this._editingAppId === appId) this._editingAppId = null;
      this.renderDesktopLayout();
      this.renderInstalledList();
      toast('已卸载「' + app.name + '」');
    },

    renderInstalledList: function () {
      var listEl = document.getElementById('wsInstalledList');
      if (!listEl) return;
      if (!this._apps.length) {
        listEl.innerHTML = '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:28px 12px">还没有安装自定义应用，去「AI 做应用」选个模板或让 AI 做一个吧～</div>';
        return;
      }
      var self = this;
      listEl.innerHTML = this._apps.map(function (a) {
        var key = 'app_' + a.id;
        var inP1 = self._layout.page1.indexOf(key) >= 0;
        var iconHtml = isImageIcon(a.icon) ? ('<img src="' + esc(a.icon) + '">') : esc(a.icon || '🧩');
        return '<div class="ws-app-item">' +
          '<div class="ws-app-item-icon">' + iconHtml + '</div>' +
          '<div class="ws-app-item-meta">' +
            '<div class="ws-app-item-name">' + esc(a.name) + '</div>' +
            '<div class="ws-app-item-sub">位置：桌面第' + (inP1 ? '1' : '2') + '页</div>' +
          '</div>' +
          '<div class="ws-app-item-ops">' +
            '<button class="ws-mini-btn primary" onclick="cbyd21_Workspace.launchCustomApp(\'' + esc(a.id) + '\')">打开</button>' +
            '<button class="ws-mini-btn" onclick="cbyd21_Workspace.editInstalledApp(\'' + esc(a.id) + '\')">编辑</button>' +
            '<button class="ws-mini-btn" onclick="cbyd21_Workspace.moveAppPage(\'' + esc(a.id) + '\',' + (inP1 ? '1' : '0') + ')">移至第' + (inP1 ? '2' : '1') + '页</button>' +
            '<button class="ws-mini-btn danger" onclick="cbyd21_Workspace.uninstallApp(\'' + esc(a.id) + '\')">删</button>' +
          '</div>' +
        '</div>';
      }).join('');
    },

    // ===== Fullscreen Custom App Runner =====
    launchCustomApp: function (appId) {
      var app = this._apps.find(function (a) { return a.id === appId; });
      if (!app) { toast('未找到该应用'); return; }
      if (this._desktopEditMode) this.exitDesktopEditMode();

      this._runningAppId = app.id;
      this._runningCharId = this._resolveCharId(app.defaultCharId);

      // 如果从工作区打开，先隐藏工作区
      var wsEl = document.getElementById('workspaceApp');
      if (wsEl) wsEl.classList.remove('active');
      document.getElementById('desktop').classList.add('hidden');

      var runner = document.getElementById('workspaceRunnerApp');
      runner.classList.add('active');
      currentAppId = 'workspaceRunnerApp';
      history.pushState({ app: 'workspaceRunnerApp' }, '');

      document.getElementById('wsRunnerTitle').textContent = app.name || '自定义应用';
      this._fillRunnerCharSelect();
      document.getElementById('wsRunnerFrame').srcdoc = this._injectBridgeIntoHtml(app.code, app.id);
      if (typeof updateSnowVisibility === 'function') updateSnowVisibility();
    },

    _fillRunnerCharSelect: function () {
      var sel = document.getElementById('wsRunnerCharSelect');
      if (!sel) return;
      var snap = this.getPhoneSnapshot(this._runningCharId);
      if (!snap.characters.length) {
        sel.innerHTML = '<option value="">无角色</option>';
        return;
      }
      sel.innerHTML = snap.characters.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
      }).join('');
      if (this._runningCharId) sel.value = this._runningCharId;
    },

    onRunnerCharChange: function () {
      var sel = document.getElementById('wsRunnerCharSelect');
      if (!sel) return;
      this._runningCharId = sel.value || null;
      var app = this._apps.find(function (a) { return a.id === this._runningAppId; }.bind(this));
      if (app) {
        document.getElementById('wsRunnerFrame').srcdoc = this._injectBridgeIntoHtml(app.code, app.id);
        toast('已切换联动角色');
      }
    },

    editRunningApp: function () {
      var id = this._runningAppId;
      this.closeRunner(true);
      this.openApp();
      if (id) this.editInstalledApp(id);
    },

    closeRunner: function (fromPopstate) {
      var runner = document.getElementById('workspaceRunnerApp');
      if (runner) runner.classList.remove('active');
      var frame = document.getElementById('wsRunnerFrame');
      if (frame) frame.srcdoc = '';
      document.getElementById('desktop').classList.remove('hidden');
      this._runningAppId = null;
      if (!fromPopstate) history.back();
      currentAppId = null;
      if (typeof updateSnowVisibility === 'function') updateSnowVisibility();
    },

    startDesktopArrangeFromStudio: function () {
      this.closeApp(false);
      var self = this;
      setTimeout(function () { self.enterDesktopEditMode(); }, 120);
    },

    newBlankApp: function () {
      this._editingAppId = null;
      document.getElementById('wsAppName').value = '';
      document.getElementById('wsAppIcon').value = '🧩';
      document.getElementById('wsAiPrompt').value = '';
      document.getElementById('wsCodeInput').value = '';
      this.updateIconPreview();
      this._saveDraft();
      toast('已新建空白项目');
    }
  };

  window.cbyd21_Workspace = Workspace;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { Workspace.init(); });
  } else {
    Workspace.init();
  }
})();
