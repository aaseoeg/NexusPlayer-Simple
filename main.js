// =============================================================================
// Nexus Player - Main Process (main.js)
// =============================================================================

// --- 1. استيراد المكتبات الأساسية ---
const { app, BrowserWindow, ipcMain, dialog, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const url = require('node:url');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

// --- 2. الإعدادات والمسارات العامة ---
ffmpeg.setFfmpegPath(ffmpegPath);
const userDataPath = app.getPath('userData');
const thumbnailsDir = path.join(userDataPath, 'thumbnails');
if (!fs.existsSync(thumbnailsDir)) {
  fs.mkdirSync(thumbnailsDir, { recursive: true });
}
const libraryFilePath = path.join(userDataPath, 'library.json');
const settingsFilePath = path.join(userDataPath, 'settings.json');
let win;

// --- 3. دالة إنشاء النافذة الرئيسية ---
function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: false,
      nodeIntegration: true,
    },
  });
  win.loadFile('index.html');
  win.webContents.openDevTools();
}

// --- 4. أحداث دورة حياة التطبيق ---
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

// =============================================================================
// 5. IPC Handlers (نقاط التواصل بين الخلفية والواجهة)
// =============================================================================

// --- المكتبة ---
ipcMain.handle('load-library', () => { try { if (fs.existsSync(libraryFilePath)) return JSON.parse(fs.readFileSync(libraryFilePath, 'utf-8')); } catch (e) {} return []; });
ipcMain.handle('save-library', (event, library) => fs.writeFileSync(libraryFilePath, JSON.stringify(library, null, 2)));
ipcMain.handle('dialog:openFile', async () => (await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Media', extensions: ['mkv', 'mp4', 'avi', 'mov', 'webm'] }] })).filePaths[0] || null);
ipcMain.handle('generate-thumbnail', (event, filePath) => {
  return new Promise((resolve, reject) => {
    const filename = `${path.basename(filePath)}.png`;
    const outputPath = path.join(thumbnailsDir, filename);
    if (fs.existsSync(outputPath)) return resolve(outputPath);
    ffmpeg(filePath).on('end', () => resolve(outputPath)).on('error', (err) => reject(err)).screenshots({ timestamps: ['5%'], filename, folder: thumbnailsDir, size: '320x?' });
  });
});

// --- الإعدادات ---
ipcMain.handle('load-settings', () => { try { if (fs.existsSync(settingsFilePath)) return JSON.parse(fs.readFileSync(settingsFilePath, 'utf-8')); } catch (e) {} return { libraryFolders: [], m3uUrl: '', lang: 'ar', theme: 'dark-theme' }; });
ipcMain.handle('save-settings', (event, settings) => fs.writeFileSync(settingsFilePath, JSON.stringify(settings, null, 2)));
ipcMain.handle('select-folder', async () => (await dialog.showOpenDialog({ properties: ['openDirectory'] })).filePaths[0] || null);
ipcMain.handle('scan-folders', (event, folders) => { const files = []; const exts = ['.mp4', '.mkv', '.avi', '.mov', '.webm']; folders.forEach(folder => { try { fs.readdirSync(folder).forEach(file => { if (exts.includes(path.extname(file).toLowerCase())) files.push(path.join(folder, file)); }); } catch(e) {} }); return files; });

// --- البث المباشر ---
ipcMain.handle('parse-m3u-url', async (event, m3uUrl) => {
  try {
    const response = await net.fetch(m3uUrl);
    if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);
    const m3uText = await response.text();
    const channels = [];
    m3uText.split('\n').forEach((line, index, lines) => {
      if (line.startsWith('#EXTINF:')) {
        const info = line;
        const streamUrl = lines[index + 1]?.trim();
        if (streamUrl && (streamUrl.startsWith('http') || streamUrl.startsWith('rtmp'))) {
          channels.push({
            name: info.split(',').pop().trim() || 'Unknown',
            logo: info.match(/tvg-logo="([^"]*)"/)?.[1] || null,
            group: info.match(/group-title="([^"]*)"/)?.[1] || 'General',
            url: streamUrl
          });
        }
      }
    });
    return channels;
  } catch (error) {
    console.error(`M3U Parse Error: ${error.message}`);
    return null;
  }
});