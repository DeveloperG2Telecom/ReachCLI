/**
 * ReachCLI - Electron Main Process
 * Inicia o backend (Django) primeiro e depois carrega o frontend.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const net = require('net');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const ELECTRON_DIR = __dirname;
let splashWindow = null;
const BACKEND_PORT = 8000;
const FRONTEND_PORT = 5173;
const APP_URL = process.argv.includes('--dev')
  ? `http://localhost:${FRONTEND_PORT}`
  : `http://localhost:${BACKEND_PORT}`;

let backendProcess = null;
let frontendProcess = null;

function waitForPort(port, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tryConnect = () => {
      const socket = new net.Socket();
      socket.setTimeout(500);
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('error', () => {
        socket.destroy();
        if (Date.now() - start > timeout) {
          reject(new Error(`Porta ${port} não respondeu em ${timeout}ms`));
        } else {
          setTimeout(tryConnect, 300);
        }
      });
      socket.on('timeout', () => {
        socket.destroy();
        if (Date.now() - start > timeout) {
          reject(new Error(`Porta ${port} não respondeu em ${timeout}ms`));
        } else {
          setTimeout(tryConnect, 300);
        }
      });
      socket.connect(port, '127.0.0.1');
    };
    tryConnect();
  });
}

function findPythonCommand() {
  const isWin = process.platform === 'win32';
  if (!isWin) return 'python3';

  const fs = require('fs');
  const pythonCmdPath = path.join(PROJECT_ROOT, 'python_cmd.txt');
  if (fs.existsSync(pythonCmdPath)) {
    try {
      const content = fs.readFileSync(pythonCmdPath, 'utf8');
      const m = content.match(/PY=(.+)/);
      if (m) return m[1].trim();
    } catch (e) {}
  }

  const { execSync } = require('child_process');
  const tryCmd = (cmd) => {
    try {
      execSync(`${cmd} --version`, { stdio: 'ignore' });
      return cmd;
    } catch (e) {
      return null;
    }
  };
  return tryCmd('python') || tryCmd('py -3.12') || tryCmd('py -3.11') ||
    tryCmd('py -3.10') || tryCmd('py -3.9') || tryCmd('py -3') || tryCmd('py') || 'python';
}

function startBackend() {
  const isWin = process.platform === 'win32';
  const pythonCmd = isWin ? findPythonCommand() : 'python3';
  const args = pythonCmd.includes(' ') ? pythonCmd.split(' ') : [pythonCmd];
  args.push('manage.py', 'runserver', `0.0.0.0:${BACKEND_PORT}`);

  backendProcess = spawn(args[0], args.slice(1), {
    cwd: PROJECT_ROOT,
    stdio: 'pipe',
    shell: isWin,
  });

  backendProcess.stderr?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg && !msg.includes('GET') && !msg.includes('POST')) {
      console.log('[Backend]', msg);
    }
  });

  backendProcess.on('error', (err) => {
    console.error('[Backend] Erro:', err.message);
  });

  backendProcess.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.log('[Backend] Encerrado com código', code);
    }
  });

  return waitForPort(BACKEND_PORT);
}

function getFrontendEnv() {
  const env = { ...process.env, FORCE_COLOR: '0' };
  if (process.platform !== 'win32') return env;
  const fs = require('fs');
  const nodePaths = [
    'C:\\Program Files\\nodejs',
    'C:\\Program Files (x86)\\nodejs',
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, 'nvm', 'current') : null,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs') : null,
    process.env.USERPROFILE ? path.join(process.env.USERPROFILE, '.volta', 'bin') : null,
  ].filter(p => p && fs.existsSync(p));
  if (nodePaths.length > 0) {
    env.PATH = nodePaths.join(';') + ';' + (process.env.PATH || '');
  }
  return env;
}

function startFrontend() {
  const isWin = process.platform === 'win32';
  const frontendDir = path.join(PROJECT_ROOT, 'frontend');
  const fs = require('fs');

  let cmd;
  const env = getFrontendEnv();

  if (isWin) {
    const batPath = path.join(frontendDir, '_electron_dev_frontend.bat');
    const pathLine = env.PATH ? `set "PATH=${env.PATH.replace(/"/g, '""')}"\n` : '';
    try {
      fs.writeFileSync(batPath, `@echo off\ncd /d "%~dp0"\n${pathLine}npm run dev\n`, 'utf8');
      cmd = `"${batPath}"`;
    } catch (e) {
      cmd = `cd /d "${frontendDir}" && npm run dev`;
    }
  } else {
    cmd = `cd "${frontendDir}" && npm run dev`;
  }

  frontendProcess = spawn(cmd, {
    stdio: 'pipe',
    shell: true,
    cwd: frontendDir,
    env,
  });

  if (isWin) {
    const batPath = path.join(frontendDir, '_electron_dev_frontend.bat');
    frontendProcess.on('exit', () => { try { fs.unlinkSync(batPath); } catch (_) {} });
  }

  let frontendStderr = '';
  frontendProcess.stdout?.on('data', (data) => {
    const msg = data.toString();
    if (msg.includes('Local:') || msg.includes('ready') || msg.includes('5173')) {
      console.log('[Frontend]', msg.trim().split('\n')[0]);
    }
  });

  frontendProcess.stderr?.on('data', (data) => {
    const msg = data.toString().trim();
    frontendStderr += msg + '\n';
    if (msg && !msg.includes('GET ') && !msg.includes('POST ')) {
      console.log('[Frontend]', msg);
    }
  });

  frontendProcess.on('error', (err) => {
    console.error('[Frontend] Erro ao iniciar:', err.message);
  });

  return waitForPort(FRONTEND_PORT, 90000).catch((err) => {
    const hint = frontendStderr.includes('EADDRINUSE') || frontendStderr.includes('port')
      ? ' Porta 5173 pode estar em uso. Feche outros processos e tente novamente.'
      : ' Verifique se Node.js está instalado e se "npm run dev" funciona na pasta frontend.';
    throw new Error(err.message + hint);
  });
}

function sendSplash(step) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('splash:step', step);
  }
}

function sendSplashError(msg) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('splash:error', msg);
  }
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 420,
    frame: false,
    transparent: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(ELECTRON_DIR, 'splash-preload.cjs'),
    },
  });
  splashWindow.loadFile(path.join(ELECTRON_DIR, 'splash.html'));
  splashWindow.setMenuBarVisibility(false);
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    icon: path.join(PROJECT_ROOT, 'static', 'Logo.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  win.loadURL(APP_URL);
  win.setMenuBarVisibility(false);

  win.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    if (errorCode !== -3) {
      console.error('Falha ao carregar:', errorDescription);
    }
  });

  win.once('ready-to-show', () => {
    win.show();
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
  });

  return win;
}

function killProcess(proc) {
  if (proc && !proc.killed) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', proc.pid, '/f', '/t'], { stdio: 'ignore' });
      } else {
        proc.kill('SIGTERM');
      }
    } catch (e) {
      console.error('Erro ao encerrar processo:', e.message);
    }
  }
}

const NO_SPAWN = process.argv.includes('--no-spawn');

app.whenReady().then(async () => {
  createSplashWindow();

  try {
    if (NO_SPAWN) {
      sendSplash('backend-done');
      sendSplash('frontend-done');
      sendSplash('ready');
      await new Promise(r => setTimeout(r, 1500));
      createMainWindow();
    } else {
      sendSplash('backend');
      await startBackend();
      sendSplash('backend-done');

      if (process.argv.includes('--dev')) {
        sendSplash('frontend');
        await startFrontend();
        sendSplash('frontend-done');
      } else {
        sendSplash('frontend-done');
      }

      sendSplash('ready');
      createMainWindow();
    }
  } catch (err) {
    console.error('[Electron] Erro:', err.message);
    sendSplashError(err.message);
    setTimeout(() => app.quit(), 3000);
  }
});

app.on('window-all-closed', () => {
  if (!NO_SPAWN) {
    killProcess(backendProcess);
    killProcess(frontendProcess);
  }
  app.quit();
});

app.on('before-quit', () => {
  if (!NO_SPAWN) {
    killProcess(backendProcess);
    killProcess(frontendProcess);
  }
});
