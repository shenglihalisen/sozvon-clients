'use strict';

const urlInput = document.getElementById('server-url');
const errorEl = document.getElementById('url-error');
const statusEl = document.getElementById('status');
const connectBtn = document.getElementById('connect-btn');
const clearBtn = document.getElementById('clear-btn');
const browserBtn = document.getElementById('browser-btn');

function setError(message) {
  errorEl.textContent = message || '';
  urlInput.classList.toggle('invalid', Boolean(message));
}

function setStatus(message, isError = false) {
  statusEl.textContent = message || '';
  statusEl.classList.toggle('error-text', Boolean(isError));
}

function validateUrl(value) {
  const raw = (value || '').trim();
  if (!raw) return { ok: false, message: '请输入会议服务器地址。' };
  if (!raw.toLowerCase().startsWith('https://')) {
    return { ok: false, message: '地址必须以 https:// 开头，摄像头和麦克风需要安全连接。' };
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || !parsed.hostname) throw new Error('invalid');
    return { ok: true, url: parsed.href };
  } catch {
    return { ok: false, message: '地址格式不正确，请检查后重试。' };
  }
}

async function init() {
  if (!window.sozvon) {
    setError('请在 Sozvon Meet 桌面客户端中运行此页面。');
    connectBtn.disabled = true;
    return;
  }

  try {
    const lastUrl = await window.sozvon.getLastUrl();
    if (lastUrl) {
      urlInput.value = lastUrl;
      setStatus('已自动填入上次使用的地址。');
    }
  } catch {
    setStatus('读取本地配置失败，仍可手动输入地址。', true);
  }
}

connectBtn.addEventListener('click', async () => {
  const result = validateUrl(urlInput.value);
  if (!result.ok) {
    setError(result.message);
    return;
  }

  setError('');
  setStatus('正在连接会议…');
  connectBtn.disabled = true;

  try {
    await window.sozvon.connect(result.url);
    setStatus('会议窗口已打开。若窗口是空白的，请用菜单「会议 → 下次启动使用兼容模式」后重启。');
  } catch (error) {
    setError(error && error.message ? error.message : '连接失败，请重试。');
    setStatus('');
  } finally {
    connectBtn.disabled = false;
  }
});

urlInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    connectBtn.click();
  }
});

urlInput.addEventListener('input', () => setError(''));

clearBtn.addEventListener('click', async () => {
  urlInput.value = '';
  setError('');
  try {
    await window.sozvon.clearUrl();
    setStatus('已清除保存的地址。');
  } catch {
    setStatus('清除地址失败。', true);
  }
  urlInput.focus();
});

browserBtn.addEventListener('click', async () => {
  const result = validateUrl(urlInput.value);
  if (!result.ok) {
    setError(result.message);
    return;
  }

  setError('');
  try {
    await window.sozvon.openExternal(result.url);
    setStatus('已在系统浏览器中打开。');
  } catch (error) {
    setError(error && error.message ? error.message : '无法打开浏览器。');
  }
});

init();
