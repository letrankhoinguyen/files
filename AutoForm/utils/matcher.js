(() => {
  'use strict';

  if (globalThis.UniForm) return;

  const defaults = Object.freeze({
    autoFill: false,
    aiEnabled: false,
    provider: 'gemini',
    autoSubmit: false,
    submitDelay: 500,
    overwrite: false
  });
  const profileFields = Object.freeze([
    'fullName', 'studentId', 'className', 'faculty', 'major', 'year', 'phone',
    'studentEmail', 'personalEmail', 'gender'
  ]);
  const profileDefaults = Object.freeze({
    faculty: 'Công nghệ Thông tin', major: 'Khoa học Máy tính', gender: 'Nam'
  });
  const keyFields = Object.freeze({ gemini: 'geminiKey', openai: 'openaiKey' });
  const copiedAnswersKey = 'copiedAnswers';
  const actionProgress = Object.freeze({
    fill: 'Đang điền…', clear: 'Đang xóa câu trả lời…', copy: 'Đang sao chép…', paste: 'Đang dán…'
  });

  const fields = [
    ['studentEmail', /\b(?:email sinh vien|mail sinh vien|mail truong|email truong|email hoc vu|student (?:e mail|email|mail)|school (?:e mail|email)|university (?:e mail|email)|edu)\b/, 120],
    ['fullName', /\b(?:ho va ten|ho ten|full name|your name|ten sinh vien|student name|name of student)\b/, 105],
    ['studentId', /\b(?:mssv|ma so sinh vien|ma sinh vien|student id|id sinh vien|student (?:identification|number))\b/, 105],
    ['year', /\b(?:nam hoc|nien khoa|khoa hoc|nam thu|year of study|study year|academic year|graduation year|class year)\b/, 100],
    ['className', /\b(?:ma lop|chi doan|class code|class name|student class)\b/, 100],
    ['major', /\b(?:chuyen nganh|nganh hoc|field of study|program of study)\b/, 100],
    ['faculty', /\b(?:don vi|department|school of|college of)\b/, 95],
    ['phone', /\b(?:so dien thoai|dien thoai|phone number|mobile number|lien he zalo|sdt|s d t)\b/, 100],
    ['personalEmail', /\b(?:email ca nhan|mail ca nhan|personal (?:e mail|email)|gmail)\b/, 95],
    ['gender', /\b(?:gioi tinh|gender|sex)\b/, 90],
    ['phone', /\b(?:phone|mobile|zalo)\b/, 65],
    ['className', /\b(?:lop|class)\b/, 60],
    ['faculty', /\b(?:khoa|faculty)\b/, 60],
    ['major', /\b(?:nganh|major)\b/, 60],
    ['personalEmail', /\b(?:e mail|email)\b/, 55],
    ['fullName', /^(?:name|ten)$/, 55]
  ];

  function clean(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function normalize(value) {
    return clean(value).normalize('NFD').toLowerCase().replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function containsPhrase(text, phrase) {
    return ` ${text} `.includes(` ${phrase} `);
  }

  function formsPage(value) {
    const match = /^https:\/\/docs\.google\.com\/forms\/(?:(?:u\/\d+|a\/[^/?#]+)\/)?d\/(?:e\/)?[^/?#]+\/(viewform|formResponse|viewscore)\/?(?:[?#]|$)/.exec(value ?? '');
    if (!match) return null;
    return match[1] === 'viewscore' ? 'score' : 'response';
  }

  function readConfig(data) {
    const profile = Object.fromEntries(profileFields.map(field => {
      const saved = data.profile?.[field];
      // A null value records that the user cleared a field with a default.
      const value = saved === null ? '' : clean(saved) || profileDefaults[field] || '';
      return [field, field === 'gender' ? genderLabel(value, 'vi') : value];
    }));
    const rules = Array.isArray(data.rules) ? data.rules.map(rule => ({
      keyword: clean(rule?.keyword), value: clean(rule?.value)
    })) : [];
    const provider = data.provider === 'openai' ? 'openai' : defaults.provider;
    return {
      profile,
      rules,
      provider,
      autoFill: data.autoFill === true,
      aiEnabled: data.aiEnabled === true,
      aiReady: data.aiEnabled === true && Boolean(clean(data[keyFields[provider]])),
      autoSubmit: data.autoSubmit === true,
      submitDelay: readDelay(data.submitDelay),
      overwrite: data.overwrite === true
    };
  }

  function readDelay(value) {
    const delay = value === '' || value == null ? NaN : Number(value);
    return Number.isFinite(delay) ? Math.max(0, Math.min(2_147_483_647, Math.round(delay))) : defaults.submitDelay;
  }

  function createMatcher(profile, rules) {
    const custom = rules.map(rule => ({ ...rule, phrase: normalize(rule.keyword) }))
      .filter(rule => rule.phrase && rule.value)
      .sort((a, b) => b.phrase.length - a.phrase.length);

    return title => {
      const question = normalize(title);
      if (!question) return null;

      const rule = custom.find(rule => containsPhrase(question, rule.phrase));
      if (rule) return { field: 'custom', value: rule.value };

      // Survey prompts can mention profile fields without asking for their values.
      if (/^(?:why|how|what do you think|where did|tai sao|vi sao|ly do|cu the|ban nghi|ban danh gia|ban biet)\b/.test(question)) return null;

      let best = null;
      for (const [field, pattern, weight] of fields) {
        const match = pattern.exec(question);
        if (!match) continue;
        const score = weight + (match[0] === question ? 18 : match.index === 0 ? 8 : 0);
        if (!best || score > best.score) best = { field, score };
      }
      if (!best) return null;
      let value = best.field === 'faculty' ? profile.faculty ?? profile.major : profile[best.field];
      if (best.field === 'gender') value = genderLabel(value, containsPhrase(question, 'gioi tinh') ? 'vi' : 'en');
      return { field: best.field, value };
    };
  }

  const genders = new Map([
    ['nam', 'male'], ['male', 'male'], ['man', 'male'],
    ['nu', 'female'], ['female', 'female'], ['woman', 'female'],
    ['khac', 'other'], ['other', 'other'], ['non binary', 'other'],
    ['prefer not to say', 'private'], ['khong muon tiet lo', 'private'], ['khong tiet lo', 'private']
  ]);
  const genderLabels = {
    male: { vi: 'Nam', en: 'Male' }, female: { vi: 'Nữ', en: 'Female' },
    other: { vi: 'Khác', en: 'Other' }, private: { vi: 'Không muốn tiết lộ', en: 'Prefer not to say' }
  };

  function genderOf(label) {
    const exact = genders.get(label);
    if (exact) return exact;
    const concepts = new Set([...genders].filter(([phrase]) => containsPhrase(label, phrase)).map(([, value]) => value));
    return concepts.size === 1 ? [...concepts][0] : undefined;
  }

  function genderLabel(value, language) {
    return genderLabels[genderOf(normalize(value))]?.[language] ?? value;
  }

  function facultyNames(value) {
    const parts = [value, ...value.split(/\s+[-–—]\s+|[()/]/)];
    const prefix = /^(?:khoa(?! hoc\b)|faculty(?: of)?|department(?: of)?|school of|college of) /;
    const names = parts.map(part => normalize(part).replace(prefix, ''));
    return [...new Set(names.filter(Boolean))];
  }

  function initials(name) {
    return name.includes(' ') ? name.split(' ').map(word => word[0]).join('') : '';
  }

  function facultyScore(names, label) {
    const alternatives = facultyNames(label);
    if (names.some(name => alternatives.includes(name))) return 3;
    const acronym = /^[a-z]{2,8}$/;
    const matchesInitials = names.some(name => alternatives.some(alternative =>
      (acronym.test(name) && name === initials(alternative))
      || (acronym.test(alternative) && alternative === initials(name))));
    return matchesInitials ? 2 : 0;
  }

  function matchChoice(choices, value, { gender = false, faculty = false, exact = false } = {}) {
    value = clean(value);
    if (!value) return null;
    const wanted = normalize(value);
    const wantedGender = gender ? genderOf(wanted) : undefined;
    const wantedFaculty = faculty && !exact ? facultyNames(value) : null;
    let best = null;
    let highest = 0;
    for (const choice of choices) {
      let score = 0;
      for (const rawLabel of choice.labels) {
        const label = normalize(rawLabel);
        if (rawLabel === value) score = Math.max(score, 5);
        else if (wanted && label === wanted) score = Math.max(score, 4);
        else if (wantedFaculty) score = Math.max(score, facultyScore(wantedFaculty, rawLabel));
        else if (!exact && wantedGender && genderOf(label) === wantedGender) score = Math.max(score, 2);
        else if (!exact && !gender && wanted.length >= 3 && containsPhrase(label, wanted)) score = Math.max(score, 1);
      }
      if (score > highest) {
        highest = score;
        best = choice;
      } else if (score && score === highest) {
        best = null;
      }
    }
    return best;
  }

  function describeResult(result) {
    if (result.error) return result.error;
    if (result.action === 'copy') return `Đã sao chép ${result.copied} câu trả lời.`;
    if (result.action === 'paste') {
      const summary = `Đã dán ${result.pasted} câu trả lời.`;
      return result.skipped ? `${summary} Bỏ qua ${result.skipped} câu.` : summary;
    }
    if (result.action === 'clear') {
      if (result.partial) return 'Đã xóa văn bản và ô đánh dấu. Dùng nút Xóa biểu mẫu của Google Forms để xóa các lựa chọn còn lại.';
      return 'Đã xóa câu trả lời.';
    }
    const parts = [result.filled ? `Đã điền ${result.filled} câu.` : 'Chưa điền thêm câu nào.'];
    if (result.remaining) parts.push(`Còn ${result.remaining} câu trống.`);
    if (result.dropdownMiss) parts.push(`Không chọn được đáp án cho “${result.dropdownMiss}”.`);
    else if (result.blankTitles?.length) {
      const names = result.blankTitles.map(title => `“${title.length > 56 ? `${title.slice(0, 55)}…` : title}”`);
      parts.push(`Xem lại ${names.join(' và ')}.`);
    }
    if (result.aiError) parts.push(result.aiError);
    if (result.submitDelay !== undefined) parts.push(`Sẽ tự gửi sau ${result.submitDelay} ms.`);
    return parts.join(' ');
  }

  globalThis.UniForm = Object.freeze({
    clean, normalize, defaults, profileFields, profileDefaults, keyFields, copiedAnswersKey, actionProgress, formsPage, readConfig, readDelay,
    createMatcher, matchChoice, describeResult
  });
})();
