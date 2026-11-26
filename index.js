const API_BASE = 'https://turubo-warp-internet-web.tobahome104.workers.dev';
const USER_KEY = 'TOA_OS_USER_V1';
const DL_KEY = 'TOA_OS_DOWNLOADS_V1';
let topZ = 100;
var savedVfs = {};
var fwInfo = null;
var SCRIPT_SRC_RE = /<script\s+[^>]*src=["']\.?\/?index\.js["'][^>]*>\s*<\/script>/i;

// tw:// のページを取得する。未登録・取得失敗なら null、成功なら { ok, page } を返す
async function fetchTwPage(link) {
  var res = await fetch(API_BASE + '/api/tw/fetch?link=' + encodeURIComponent(link));
  var data = await res.json();
  if (!res.ok || !data.ok || !data.page || typeof data.page.html !== 'string') return null;
  return data;
}

// <script src="index.js"></script> を index.js の中身に置き換えて、1つのHTMLにする
function inlineIndexJs(html, js) {
  return html.replace(SCRIPT_SRC_RE, function() {
    return '<script>\n' + js.replace(/<\/script/gi, '<\\/script') + '\n</script>';
  });
}
var FW_HEADER_RE = /^\/\*TWFW version=([0-9A-Za-z.+-]+)\*\//;

// ---- ファームウェア更新予約（OS → ファームウェアへ依頼。適用は次回の再起動時）----
function renderFwInfo() {
  var els = document.querySelectorAll('.fw-info');
  if (!fwInfo) return;
  var t = '現在のファームウェア: v' + fwInfo.version + ' ／ 標準版: v' + fwInfo.builtin;
  if (fwInfo.pending) t += ' ／ 予約中: v' + fwInfo.pending + '（次回の再起動で適用）';
  if (fwInfo.error) t += ' ／ 前回のエラー: ' + fwInfo.error;
  els.forEach(function(el) { el.textContent = t; });
}

function showFwMsg(text, ok) {
  document.querySelectorAll('.fw-msg').forEach(function(el) {
    el.textContent = text;
    el.style.color = ok === false ? '#f87171' : '#64748b';
  });
}

function queryFirmware() {
  fwInfo = null;
  parent.postMessage({ t: 'FW_QUERY' }, '*');
  setTimeout(function() {
    if (!fwInfo) {
      document.querySelectorAll('.fw-info').forEach(function(el) {
        el.textContent = 'ファームウェア更新予約に対応していません（ファームウェア v2.9 以上が必要です）';
      });
    }
  }, 1500);
}

function scheduleFirmware(code) {
  var m = typeof code === 'string' ? code.match(FW_HEADER_RE) : null;
  if (!m) { showFwMsg('ファームウェアイメージの形式が正しくありません（先頭の TWFW ヘッダーがありません）', false); return; }
  if (confirm('ファームウェア v' + m[1] + ' の更新を予約しますか？（適用は次回の再起動時です）')) {
    parent.postMessage({ t: 'FW_SCHEDULE', code: code }, '*');
  }
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(el => el.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

function getUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
}

function getDownloads() {
  try { return JSON.parse(localStorage.getItem(DL_KEY)) || []; } catch { return []; }
}

function saveDownloads(list) {
  try { localStorage.setItem(DL_KEY, JSON.stringify(list)); } catch {}
  renderAllIcons();
}

function bootInit() {
  const user = getUser();
  if (!user) {
    showScreen('setup-screen');
  } else {
    openLoginScreen(user);
  }
}

function completeSetup() {
  const name = document.getElementById('setup-name').value.trim();
  const pass = document.getElementById('setup-pass').value;
  if (!name) {
    document.getElementById('setup-err').textContent = 'ユーザー名を入力してください';
    return;
  }
  const user = { name, pass };
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  enterDesktop(user);
}

function openLoginScreen(user) {
  document.getElementById('login-username').textContent = user.name;
  document.getElementById('login-avatar').textContent = user.name.slice(0, 1).toUpperCase();
  document.getElementById('login-pass').value = '';
  document.getElementById('login-err').textContent = '';
  showScreen('login-screen');
  setTimeout(() => document.getElementById('login-pass').focus(), 50);
}

function tryLogin() {
  const user = getUser();
  const inputPass = document.getElementById('login-pass').value;
  if (inputPass === user.pass) {
    enterDesktop(user);
  } else {
    document.getElementById('login-err').textContent = 'パスワードが違います';
  }
}

function enterDesktop(user) {
  document.getElementById('desk-user').textContent = user.name;
  showScreen('desktop-screen');
  renderAllIcons();
}

function renderAllIcons() {
  var box = document.getElementById('preset-apps');
  box.innerHTML = '';

  for (var path in savedVfs) {
    if (path.indexOf('apps/') === 0 && path.indexOf('.html') !== -1) {
      (function(p, code) {
        var name = p.replace('apps/', '').replace('.html', '');
        var div = document.createElement('div');
        div.className = 'app-icon';
        div.innerHTML = '<div class="app-icon-box">' + name.slice(0, 1).toUpperCase() + '</div><div class="app-icon-name">' + name + '</div>';
        div.onclick = function() { createHtmlWindow(name, code); };
        box.appendChild(div);
      })(path, savedVfs[path]);
    }
  }

  var dls = getDownloads();
  dls.forEach(function(app, idx) {
    var div = document.createElement('div');
    div.className = 'app-icon';
    div.title = '右クリック（タッチは長押し）で削除';
    div.innerHTML = '<div class="app-icon-box dl">' + app.name.slice(0, 1).toUpperCase() + '</div><div class="app-icon-name">' + app.name + '</div>';

    function askDelete() {
      if (confirm('ダウンロードした「' + app.name + '」を削除しますか？')) {
        var list = getDownloads();
        list.splice(idx, 1);
        saveDownloads(list);
      }
    }
    var lpTimer = null, lpAt = 0, lpX = 0, lpY = 0;
    function cancelLp() { clearTimeout(lpTimer); lpTimer = null; }
    div.addEventListener('pointerdown', function(e) {
      if (e.pointerType === 'mouse') return;       // マウスは右クリックで削除
      lpX = e.clientX; lpY = e.clientY;
      lpTimer = setTimeout(function() { lpTimer = null; lpAt = Date.now(); askDelete(); }, 600);
    });
    div.addEventListener('pointermove', function(e) {
      if (lpTimer && Math.abs(e.clientX - lpX) + Math.abs(e.clientY - lpY) > 10) cancelLp();
    });
    div.addEventListener('pointerup', cancelLp);
    div.addEventListener('pointercancel', cancelLp);

    div.onclick = function() {
      if (Date.now() - lpAt < 1000) return;         // 長押しの直後はアプリを開かない
      createHtmlWindow(app.name, app.code);
    };
    div.oncontextmenu = function(e) {
      e.preventDefault();
      if (Date.now() - lpAt < 1000) return;         // 長押しで既に確認済み（Androidはcontextmenuも発火する）
      askDelete();
    };
    box.appendChild(div);
  });
}

function getMergedVfs() {
  var merged = {};
  for (var k in savedVfs) { merged[k] = savedVfs[k]; }
  getDownloads().forEach(function(app) {
    merged['Downloads/' + app.name + '.html'] = app.code;
  });
  return merged;
}

window.addEventListener('message', function(e) {
  if (!e.data) return;
  if (e.data.t === 'TW_VFS_INIT') {
    savedVfs = e.data.vfs || {};
    renderAllIcons();
  } else if (e.data.t === 'OS_GET_VFS') {
    if (e.source) {
      e.source.postMessage({ t: 'OS_VFS_DATA', vfs: getMergedVfs() }, '*');
    }
  } else if (e.data.t === 'FW_INFO') {
    fwInfo = e.data;
    renderFwInfo();
  } else if (e.data.t === 'FW_SCHEDULED') {
    if (e.data.ok) showFwMsg('v' + e.data.version + ' を予約しました。再起動すると適用されます。', true);
    else showFwMsg('予約に失敗しました: ' + e.data.error, false);
  } else if (e.data.t === 'OS_OPEN_APP') {
    createHtmlWindow(e.data.title || 'App', e.data.code || '');
  } else if (e.data.t === 'OS_DOWNLOAD_APP') {
    var name = (e.data.name || 'DownloadedApp').trim();
    var code = e.data.code || '';
    if (!code) return;
    var list = getDownloads();
    var found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === name) { list[i].code = code; found = true; break; }
    }
    if (!found) list.push({ name: name, code: code, downloadedAt: Date.now() });
    saveDownloads(list);
    alert('「' + name + '」をToaOSにダウンロードしました！デスクトップから起動できます。');
  }
});

