// Run after build-frontend: node tests/tv-ui.cjs build/piccap-frontend [1920] [ru-RU]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(process.argv[2] || 'build/piccap-frontend');
const width = Number(process.argv[3] || 1920);
const locale = process.argv[4] || 'ru-RU';

function installMock() {
  const config = {
    address: '192.168.10.17', port: 19400, priority: 157, fps: 25, width: 256, height: 144,
    backend: 'auto', uibackend: 'auto', 'unix-socket': false, novideo: false, nogui: false,
    autostart: true, vsync: true, nv12: false, nohdr: false, nopowerstate: false,
    quirks: 0x800 | 0x100 | 0x04 | 0x08 | 0x01,
  };
  let running = true;
  window.calls = [];
  window.PalmSystem = { platformBack() {} };
  window.webOS = {
    deviceInfo(callback) { callback({ modelName: 'OLED55C1', sdkVersion: '6.5.0' }); },
    platform: { tv: true },
    platformBack() {},
    service: {
      request(uri, { method, parameters, onSuccess }) {
        window.calls.push({ uri, method, parameters: JSON.parse(JSON.stringify(parameters || {})) });
        const reply = { returnValue: true };
        if (method === 'start') running = true;
        if (method === 'stop') running = false;
        if (method === 'setSettings') Object.assign(config, parameters);
        if (method === 'getSettings') Object.assign(reply, config);
        if (method === 'status') Object.assign(reply, {
          version: '0.5.4', elevated: true, isRunning: running, connected: running,
          uiRunning: running, videoRunning: running, videoBackend: 'libvtcapture',
          uiBackend: 'libgm', framerate: running ? 24.97 : 0,
        });
        if (method === 'exec') Object.assign(reply, { stdoutString: 'Log line', stderrString: '' });
        setTimeout(() => onSuccess?.(reply), 10);
        return { cancel() {} };
      },
    },
  };
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width, height: Math.round(width * 9 / 16) }, locale });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.host !== 'tv.test') return route.fulfill({ json: [] });
    if (/\/webOSTV(-dev)?\.js$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'application/javascript', body: '' });
    }
    return route.fulfill({ path: path.join(root, url.pathname) });
  });
  await page.addInitScript(installMock);
  await page.goto('http://tv.test/index.html');
  const el = id => page.locator('#' + id);
  const click = id => el(id).click();
  const choose = (id, value) => el(id).selectOption(value, { force: true });
  const visible = id => el(id).waitFor({ state: 'visible' });
  const called = name => page.waitForFunction(m => calls.some(c => c.method === m), name);
  const fit = () => page.evaluate(() => {
    const doc = document.documentElement;
    if (doc.scrollWidth > innerWidth + 1 || doc.scrollHeight > innerHeight + 1) {
      throw new Error('Document extends beyond the TV viewport');
    }
  });

  await page.waitForFunction(() => document.getElementById('txtInputSettingsPriority')?.value === '157');
  assert.equal(await el('language').inputValue(), locale.startsWith('ru') ? 'ru' : 'en');
  await fit();
  const key = name => page.keyboard.press(name);
  const focused = () => page.evaluate(() => document.activeElement.id);
  const back = () => page.evaluate(() => document.dispatchEvent(
    new KeyboardEvent('keydown', { keyCode: 461, bubbles: true, cancelable: true }),
  ));
  assert.equal(await focused(), 'btnServiceStop');
  await key('Enter');
  await called('stop');
  await visible('btnServiceStart');
  assert.equal(await focused(), 'btnServiceStart');
  await key('Enter');
  await called('start');
  await visible('btnServiceStop');
  console.log('PASS status, stop, start');

  await click('btnSettingsReboot');
  await visible('overlay');
  await page.keyboard.press('Escape');
  await el('overlay').waitFor({ state: 'hidden' });
  console.log('PASS cancellation of reboot');

  await page.keyboard.press('ArrowRight');
  await visible('btnSettingsAdvanced');
  await fit();
  assert.equal(await el('selectSettingsResolution').inputValue(), '256x144');
  assert.equal(await el('selectVtCapturePoint').inputValue(), '8');
  assert.equal(await el('txtInputSettingsAddress').inputValue(), '192.168.10.17');
  assert.equal(await focused(), 'checkSettingsLocalSocket');
  await key('ArrowDown');
  assert.equal(await focused(), 'txtInputSettingsAddress');
  await key('Enter');
  assert.equal(await el('txtInputSettingsAddress').evaluate(input => input.readOnly), false);
  await back();
  assert.equal(await el('txtInputSettingsAddress').evaluate(input => input.readOnly), true);
  await key('ArrowUp');
  await key('ArrowUp');
  await key('ArrowUp');
  assert.equal(await focused(), 'btnSettingsAdvanced');
  await key('Enter');
  assert.equal(await focused(), 'selectVtCapturePoint');
  await key('Enter');
  await visible('overlay');
  await key('ArrowDown');
  await back();
  assert.equal(await el('selectVtCapturePoint').inputValue(), '8');
  await back();
  await visible('settingItemsNormal');
  await key('Enter');
  await visible('settingsocket');
  await key('Enter');
  await visible('settingaddressport');
  console.log('PASS remote text editing, picker cancellation, Back and switches');
  await choose('selectSettingsResolution', 'manual');
  await el('txtInputSettingsWidth').fill('240');
  await el('txtInputSettingsHeight').fill('136');
  await choose('selectSettingsVideoBackend', 'libvtcapture');
  await el('checkSettingsLocalSocket').locator('..').click();
  await choose('selectSettingsSocket', 'manual');
  await el('txtInputSettingsSocketPath').fill('/tmp/test-domain');
  await click('btnSettingsAdvanced');
  await visible('vtCaptureSettings');
  assert.equal(await el('dileCaptureSettings').isVisible(), false);
  await key('Enter');
  await visible('overlay');
  for (let i = 0; i < 3; i += 1) await key('ArrowDown');
  await key('Enter');
  assert.equal(await el('selectVtCapturePoint').inputValue(), '64');
  await fit();
  await click('btnSettingsSave');
  await called('setSettings');
  const calls = await page.evaluate(() => window.calls);
  const saves = calls.filter(c => c.method === 'setSettings');
  assert.equal(saves.length, 1);
  assert.equal(saves[0].uri, 'luna://org.webosbrew.piccap.service');
  const expected = {
    width: 240, height: 136, 'unix-socket': true, address: '/tmp/test-domain', priority: 157,
    fps: 25, backend: 'libvtcapture', vsync: true, autostart: true, quirks: 0x800 | 0x100 | 0x04 | 0x40 | 0x01,
  };
  for (const [k, v] of Object.entries(expected)) assert.equal(saves[0].parameters[k], v, k);
  assert.deepEqual(calls.filter(c => ['start', 'stop', 'exec', 'reboot'].includes(c.method)).map(c => c.method), ['stop', 'start']);
  console.log('PASS remote navigation, socket, resolution, histogram and quirk preservation');

  await page.waitForFunction(() => document.getElementById('txtInfoSize').textContent === '240 × 136');
  await click('btnSettingsReset');
  await visible('overlay');
  await key('Enter');
  assert.equal(await page.evaluate(() => calls.filter(c => c.method === 'setSettings').length), 1);
  await click('btnNavLogs');
  await visible('textareaConsoleLog');
  await click('btnLogSwitchHyperion');
  await click('btnLogReload');
  await page.waitForFunction(() => document.getElementById('textareaHyperionLog').value.includes('Log line'));
  await visible('textareaHyperionLog');
  console.log('PASS service logs');
  await fit();
  await click('btnNavAbout');
  await fit();
  const altLanguage = locale.startsWith('ru') ? 'en' : 'ru';
  await choose('theme', 'black');
  await choose('language', altLanguage);
  assert.equal(await page.evaluate(() => localStorage.getItem('lightMode')), 'black');
  await page.reload();
  assert.equal(await el('theme').inputValue(), 'black');
  assert.equal(await el('language').inputValue(), altLanguage);
  assert.equal((await el('btnNavSettings').textContent()).trim(), altLanguage === 'ru' ? 'Настройки' : 'Settings');
  console.log('PASS black theme and language persistence');
  await click('btnNavService');
  await visible('btnServiceStop');
  await click('btnNavSettings');
  await visible('btnSettingsAdvanced');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('PASS tab clicks, layout, runtime checks', width, locale);
}

(async () => {
  assert(fs.existsSync(path.join(root, 'index.html')), 'Pass a built frontend directory');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: ['--disable-gpu'],
  });
  try { await run(browser); } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
