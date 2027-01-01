import packageJSON from '../../package.json';

const byId = (id) => document.getElementById(id);
const all = (root, selector) => Array.from(root.querySelectorAll(selector));
let language = 'en';
let view = 'service';
let advanced = false;
let dirty = false;
let lastSettings;
let lastStatus;
let messageTimer;
let dialogFocus;
let contributorsRequested = false;

const t = (en, ru) => (language === 'ru' ? ru : en);

// Draw the decorative light ribbons once. No animation or frame polling on the TV.
function drawLights() {
  const ctx = byId('aurora').getContext('2d');
  if (!ctx) return;
  const colors = ctx.createLinearGradient(0, 0, 900, 0);
  ['#1ce7be', '#33e4fc', '#287eff', '#7357ff', '#bd53fe', '#ff64b9']
    .forEach((color, i) => colors.addColorStop(i / 5, color));

  function ribbon(offset, depth, width, opacity) {
    ctx.beginPath();
    const middle = 103 + depth * 65;
    const slope = 79 - offset * 135;
    ctx.moveTo(-80, 14 + offset * 145);
    ctx.bezierCurveTo(139, 257 - offset * 146, 282, middle - slope, 477, middle);
    ctx.bezierCurveTo(672, middle + slope, 688, -84 + offset * 229, 980, 121 + depth * 88);
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = colors;
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 12; i >= 1; i -= 1) {
    ribbon(.06, .25, i * 11, .017);
    ribbon(.8, .83, i * 7, .009);
  }
  for (let i = 0; i <= 70; i += 1) {
    const u = i / 70;
    ribbon(u, Math.sin(u * Math.PI) * .89, 1.15, .12 + .25 * (1 - u));
    ribbon(1 - u, .92 - u, .85, .11);
  }
  ribbon(0, 0, 2, .75);
  ribbon(1, .92, 1.5, .52);
}

function showState() {
  const state = byId('txtInfoState');
  state.className = '';
  if (dirty) state.textContent = t('Unsaved changes', 'Есть несохранённые изменения');
  else if (lastSettings) {
    state.textContent = lastSettings.autostart
      ? t('Autostart enabled', 'Автозапуск включён') : t('Autostart disabled', 'Автозапуск выключен');
  } else state.textContent = '';
}

function notice(message, error = false) {
  clearTimeout(messageTimer);
  const state = byId('txtInfoState');
  state.textContent = message;
  state.className = error ? 'error' : '';
  messageTimer = setTimeout(showState, error ? 7000 : 3500);
}

function setDirty(value) {
  clearTimeout(messageTimer);
  dirty = value;
  showState();
}

function showSettings(settings) {
  lastSettings = settings;
  byId('txtInfoSize').textContent = `${settings.width} × ${settings.height}`;
  const { address } = settings;
  const target = settings['unix-socket'] ? address : `${address}:${settings.port}`;
  byId('txtInfoAddress').textContent = address ? target : t('Not set', 'Не задан');
  setDirty(false);
}

function showStatus(result) {
  const firstStatus = lastStatus === undefined;
  lastStatus = result;
  const running = Boolean(result && result.isRunning);
  const start = byId('btnServiceStart');
  const stop = byId('btnServiceStop');
  const focused = document.activeElement;
  const restore = focused === start || focused === stop
    || (firstStatus && focused === byId('btnServiceReload'));
  start.hidden = running;
  start.disabled = !result;
  stop.hidden = !running;
  if (restore && !result) byId('btnServiceReload').focus();
  if (restore && result && (firstStatus || focused.hidden || focused !== document.activeElement)) {
    (running ? stop : start).focus();
  }

  let state;
  let title;
  let subtitle;
  if (!result) {
    state = 'error';
    title = t('Service unavailable', 'Служба недоступна');
    subtitle = t('Check Homebrew Channel and root access', 'Проверьте Homebrew Channel и root-доступ');
  } else if (!running) {
    state = 'stopped';
    title = t('Capture stopped', 'Захват остановлен');
    subtitle = t('Ready to start', 'Всё готово к запуску');
  } else {
    state = result.connected ? 'running' : 'waiting';
    title = t('Capture running', 'Захват активен');
    subtitle = result.connected ? t('Receiver connected', 'Приёмник подключён')
      : t('Receiver disconnected', 'Нет связи с приёмником');
  }
  byId('summary').setAttribute('data-state', state);
  if (byId('txtServiceStatus').textContent !== title) byId('txtServiceStatus').textContent = title;
  byId('txtInfoReceiver').textContent = subtitle;
  byId('txtServiceVersion').textContent = (result && result.version) || '—';
  const fps = running ? result.framerate : null;
  byId('txtInfoFPS').textContent = Number.isFinite(fps) ? `${fps.toFixed(2)} FPS` : '—';
  const inactive = running ? t('Inactive', 'Неактивен') : '—';
  byId('txtInfoVideo').textContent = running && result.videoRunning ? result.videoBackend || '—' : inactive;
  byId('txtInfoUI').textContent = running && result.uiRunning ? result.uiBackend || '—' : inactive;
}