function openSystemUpdate() {
  const area = document.querySelector('.desktop-area');
  const win = document.createElement('div');
  win.className = 'win';
  win.style.width = Math.min(500, area.clientWidth - 16) + 'px';
  win.style.height = Math.min(520, area.clientHeight - 16) + 'px';
  win.style.left = Math.min(160, Math.max(0, area.clientWidth - 160)) + 'px';
  win.style.top = Math.min(70, Math.max(0, area.clientHeight - 100)) + 'px';
  win.style.zIndex = ++topZ;

  // ⭕ 消えていたボタンやインプットのHTMLタグ（ID名）をすべて本物のUI通りに配置しました！
  win.innerHTML =
    '<div class="win-header"><span>ToaOS システムアップデート</span><span class="win-close" onclick="this.closest(\'.win\').remove()">×</span></div>' +
    '<div class="win-body" style="padding:15px; font-size:14px; color:#cbd5e1; overflow-y:auto; height:calc(100% - 40px);">' +
      '<p style="margin-top:0; color:#94a3b8;">apps/ フォルダやユーザーデータを残したまま OS本体 (index.html) のみを更新します。</p>' +

      '<div style="margin-bottom:20px; border-bottom:1px solid #334155; padding-bottom:15px;">' +
        '<h4 style="margin:0 0 8px 0; color:#38bdf8;">① オンライン更新 (tw://update.toaos)</h4>' +
        '<button id="btn-ota" class="btn" style="background:#1e293b; color:#fff; border:1px solid #475569; padding:6px 12px; border-radius:4px; cursor:pointer;">最新アップデートを確認・適用</button>' +
        '<div id="ota-msg" style="font-size:12px; color:#64748b; margin-top:6px;"></div>' +
      '</div>' +

      '<div style="margin-bottom:20px; border-bottom:1px solid #334155; padding-bottom:15px;">' +
        '<h4 style="margin:0 0 8px 0; color:#38bdf8;">② ローカルの新しい index.html から更新</h4>' +
        '<input type="file" id="up-file" style="font-size:13px; color:#94a3b8;">' +
      '</div>' +

      '<div>' +
        '<h4 style="margin:0 0 8px 0; color:#38bdf8;">③ ローカルフォルダ上書き用の index.html を保存</h4>' +
        '<button id="btn-export" class="btn" style="background:#1e293b; color:#fff; border:1px solid #475569; padding:6px 12px; border-radius:4px; cursor:pointer;">最新の index.html をダウンロード保存</button>' +
      '</div>' +

      '<div style="margin-top:20px; border-top:1px solid #334155; padding-top:15px;">' +
        '<h4 style="margin:0 0 8px 0; color:#38bdf8;">④ ファームウェア更新（予約）</h4>' +
        '<div class="fw-info" style="font-size:12px; color:#94a3b8; margin-bottom:8px;">ファームウェア情報を取得中...</div>' +
        '<div style="margin-bottom:8px;">' +
          '<button id="btn-fw-ota" class="btn" style="background:#1e293b; color:#fff; border:1px solid #475569; padding:6px 12px; border-radius:4px; cursor:pointer;">オンラインで確認して予約 (tw://update.twfw)</button>' +
        '</div>' +
        '<div style="margin-bottom:8px;"><input type="file" id="fw-file" accept=".js,text/javascript" style="font-size:13px; color:#94a3b8;"></div>' +
        '<div>' +
          '<button id="btn-fw-cancel" class="btn" style="background:#1e293b; color:#fff; border:1px solid #475569; padding:6px 12px; border-radius:4px; cursor:pointer; margin-right:6px;">予約を取り消す</button>' +
          '<button id="btn-fw-reboot" class="btn" style="background:#1e293b; color:#38bdf8; border:1px solid #38bdf8; padding:6px 12px; border-radius:4px; cursor:pointer;">今すぐ再起動して適用</button>' +
        '</div>' +
        '<div class="fw-msg" style="font-size:12px; color:#64748b; margin-top:6px;"></div>' +
      '</div>' +
    '</div>';

  // ① オンライン更新ボタンの動作
  win.querySelector('#btn-ota').onclick = async function() {
    var msg = win.querySelector('#ota-msg');
    msg.textContent = 'tw://update.toaos に接続中...';
    try {
      var data = await fetchTwPage('tw://update.toaos');
      if (!data) {
        msg.textContent = '現在公開中のアップデートはありません (tw://update.toaos 未登録)';
        return;
      }
      var html = data.page.html;
      var title = data.page.title;

      // index.html が別ファイルの index.js を読み込む形なら、tw://update.toaos.js も取得して1つにまとめる
      if (SCRIPT_SRC_RE.test(html)) {
        msg.textContent = 'tw://update.toaos.js に接続中...';
        var jsData = await fetchTwPage('tw://update.toaos.js');
        if (!jsData) {
          msg.textContent = '更新を中止しました: index.js (tw://update.toaos.js) が未登録です';
          return;
        }
        if (jsData.page.title !== title) {
          msg.textContent = '更新を中止しました: HTMLとJSの版が一致しません（HTML: ' + title + ' ／ JS: ' + jsData.page.title + '）';
          return;
        }
        html = inlineIndexJs(html, jsData.page.html);
        if (SCRIPT_SRC_RE.test(html)) {
          msg.textContent = '更新を中止しました: index.js をHTMLに組み込めませんでした';
          return;
        }
      }

      if (confirm('アップデート「' + title + '」が見つかりました。適用して再起動しますか？')) {
        parent.postMessage({ t: 'OS_SYSTEM_UPDATE', version: title, html: html }, '*');
      }
    } catch (e) {
      msg.textContent = '通信エラー: ' + e.message;
    }
  };

  // ② ローカルファイル選択時の動作
  win.querySelector('#up-file').onchange = function(e) {
    var f = e.target.files.item(0);
    if (!f) return;
    var r = new FileReader();
    r.onload = function(ev) {
      if (confirm('選択したファイルでOS本体を更新して再起動しますか？（appsフォルダは保持されます）')) {
        parent.postMessage({ t: 'OS_SYSTEM_UPDATE', version: 'LocalUpdate', html: ev.target.result }, '*');
      }
    };
    r.readAsText(f);
  };

  // ③ エクスポート（保存）ボタンの動作
  win.querySelector('#btn-export').onclick = function() {
    var htmlText = savedVfs['index.html'] || '';
    if (!htmlText) return alert('エクスポート元の index.html が見つかりません');
    var blob = new Blob([htmlText], { type: 'text/html' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'index.html';
    a.click();
  };

  // ④ ファームウェア更新（オンライン）
  win.querySelector('#btn-fw-ota').onclick = async function() {
    showFwMsg('tw://update.twfw に接続中...', true);
    try {
      var res = await fetch(API_BASE + '/api/tw/fetch?link=' + encodeURIComponent('tw://update.twfw'));
      var data = await res.json();
      if (!res.ok || !data.ok) {
        showFwMsg('現在公開中のファームウェア更新はありません (tw://update.twfw 未登録)', false);
        return;
      }
      scheduleFirmware(data.page.html);
    } catch (e) {
      showFwMsg('通信エラー: ' + e.message, false);
    }
  };

  // ④ ファームウェア更新（ローカルファイル）
  win.querySelector('#fw-file').onchange = function(e) {
    var f = e.target.files.item(0);
    if (!f) return;
    var r = new FileReader();
    r.onload = function(ev) { scheduleFirmware(ev.target.result); };
    r.readAsText(f);
  };

  // ④ 予約の取り消し / 今すぐ再起動
  win.querySelector('#btn-fw-cancel').onclick = function() {
    parent.postMessage({ t: 'FW_CANCEL' }, '*');
    showFwMsg('予約を取り消しました', true);
  };
  win.querySelector('#btn-fw-reboot').onclick = function() {
    if (confirm('再起動します。予約中のファームウェア更新があれば適用されます。よろしいですか？')) {
      parent.postMessage({ t: 'REBOOT' }, '*');
    }
  };

  // ドラッグ移動・サイズ変更（タッチ対応）
  var rz = document.createElement('div');
  rz.className = 'resizer';
  win.appendChild(rz);
  win.addEventListener('pointerdown', function() { bringToFront(win); });
  makeDraggable(win, win.querySelector('.win-header'));
  makeResizable(win, rz);
  bringToFront(win);

  // ウインドウをデスクトップに描画
  area.appendChild(win);
  queryFirmware();
}

// ==========================================
// 🖐 ウインドウ操作（マウス・タッチ・ペン共通: Pointer Events）
// ==========================================
function bringToFront(win) {
  document.querySelectorAll('.win.top').forEach(function(w) { w.classList.remove('top'); });
  win.classList.add('top');
  win.style.zIndex = ++topZ;
}

function toggleMaximize(win) {
  win.classList.toggle('maximized');
}

// ヘッダーをドラッグして移動。ダブルタップ / ダブルクリックで最大化の切り替え
function makeDraggable(win, handle) {
  var press = null, tapAt = 0, tapX = 0, tapY = 0;
  handle.style.touchAction = 'none';
  handle.addEventListener('pointerdown', function(e) {
    if (e.button > 0 || e.target.closest('button, .win-close')) return;
    e.preventDefault();
    bringToFront(win);
    // 直前の「動かさずに離した」タップとほぼ同じ場所なら、ダブルタップとみなす
    if (Date.now() - tapAt < 350 && Math.abs(e.clientX - tapX) + Math.abs(e.clientY - tapY) < 40) {
      tapAt = 0;
      toggleMaximize(win);
      return;
    }
    press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: win.offsetLeft, oy: win.offsetTop, moved: false };
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
  });
  handle.addEventListener('pointermove', function(e) {
    if (!press || e.pointerId !== press.id) return;
    var dx = e.clientX - press.sx, dy = e.clientY - press.sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) press.moved = true;
    if (!press.moved || win.classList.contains('maximized')) return;   // 最大化中は動かさない
    var area = win.parentElement;
    // ヘッダーが画面外に出て取り戻せなくならないよう、一部は必ず見える位置に留める
    win.style.left = Math.min(Math.max(press.ox + dx, 80 - win.offsetWidth), area.clientWidth - 80) + 'px';
    win.style.top = Math.min(Math.max(press.oy + dy, 0), area.clientHeight - 40) + 'px';
  });
  function end(e) {
    if (!press || e.pointerId !== press.id) return;
    // 動かさずに離した場合だけ「タップ」として記録（ドラッグ直後の操作で誤って最大化しない）
    if (e.type === 'pointerup' && !press.moved) { tapAt = Date.now(); tapX = e.clientX; tapY = e.clientY; } else { tapAt = 0; }
    press = null;
    document.body.classList.remove('dragging');
  }
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

// 右下のつまみをドラッグしてサイズ変更
function makeResizable(win, handle) {
  var rs = null;
  handle.style.touchAction = 'none';
  handle.addEventListener('pointerdown', function(e) {
    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    bringToFront(win);
    if (win.classList.contains('maximized')) return;
    rs = { id: e.pointerId, sx: e.clientX, sy: e.clientY, w: win.offsetWidth, h: win.offsetHeight };
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
  });
  handle.addEventListener('pointermove', function(e) {
    if (!rs || e.pointerId !== rs.id) return;
    var area = win.parentElement;
    win.style.width = Math.max(220, Math.min(rs.w + e.clientX - rs.sx, area.clientWidth - win.offsetLeft)) + 'px';
    win.style.height = Math.max(150, Math.min(rs.h + e.clientY - rs.sy, area.clientHeight - win.offsetTop)) + 'px';
  });
  function end(e) {
    if (rs && e.pointerId === rs.id) { rs = null; document.body.classList.remove('dragging'); }
  }
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function createHtmlWindow(title, htmlCode) {
  const area = document.querySelector('.desktop-area');
  if (!area) return alert('エラー：壁紙エリア（.desktop-area）が見つかりません');

  const win = document.createElement('div');
  win.className = 'win';

  // 表示位置とサイズ（重ねて表示するオフセット処理）
  const offset = (document.querySelectorAll('.win').length % 5) * 28;
  win.style.width = Math.min(600, area.clientWidth - 16) + 'px';
  win.style.height = Math.min(400, area.clientHeight - 16) + 'px';
  win.style.left = Math.min(120 + offset, Math.max(0, area.clientWidth - 160)) + 'px';
  win.style.top = Math.min(50 + offset, Math.max(0, area.clientHeight - 100)) + 'px';
  win.style.zIndex = ++topZ;

  // 旧OSのクールな枠線デザイン
  win.style.border = '1px solid #1e3a8a';
  win.style.boxShadow = '0 10px 25px rgba(0,0,0,0.5)';
  win.style.display = 'flex';
  win.style.flexDirection = 'column';
  win.style.borderRadius = '4px';
  win.style.overflow = 'hidden';

  win.innerHTML =
    '<div class="win-header" style="background:#0b0f19; padding:8px 12px; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; cursor:move;">' +
      '<span style="font-weight:bold; font-size:13px; color:#fff; font-family:sans-serif;">' + title + '</span>' +
      '<button onclick="this.closest(\'.win\').remove()" style="background:#ef4444; border:none; color:#fff; width:18px; height:18px; border-radius:4px; cursor:pointer; font-weight:bold; font-size:11px; display:flex; align-items:center; justify-content:center; padding:0; line-height:1;">×</button>' +
    '</div>' +
    '<div class="win-body" style="flex:1; height:calc(100% - 35px); background:#ffffff; position:relative;">' +
      '<iframe style="width:100%; height:100%; border:none; background:#ffffff;"></iframe>' +
      '<div class="resizer"></div>' +
    '</div>';

  const ifr = win.querySelector('iframe');
  if (ifr) ifr.srcdoc = htmlCode;

  // 手前に出す / ドラッグ移動 / サイズ変更 / ダブルタップで最大化（マウス・タッチ・ペン対応）
  win.addEventListener('pointerdown', function() { bringToFront(win); });
  makeDraggable(win, win.querySelector('.win-header'));
  makeResizable(win, win.querySelector('.resizer'));
  bringToFront(win);

  area.appendChild(win);
}

window.addEventListener('keydown', () => {
  if (document.getElementById('sleep-screen').classList.contains('active')) {
    wakeFromSleep();
  }
});

setInterval(() => {
  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  document.getElementById('lock-clock').textContent = timeStr;
  document.getElementById('desk-clock').textContent = timeStr;
}, 1000);

bootInit();
parent.postMessage({ t: 'OS_READY' }, '*');

// ==========================================
// 💤 1. スリープ処理（1枚目の真っ黒画面へ移動）
// ==========================================
function goSleep() {
  // 1枚目のスクショに写っているスリープ用画面（ID名: sleep-screen）を表示！
  showScreen('sleep-screen');
  console.log("スリープモードに入りました");

  // スリープ画面をクリックしたときに自動でロック画面（2枚目）に移行させる仕掛け
  const sleepDiv = document.getElementById('sleep-screen');
  if (sleepDiv) {
    sleepDiv.onclick = function() {
      backToLock();
      sleepDiv.onclick = null; // イベントをリセット
    };
  }
}

// ==========================================
// 🔒 2. ロック処理（2枚目のとあさんログイン画面へ移動）
// ==========================================
function wakeFromSleep() {
  backToLock();
}

function backToLock() {
  const user = getUser();
  if (user) {
    // 2枚目のスクショのログイン画面（ID名: login-screen）を表示！
    showScreen('login-screen');

    // ユーザー名とアバターの文字をセット
    const loginUser = document.getElementById('login-username');
    const loginAvatar = document.getElementById('login-avatar');
    if (loginUser) loginUser.textContent = user.name;
    if (loginAvatar) loginAvatar.textContent = user.name.slice(0, 1).toUpperCase();

    // パスワード入力欄に自動でカーソルを合わせる
    const passInput = document.getElementById('login-pass');
    if (passInput) {
      passInput.value = '';
      setTimeout(() => passInput.focus(), 50);
    }
  } else {
    showScreen('setup-screen');
  }
}

// ==========================================
// 🔄 3. ユーザー初期化（3枚目のアカウント作成画面へリロード）
// ==========================================
function resetSystemData() {
  if (confirm("ユーザーデータを初期化しますか？")) {
    // ローカルストレージの保存キーを完全に削除
    localStorage.removeItem('TOA_OS_USER_V1');
    localStorage.removeItem('TOA_OS_DOWNLOADS_V1');
    // 画面をリロード！データが空なので自動的に3枚目のsetup-screenが立ち上がります
    location.reload();
  }
}
