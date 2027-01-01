require('core-js/stable');

const captureQuirkCheckboxes = {
  QUIRK_DILE_VT_CREATE_EX: 0x1,
  QUIRK_DILE_VT_NO_FREEZE_CAPTURE: 0x2,
  QUIRK_VTCAPTURE_FORCE_CAPTURE: 0x100,
};

// libvtcapture applies these overrides in order, with the last one taking priority.
const vtCapturePoints = [0x4, 0x8, 0x10, 0x20, 0x40];
const sharedCapturePoint = vtCapturePoints[0];
const vtCapturePointMask = vtCapturePoints.reduce((mask, flag) => mask | flag, 0);
let captureQuirks = 0;

function updateCaptureSettingsVisibility() {
  const { value: backend } = document.getElementById('selectSettingsVideoBackend');
  const automatic = backend === 'auto';
  document.getElementById('vtCaptureSettings').hidden = !(automatic || backend === 'libvtcapture');
  document.getElementById('dileCaptureSettings').hidden = !(automatic || backend === 'libdile_vt');
  document.getElementById('sharedCapturePointNote').hidden = !automatic;
}

function updateCapturePointControls() {
  const activePoint = vtCapturePoints.reduce(
    (point, flag) => ((captureQuirks & flag) !== 0 ? flag : point), 0,
  );
  document.getElementById('selectVtCapturePoint').value = String(activePoint);
  document.getElementById('checkDileAlternativeCapturePoint').checked = (
    (captureQuirks & sharedCapturePoint) !== 0
  );
}

function bindCaptureSettings() {
  document.getElementById('selectSettingsVideoBackend').addEventListener('change', updateCaptureSettingsVisibility);
  document.getElementById('selectVtCapturePoint').addEventListener('change', ({ target }) => {
    const point = Number(target.value);
    // Keep the libdile_vt fallback when a higher-priority vtCapture point is selected.
    const clearMask = point > sharedCapturePoint
      ? vtCapturePointMask & ~sharedCapturePoint : vtCapturePointMask;
    captureQuirks = (captureQuirks & ~clearMask) | point;
    updateCapturePointControls();
  });
  document.getElementById('checkDileAlternativeCapturePoint').addEventListener('change', ({ target }) => {
    captureQuirks = (captureQuirks & ~sharedCapturePoint) | (target.checked ? sharedCapturePoint : 0);
    updateCapturePointControls();
  });
  updateCaptureSettingsVisibility();
}

const service = 'luna://org.webosbrew.piccap.service';
const hb = 'luna://org.webosbrew.hbchannel.service';
const { piccap } = window;
const { t, notice, confirmAction } = piccap;
const byId = (id) => document.getElementById(id);
const input = (name) => byId(`txtInputSettings${name}`);
const checkbox = (name) => byId(`checkSettings${name}`);
const select = (name) => byId(`selectSettings${name}`);
const hyperhdr = '/tmp/hyperhdr-domain';
let elevated = false;
let elevating = false;
let loaded = false;
let syncing = false;
let polling = false;
let nextPoll = false;
let refreshPending = false;
let statusFailures = 0;
let commanding = false;

function logIt(message) {
  const box = byId('textareaConsoleLog');
  const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
  box.value = `${box.value}${message}\n`.slice(-64000);
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function request(uri, method, parameters, done) {
  let finished = false;
  let bridge;
  let timer;
  function finish(response) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const ok = response && response.returnValue === true;
    if (!ok) logIt(`${method} failed: ${JSON.stringify(response)}`);
    else if (method !== 'status') logIt(`${method} OK`);
    done(ok ? response : null);
  }
  timer = setTimeout(() => {
    finish({ errorText: 'Timeout' });
    if (bridge && bridge.cancel) bridge.cancel();
  }, 12000);
  try {
    bridge = window.webOS.service.request(uri, {
      method, parameters, onSuccess: finish, onFailure: finish,
    });
  } catch (error) {
    if (finished) throw error;
    finish({ errorText: error.message });
  }
}

function updateFields() {
  const local = checkbox('LocalSocket').checked;
  byId('settingsocket').hidden = !local;
  byId('settingaddressport').hidden = local;
  byId('manualsocket').hidden = select('Socket').value !== 'manual';
  byId('manualres').hidden = select('Resolution').value !== 'manual';
}