function setLanguage(code) {
  language = code === 'ru' ? 'ru' : 'en';
  document.documentElement.lang = language;
  byId('language').value = language;
  all(document, '[data-ru]').forEach((node) => {
    if (!node.hasAttribute('data-en')) node.setAttribute('data-en', node.textContent);
    node.textContent = node.getAttribute(`data-${language}`);
  });
  if (advanced) byId('btnSettingsAdvanced').textContent = t('Basic', 'Основные');
  if (lastStatus !== undefined) showStatus(lastStatus);
  showState();
}

function setTheme(color) {
  const theme = ['blue', 'dark', 'black'].includes(color) ? color : 'blue';
  byId('theme').value = theme;
  document.body.className = theme;
}

function loadContributors(repo, selector) {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', `https://api.github.com/repos/${repo}/contributors`, true);
  xhr.responseType = 'json';
  xhr.onload = () => {
    if (xhr.status !== 200) return;
    const users = xhr.response;
    if (!Array.isArray(users) || !users.length) return;
    const node = document.querySelector(selector);
    node.textContent += ` · ${users.map((user) => user.login).join(', ')}`;
    node.tabIndex = 0;
  };
  xhr.send();
}

function focusIn(root) {
  return all(root, 'button, input, select, textarea, a, [tabindex="0"]')
    .filter((node) => !node.disabled && node.offsetHeight);
}

function focus(node) {
  if (!node) return;
  if (node.type === 'text') node.readOnly = true;
  node.focus();
  let pane = node.parentElement;
  while (pane && !pane.classList.contains('scroll')) pane = pane.parentElement;
  if (pane) {
    const row = node.parentElement.tagName === 'LABEL' ? node.parentElement : node;
    const { top, bottom } = row.getBoundingClientRect();
    const box = pane.getBoundingClientRect();
    if (top < box.top + 6) pane.scrollTop -= box.top - top + 8;
    if (bottom > box.bottom - 6) pane.scrollTop += bottom - box.bottom + 8;
  }
}

