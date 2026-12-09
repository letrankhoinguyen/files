(() => {
  'use strict';

  const { clean, defaults, profileDefaults, keyFields, copiedAnswersKey, formsPage, readConfig, readDelay, actionProgress, describeResult } = UniForm;
  const get = id => document.getElementById(id);
  const panels = get('panels');
  const profileInputs = [...panels.querySelectorAll('[data-profile]')];
  const settingInputs = [...panels.querySelectorAll('[data-setting]')];
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const rules = get('rules');
  const provider = get('provider');
  const apiKey = get('api-key');
  const status = get('status');
  const fill = get('fill');
  const copy = get('copy');
  const paste = get('paste');
  const clear = get('clear');
  const confirmation = get('clear-confirmation');
  const resetDefaults = get('reset-profile-defaults');
  const defaultInputs = profileInputs.filter(input => Object.hasOwn(profileDefaults, input.dataset.profile));
  let tab;
  let busy = false;
  let hasCopiedAnswers = false;
  let pendingSave = Promise.resolve();
  let statusTimer;
  const keys = {};

  function showStatus(message, tone = 'info', persist = false) {
    clearTimeout(statusTimer);
    status.hidden = false;
    status.dataset.tone = tone;
    status.textContent = message;
    if (!persist) statusTimer = setTimeout(() => { status.hidden = true; }, 6_000);
  }

  function save(patch) {
    pendingSave = chrome.storage.local.set(patch);
    pendingSave.catch(() => showStatus('Không lưu được cài đặt.', 'error'));
  }

  function updateProfileDefaults() {
    resetDefaults.hidden = defaultInputs.every(input => clean(input.value) === profileDefaults[input.dataset.profile]);
  }

  function saveProfile() {
    const profile = Object.fromEntries(profileInputs.map(input => {
      const field = input.dataset.profile;
      const value = Object.hasOwn(profileDefaults, field) && !clean(input.value) ? null : input.value;
      return [field, value];
    }));
    save({ profile });
    updateProfileDefaults();
  }

  function saveRules() {
    save({ rules: [...rules.children].map(row => ({
      keyword: row.querySelector('.rule-keyword').value,
      value: row.querySelector('.rule-value').value
    })) });
  }

  function addRule(rule = {}) {
    const row = get('rule-template').content.firstElementChild.cloneNode(true);
    const keyword = row.querySelector('.rule-keyword');
    keyword.value = rule.keyword ?? '';
    row.querySelector('.rule-value').value = rule.value ?? '';
    row.querySelector('.remove-rule').addEventListener('click', () => {
      const focus = row.nextElementSibling?.querySelector('.rule-keyword') ?? get('add-rule');
      row.remove();
      saveRules();
      focus.focus();
    });
    rules.append(row);
    return keyword;
  }

  function selectTab(selected, focus) {
    for (const tabButton of tabs) {
      const active = tabButton === selected;
      tabButton.setAttribute('aria-selected', String(active));
      tabButton.tabIndex = active ? 0 : -1;
      get(tabButton.getAttribute('aria-controls')).hidden = !active;
    }
    panels.scrollTop = 0;
    if (focus) selected.focus();
  }

  for (const [index, tabButton] of tabs.entries()) {
    tabButton.addEventListener('click', () => selectTab(tabButton));
    tabButton.addEventListener('keydown', event => {
      const to = { ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      selectTab(tabs[to], true);
    });
  }

  function updateOptions() {
    get('ai-options').hidden = !get('ai-enabled').checked;
    get('submit-options').hidden = !get('auto-submit').checked;
  }

  function showKey(reveal) {
    apiKey.type = reveal ? 'text' : 'password';
    const button = get('key-visibility');
    button.textContent = reveal ? 'Ẩn' : 'Hiện';
    button.setAttribute('aria-label', reveal ? 'Ẩn khóa API' : 'Hiện khóa API');
  }

  panels.addEventListener('input', ({ target }) => {
    if (target.dataset.profile) {
      saveProfile();
    } else if (target.closest('.rule')) {
      saveRules();
    } else if (target === apiKey) {
      keys[provider.value] = target.value;
      save({ [keyFields[provider.value]]: target.value });
    } else if (target.dataset.setting) {
      const setting = target.dataset.setting;
      let value = target.type === 'checkbox' ? target.checked : target.value;
      if (setting === 'provider') {
        apiKey.value = keys[value];
        showKey(false);
      }
      if (setting === 'submitDelay') value = readDelay(value);
      save({ [setting]: value });
      updateOptions();
    }
  });

  get('delay').addEventListener('change', event => { event.target.value = readDelay(event.target.value); });
  get('add-rule').addEventListener('click', () => {
    addRule().focus();
    saveRules();
  });
  get('key-visibility').addEventListener('click', () => showKey(apiKey.type === 'password'));
  resetDefaults.addEventListener('click', () => {
    for (const input of defaultInputs) input.value = profileDefaults[input.dataset.profile];
    saveProfile();
    defaultInputs[0].focus();
  });

  function updateActions() {
    const page = formsPage(tab?.url);
    const score = page === 'score';
    const editable = !busy && page === 'response';
    fill.hidden = paste.hidden = clear.hidden = score;
    copy.classList.toggle('primary', score);
    copy.classList.toggle('secondary', !score);
    copy.textContent = score ? 'Sao chép câu trả lời' : 'Sao chép';
    copy.disabled = busy || !page;
    fill.disabled = clear.disabled = !editable;
    paste.disabled = !editable || !hasCopiedAnswers;
  }

  async function sendAction(action) {
    const message = { type: `uniform:${action}` };
    try {
      return await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
    } catch (error) {
      if (!String(error?.message).includes('Receiving end does not exist')) throw error;
      // Tabs that were open when the extension was installed need their first injection.
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['utils/matcher.js', 'scripts/content.js']
      });
      return chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
    }
  }

  async function run(action) {
    const page = formsPage(tab?.url);
    if (busy || !page || (page === 'score' && action !== 'copy')) return;
    busy = true;
    confirmation.hidden = true;
    updateActions();
    showStatus(actionProgress[action], 'info', true);
    try {
      await pendingSave;
      const result = await sendAction(action);
      if (!result) throw new Error('Biểu mẫu chưa phản hồi.');
      const tone = result.error ? 'error' : result.aiError || result.partial || result.dropdownMiss || result.skipped ? 'warning' : 'success';
      showStatus(describeResult(result), tone);
    } catch {
      showStatus('Không kết nối được với biểu mẫu. Hãy tải lại trang và thử lại.', 'error');
    } finally {
      busy = false;
      updateActions();
    }
  }

  function cancelClear() {
    confirmation.hidden = true;
    clear.focus();
  }

  fill.addEventListener('click', () => run('fill'));
  copy.addEventListener('click', () => run('copy'));
  paste.addEventListener('click', () => run('paste'));
  clear.addEventListener('click', () => {
    confirmation.hidden = false;
    get('cancel-clear').focus();
  });
  get('confirm-clear').addEventListener('click', () => run('clear'));
  get('cancel-clear').addEventListener('click', cancelClear);
  confirmation.addEventListener('keydown', event => { if (event.key === 'Escape') cancelClear(); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session' || !changes[copiedAnswersKey]) return;
    hasCopiedAnswers = Boolean(changes[copiedAnswersKey].newValue?.length);
    updateActions();
  });

  async function init() {
    const [data, clipboard] = await Promise.all([
      chrome.storage.local.get(null),
      chrome.storage.session.get(copiedAnswersKey)
    ]);
    hasCopiedAnswers = Boolean(clipboard[copiedAnswersKey]?.length);
    const config = readConfig(data);
    for (const input of profileInputs) input.value = config.profile[input.dataset.profile];
    updateProfileDefaults();
    for (const input of settingInputs) {
      const value = config[input.dataset.setting] ?? defaults[input.dataset.setting];
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
    }
    for (const [service, field] of Object.entries(keyFields)) keys[service] = clean(data[field]);
    apiKey.value = keys[config.provider];
    config.rules.forEach(addRule);
    updateOptions();
    showKey(false);
    panels.inert = false;
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const indicator = get('tab-status');
    const page = formsPage(tab?.url);
    indicator.hidden = false;
    indicator.textContent = page === 'score' ? 'Trang xem điểm' : page === 'response' ? 'Đã mở biểu mẫu' : 'Chưa mở Google Forms';
    indicator.dataset.ready = String(Boolean(page));
    updateActions();
  }

  init().catch(() => showStatus('Không tải được cài đặt UniForm AI.', 'error', true));
})();
