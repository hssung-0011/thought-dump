(() => {
  'use strict';

  const DEFAULT_OWNER = 'hssung-0011';
  const DEFAULT_REPO = 'thought-dump-vault';

  const STORAGE_KEYS = {
    CONFIG: 'thought_dump_config_v1',
    QUEUE: 'thought_dump_queue_v1',
    DRAFT: 'thought_dump_draft_v1',
    THEME: 'thought_dump_theme_v1',
  };

  // DOM References
  const el = {
    metaThemeColor: document.getElementById('meta-theme-color'),
    liveMetaStamp: document.getElementById('live-meta-stamp'),
    syncStatusBtn: document.getElementById('sync-status-btn'),
    syncStatusText: document.getElementById('sync-status-text'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    openSettingsBtn: document.getElementById('open-settings-btn'),
    closeSettingsBtn: document.getElementById('close-settings-btn'),
    settingsModal: document.getElementById('settings-modal'),

    onboardingCard: document.getElementById('onboarding-card'),
    onboardingForm: document.getElementById('onboarding-form'),
    setupOwnerInput: document.getElementById('setup-owner-input'),
    setupRepoInput: document.getElementById('setup-repo-input'),
    setupTokenInput: document.getElementById('setup-token-input'),
    onboardingNotice: document.getElementById('onboarding-notice'),
    onboardingSaveBtn: document.getElementById('onboarding-save-btn'),

    captureCard: document.getElementById('capture-card'),
    thoughtInput: document.getElementById('thought-input'),
    interimBar: document.getElementById('interim-bar'),
    interimText: document.getElementById('interim-text'),
    micToggleBtn: document.getElementById('mic-toggle-btn'),
    micBtnLabel: document.getElementById('mic-btn-label'),
    inputModeIndicator: document.getElementById('input-mode-indicator'),
    dumpSubmitBtn: document.getElementById('dump-submit-btn'),
    submitShortcutLabel: document.getElementById('submit-shortcut-label'),

    feedbackToast: document.getElementById('feedback-toast'),
    retryQueueBtn: document.getElementById('retry-queue-btn'),

    settingsForm: document.getElementById('settings-form'),
    settingsOwnerInput: document.getElementById('settings-owner-input'),
    settingsRepoInput: document.getElementById('settings-repo-input'),
    settingsTokenInput: document.getElementById('settings-token-input'),
    settingsNotice: document.getElementById('settings-notice'),
    settingsSaveBtn: document.getElementById('settings-save-btn'),
    clearCredentialsBtn: document.getElementById('clear-credentials-btn'),
    openRepoLink: document.getElementById('open-repo-link'),
    downloadBackupBtn: document.getElementById('download-backup-btn'),
  };

  const state = {
    usedVoiceForCurrentNote: false,
    isListening: false,
    interimTranscript: '',
    isFlushing: false,
    toastTimer: null,
    recognition: null,
  };

  // --- Utilities: Device, Time, UTF-8 Base64 ---

  function detectDevice() {
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
      return navigator.userAgentData.mobile ? 'mobile' : 'pc';
    }
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
      return 'mobile';
    }
    if (window.matchMedia && window.matchMedia('(pointer: coarse) and (max-width: 820px)').matches) {
      return 'mobile';
    }
    return 'pc';
  }

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function formatMonthKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
  }

  function formatTimestamp(date) {
    const yyyy = date.getFullYear();
    const mm = pad2(date.getMonth() + 1);
    const dd = pad2(date.getDate());
    const hh = pad2(date.getHours());
    const min = pad2(date.getMinutes());
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const cleaned = b64.replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function joinSpeechText(existing, addition) {
    const a = (existing || '').trimEnd();
    const b = (addition || '').trim();
    if (!b) return existing || '';
    if (!a) return b;
    return `${a} ${b}`;
  }

  // --- Theme Management (Auto Dark Mode in Bed + Manual Override) ---

  function resolveInitialTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (el.metaThemeColor) {
      el.metaThemeColor.setAttribute('content', theme === 'dark' ? '#161412' : '#f5f1ea');
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    localStorage.setItem(STORAGE_KEYS.THEME, next);
    applyTheme(next);
  }

  // --- Local Storage: Config, Draft, Durable Queue ---

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
      if (!raw) {
        return { owner: DEFAULT_OWNER, repo: DEFAULT_REPO, token: '' };
      }
      const parsed = JSON.parse(raw);
      return {
        owner: (parsed.owner || DEFAULT_OWNER).trim(),
        repo: (parsed.repo || DEFAULT_REPO).trim(),
        token: (parsed.token || '').trim(),
      };
    } catch {
      return { owner: DEFAULT_OWNER, repo: DEFAULT_REPO, token: '' };
    }
  }

  function saveConfig(config) {
    localStorage.setItem(
      STORAGE_KEYS.CONFIG,
      JSON.stringify({
        owner: config.owner.trim(),
        repo: config.repo.trim(),
        token: config.token.trim(),
      })
    );
    updateRepoLinks(config.owner.trim(), config.repo.trim());
  }

  function loadQueue() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.QUEUE);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveQueue(queue) {
    localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(queue));
  }

  function enqueueItem(item) {
    const queue = loadQueue();
    queue.push(item);
    saveQueue(queue);
    updateStatusBadge();
  }

  function removeQueuedIds(idsToRemove) {
    const idSet = new Set(idsToRemove);
    const remaining = loadQueue().filter((item) => !idSet.has(item.id));
    saveQueue(remaining);
    updateStatusBadge();
  }

  function loadDraft() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DRAFT);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function saveDraft() {
    const text = el.thoughtInput.value;
    if (!text) {
      localStorage.removeItem(STORAGE_KEYS.DRAFT);
      return;
    }
    localStorage.setItem(
      STORAGE_KEYS.DRAFT,
      JSON.stringify({
        text,
        usedVoice: state.usedVoiceForCurrentNote,
      })
    );
  }

  function clearDraft() {
    localStorage.removeItem(STORAGE_KEYS.DRAFT);
  }

  // --- UI Feedback & Live Metadata Stamp ---

  function updateLiveMetaStamp() {
    const now = new Date();
    const device = detectDevice();
    const mode = state.usedVoiceForCurrentNote ? 'voice' : 'text';
    el.liveMetaStamp.textContent = `${formatTimestamp(now)} · ${device}`;
    el.inputModeIndicator.textContent = `입력: ${mode}`;
  }

  function updateSubmitButtonState() {
    const hasText =
      el.thoughtInput.value.trim().length > 0 || state.interimTranscript.trim().length > 0;
    el.dumpSubmitBtn.disabled = !hasText;
  }

  function updateRepoLinks(owner, repo) {
    if (el.openRepoLink && owner && repo) {
      el.openRepoLink.href = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    }
  }

  function showToast(message, tone = 'neutral', autoResetMs = 4500) {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    el.feedbackToast.textContent = message;
    if (tone === 'neutral') {
      el.feedbackToast.removeAttribute('data-tone');
    } else {
      el.feedbackToast.setAttribute('data-tone', tone);
    }
    if (autoResetMs > 0) {
      state.toastTimer = setTimeout(() => {
        const queueLen = loadQueue().length;
        if (queueLen > 0) {
          el.feedbackToast.textContent = `임시 보관함에 ${queueLen}개의 생각이 대기 중입니다. 연결 시 자동 저장됩니다.`;
          el.feedbackToast.setAttribute('data-tone', 'warn');
        } else {
          el.feedbackToast.textContent = '생각은 월별 마크다운 문서에 시간순으로 조용히 쌓입니다.';
          el.feedbackToast.removeAttribute('data-tone');
        }
      }, autoResetMs);
    }
  }

  function updateStatusBadge(explicitState, explicitLabel) {
    const config = loadConfig();
    const queueLen = loadQueue().length;

    if (!config.token) {
      el.syncStatusBtn.setAttribute('data-state', 'unconfigured');
      el.syncStatusText.textContent = '열쇠 설정 필요';
      el.onboardingCard.hidden = false;
      el.retryQueueBtn.hidden = true;
      return;
    }

    el.onboardingCard.hidden = true;

    if (explicitState) {
      el.syncStatusBtn.setAttribute('data-state', explicitState);
      el.syncStatusText.textContent = explicitLabel;
      el.retryQueueBtn.hidden = queueLen === 0 || explicitState === 'syncing';
      return;
    }

    if (state.isFlushing) {
      el.syncStatusBtn.setAttribute('data-state', 'syncing');
      el.syncStatusText.textContent = '문서함 기록 중...';
      el.retryQueueBtn.hidden = true;
      return;
    }

    if (queueLen > 0) {
      el.syncStatusBtn.setAttribute('data-state', 'queued');
      el.syncStatusText.textContent = navigator.onLine
        ? `대기 중 ${queueLen}`
        : `오프라인 보관 ${queueLen}`;
      el.retryQueueBtn.hidden = false;
      return;
    }

    el.syncStatusBtn.setAttribute('data-state', 'ready');
    el.syncStatusText.textContent = `dumps/${formatMonthKey(new Date())}.md`;
    el.retryQueueBtn.hidden = true;
  }

  // --- GitHub API Client (Zero-Backend Direct Contents API) ---

  function githubHeaders(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  async function verifyRepositoryAccess({ owner, repo, token }) {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: githubHeaders(token),
    });

    if (res.status === 401) {
      throw new Error('인증 키가 유효하지 않거나 만료되었습니다. 토큰을 다시 확인해 주세요.');
    }
    if (res.status === 404) {
      throw new Error(
        `저장소(${owner}/${repo})를 찾을 수 없거나 토큰에 해당 저장소 권한이 선택되지 않았습니다.`
      );
    }
    if (!res.ok) {
      throw new Error(`GitHub 응답 오류 (HTTP ${res.status})`);
    }
    const data = await res.json();
    if (data.permissions && data.permissions.push === false) {
      throw new Error('읽기 권한만 있습니다. 토큰의 Contents 권한을 Read and write로 설정해 주세요.');
    }
    return data;
  }

  async function fetchMarkdownFile({ owner, repo, token, path }) {
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: githubHeaders(token),
    });

    if (res.status === 404) {
      return { exists: false, sha: null, content: '' };
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`파일 조회 실패 (HTTP ${res.status}): ${errBody.slice(0, 120)}`);
    }

    const data = await res.json();
    if (data.content) {
      return {
        exists: true,
        sha: data.sha,
        content: base64ToUtf8(data.content),
      };
    }

    // Fallback for monthly files > 1MB via Git Blobs API
    if (data.sha) {
      const blobUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(data.sha)}`;
      const blobRes = await fetch(blobUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: githubHeaders(token),
      });
      if (!blobRes.ok) {
        throw new Error(`대용량 파일 조회 실패 (HTTP ${blobRes.status})`);
      }
      const blobData = await blobRes.json();
      return {
        exists: true,
        sha: data.sha,
        content: base64ToUtf8(blobData.content || ''),
      };
    }

    return { exists: true, sha: data.sha, content: '' };
  }

  function formatEntryMarkdown(item) {
    return `## ${item.timestampLabel} [${item.device} · ${item.inputMode}]\n${item.text.trim()}\n`;
  }

  async function appendItemsToMonthFile(config, monthKey, items) {
    const path = `dumps/${monthKey}.md`;
    const encodedPath = path
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const putUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodedPath}`;

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const existing = await fetchMarkdownFile({
        owner: config.owner,
        repo: config.repo,
        token: config.token,
        path,
      });

      const baseContent = existing.exists
        ? existing.content.trimEnd()
        : `# ${monthKey} Thought Dump`;

      const blocks = items.map(formatEntryMarkdown).join('\n');
      const nextContent = `${baseContent}\n\n${blocks}`;

      const first = items[0];
      const commitMessage =
        items.length === 1
          ? `dump: ${first.timestampLabel} [${first.device} · ${first.inputMode}]`
          : `dump: ${items.length} thoughts (${monthKey})`;

      const body = {
        message: commitMessage,
        content: utf8ToBase64(nextContent),
      };
      if (existing.sha) {
        body.sha = existing.sha;
      }

      const putRes = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          ...githubHeaders(config.token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (putRes.ok) {
        return;
      }

      // Retry automatically on SHA conflict when dumping rapidly across devices
      if ((putRes.status === 409 || putRes.status === 422) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        continue;
      }

      if (putRes.status === 401 || putRes.status === 403) {
        throw new Error('GitHub 인증 또는 쓰기 권한 오류입니다. 설정에서 토큰 권한을 확인해 주세요.');
      }

      const errText = await putRes.text().catch(() => '');
      throw new Error(`저장 실패 (HTTP ${putRes.status}): ${errText.slice(0, 120)}`);
    }
  }

  async function flushQueue() {
    if (state.isFlushing) return;
    const config = loadConfig();
    if (!config.token) {
      updateStatusBadge();
      return;
    }

    const queueSnapshot = loadQueue();
    if (queueSnapshot.length === 0) {
      updateStatusBadge();
      return;
    }

    if (!navigator.onLine) {
      updateStatusBadge();
      showToast(
        `오프라인 상태입니다. 임시 보관함(${queueSnapshot.length}개)에 안전하게 저장되어 연결 시 자동 전송됩니다.`,
        'warn',
        0
      );
      return;
    }

    state.isFlushing = true;
    updateStatusBadge('syncing', '문서함 기록 중...');

    try {
      // Group items by monthKey preserving chronological order
      const monthOrder = [];
      const byMonth = new Map();
      for (const item of queueSnapshot) {
        if (!byMonth.has(item.monthKey)) {
          byMonth.set(item.monthKey, []);
          monthOrder.push(item.monthKey);
        }
        byMonth.get(item.monthKey).push(item);
      }

      for (const monthKey of monthOrder) {
        const monthItems = byMonth.get(monthKey);
        await appendItemsToMonthFile(config, monthKey, monthItems);
        removeQueuedIds(monthItems.map((i) => i.id));
      }

      state.isFlushing = false;
      updateStatusBadge();
      showToast(`던지기 완료 · dumps/${monthOrder[monthOrder.length - 1]}.md에 쌓였습니다.`, 'ok');

      // Check if user dumped another thought while network request was in-flight
      if (loadQueue().length > 0) {
        flushQueue();
      }
    } catch (err) {
      state.isFlushing = false;
      const remainingCount = loadQueue().length;
      updateStatusBadge('error', `전송 대기 ${remainingCount}`);
      showToast(
        `${err.message || '네트워크 오류'} — 생각은 기기 내 대기열(${remainingCount}개)에 안전하게 보관 중입니다.`,
        'error',
        0
      );
    }
  }

  // --- Voice Recognition (Web Speech API, Duplicate-Safe Mobile + Desktop) ---

  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  function commitInterimIfNeeded() {
    if (state.interimTranscript.trim()) {
      el.thoughtInput.value = joinSpeechText(el.thoughtInput.value, state.interimTranscript);
      state.interimTranscript = '';
      el.interimText.textContent = '';
      saveDraft();
      updateSubmitButtonState();
    }
  }

  function stopVoiceRecognition() {
    state.isListening = false;
    el.micToggleBtn.setAttribute('data-active', 'false');
    el.micToggleBtn.setAttribute('aria-pressed', 'false');
    el.micBtnLabel.textContent = '마이크';
    el.captureCard.setAttribute('data-listening', 'false');
    el.interimBar.hidden = true;

    commitInterimIfNeeded();

    if (state.recognition) {
      try {
        state.recognition.stop();
      } catch {
        // Ignore already-stopped state
      }
    }
  }

  function startVoiceRecognition() {
    if (!SpeechRecognitionCtor) {
      showToast(
        '이 브라우저는 웹 음성 인식을 지원하지 않습니다. 스마트폰 키보드의 기본 마이크 버튼을 사용해 보세요.',
        'warn',
        6000
      );
      el.thoughtInput.focus();
      return;
    }

    state.usedVoiceForCurrentNote = true;
    state.isListening = true;
    state.interimTranscript = '';
    updateLiveMetaStamp();
    saveDraft();

    el.micToggleBtn.setAttribute('data-active', 'true');
    el.micToggleBtn.setAttribute('aria-pressed', 'true');
    el.micBtnLabel.textContent = '음성 중지';
    el.captureCard.setAttribute('data-listening', 'true');
    el.interimBar.hidden = false;
    el.interimText.textContent = '편하게 말씀하세요. 멈추지 않고 바로 [던지기]를 눌러도 됩니다.';

    launchRecognitionSession();
  }

  function launchRecognitionSession() {
    if (!state.isListening || !SpeechRecognitionCtor) return;

    // Single-utterance + seamless auto-restart avoids Android Chrome cumulative duplication bug
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'ko-KR';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0] ? res[0].transcript : '';
        if (res.isFinal) {
          el.thoughtInput.value = joinSpeechText(el.thoughtInput.value, transcript);
          state.interimTranscript = '';
          saveDraft();
        } else {
          interim += transcript;
        }
      }
      state.interimTranscript = interim;
      el.interimText.textContent =
        interim.trim() || '듣고 있습니다... 다음 문장을 이어서 말씀하세요.';
      updateSubmitButtonState();
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech') {
        // Silence timeout — onend will smoothly restart while state.isListening is true
        return;
      }
      if (event.error === 'aborted') {
        return;
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        stopVoiceRecognition();
        showToast('마이크 권한이 차단되어 있습니다. 브라우저 주소창에서 마이크 권한을 허용해 주세요.', 'error', 7000);
        return;
      }
      stopVoiceRecognition();
      showToast(`음성 인식 중단 (${event.error}) — 스마트폰 키보드 마이크도 사용할 수 있습니다.`, 'warn', 6000);
    };

    recognition.onend = () => {
      commitInterimIfNeeded();
      if (state.isListening) {
        try {
          launchRecognitionSession();
        } catch {
          stopVoiceRecognition();
        }
      }
    };

    state.recognition = recognition;
    try {
      recognition.start();
    } catch {
      stopVoiceRecognition();
    }
  }

  function toggleVoiceRecognition() {
    if (state.isListening) {
      stopVoiceRecognition();
    } else {
      startVoiceRecognition();
    }
  }

  // --- Core Action: Submit Thought Dump ---

  function handleDumpSubmit() {
    if (state.isListening) {
      stopVoiceRecognition();
    } else {
      commitInterimIfNeeded();
    }

    const text = el.thoughtInput.value.trim();
    if (!text) return;

    const now = new Date();
    const item = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAtIso: now.toISOString(),
      monthKey: formatMonthKey(now),
      timestampLabel: formatTimestamp(now),
      device: detectDevice(),
      inputMode: state.usedVoiceForCurrentNote ? 'voice' : 'text',
      text,
    };

    // 1. Persist immediately to durable local queue before clearing input
    enqueueItem(item);

    // 2. Clear input canvas immediately (0.01s Write-Only reset)
    el.thoughtInput.value = '';
    state.interimTranscript = '';
    state.usedVoiceForCurrentNote = false;
    clearDraft();
    updateLiveMetaStamp();
    updateSubmitButtonState();

    // Keep cursor ready on desktop; avoid popping keyboard back up unexpectedly on mobile if desired
    if (detectDevice() === 'pc') {
      el.thoughtInput.focus();
    }

    const config = loadConfig();
    if (!config.token) {
      showToast(
        `임시 보관함에 저장했습니다(${loadQueue().length}개). 위에서 GitHub 인증 키를 연결하면 즉시 문서함에 올라갑니다.`,
        'warn',
        0
      );
      el.setupTokenInput.focus();
      return;
    }

    // 3. Flush asynchronously to GitHub Private Repo
    flushQueue();
  }

  // --- Full Markdown Backup Download ---

  async function handleDownloadAllMarkdown() {
    const config = loadConfig();
    if (!config.token) {
      showToast('먼저 GitHub 인증 키를 연결해 주세요.', 'warn');
      return;
    }

    el.downloadBackupBtn.disabled = true;
    const originalText = el.downloadBackupBtn.textContent;
    el.downloadBackupBtn.textContent = '문서 모으는 중...';

    try {
      const listUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/dumps`;
      const res = await fetch(listUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: githubHeaders(config.token),
      });

      if (res.status === 404) {
        showToast('아직 쌓인 덤프 문서(dumps 폴더)가 없습니다.', 'warn');
        return;
      }
      if (!res.ok) {
        throw new Error(`목록 조회 실패 (HTTP ${res.status})`);
      }

      const items = await res.json();
      const mdFiles = (Array.isArray(items) ? items : [])
        .filter((f) => f.type === 'file' && f.name.endsWith('.md'))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (mdFiles.length === 0) {
        showToast('아직 저장된 마크다운(.md) 기록이 없습니다.', 'warn');
        return;
      }

      const sections = [];
      for (const file of mdFiles) {
        const fetched = await fetchMarkdownFile({
          owner: config.owner,
          repo: config.repo,
          token: config.token,
          path: file.path,
        });
        if (fetched.content.trim()) {
          sections.push(fetched.content.trim());
        }
      }

      const combined = sections.join('\n\n---\n\n') + '\n';
      const blob = new Blob([combined], { type: 'text/markdown;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const today = formatTimestamp(new Date()).slice(0, 10);

      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `thought-dump-all-${today}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);

      showToast(`${mdFiles.length}개월 치 문서를 하나로 묶어 내려받았습니다.`, 'ok');
    } catch (err) {
      showToast(err.message || '백업 다운로드 중 오류가 발생했습니다.', 'error');
    } finally {
      el.downloadBackupBtn.disabled = false;
      el.downloadBackupBtn.textContent = originalText;
    }
  }

  // --- Settings & Onboarding Forms ---

  function populateConfigInputs() {
    const cfg = loadConfig();
    el.setupOwnerInput.value = cfg.owner || DEFAULT_OWNER;
    el.setupRepoInput.value = cfg.repo || DEFAULT_REPO;
    el.setupTokenInput.value = cfg.token || '';

    el.settingsOwnerInput.value = cfg.owner || DEFAULT_OWNER;
    el.settingsRepoInput.value = cfg.repo || DEFAULT_REPO;
    el.settingsTokenInput.value = cfg.token || '';
    updateRepoLinks(cfg.owner || DEFAULT_OWNER, cfg.repo || DEFAULT_REPO);
  }

  function setNotice(noticeEl, message, tone) {
    if (!message) {
      noticeEl.hidden = true;
      noticeEl.textContent = '';
      return;
    }
    noticeEl.hidden = false;
    noticeEl.textContent = message;
    noticeEl.setAttribute('data-tone', tone);
  }

  async function handleSaveCredentials({ owner, repo, token, noticeEl, submitBtn }) {
    const cleanConfig = {
      owner: owner.trim(),
      repo: repo.trim(),
      token: token.trim(),
    };

    submitBtn.disabled = true;
    setNotice(noticeEl, 'GitHub 비공개 문서함 연결을 확인하는 중...', 'ok');

    try {
      await verifyRepositoryAccess(cleanConfig);
      saveConfig(cleanConfig);
      populateConfigInputs();
      setNotice(noticeEl, '연결 완료! 이제 바로 생각을 던질 수 있습니다.', 'ok');
      updateStatusBadge();

      if (loadQueue().length > 0) {
        flushQueue();
      } else {
        showToast('비공개 문서함과 연결되었습니다.', 'ok');
      }
      return true;
    } catch (err) {
      setNotice(noticeEl, err.message || '연결 확인에 실패했습니다.', 'error');
      return false;
    } finally {
      submitBtn.disabled = false;
    }
  }

  function openSettingsModal() {
    populateConfigInputs();
    setNotice(el.settingsNotice, '', 'ok');
    el.settingsModal.hidden = false;
  }

  function closeSettingsModal() {
    el.settingsModal.hidden = true;
  }

  // --- Initialization & Event Listeners ---

  function init() {
    applyTheme(resolveInitialTheme());
    populateConfigInputs();

    // Platform shortcut label
    const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
    el.submitShortcutLabel.textContent = isMac ? '⌘↵' : 'Ctrl+↵';

    // Restore unsent draft if any
    const draft = loadDraft();
    if (draft && draft.text) {
      el.thoughtInput.value = draft.text;
      state.usedVoiceForCurrentNote = Boolean(draft.usedVoice);
    }

    updateLiveMetaStamp();
    updateSubmitButtonState();
    updateStatusBadge();

    // Refresh timestamp display every 15 seconds
    setInterval(updateLiveMetaStamp, 15000);

    // Event bindings
    el.themeToggleBtn.addEventListener('click', toggleTheme);
    el.openSettingsBtn.addEventListener('click', openSettingsModal);
    el.closeSettingsBtn.addEventListener('click', closeSettingsModal);
    el.syncStatusBtn.addEventListener('click', () => {
      if (!loadConfig().token) {
        el.setupTokenInput.focus();
      } else if (loadQueue().length > 0) {
        flushQueue();
      } else {
        openSettingsModal();
      }
    });

    el.settingsModal.addEventListener('click', (e) => {
      if (e.target === el.settingsModal) {
        closeSettingsModal();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.settingsModal.hidden) {
        closeSettingsModal();
      }
    });

    el.thoughtInput.addEventListener('input', () => {
      if (!el.thoughtInput.value.trim() && !state.isListening) {
        state.usedVoiceForCurrentNote = false;
        updateLiveMetaStamp();
      }
      saveDraft();
      updateSubmitButtonState();
    });

    el.thoughtInput.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleDumpSubmit();
      }
    });

    el.micToggleBtn.addEventListener('click', toggleVoiceRecognition);
    el.dumpSubmitBtn.addEventListener('click', handleDumpSubmit);
    el.retryQueueBtn.addEventListener('click', () => flushQueue());
    el.downloadBackupBtn.addEventListener('click', handleDownloadAllMarkdown);

    el.onboardingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await handleSaveCredentials({
        owner: el.setupOwnerInput.value,
        repo: el.setupRepoInput.value,
        token: el.setupTokenInput.value,
        noticeEl: el.onboardingNotice,
        submitBtn: el.onboardingSaveBtn,
      });
      if (ok) {
        el.thoughtInput.focus();
      }
    });

    el.settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await handleSaveCredentials({
        owner: el.settingsOwnerInput.value,
        repo: el.settingsRepoInput.value,
        token: el.settingsTokenInput.value,
        noticeEl: el.settingsNotice,
        submitBtn: el.settingsSaveBtn,
      });
      if (ok) {
        setTimeout(closeSettingsModal, 700);
      }
    });

    el.clearCredentialsBtn.addEventListener('click', () => {
      const cfg = loadConfig();
      saveConfig({ owner: cfg.owner || DEFAULT_OWNER, repo: cfg.repo || DEFAULT_REPO, token: '' });
      populateConfigInputs();
      updateStatusBadge();
      closeSettingsModal();
      showToast('이 기기에서 GitHub 인증 키를 삭제했습니다.', 'warn');
    });

    // Auto-flush offline queue when connectivity returns
    window.addEventListener('online', () => {
      updateStatusBadge();
      if (loadQueue().length > 0) {
        showToast('인터넷이 연결되어 보관 중이던 생각을 전송합니다...', 'neutral');
        flushQueue();
      }
    });

    window.addEventListener('offline', () => {
      updateStatusBadge();
    });

    // Flush any leftover offline items from previous session
    if (loadConfig().token && loadQueue().length > 0 && navigator.onLine) {
      flushQueue();
    }

    // Register Service Worker for instant offline home-screen launch
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Non-fatal in restricted preview environments
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