function switchView(next) {
  view = next;
  all(document, 'nav button').forEach((tab) => {
    const id = tab.getAttribute('data-view');
    byId(id).hidden = view !== id;
    if (view === id) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  if (view === 'about' && !contributorsRequested) {
    contributorsRequested = true;
    loadContributors('TBSniller/piccap', '.piccapContributors');
    loadContributors('webosbrew/hyperion-webos', '.hyperionwebosContributors');
  }
  focus(focusIn(byId(view))[0]);
  const scroll = byId(view).querySelector('.scroll') || byId(view);
  scroll.scrollTop = 0;
}

function toggleAdvanced(value) {
  advanced = value;
  byId('settingItemsNormal').hidden = advanced;
  byId('settingItemsAdv').hidden = !advanced;
  byId('btnSettingsAdvanced').textContent = advanced ? t('Basic', 'Основные') : t('Advanced', 'Расширенные');
  focus(focusIn(byId('settings'))[0]);
  byId('settings').querySelector('.scroll').scrollTop = 0;
}

function switchLog(service) {
  byId('textareaConsoleLog').hidden = service;
  byId('textareaHyperionLog').hidden = !service;
  byId('btnLogSwitchPicCap').setAttribute('aria-pressed', String(!service));
  byId('btnLogSwitchHyperion').setAttribute('aria-pressed', String(service));
}

function closeDialog() {
  byId('overlay').hidden = true;
  focus(dialogFocus);
}

function dialog(title, text, items, selected, callback) {
  dialogFocus = document.activeElement;
  byId('dialogTitle').textContent = title;
  byId('dialogText').textContent = text;
  byId('dialogText').hidden = !text;
  const list = byId('choices');
  list.textContent = '';
  items.forEach((item, index) => {
    const option = document.createElement('button');
    option.textContent = item;
    if (!text && index === selected) option.setAttribute('aria-pressed', 'true');
    option.onclick = () => {
      closeDialog();
      callback(index);
    };
    list.appendChild(option);
  });
  byId('overlay').hidden = false;
  focus(list.children[selected] || list.firstChild);
}

function confirmAction(title, text, callback) {
  dialog(title, text, [t('Cancel', 'Отмена'), t('Confirm', 'Подтвердить')], 0, (index) => {
    if (index === 1) callback();
  });
}

function pick(select) {
  if (!byId('overlay').hidden) return;
  focus(select);
  const label = select.parentElement.querySelector('span').textContent;
  dialog(label, '', Array.from(select.options).map((item) => item.text),
    select.selectedIndex, (index) => {
      if (select.selectedIndex === index) return;
      select.selectedIndex = index;
      const event = document.createEvent('Event');
      event.initEvent('change', true, false);
      select.dispatchEvent(event);
    });
}

function leaveApp() {
  if (window.webOS && window.webOS.platformBack) window.webOS.platformBack();
  else window.close();
}

function back() {
  if (!byId('overlay').hidden) closeDialog();
  else if (view === 'settings' && advanced) toggleAdvanced(false);
  else if (view !== 'service') switchView('service');
  else if (dirty) confirmAction(t('Exit PicCap?', 'Выйти из PicCap?'),
    t('Unsaved changes will be lost.', 'Несохранённые изменения будут потеряны.'), leaveApp);
  else leaveApp();
}

function edit(input) {
  if (input.readOnly) input.blur();
  input.readOnly = false;
  input.classList.add('editing');
  input.focus();
}

function remote(event) {
  const key = event.keyCode;
  const goBack = key === 461 || key === 27 || key === 8;
  const node = document.activeElement;
  const isText = node.type === 'text';
  const modal = !byId('overlay').hidden;
  if (isText && node.classList.contains('editing')) {
    if (![13, 27, 461, 38, 40].includes(key)) return;
    node.classList.remove('editing');
    node.readOnly = true;
    if (key !== 38 && key !== 40) {
      event.preventDefault();
      return;
    }
  }
  if (goBack) {
    event.preventDefault();
    back();
    return;
  }
  if (key === 13) {
    if (node.tagName === 'SELECT' || isText || node.type === 'checkbox') {
      event.preventDefault();
      if (node.tagName === 'SELECT') pick(node);
      else if (isText) edit(node);
      else node.click();
    }
    return;
  }
  const items = focusIn(byId(modal ? 'choices' : view));
  const index = items.indexOf(node);
  if (key === 9 && modal) {
    event.preventDefault();
    focus(items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]);
    return;
  }
  if (key < 37 || key > 40) return;
  event.preventDefault();
  const step = key === 37 || key === 38 ? -1 : 1;
  if (!modal && (key === 37 || key === 39)) {
    const pages = all(document, 'nav button').map((tab) => tab.getAttribute('data-view'));
    switchView(pages[(pages.indexOf(view) + step + pages.length) % pages.length]);
  } else {
    if (node.tagName === 'TEXTAREA') {
      const previous = node.scrollTop;
      node.scrollTop += step * node.clientHeight * .65;
      if (node.scrollTop !== previous) return;
    }
    focus(items[index < 0 ? 0 : (index + step + items.length) % items.length]);
  }
}

window.piccap = {
  t, showStatus, showSettings, notice, confirmAction, switchLog,
  hasChanges: () => dirty,
  reveal: (node) => {
    toggleAdvanced(false);
    focus(node);
  },
};

window.addEventListener('load', () => {
  byId('txtPicCapVersion').textContent = `v${packageJSON.version}`;
  drawLights();
  setLanguage(localStorage.getItem('language') || navigator.language.slice(0, 2));
  setTheme(localStorage.getItem('lightMode'));
  byId('theme').onchange = ({ target }) => {
    setTheme(target.value);
    localStorage.setItem('lightMode', target.value);
  };
  byId('language').onchange = ({ target }) => {
    setLanguage(target.value);
    localStorage.setItem('language', target.value);
  };
  if (window.webOS && window.webOS.deviceInfo) {
    window.webOS.deviceInfo((info) => {
      if (info.modelName) byId('deviceName').textContent = `${info.modelName} · webOS ${info.sdkVersion || ''}`;
    });
  }
  all(document, 'nav button').forEach((tab) => {
    tab.onclick = () => switchView(tab.getAttribute('data-view'));
  });
  byId('btnSettingsAdvanced').onclick = () => toggleAdvanced(!advanced);
  byId('btnLogSwitchPicCap').onclick = () => switchLog(false);
  byId('btnLogSwitchHyperion').onclick = () => switchLog(true);
  byId('settings').addEventListener('change', () => setDirty(true));
  byId('settings').addEventListener('input', () => setDirty(true));
  byId('overlay').onclick = ({ target }) => {
    if (target === byId('overlay')) closeDialog();
  };
  all(document, 'label').forEach((label) => {
    const input = label.querySelector('select, input');
    input.onfocus = () => label.classList.add('focused');
    input.onblur = () => {
      label.classList.remove('focused');
      if (input.type === 'text') input.readOnly = true;
      input.classList.remove('editing');
    };
    if (input.tagName === 'SELECT') {
      input.onmousedown = (e) => e.preventDefault();
      input.onclick = (e) => {
        e.preventDefault();
        pick(input);
      };
    } else if (input.type === 'text') input.onclick = () => edit(input);
  });
  document.addEventListener('keydown', remote);
  switchLog(false);
  switchView('service');
});
