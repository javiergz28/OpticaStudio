// Build the renderer first (npm run build). The test uses only Chromium fake devices.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'optica-reopen-'));
const onlyRestore = process.argv.includes('--restore-only');
const pacing = process.argv.includes('--measure-pacing');
app.setPath('userData', path.join(temp, 'profile'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream', pacing ? 'fps=30' : '');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));

async function waitFor(read, description, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error('Tiempo agotado: ' + description);
}

async function run() {
  assert.ok(fs.existsSync(path.join(root, 'dist/index.html')), 'Ejecutar npm run build');
  const site = express();
  site.get('/seed', (_req, res) => res.type('html').send('<title>QA</title>'));
  if (pacing) {
    const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8')
      .replace('<head>', '<head><script src="/qa-recording-pacing.js"></script>');
    site.get('/', (_req, res) => res.type('html').send(html));
    site.get('/qa-recording-pacing.js', (_req, res) => res.sendFile(path.join(__dirname, 'recording-pacing.js')));
  }
  site.use(express.static(path.join(root, 'dist')));
  const server = site.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  session.defaultSession.webRequest.onBeforeRequest({urls: ['http://*/*','https://*/*']},
    (req, cb) => cb({cancel: new URL(req.url).origin !== origin}));
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) =>
    cb(new URL(wc.getURL()).origin === origin && permission === 'media'));
  const win = new BrowserWindow({show: false, width: 1680, height: 1000,
    webPreferences: {contextIsolation: true, nodeIntegration: false, backgroundThrottling: false}});
  const evaluate = code => win.webContents.executeJavaScript(code, true);
  const helper = buildSync({ stdin: {resolveDir: root, contents: `
    import { createStarterStudioProject } from './src/engine/studioCoordinator';
    import { saveStudioProject, loadStudioProject } from './src/utils/studioStorage';
    import { loadAllMediaItems } from './src/utils/storage';
    window.seedProject = async () => {
      const project = createStarterStudioProject('720p', '9:16');
      const result = await saveStudioProject(project);
      if (!result.saved) throw Error(result.error);
      localStorage.setItem('optica_studio_engine_mode_v1', 'studio');
      localStorage.setItem('optica_studio_prefs_v1', JSON.stringify({aspectRatio: '16:9', resolutionPreset: '1080p'}));
    };
    window.readProfile = async () => (await loadStudioProject()).project.recordingProfile;
    window.readVideos = loadAllMediaItems;
  `}, bundle: true, format: 'iife', platform: 'browser', write: false}).outputFiles[0].text;
  try {
    await win.loadURL(origin + '/seed');
    await evaluate(helper);
    await evaluate('window.seedProject()');
    await win.loadURL(origin);
    await evaluate(helper);
    const selectedAspect = `document.querySelector('[aria-label="Relación de aspecto"] [aria-selected="true"]')?.textContent.trim()`;
    await waitFor(() => evaluate(`document.querySelector('[aria-label="Actualizar lista de cámaras"]')` + ' !== null'), 'inspector');
    if (!await evaluate(selectedAspect)) {
      await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Cámara física') && b.hasAttribute('aria-expanded'))?.click()`);
    }
    await waitFor(() => evaluate(selectedAspect), 'selector de aspecto');
    await waitFor(() => evaluate(`[...document.querySelectorAll('canvas')].some(c => c.width === 720 && c.height === 1280)`), 'visor 720 × 1280');
    await waitFor(() => evaluate(selectedAspect).then(value => value === '9:16'), 'el selector debe reflejar el proyecto vertical reabierto');
    const profile = await evaluate('window.readProfile()');
    assert.equal(profile.resolutionPreset, '720p');
    assert.equal(profile.aspectRatio, '9:16');
    console.log('RESTORE PASS', profile.resolutionPreset, profile.aspectRatio);
    // Check both directions through the actual aspect selector and its debounced persistence.
    for (const choice of ['1:1', '9:16']) {
      await evaluate(`[...document.querySelectorAll('[aria-label="Relación de aspecto"] button')].find(b => b.textContent.trim() === ${JSON.stringify(choice)}).click()`);
      await waitFor(() => evaluate(selectedAspect).then(value => value === choice), choice);
      await waitFor(() => evaluate('window.readProfile()').then(value => value.aspectRatio === choice), 'persistencia ' + choice);
    }
    if (onlyRestore) return;
    const record = label => `document.querySelector('button[aria-label="${label}"]')`;
    await evaluate(record('Iniciar grabación') + '.click()');
    await waitFor(() => evaluate(record('Detener grabación') + ' !== null'), 'grabación activa');
    if (pacing) await evaluate('window.startRecordingSample()');
    await delay(31000);
    if (pacing) {
      const sample = await evaluate('window.endRecordingSample()');
      console.log('TRACK SAMPLES', JSON.stringify(sample));
      for (const stage of ['entrada', 'salida']) {
        assert.ok(sample.tracks.some(track => track.stage === stage && track.frames > 0 && !track.error), stage);
      }
    }
    await evaluate(record('Detener grabación') + '.click()');
    await waitFor(() => evaluate('(async () => (window.items = await window.readVideos()).length === 1)()'), 'video guardado');
    const video = await evaluate(`(async () => {
      const item = window.items[0];
      const v = document.createElement('video');
      v.muted = true;
      v.src = item.url;
      await v.play();
      await new Promise(resolve => v.requestVideoFrameCallback(resolve));
      v.pause();
      return {width: v.videoWidth, height: v.videoHeight, seconds: item.durationSec, mime: item.mimeType, bytes: item.blob.size};
    })()`);
    assert.equal(video.width, 720);
    assert.equal(video.height, 1280);
    assert.ok(video.seconds >= 30 && video.seconds <= 40 && video.bytes > 0);
    if (process.env.OPTICA_FFPROBE) {
      const encoded = await evaluate(`(async () => {
        const reader = new FileReader();
        const result = new Promise((resolve, reject) => { reader.onload = () => resolve(reader.result.slice(reader.result.lastIndexOf(',') + 1)); reader.onerror = reject; });
        reader.readAsDataURL(window.items[0].blob);
        return result;
      })()`);
      const output = path.join(temp, 'sample');
      fs.writeFileSync(output, Buffer.from(encoded, 'base64'));
      const probe = JSON.parse(execFileSync(process.env.OPTICA_FFPROBE, ['-v','error','-count_frames','-show_entries',
        'stream=codec_type,codec_name,width,height,nb_read_frames:format=duration','-of','json',output], {encoding:'utf8'}));
      assert.ok(Number(probe.format.duration) >= 30);
      const stream = probe.streams.find(s => s.codec_type === 'video');
      assert.ok(stream && Number(stream.nb_read_frames) > 1);
      console.log('ENCODED', JSON.stringify(probe));
    }
    console.log('GALLERY PLAYBACK PASS', JSON.stringify(video));
  } finally {
    win.destroy();
    server.close();
  }
}

const watchdog = setTimeout(() => app.exit(2), 90000);
app.whenReady().then(run).then(() => { clearTimeout(watchdog); app.exit(0); },
  err => { console.error(err); clearTimeout(watchdog); app.exit(1); });
