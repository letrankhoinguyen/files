(() => {
  'use strict';

  const { clean, normalize, formsPage, createMatcher, matchChoice, actionProgress, describeResult } = UniForm;
  if (!formsPage(location.href) || globalThis.uniFormActive) return;
  globalThis.uniFormActive = true;

  const blockSelector = 'div[role="listitem"]';
  const listboxSelector = 'div[role="listbox"]';
  const optionSelector = 'div[role="option"]';
  const inputSelector = 'input[type="text"], input[type="email"], input[type="number"], input:not([type]), textarea';
  const buttonSelector = 'button, input[type="submit"], [role="button"]';
  const clearLabels = new Set(['clear form', 'xoa bieu mau']);
  const confirmLabels = new Set([...clearLabels, 'clear', 'xoa']);
  const submitLabels = new Set(['submit', 'send', 'gui', 'nop', 'gui bieu mau', 'nop bieu mau']);
  const placeholders = new Set(['choose', 'select', 'choose an option', 'select an option', 'chon', 'hay chon', 'chon mot tuy chon']);
  const clearedKey = 'uniform-ai:clear';
  const formPath = () => location.pathname.replace(/\/(?:viewform|formResponse)\/?$/, '');
  let activeAction;
  let actionVersion = 0;
  let pendingSubmit;
  let submittedSection;

  function visible(element) {
    return Boolean(element?.isConnected && !element.closest('[hidden], [aria-hidden="true"], [inert]')
      && element.getClientRects().length && getComputedStyle(element).visibility === 'visible');
  }

  function enabled(element) {
    return !element.closest(':disabled, [aria-disabled="true"]');
  }

  function findForm() {
    return formsPage(location.href) === 'response' ? document.querySelector('form[action*="formResponse"]') : null;
  }

  function readTitle(heading) {
    if (!heading) return '';
    const title = (heading.querySelector('.M7eMe') ?? heading).cloneNode(true);
    title.querySelectorAll('[aria-hidden="true"], [role="note"], [role="tooltip"], small').forEach(element => element.remove());
    return title.textContent.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function describeChoice(element) {
    const data = element.getAttribute('data-value') ?? element.getAttribute('data-answer-value');
    const labels = [...new Set([element.getAttribute('aria-label'), data, element.textContent].map(clean).filter(Boolean))];
    if (!labels.length || /^__.*__$/.test(data ?? '')) return null;
    if (element.matches(optionSelector) && (data === '' || (data == null && placeholders.has(normalize(labels[0]))))) return null;
    return { element, labels };
  }

  function describeQuestion(block, index, includeReadOnly) {
    const heading = block.querySelector('div[role="heading"]');
    const question = {
      index, block, title: readTitle(heading), kind: 'unsupported',
      required: Boolean(block.matches('[aria-required="true"]') || block.querySelector('[required], [aria-required="true"]')
        || heading?.textContent.includes('*') || heading?.querySelector('[aria-label="Required question"]'))
    };
    const radioGroups = [...block.querySelectorAll('div[role="radiogroup"]')].filter(visible);
    const checkboxGroup = 'div[role="list"], div[role="group"]';
    const checkboxes = [...block.querySelectorAll('div[role="checkbox"]')].filter(visible);
    const checkboxGroups = new Set(checkboxes.map(option => option.parentElement.closest(checkboxGroup) ?? block));
    const inputs = [...block.querySelectorAll(inputSelector)].filter(element =>
      visible(element) && (includeReadOnly || (enabled(element) && !element.readOnly)));
    const listboxes = [...block.querySelectorAll(listboxSelector)].filter(element =>
      visible(element) && (includeReadOnly || enabled(element)) && !element.parentElement.closest(listboxSelector));

    if (radioGroups.length === 1) {
      question.kind = 'radio';
      question.control = radioGroups[0];
    } else if (!radioGroups.length && checkboxGroups.size === 1) {
      question.kind = 'checkbox';
      question.control = block;
    } else if (!radioGroups.length && !checkboxGroups.size && listboxes.length === 1 && !inputs.length) {
      question.kind = 'dropdown';
      question.control = listboxes[0];
    } else if (!radioGroups.length && !checkboxGroups.size && !listboxes.length && inputs.length === 1
      && !block.querySelector('input[type="date"], input[type="time"], input[type="file"]')) {
      question.control = inputs[0];
      question.kind = question.control instanceof HTMLTextAreaElement ? 'paragraph' : question.control.type;
    }
    return question;
  }

  function readQuestions(form, includeReadOnly = false) {
    return [...(form?.querySelectorAll(blockSelector) ?? [])].filter(block => visible(block) && block.querySelector('div[role="heading"]'))
      .map((block, index) => describeQuestion(block, index, includeReadOnly));
  }

  function sameSection(before, after) {
    return before.length === after.length && after.every((question, index) =>
      question.block === before[index].block && question.title === before[index].title);
  }

  function choicesFor(question) {
    return [...question.control.querySelectorAll(`div[role="${question.kind}"]`)].filter(visible);
  }

  function selectedOption(listbox) {
    const display = listbox.querySelector('[jsname="LgbsSe"]') ?? listbox;
    return [...display.querySelectorAll(`${optionSelector}[aria-selected="true"]`)].map(describeChoice).find(Boolean);
  }

  function checkedChoices(question) {
    return choicesFor(question).filter(choice => choice.getAttribute('aria-checked') === 'true');
  }

  function hasAnswer(question) {
    if (!question.control) return false;
    if (question.kind === 'dropdown') return Boolean(selectedOption(question.control));
    if (question.kind === 'checkbox' || question.kind === 'radio') {
      return checkedChoices(question).length > 0;
    }
    return Boolean(question.control.value.trim());
  }

  function setText(control, value) {
    if (control.value === value) return false;
    if (value && control.type === 'number' && !/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return false;
    const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const previous = control.value;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
    if (control.value === previous) return false;
    const init = { bubbles: true, composed: true };
    control.dispatchEvent(new Event('input', init));
    control.dispatchEvent(new Event('change', init));
    control.dispatchEvent(new FocusEvent('blur', init));
    control.dispatchEvent(new FocusEvent('focusout', init));
    return true;
  }

  function tap(element) {
    const { left, top, width, height } = element.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, composed: true, button: 0,
      clientX: left + width / 2, clientY: top + height / 2 };
    element.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true, buttons: 1 }));
    element.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
    element.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }));
    element.dispatchEvent(new MouseEvent('mouseup', init));
    element.click();
  }

  function waitFor(read, signal, timeout = 1_400) {
    if (signal.aborted) return Promise.resolve(null);
    const initial = read();
    if (initial) return Promise.resolve(initial);
    return new Promise(resolve => {
      const observer = new MutationObserver(() => {
        const result = read();
        if (result) finish(result);
      });
      const timer = setTimeout(() => finish(read()), timeout);
      const abort = () => finish(null);
      function finish(result) {
        observer.disconnect();
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(result);
      }
      signal.addEventListener('abort', abort, { once: true });
      observer.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ['aria-expanded', 'aria-controls', 'aria-owns', 'aria-hidden', 'aria-selected', 'aria-disabled',
          'data-value', 'hidden', 'class', 'style']
      });
    });
  }

  function visibleOption(element) {
    if (!visible(element) || !enabled(element)) return false;
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0;
  }

  function dropdownMenuOptions(question, display, before, expanded) {
    const listbox = question.control;
    // Google Forms keeps a backing set of options in the trigger and renders a separate clickable menu.
    const menus = new Set(listbox.querySelectorAll('[jsname="V68bde"]'));
    for (const attribute of ['aria-controls', 'aria-owns']) {
      for (const id of (listbox.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean)) {
        const menu = document.getElementById(id);
        if (menu && menu !== listbox && !display?.contains(menu)) menus.add(menu);
      }
    }
    const menuOptions = new Set();
    for (const menu of menus) {
      if (menu.matches(optionSelector)) menuOptions.add(menu);
      else menu.querySelectorAll(optionSelector).forEach(option => menuOptions.add(option));
    }
    const linked = [...menuOptions].filter(visibleOption);
    if (linked.length) return linked;

    const available = option => !display?.contains(option) && visibleOption(option);
    const local = [...listbox.querySelectorAll(optionSelector)].filter(available);
    if (expanded && local.length) return local;
    const revealed = local.filter(option => !before.has(option));
    if (revealed.length) return revealed;

    return [...document.querySelectorAll(optionSelector)].filter(option => {
      const block = option.closest(blockSelector);
      return !before.has(option) && (!block || block === question.block) && available(option);
    });
  }

  function openDropdown(question) {
    const listbox = question.control;
    const before = new Set([...document.querySelectorAll(optionSelector)].filter(visibleOption));
    const expanded = listbox.getAttribute('aria-expanded') === 'true';
    const display = listbox.querySelector('[jsname="LgbsSe"]');
    const trigger = display?.querySelector(`${optionSelector}[aria-selected="true"]`) ?? display
      ?? listbox.querySelector('[aria-haspopup="listbox"]') ?? listbox;
    if (!expanded) tap(trigger);
    return {
      options: () => dropdownMenuOptions(question, display, before, expanded),
      close() {
        if (!expanded && visible(listbox)) {
          trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        }
      }
    };
  }

  async function fillDropdown(question, answer, match, signal) {
    const listbox = question.control;
    const previous = selectedOption(listbox);
    if (previous && matchChoice([previous], answer, match)) return false;
    const menu = openDropdown(question);

    const option = await waitFor(() => {
      const options = menu.options().filter(choice => choice !== previous?.element)
        .map(describeChoice).filter(Boolean);
      return matchChoice(options, answer, match);
    }, signal);

    if (signal.aborted || !visible(listbox)) return false;
    if (!option) {
      menu.close();
      return false;
    }
    tap(option.element);
    const changed = await waitFor(() => {
      const current = selectedOption(listbox);
      if (current && matchChoice([current], answer, match)) return current;
      return listbox.getAttribute('aria-expanded') !== 'true' && option.element.getAttribute('aria-selected') === 'true' ? option : null;
    }, signal, 350);
    return Boolean(changed);
  }

  function fillChoice(question, answer, match) {
    const nodes = choicesFor(question).filter(enabled);
    const options = nodes.map(describeChoice).filter(Boolean);
    if (question.kind === 'radio') {
      const option = matchChoice(options, answer, match)?.element;
      if (!option || option.getAttribute('aria-checked') === 'true') return false;
      option.click();
      return option.getAttribute('aria-checked') === 'true';
    }

    let desired = Array.isArray(answer) ? answer : [answer];
    if (typeof answer === 'string' && !matchChoice(options, answer, match)) {
      desired = answer.split(/[;,|]/).map(clean).filter(Boolean);
    }
    const selected = new Set(desired.map(value => matchChoice(options, value, match)?.element));
    if (!selected.size || selected.has(undefined)) return false;

    let changed = false;
    for (const node of nodes) {
      const checked = node.getAttribute('aria-checked') === 'true';
      if (checked === selected.has(node)) continue;
      node.click();
      changed ||= (node.getAttribute('aria-checked') === 'true') !== checked;
    }
    return changed;
  }

  function applyAnswer(question, answer, { signal, overwrite, field, exact = false }) {
    if (signal.aborted || !visible(question.control) || !enabled(question.control) || (!overwrite && hasAnswer(question))) return false;
    const match = { gender: field === 'gender', faculty: field === 'faculty', exact };
    if (question.kind === 'radio' || question.kind === 'checkbox') return fillChoice(question, answer, match);
    if (question.kind === 'dropdown') return fillDropdown(question, answer, match, signal);
    return setText(question.control, answer);
  }

  function aiQuestion(question, nodes) {
    const { title, index, kind } = question;
    if (kind === 'text' || kind === 'paragraph') return { index, title, kind };
    if (!['radio', 'checkbox', 'dropdown'].includes(kind)) return null;
    const choices = nodes ?? (kind === 'dropdown' ? [...question.control.querySelectorAll(optionSelector)] : choicesFor(question));
    const labels = choices.filter(enabled).map(describeChoice).filter(Boolean).map(choice => choice.labels[0]);
    const options = [...new Set(labels)];
    return options.length ? { index, title, kind, options } : null;
  }

  async function readAiDropdown(question, signal) {
    if (signal.aborted || !visible(question.control) || !enabled(question.control)) return null;
    const menu = openDropdown(question);
    const item = await waitFor(() => aiQuestion(question, menu.options()), signal);
    if (!signal.aborted) menu.close();
    return item;
  }

  function findButton(root, labels) {
    return [...root.querySelectorAll(buttonSelector)].find(button => visible(button) && enabled(button)
      && [button.getAttribute('aria-label'), button.textContent, button.value].some(label => labels.has(normalize(label))));
  }

  function canSubmit(form, questions) {
    return questions.length && questions.every(question => !question.required || hasAnswer(question))
      && ![...form.querySelectorAll('input, textarea, [aria-invalid="true"]')]
        .some(control => visible(control) && (control.getAttribute('aria-invalid') === 'true' || control.validity?.valid === false));
  }

  async function readConfig() {
    const response = await chrome.runtime.sendMessage({ type: 'uniform:config' });
    if (!response?.config) throw new Error(response?.error ?? 'Không đọc được cài đặt UniForm AI.');
    return response.config;
  }

  function cancelSubmit() {
    if (!pendingSubmit) return;
    clearTimeout(pendingSubmit.timer);
    pendingSubmit.controller.abort();
    pendingSubmit = undefined;
  }

  function scheduleSubmit(form, questions, delay) {
    const button = findButton(form, submitLabels);
    if (!button || submittedSection === questions[0]?.block || !canSubmit(form, questions)) return undefined;
    const pending = { href: location.href, timer: undefined, controller: new AbortController() };
    pendingSubmit = pending;
    button.addEventListener('click', cancelSubmit, { capture: true, signal: pending.controller.signal });
    pending.timer = setTimeout(async () => {
      try {
        const config = await readConfig();
        if (pendingSubmit !== pending || !config.autoSubmit || pending.href !== location.href || findForm() !== form) return;
        const current = readQuestions(form);
        if (!sameSection(questions, current) || findButton(form, submitLabels) !== button || !canSubmit(form, current)) return;
        submittedSection = current[0].block;
        button.click();
        showStatus('Đã bấm Gửi. Hãy kiểm tra thông báo xác nhận trên biểu mẫu.');
      } catch {
        if (pendingSubmit === pending) showStatus('Không gửi được biểu mẫu.');
      } finally {
        if (pendingSubmit === pending) cancelSubmit();
      }
    }, delay);
    return delay;
  }

  async function fillForm(signal, automatic, config) {
    const form = findForm();
    const questions = readQuestions(form);
    if (!questions.some(question => question.control)) return { error: 'Phần này chưa có câu hỏi được hỗ trợ.' };
    config ??= await readConfig();
    if (signal.aborted) return { error: 'Đã hủy thao tác điền.' };
    const { profile, rules, aiReady, autoSubmit, submitDelay } = config;
    const match = createMatcher(profile, rules);
    const settings = { signal, overwrite: !automatic && config.overwrite };
    const unmatched = [];
    const dropdowns = [];
    let filled = 0;
    let dropdownMiss;

    for (const question of questions) {
      if (!question.control || !question.title || (!settings.overwrite && hasAnswer(question))) continue;
      const answer = match(question.title);
      if (answer?.value) {
        if (question.kind === 'dropdown') dropdowns.push({ question, answer });
        else if (applyAnswer(question, answer.value, { ...settings, field: answer.field })) filled++;
      } else if (!answer && aiReady) {
        unmatched.push(question);
      }
    }

    const unknown = [];
    for (const question of unmatched) {
      const item = aiQuestion(question) ?? (question.kind === 'dropdown' ? await readAiDropdown(question, signal) : null);
      if (item) unknown.push(item);
    }
    const aiRequest = unknown.length && !signal.aborted
      ? chrome.runtime.sendMessage({ type: 'uniform:ai', questions: unknown }).catch(() => ({ error: 'Dịch vụ AI tạm thời gián đoạn.' }))
      : null;
    for (const { question, answer } of dropdowns) {
      if (await applyAnswer(question, answer.value, { ...settings, field: answer.field })) filled++;
      else if (!hasAnswer(question)) dropdownMiss ??= question.title;
    }

    const response = aiRequest ? await aiRequest : {};
    if (signal.aborted) return { error: 'Đã hủy thao tác điền.' };
    const sectionChanged = { error: 'Biểu mẫu đã chuyển phần. Hãy điền lại ở phần hiện tại.' };
    const current = readQuestions(form);
    if (!sameSection(questions, current) || form !== findForm()) return sectionChanged;
    const aiSettings = { ...settings, exact: true };
    for (const { index } of unknown) {
      const answer = response?.answers?.[index];
      if (answer && await applyAnswer(current[index], answer, aiSettings)) filled++;
    }
    if (signal.aborted) return { error: 'Đã hủy thao tác điền.' };

    const completed = readQuestions(form);
    if (!sameSection(current, completed) || form !== findForm()) return sectionChanged;
    const blank = completed.filter(question => question.control && !hasAnswer(question));
    return {
      filled,
      remaining: blank.length,
      blankTitles: blank.map(question => question.title).filter(Boolean).slice(0, 2),
      dropdownMiss,
      aiError: response?.error,
      submitDelay: autoSubmit && filled ? scheduleSubmit(form, completed, submitDelay) : undefined
    };
  }

  function transferKind(kind) {
    if (kind === 'radio' || kind === 'dropdown') return 'single';
    return kind === 'checkbox' ? 'checkbox' : 'text';
  }

  function transferKey(title, kind) {
    return `${kind}:${normalize(title)}`;
  }

  function uniqueTransferQuestions(questions) {
    const unique = new Map();
    for (const question of questions) {
      if (!question.control || !normalize(question.title)) continue;
      const key = transferKey(question.title, transferKind(question.kind));
      unique.set(key, unique.has(key) ? null : question);
    }
    return unique;
  }

  function copyAnswer(question) {
    if (question.kind === 'dropdown') return selectedOption(question.control)?.labels[0];
    if (question.kind === 'radio' || question.kind === 'checkbox') {
      const choices = checkedChoices(question).map(choice => describeChoice(choice)?.labels[0]);
      if (!choices.length || choices.some(choice => !choice)) return undefined;
      return question.kind === 'radio' ? choices[0] : choices;
    }
    if (clean(question.control.value)) return question.control.value;
  }

  async function copyForm() {
    const root = formsPage(location.href) === 'score' ? document : findForm();
    const questions = uniqueTransferQuestions(readQuestions(root, true));
    const answers = [];
    for (const question of questions.values()) {
      if (!question) continue;
      const answer = copyAnswer(question);
      if (answer !== undefined) answers.push({ title: question.title, kind: transferKind(question.kind), answer });
    }
    if (!answers.length) return { error: 'Phần này chưa có câu trả lời để sao chép.' };
    return chrome.runtime.sendMessage({ type: 'uniform:store-copied-answers', answers });
  }

  function acceptsPastedText(control, value) {
    const probe = control.cloneNode(false);
    probe.value = value;
    return probe.value === value && probe.validity.valid && (probe.maxLength < 0 || probe.maxLength >= value.length);
  }

  async function pasteForm(signal) {
    const form = findForm();
    const questions = readQuestions(form);
    const targets = uniqueTransferQuestions(questions);
    if (!targets.size) return { error: 'Phần này chưa có câu hỏi được hỗ trợ.' };

    const response = await chrome.runtime.sendMessage({ type: 'uniform:read-copied-answers' });
    if (response?.error) return response;
    if (!response?.answers?.length) return { error: 'Hãy sao chép câu trả lời từ biểu mẫu nguồn trước.' };
    if (form !== findForm() || !sameSection(questions, readQuestions(form))) {
      return { error: 'Biểu mẫu đã chuyển phần. Hãy dán lại ở phần hiện tại.' };
    }

    const { answers, overwrite } = response;
    let pasted = 0;
    for (const { title, kind, answer } of answers) {
      if (signal.aborted) return { error: 'Đã hủy thao tác dán.' };
      const question = targets.get(transferKey(title, kind));
      if (!question || (kind === 'text' && !acceptsPastedText(question.control, answer))) continue;
      if (await applyAnswer(question, answer, { signal, overwrite, exact: true })) pasted++;
    }
    return { action: 'paste', pasted, skipped: answers.length - pasted };
  }

  function markCleared() {
    try {
      sessionStorage.setItem(clearedKey, JSON.stringify({ path: formPath(), until: Date.now() + 15_000 }));
    } catch {
      // Forms may be opened with site storage disabled.
    }
  }

  function justCleared() {
    try {
      const marker = JSON.parse(sessionStorage.getItem(clearedKey));
      if (marker?.path !== formPath()) return false;
      sessionStorage.removeItem(clearedKey);
      return marker.until > Date.now();
    } catch {
      return false;
    }
  }

  async function clearForm(signal) {
    const form = findForm();
    if (!form) return { error: 'Hãy mở biểu mẫu để xóa câu trả lời.' };
    submittedSection = undefined;
    const clearButton = findButton(form, clearLabels);
    if (clearButton) {
      const dialogsBefore = new Set([...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(visible));
      markCleared();
      clearButton.click();
      const confirm = await waitFor(() => {
        const dialog = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
          .find(element => visible(element) && !dialogsBefore.has(element));
        return dialog ? findButton(dialog, confirmLabels) : null;
      }, signal);
      if (confirm) confirm.click();
      if (!confirm && readQuestions(form).some(hasAnswer)) return { error: 'Hãy hoàn tất thao tác xóa trong Google Forms.' };
      return { action: 'clear' };
    }

    let partial = false;
    for (const question of readQuestions(form)) {
      if (!hasAnswer(question)) continue;
      if (question.kind === 'checkbox') {
        for (const option of choicesFor(question).filter(enabled)) if (option.getAttribute('aria-checked') === 'true') option.click();
      } else if (question.kind === 'radio' || question.kind === 'dropdown') {
        partial = true;
      } else {
        setText(question.control, '');
      }
    }
    return { action: 'clear', partial };
  }

  async function run(action, automatic = false, config) {
    if (activeAction && action !== 'clear') return { error: 'UniForm AI đang xử lý biểu mẫu này.' };
    activeAction?.abort();
    actionVersion++;
    cancelSubmit();
    const controller = new AbortController();
    activeAction = controller;
    quickButton.disabled = true;
    showStatus(actionProgress[action], true);
    let result;
    try {
      result = await formActions[action](controller.signal, automatic, config);
    } catch {
      result = { error: 'Thao tác chưa hoàn tất. Hãy tải lại biểu mẫu và thử lại.' };
    } finally {
      if (activeAction === controller) {
        activeAction = undefined;
        quickButton.disabled = false;
      }
    }
    if (!controller.signal.aborted) showStatus(describeResult(result));
    return result;
  }

  const formActions = { fill: fillForm, clear: clearForm, copy: copyForm, paste: pasteForm };

  const dock = document.createElement('div');
  dock.lang = 'vi';
  const shadow = dock.attachShadow({ mode: 'closed' });
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial; position: fixed; z-index: 2147483646; right: 18px; bottom: 18px;
      display: grid; justify-items: end; gap: 8px; font: 600 13px/1.4 system-ui, sans-serif; }
    :host([hidden]) { display: none; }
    button { font: inherit; padding: 10px 16px; border: 1px solid #7775f5; border-radius: 24px;
      background: #493dba; color: #fff; box-shadow: 0 3px 14px #16104b38; cursor: pointer; }
    button:hover { background: #362b9a; }
    button:focus-visible { outline: 2px solid #5747d1; outline-offset: 3px; }
    button:disabled { opacity: .75; cursor: wait; }
    p { margin: 0; padding: 8px 12px; max-width: min(280px, 68vw); border-radius: 10px;
      color: #fff; background: #25213a; box-shadow: 0 3px 14px #16104b38; }
  `);
  shadow.adoptedStyleSheets = [styles];
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const quickButton = document.createElement('button');
  quickButton.type = 'button';
  quickButton.textContent = 'Điền với UniForm AI';
  quickButton.addEventListener('click', () => run('fill'));
  shadow.append(status, quickButton);
  let statusTimer;

  function showStatus(message, busy = false) {
    clearTimeout(statusTimer);
    status.hidden = false;
    status.textContent = message;
    if (!busy) statusTimer = setTimeout(() => { status.hidden = true; }, 5_500);
  }

  let initial = !justCleared();
  function updateDock() {
    const form = findForm();
    dock.hidden = !visible(form) || !form.querySelector(blockSelector);
    if (!dock.hidden && initial) {
      initial = false;
      const version = actionVersion;
      readConfig().then(config => {
        if (config.autoFill && version === actionVersion && form === findForm()) run('fill', true, config);
      }).catch(() => {});
    }
  }

  document.body.append(dock);
  updateDock();
  new MutationObserver(updateDock).observe(document.body, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (typeof message?.type !== 'string' || !message.type.startsWith('uniform:')) return;
    const action = message.type.slice('uniform:'.length);
    if (!Object.hasOwn(formActions, action)) return;
    const page = formsPage(location.href);
    if (!page) return;
    if (page === 'score' && action !== 'copy') {
      reply({ error: 'Hãy mở biểu mẫu có thể chỉnh sửa để điền, dán hoặc xóa câu trả lời.' });
      return;
    }
    initial = false;
    run(action).then(reply);
    return true;
  });
})();
