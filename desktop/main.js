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
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  });

  meetingWindow.setMenu(buildMeetingMenu(url));

  // 外部链接交给系统浏览器，会议应用内部链接留在窗口内。
  meetingWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) {
      shell.openExternal(details.url).catch(() => {});
    }
    return { action: 'deny' };
  });

  meetingWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || isQuitting) return;
    dialog.showErrorBox(
      '页面加载失败',
      `无法打开会议页面：${validatedURL}\n${errorDescription}（错误码 ${errorCode}）`
    );
  });

  meetingWindow.on('closed', () => {
    meetingWindow = null;
    if (!isQuitting) createStartupWindow();
  });

  meetingWindow.loadURL(url);
  meetingWindow.maximize();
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
