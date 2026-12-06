'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell,
  Menu,
  dialog
} = require('electron');

const CONFIG_FILE = 'config.json';
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'fullscreen']);

// Some Windows machines (older integrated GPUs, remote sessions, a driver
// that fails to create its shader cache) end up with a window that is
// painted black: the page loaded, the compositor did not.  A marker file
// records a start that came up blank, and the next start disables hardware
// acceleration.  Removing the file, or a start that paints, clears it.
const GPU_MARKER = 'gpu-disabled';

function gpuMarkerPath() {
  return path.join(app.getPath('userData'), GPU_MARKER);
}

function hardwareAccelerationDisabledByUser() {
  try {
    return fs.existsSync(gpuMarkerPath());
  } catch {
    return false;
  }
}

if (hardwareAccelerationDisabledByUser()) {
  app.disableHardwareAcceleration();
}

// Chromium resolves names over DNS-over-HTTPS by default, using Google's
// resolver, and it also runs its own asynchronous resolver.  On a network
// where that endpoint is unreachable the lookup can fail with
// NAME_NOT_RESOLVED while the system resolver answers fine.  Keep
// resolution on the system resolver, which the rest of the machine uses.
app.commandLine.appendSwitch('disable-features', 'DnsOverHttps');

let startupWindow = null;
let meetingWindow = null;
let isQuitting = false;

function configPath() {
  return path.join(app.getPath('userData'), CONFIG_FILE);
}

function readConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return { lastUrl: typeof parsed.lastUrl === 'string' ? parsed.lastUrl : '' };
  } catch {
    return { lastUrl: '' };
  }
}

function writeConfig(config) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ lastUrl: typeof config.lastUrl === 'string' ? config.lastUrl : '' }, null, 2),
    'utf8'
  );
}

function normalizeHttpsUrl(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  // WebRTC/getUserMedia 要求安全上下文，因此强制 https:// 前缀。
  if (!value.toLowerCase().startsWith('https://')) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

function setupPermissions() {
  const ses = session.defaultSession;

  // 摄像头/麦克风 (media)、屏幕共享 (display-capture)、全屏均由壳自动放行。
  ses.setPermissionRequestHandler((_webContents, permission, callback, _details) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  // 某些 Chromium API 会先走权限检查再发请求，两个_handler_都需要覆盖。
  ses.setPermissionCheckHandler((_webContents, permission, _origin, _details) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });
}

function createStartupWindow() {
  if (startupWindow && !startupWindow.isDestroyed()) {
    startupWindow.show();
    startupWindow.focus();
    return;
  }

  startupWindow = new BrowserWindow({
    width: 760,
    height: 560,
    minWidth: 640,
    minHeight: 500,
    resizable: false,
    maximizable: false,
    title: 'Sozvon Meet',
    backgroundColor: '#0b1020',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  startupWindow.setMenu(null);
  startupWindow.loadFile(path.join(__dirname, 'index.html'));
  startupWindow.on('closed', () => {
    startupWindow = null;
  });
}

function buildMeetingMenu(url) {
  return Menu.buildFromTemplate([
    {
      label: '会议',
      submenu: [
        {
          label: '返回启动页',
          click: () => {
            if (meetingWindow && !meetingWindow.isDestroyed()) meetingWindow.close();
          }
        },
        { type: 'separator' },
        {
          label: '在浏览器打开',
          click: () => {
            shell.openExternal(url).catch(() => {});
          }
        },
        {
          label: '重新加载',
          accelerator: 'Ctrl+R',
          click: () => {
            if (meetingWindow && !meetingWindow.isDestroyed()) meetingWindow.reload();
          }
        },
        {
          label: '切换全屏',
          accelerator: 'F11',
          click: () => {
            if (meetingWindow && !meetingWindow.isDestroyed()) {
              meetingWindow.setFullScreen(!meetingWindow.isFullScreen());
            }
          }
        },
        { type: 'separator' },
        {
          // A manual switch for the black-window case: the next start uses
          // the other rendering path.  Kept in the menu so it can be tried
          // without waiting for the automatic check to notice.
          label: '下次启动使用兼容模式（软件渲染）',
          type: 'checkbox',
          checked: hardwareAccelerationDisabledByUser(),
          click: (item) => {
            try {
              if (item.checked) {
                fs.writeFileSync(gpuMarkerPath(), 'blank', 'utf8');
              } else {
                fs.unlinkSync(gpuMarkerPath());
              }
            } catch { /* the profile may be read-only */ }
          }
        },
        { type: 'separator' },
        { label: '退出', accelerator: 'Ctrl+Q', click: () => app.quit() }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 Sozvon Meet',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: '关于 Sozvon Meet',
              message: 'Sozvon Meet',
              detail: `桌面客户端 v${app.getVersion()}\n会议界面由 WorkBuddy 服务器提供。`
            });
          }
        }
      ]
    }
  ]);
}