function populate(result) {
  select('VideoBackend').value = result.novideo ? 'disabled' : result.backend || 'auto';
  select('GraphicalBackend').value = result.nogui ? 'disabled' : result.uibackend || 'auto';
  const local = result['unix-socket'];
  checkbox('LocalSocket').checked = local;
  select('Socket').value = !local || result.address === hyperhdr ? 'hyperhdr' : 'manual';
  input('SocketPath').value = local ? result.address : '';
  input('Address').value = local ? '127.0.0.1' : result.address || '127.0.0.1';
  input('Port').value = result.port;
  input('Priority').value = result.priority;
  input('FPS').value = result.fps;
  const resolution = select('Resolution');
  resolution.value = `${result.width}x${result.height}`;
  if (!resolution.value) resolution.value = 'manual';
  input('Width').value = result.width;
  input('Height').value = result.height;
  updateFields();

  captureQuirks = result.quirks || 0;
  Object.entries(captureQuirkCheckboxes).forEach(([quirk, flag]) => {
    checkbox(quirk).checked = (captureQuirks & flag) !== 0;
  });
  updateCapturePointControls();
  updateCaptureSettingsVisibility();
  checkbox('VSync').checked = result.vsync;
  checkbox('Autostart').checked = result.autostart;
  checkbox('NoHDR').checked = result.nohdr;
  checkbox('NoPowerstate').checked = result.nopowerstate;
  checkbox('NV12').checked = result.nv12;
  piccap.showSettings(result);
}

function lockSettings(busy) {
  syncing = busy;
  Array.from(byId('settings').querySelectorAll('input, select, #btnSettingsSave, #btnSettingsReset'))
    .forEach((node) => { node.disabled = !loaded || syncing || !elevated; });
}

function getSettings(refresh = false) {
  if (syncing || !elevated) return;
  lockSettings(true);
  request(service, 'getSettings', {}, (result) => {
    if (result) {
      populate(result);
      loaded = true;
      if (refresh) notice(t('Settings refreshed', 'Настройки обновлены'));
    } else notice(t('Could not load settings', 'Не удалось загрузить настройки'), true);
    lockSettings(false);
  });
}

function restart() {
  request(hb, 'exec', { command: 'kill -9 $(pidof hyperion-webos)' }, (result) => {
    if (!result) notice(t('Restart failed', 'Не удалось перезапустить службу'), true);
    else notice(t('Restarting service…', 'Перезапускаем службу…'));
  });
}

function elevate() {
  elevating = true;
  notice(t('Requesting root access…', 'Запрашиваем root-доступ…'));
  const script = '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service';
  const command = `${script} org.webosbrew.piccap; ${script} org.webosbrew.piccap.service`;
  request(hb, 'exec', { command }, (result) => {
    if (result) restart();
    else notice(t('Check Homebrew Channel', 'Проверьте Homebrew Channel'), true);
  });
}

// Allow slow TVs to finish a request. Manual refresh and command callbacks
// queue one follow-up poll instead of invalidating a response in flight.
function getStatus(refresh = false) {
  refreshPending = refreshPending || refresh;
  if (polling) {
    nextPoll = true;
    return;
  }
  polling = true;
  const reload = refreshPending;
  refreshPending = false;
  request(service, 'status', {}, (result) => {
    polling = false;
    elevated = Boolean(result && result.elevated);
    piccap.showStatus(elevated ? result : null);
    if (!elevated) {
      lockSettings(syncing);
      statusFailures += 1;
      // Preserve first-run setup on TVs where the service cannot reply until elevated.
      if (!elevating && (result || (!loaded && statusFailures === 2))) elevate();
    } else {
      statusFailures = 0;
      elevating = false;
      if (!loaded || reload) getSettings(reload);
      else if (!syncing) lockSettings(false);
    }
    if (nextPoll) {
      nextPoll = false;
      getStatus();
    }
  });
}

function sendCommand(method) {
  if (commanding) return;
  commanding = true;
  request(service, method, {}, (result) => {
    commanding = false;
    if (!result) notice(t('Capture command failed', 'Ошибка управления захватом'), true);
    getStatus();
  });
}

function saveSettings(config) {
  if (!elevated || syncing || !loaded) return;
  const selection = document.activeElement;
  lockSettings(true);
  notice(t('Saving…', 'Сохранение…'));
  request(service, 'setSettings', config, (result) => {
    lockSettings(false);
    if (document.activeElement === document.body && selection.offsetHeight) selection.focus();
    if (!result) {
      notice(t('Could not save settings', 'Не удалось сохранить настройки'), true);
      return;
    }
    populate(config);
    notice(t('Settings saved', 'Настройки сохранены'));
    getStatus();
  });
}

function reset() {
  saveSettings({
    backend: 'auto', uibackend: 'auto', novideo: false, nogui: false,
    'unix-socket': false, address: '127.0.0.1', port: 19400, priority: 150,
    fps: 0, width: 320, height: 180, quirks: 0, vsync: true,
    autostart: false, nv12: false, nohdr: false, nopowerstate: false,
  });
}

