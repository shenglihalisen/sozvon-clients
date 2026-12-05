(function () {
  'use strict';

  var STORAGE_KEY = 'sozvon.meet.lastServerUrl';
  var input = document.getElementById('server-url');
  var errorEl = document.getElementById('url-error');
  var connectBtn = document.getElementById('connect');
  var clearBtn = document.getElementById('clear');

  function showError(message) {
    errorEl.textContent = message || '';
    errorEl.hidden = !message;
  }

  function readSavedUrl() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function saveUrl(url) {
    try {
      window.localStorage.setItem(STORAGE_KEY, url);
    } catch (e) {
      /* 隐私模式下存储不可用时忽略，不影响连接 */
    }
  }

  function clearUrl() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* 忽略 */
    }
  }

  function validate(raw) {
    var value = (raw || '').trim();
    if (!value) {
      return { error: '请输入服务器地址。' };
    }
    if (!/^https:\/\//i.test(value)) {
      return { error: '地址必须以 https:// 开头（摄像头和麦克风仅可在安全上下文中使用）。' };
    }
    try {
      var parsed = new URL(value);
      if (parsed.protocol !== 'https:') {
        return { error: '地址必须以 https:// 开头。' };
      }
      if (!parsed.hostname) {
        return { error: '地址中的域名无效，请检查后重试。' };
      }
      return { url: parsed.href };
    } catch (e) {
      return { error: '链接格式不正确，请检查后重试。' };
    }
  }

  var saved = readSavedUrl();
  if (saved) {
    input.value = saved;
  }

  input.addEventListener('input', function () {
    showError('');
  });

  connectBtn.addEventListener('click', function () {
    var result = validate(input.value);
    if (result.error) {
      showError(result.error);
      input.focus();
      return;
    }
    saveUrl(result.url);
    // 在同一个 WebView 内导航，而不是交给系统浏览器打开
    window.location.href = result.url;
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      connectBtn.click();
    }
  });

  clearBtn.addEventListener('click', function () {
    clearUrl();
    input.value = '';
    showError('');
    input.focus();
  });
})();