function createMeetingWindow(url) {
  if (meetingWindow && !meetingWindow.isDestroyed()) {
    meetingWindow.loadURL(url);
    meetingWindow.focus();
    return;
  }

  meetingWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 800,
    title: 'Sozvon Meet',
    backgroundColor: '#0b1020',
    autoHideMenuBar: true,
    // The window is shown only once the page has painted (see ready-to-show
    // below).  Showing it earlier leaves a black rectangle on screen while
    // the renderer is still starting up, which is what a slow machine or a
    // cold start shows for the first seconds.
    show: false,
    // No preload here: this window carries a remote page, and the bridge it
    // would expose (openExternal, connect) is a privilege that page has no
    // business holding.  Only the local start page needs it.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });

  meetingWindow.setMenu(buildMeetingMenu(url));

  // Show when there is something to show, with a fallback so a page that
  // never signals ready-to-show cannot leave an invisible window.
  let shown = false;
  const showWindow = () => {
    if (shown || !meetingWindow || meetingWindow.isDestroyed()) return;
    shown = true;
    meetingWindow.show();
    meetingWindow.focus();
  };
  meetingWindow.once('ready-to-show', showWindow);
  setTimeout(showWindow, 4000);

  // After the page has had time to paint, ask the renderer whether it has
  // anything on screen.  A blank body here is the black-window symptom;
  // record it so the next start comes up in software rendering, and tell
  // the user rather than leaving them staring at nothing.
  meetingWindow.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      if (!meetingWindow || meetingWindow.isDestroyed() || isQuitting) return;
      try {
        const painted = await meetingWindow.webContents.executeJavaScript(
          'document.body ? document.body.innerText.trim().length > 0 : false'
        );
        if (painted) {
          try { fs.unlinkSync(gpuMarkerPath()); } catch { /* nothing to clear */ }
          return;
        }
        try { fs.writeFileSync(gpuMarkerPath(), 'blank', 'utf8'); } catch { /* read-only profile */ }
        dialog.showMessageBox(meetingWindow, {
          type: 'warning',
          title: '画面显示异常',
          message: '页面已加载，但窗口是空白的。',
          detail: '这通常是显卡渲染问题。下次启动会自动改用兼容模式。',
          buttons: ['重新加载', '知道了'],
          defaultId: 0,
          cancelId: 1
        }).then(({ response }) => {
          if (response === 0 && meetingWindow && !meetingWindow.isDestroyed()) {
            meetingWindow.reload();
          }
        });
      } catch { /* the renderer went away; render-process-gone handles it */ }
    }, 6000);
  });

  // 外部链接交给系统浏览器，会议应用内部链接留在窗口内。
  meetingWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) {
      shell.openExternal(details.url).catch(() => {});
    }
    return { action: 'deny' };
  });

  meetingWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || isQuitting) return;
    showWindow();
    dialog.showErrorBox(
      '页面加载失败',
      `无法打开会议页面：${validatedURL}\n${errorDescription}（错误码 ${errorCode}）`
    );
  });

  // A renderer that dies leaves a black window with no explanation; say so
  // and offer to reload rather than sitting there.
  meetingWindow.webContents.on('render-process-gone', (event, details) => {
    if (isQuitting) return;
    const choice = dialog.showMessageBoxSync(meetingWindow, {
      type: 'error',
      title: '页面无响应',
      message: '会议页面已停止运行。',
      detail: `原因：${details.reason || 'unknown'}`,
      buttons: ['重新加载', '关闭'],
      defaultId: 0,
      cancelId: 1
    });
    if (choice === 0) {
      meetingWindow.reload();
    } else {
      meetingWindow.close();
    }
  });

  meetingWindow.on('closed', () => {
    meetingWindow = null;
    if (!isQuitting) createStartupWindow();
  });

  meetingWindow.loadURL(url);
}

function registerIpcHandlers() {
  ipcMain.handle('app:getLastUrl', () => readConfig().lastUrl);

  ipcMain.handle('app:saveUrl', (_event, input) => {
    const url = normalizeHttpsUrl(input);
    if (!url) throw new Error('服务器地址必须以 https:// 开头');
    writeConfig({ lastUrl: url });
    return url;
  });

  ipcMain.handle('app:clearUrl', () => {
    writeConfig({ lastUrl: '' });
    return '';
  });

  ipcMain.handle('app:connect', (_event, input) => {
    const url = normalizeHttpsUrl(input);
    if (!url) throw new Error('服务器地址必须以 https:// 开头');
    writeConfig({ lastUrl: url });
    createMeetingWindow(url);
    if (startupWindow && !startupWindow.isDestroyed()) startupWindow.hide();
    return url;
  });

  ipcMain.handle('app:openExternal', async (_event, input) => {
    const url = normalizeHttpsUrl(input);
    if (!url) throw new Error('服务器地址必须以 https:// 开头');
    await shell.openExternal(url);
    return true;
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.whenReady().then(() => {
  setupPermissions();
  registerIpcHandlers();
  Menu.setApplicationMenu(null);
  createStartupWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createStartupWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