function save() {
  const local = checkbox('LocalSocket').checked;
  const resolution = select('Resolution').value;
  const manual = resolution === 'manual';
  const fields = ['Priority', 'FPS'];
  if (!local) fields.push('Port');
  if (manual) fields.push('Width', 'Height');
  const invalid = fields.find((field) => {
    const value = input(field).value.trim();
    return !/^\d+$/.test(value) || Number(value) < (field === 'FPS' ? 0 : 1)
      || Number(value) > (field === 'Port' ? 65535 : 2147483647);
  });
  if (invalid) {
    piccap.reveal(input(invalid));
    notice(t('Check the numeric value', 'Проверьте числовое значение'), true);
    return;
  }
  let address = input('Address').value.trim();
  if (local) address = select('Socket').value === 'hyperhdr' ? hyperhdr : input('SocketPath').value.trim();
  if (local && (!address.startsWith('/') || new Blob([address]).size > 107)) {
    piccap.reveal(input('SocketPath'));
    notice(t('Use an absolute path up to 107 bytes', 'Укажите полный путь до 107 байт'), true);
    return;
  }
  if (!local && (address.split('.').length !== 4
    || address.split('.').some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || +part > 255))) {
    piccap.reveal(input('Address'));
    notice(t('Enter a valid IPv4 address', 'Укажите корректный IPv4-адрес'), true);
    return;
  }
  const quirks = Object.entries(captureQuirkCheckboxes).reduce(
    (mask, [quirk, flag]) => (mask & ~flag) | (checkbox(quirk).checked ? flag : 0),
    captureQuirks,
  );
  const [width, height] = manual
    ? [input('Width').value, input('Height').value] : resolution.split('x');
  const video = select('VideoBackend').value;
  const ui = select('GraphicalBackend').value;
  saveSettings({
    backend: video === 'disabled' ? 'auto' : video,
    uibackend: ui === 'disabled' ? 'auto' : ui,
    novideo: video === 'disabled',
    nogui: ui === 'disabled',
    'unix-socket': local,
    address,
    port: Number(input('Port').value) || 19400,
    priority: Number(input('Priority').value),
    fps: Number(input('FPS').value),
    width: Number(width),
    height: Number(height),
    quirks,
    vsync: checkbox('VSync').checked,
    autostart: checkbox('Autostart').checked,
    nohdr: checkbox('NoHDR').checked,
    nopowerstate: checkbox('NoPowerstate').checked,
    nv12: checkbox('NV12').checked,
  });
}

function reloadLog() {
  piccap.switchLog(true);
  request(hb, 'exec', { command: 'grep hyperion-webos /var/log/messages | tail -n200' }, (result) => {
    if (!result) {
      notice(t('Could not read log', 'Не удалось прочитать журнал'), true);
      return;
    }
    const box = byId('textareaHyperionLog');
    box.value = result.stdoutString || result.stderrString || t('No entries', 'Нет записей');
    box.scrollTop = box.scrollHeight;
  });
}

function setupLogging() {
  const command = '/media/developer/apps/usr/palm/services/org.webosbrew.piccap.service/setuplegacylogging.sh';
  request(hb, 'exec', { command }, (result) => {
    if (result && !result.stderrString) notice(t('Logging enabled', 'Журнал включён'));
    else notice(t('Logging setup failed', 'Не удалось включить журнал'), true);
  });
}

function reboot() {
  request(hb, 'reboot', {}, (result) => {
    if (!result) notice(t('Reboot failed', 'Не удалось перезагрузить ТВ'), true);
  });
}

window.addEventListener('load', () => {
  bindCaptureSettings();
  lockSettings(false);
  byId('settings').addEventListener('change', updateFields);
  byId('btnServiceStart').onclick = () => sendCommand('start');
  byId('btnServiceStop').onclick = () => sendCommand('stop');
  byId('btnSettingsSave').onclick = save;
  byId('btnServiceReload').onclick = () => {
    const refresh = () => {
      elevating = false;
      getStatus(true);
    };
    if (piccap.hasChanges()) {
      confirmAction(t('Reload settings?', 'Загрузить настройки?'),
        t('Unsaved changes will be lost.', 'Несохранённые изменения будут потеряны.'), refresh);
    } else refresh();
  };
  byId('btnSettingsReset').onclick = () => confirmAction(t('Reset settings?', 'Сбросить настройки?'),
    t('This replaces your saved settings.', 'Текущие настройки заменятся стандартными.'), reset);
  byId('btnKillHyperion').onclick = () => confirmAction(t('Restart service?', 'Перезапустить службу?'),
    t('Capture will be interrupted.', 'Захват прервётся.'), restart);
  byId('btnSettingsReboot').onclick = () => confirmAction(t('Reboot TV?', 'Перезагрузить ТВ?'),
    t('All apps will close. Unsaved changes will be lost.', 'Все приложения закроются. Несохранённые изменения будут потеряны.'), reboot);
  byId('btnLogReload').onclick = reloadLog;
  byId('btnLogStartStop').onclick = setupLogging;
  logIt('Starting PicCap…');
  getStatus();
  window.setInterval(() => { if (!polling) getStatus(); }, 4000);
});
