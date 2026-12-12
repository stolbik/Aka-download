(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const LS = {
    account: "aka.account.v1",
    session: "aka.session.v1",
    fails: "aka.loginFails.v1",
    chat: "aka.chat.v1",
    voice: "aka.voice.v1",
    bugCooldown: "aka.bugCooldown.v1",
  };
  const SESSION_MS = 30 * 60 * 1000;
  const MAX_CHAT = 100;
  const CHAT_LIMIT = 20;
  const CHAT_WINDOW_MS = 60 * 1000;
  const BUG_COOLDOWN_MS = 60 * 1000;

  const state = {
    account: null,
    user: null,
    chat: [],
    numberGame: null,
    rpsActive: false,
    lastChatTimes: [],
    voice: false,
    busy: false,
    recognition: null,
    recording: false,
  };

  const els = {
    chatLog: $("#chat-log"),
    chatForm: $("#chat-form"),
    chatInput: $("#chat-input"),
    chatStatus: $("#chat-status"),
    chatMic: $("#chat-mic"),
    chatVoice: $("#chat-voice"),
    chatClear: $("#chat-clear"),
    bugForm: $("#bug-form"),
    bugWhat: $("#bug-what"),
    bugSteps: $("#bug-steps"),
    bugContact: $("#bug-contact"),
    bugExtra: $("#bug-extra"),
    bugResult: $("#bug-result"),
    tabLogin: $("#tab-login"),
    tabRegister: $("#tab-register"),
    loginForm: $("#login-form"),
    registerForm: $("#register-form"),
    loginName: $("#login-name"),
    loginPassword: $("#login-password"),
    loginResult: $("#login-result"),
    registerName: $("#register-name"),
    registerPassword: $("#register-password"),
    registerPassword2: $("#register-password2"),
    registerResult: $("#register-result"),
    accountGuest: $("#account-guest"),
    accountUser: $("#account-user"),
    accountName: $("#account-name"),
    accountAvatar: $("#account-avatar"),
    accountSince: $("#account-since"),
    accountMessages: $("#account-messages"),
    accountVoice: $("#account-voice"),
    accountLogout: $("#account-logout"),
    accountDelete: $("#account-delete"),
  };

  const CHAT_IDLE = "Демо-режим. Ответы — локально, микрофон — силами браузера.";

  // ——— Хранилище ———

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function removeKey(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Хранилище может быть недоступно — это не критично.
    }
  }

  function randomBytes(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
  }

  function toBase64(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function fromBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function derivePassword(password, salt) {
    if (!window.crypto?.subtle) {
      throw new Error("crypto-unavailable");
    }
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: fromBase64(salt),
        iterations: 120000,
        hash: "SHA-256",
      },
      key,
      256,
    );
    return toBase64(new Uint8Array(bits));
  }

  function safeEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    let result = 0;
    for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return result === 0;
  }

  // ——— Аккаунт ———

  function loadAccount() {
    const account = readJSON(LS.account, null);
    if (!account || typeof account.name !== "string" || typeof account.hash !== "string" || typeof account.salt !== "string") {
      return null;
    }
    return account;
  }

  function loadSession() {
    const session = readJSON(LS.session, null);
    if (!session || typeof session.name !== "string" || typeof session.until !== "number" || session.until <= Date.now()) {
      removeKey(LS.session);
      return null;
    }
    return session;
  }

  function touchSession() {
    if (!state.user) return;
    writeJSON(LS.session, { name: state.user.name, until: Date.now() + SESSION_MS });
  }

  function setFormResult(element, text, kind = "") {
    if (!element) return;
    element.textContent = text;
    element.className = `form-result ${kind}`.trim();
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date(timestamp));
    } catch {
      return "";
    }
  }

  function renderAccount() {
    const loggedIn = Boolean(state.user);
    els.accountGuest.hidden = loggedIn;
    els.accountUser.hidden = !loggedIn;
    if (!loggedIn) return;

    const name = state.user.name;
    els.accountName.textContent = name;
    els.accountAvatar.textContent = name.slice(0, 1).toUpperCase() || "А";
    els.accountSince.textContent = `В кабинете с ${formatDate(state.user.createdAt)}`;
    els.accountMessages.textContent = String(state.chat.length);
    els.accountVoice.checked = state.voice;
    els.chatVoice.setAttribute("aria-pressed", String(state.voice));
    els.chatVoice.textContent = `Озвучка: ${state.voice ? "вкл" : "выкл"}`;
  }

  function updateMessageCount() {
    if (state.user) els.accountMessages.textContent = String(state.chat.length);
  }

  function loadChatForUser() {
    const saved = readJSON(LS.chat, []);
    state.chat = Array.isArray(saved)
      ? saved
          .filter((message) => message && (message.role === "user" || message.role === "aka") && typeof message.text === "string")
          .slice(-MAX_CHAT)
      : [];
    if (!state.chat.length) {
      state.chat.push({ role: "aka", text: welcomeText(), at: Date.now() });
    }
  }

  function welcomeText() {
    const name = state.user ? `, ${state.user.name}` : "";
    return `Привет${name}! Я Ака. Это демо-чат на сайте: отвечаю без интернета и не отправляю сообщения на сервер. Напиши «что ты умеешь», «угадай число» или «камень ножницы бумага».`;
  }

  function initChat() {
    if (state.user) loadChatForUser();
    else state.chat = [{ role: "aka", text: welcomeText(), at: Date.now() }];
    state.numberGame = null;
    state.rpsActive = false;
    renderChat();
    updateMessageCount();
  }

  function enterAccount(account) {
    state.account = account;
    state.user = account;
    touchSession();
    initChat();
    renderAccount();
  }

  function leaveAccount() {
    removeKey(LS.session);
    state.user = null;
    initChat();
    renderAccount();
    showTab("login");
  }

  function loginFailure() {
    const record = readJSON(LS.fails, { count: 0, until: 0 });
    const count = Number(record.count) || 0;
    if (count + 1 >= 5) {
      writeJSON(LS.fails, { count: 0, until: Date.now() + 60 * 1000 });
      setFormResult(els.loginResult, "Слишком много попыток. Вход заблокирован на минуту.", "err");
      return;
    }
    writeJSON(LS.fails, { count: count + 1, until: 0 });
    setFormResult(els.loginResult, `Неверное имя или пароль. Осталось попыток: ${4 - count}.`, "err");
  }

  async function handleRegister(event) {
    event.preventDefault();
    const name = els.registerName.value.trim();
    const password = els.registerPassword.value;
    const repeat = els.registerPassword2.value;

    if (loadAccount()) {
      setFormResult(els.registerResult, "Аккаунт уже создан в этом браузере. Войди или удали его.", "err");
      return;
    }
    if (name.length < 2 || name.length > 30) {
      setFormResult(els.registerResult, "Имя должно быть от 2 до 30 символов.", "err");
      return;
    }
    if (password.length < 8) {
      setFormResult(els.registerResult, "Пароль должен быть не короче 8 символов.", "err");
      return;
    }
    if (password !== repeat) {
      setFormResult(els.registerResult, "Пароли не совпадают.", "err");
      return;
    }

    try {
      const salt = toBase64(randomBytes(16));
      const hash = await derivePassword(password, salt);
      const account = { name, salt, hash, createdAt: Date.now(), version: 1 };
      if (!writeJSON(LS.account, account)) {
        setFormResult(els.registerResult, "Браузер запретил локальное хранилище. Разреши его для сайта.", "err");
        return;
      }
      removeKey(LS.fails);
      els.registerForm.reset();
      enterAccount(account);
      setFormResult(els.loginResult, "Аккаунт создан. Добро пожаловать!", "ok");
    } catch {
      setFormResult(els.registerResult, "Не удалось защитить пароль: браузер не поддерживает Web Crypto.", "err");
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    const account = loadAccount();
    if (!account) {
      setFormResult(els.loginResult, "Аккаунта пока нет. Создай его во вкладке «Регистрация».", "err");
      return;
    }

    const lock = readJSON(LS.fails, { count: 0, until: 0 });
    if (lock.until && lock.until > Date.now()) {
      const seconds = Math.ceil((lock.until - Date.now()) / 1000);
      setFormResult(els.loginResult, `Вход заблокирован. Попробуй через ${seconds} с.`, "err");
      return;
    }

    const name = els.loginName.value.trim();
    const password = els.loginPassword.value;
    if (name.toLowerCase() !== account.name.toLowerCase()) {
      loginFailure();
      return;
    }

    try {
      const hash = await derivePassword(password, account.salt);
      if (!safeEqual(hash, account.hash)) {
        loginFailure();
        return;
      }
      removeKey(LS.fails);
      els.loginForm.reset();
      enterAccount(account);
      setFormResult(els.loginResult, "Вход выполнен.", "ok");
    } catch {
      setFormResult(els.loginResult, "Не удалось проверить пароль: браузер не поддерживает Web Crypto.", "err");
    }
  }

  function handleDeleteAccount() {
    if (!state.user) return;
    const confirmed = window.confirm("Удалить локальный аккаунт и всю историю чата? Это необратимо.");
    if (!confirmed) return;
    removeKey(LS.account);
    removeKey(LS.session);
    removeKey(LS.chat);
    removeKey(LS.fails);
    removeKey(LS.voice);
    state.account = null;
    state.user = null;
    state.voice = false;
    initChat();
    renderAccount();
    updateVoiceUI();
    showTab("login");
    setFormResult(els.loginResult, "Аккаунт удалён. Данные стёрты из браузера.", "ok");
    setFormResult(els.registerResult, "", "");
  }

  // ——— Чат ———

  function setChatStatus(text) {
    els.chatStatus.textContent = text;
  }

  function renderChat() {
    els.chatLog.replaceChildren();
    for (const message of state.chat) {
      const row = document.createElement("div");
      row.className = `msg ${message.role === "user" ? "user" : "aka"}`;
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      bubble.textContent = message.text;
      row.append(bubble);
      els.chatLog.append(row);
    }
    requestAnimationFrame(() => {
      els.chatLog.scrollTop = els.chatLog.scrollHeight;
    });
  }

  function addMessage(role, text) {
    state.chat.push({ role, text, at: Date.now() });
    if (state.chat.length > MAX_CHAT) state.chat = state.chat.slice(-MAX_CHAT);
    renderChat();
    if (state.user) writeJSON(LS.chat, state.chat);
    updateMessageCount();
  }

  function chatAllowed() {
    const now = Date.now();
    state.lastChatTimes = state.lastChatTimes.filter((time) => now - time < CHAT_WINDOW_MS);
    if (state.lastChatTimes.length >= CHAT_LIMIT) return false;
    state.lastChatTimes.push(now);
    return true;
  }

  function normalize(text) {
    return text
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const NUMBER_WORDS = {
    ноль: 0,
    нуль: 0,
    один: 1,
    одна: 1,
    одну: 1,
    два: 2,
    две: 2,
    три: 3,
    четыре: 4,
    пять: 5,
    шесть: 6,
    семь: 7,
    восемь: 8,
    девять: 9,
    десять: 10,
    одиннадцать: 11,
    двенадцать: 12,
    тринадцать: 13,
    четырнадцать: 14,
    пятнадцать: 15,
    шестнадцать: 16,
    семнадцать: 17,
    восемнадцать: 18,
    девятнадцать: 19,
    двадцать: 20,
    тридцать: 30,
    сорок: 40,
    пятьдесят: 50,
    шестьдесят: 60,
    семьдесят: 70,
    восемьдесят: 80,
    девяносто: 90,
    сто: 100,
  };

  function parseNumber(text) {
    const digits = text.match(/\d{1,3}/);
    if (digits) {
      const value = Number(digits[0]);
      if (value >= 1 && value <= 100) return value;
    }
    const tokens = text.split(" ");
    for (let i = 0; i < tokens.length; i++) {
      const value = NUMBER_WORDS[tokens[i]];
      if (value === undefined) continue;
      if ([20, 30, 40, 50, 60, 70, 80, 90].includes(value)) {
        const next = NUMBER_WORDS[tokens[i + 1]];
        if (next !== undefined && next >= 1 && next <= 9) return value + next;
      }
      return value;
    }
    return null;
  }

  function isStop(text) {
    return (
      text === "стоп" ||
      text.includes("стоп игра") ||
      text === "хватит" ||
      text.includes("закончи игру") ||
      text === "выход"
    );
  }

  function startNumber() {
    state.numberGame = {
      secret: 1 + Math.floor(Math.random() * 100),
      low: 1,
      high: 100,
      attempts: 0,
    };
    state.rpsActive = false;
    return "Загадала число от 1 до 100. Называй варианты, а я скажу «больше» или «меньше». Можно попросить «подсказку» или сказать «стоп игра».";
  }

  function playNumber(text) {
    const game = state.numberGame;
    if (!game) return null;

    if (text.includes("подсказ")) {
      const parity = game.secret % 2 === 0 ? "чётное" : "нечётное";
      return `Подсказка: моё число ${parity}. Диапазон сейчас от ${game.low} до ${game.high}.`;
    }

    const guess = parseNumber(text);
    if (guess === null) return null;

    if (guess < game.low || guess > game.high) {
      return `Это число вне диапазона. Сейчас от ${game.low} до ${game.high}.`;
    }

    game.attempts += 1;
    if (guess === game.secret) {
      const attempts = game.attempts;
      state.numberGame = null;
      return `Угадала! Это ${guess}. Попыток: ${attempts}. Напиши «угадай число», чтобы сыграть ещё.`;
    }
    if (guess < game.secret) {
      game.low = Math.max(game.low, guess + 1);
      return `Больше. Теперь от ${game.low} до ${game.high}.`;
    }
    game.high = Math.min(game.high, guess - 1);
    return `Меньше. Теперь от ${game.low} до ${game.high}.`;
  }

  const RPS_NAMES = ["камень", "ножницы", "бумага"];

  function rpsChoice(text) {
    if (text.includes("камен") || text.includes("камн")) return 0;
    if (text.includes("ножниц")) return 1;
    if (text.includes("бумаг")) return 2;
    return null;
  }

  function playRps(text) {
    const user = rpsChoice(text);
    if (user === null) return null;
    const aka = Math.floor(Math.random() * 3);
    let result;
    if (user === aka) {
      result = `Ничья: оба выбрали ${RPS_NAMES[user]}.`;
    } else if ((user - aka + 3) % 3 === 1) {
      result = `Я выиграла: ${RPS_NAMES[aka]} бьёт ${RPS_NAMES[user]}.`;
    } else {
      result = `Ты выиграл: ${RPS_NAMES[user]} бьёт ${RPS_NAMES[aka]}.`;
    }
    return `${result} Скажи новый ход или «стоп игра».`;
  }

  function startRps() {
    state.rpsActive = true;
    state.numberGame = null;
    return "Играем в камень, ножницы, бумага. Назови свой ход.";
  }

  function isGreeting(text) {
    return [
      "привет",
      "приветик",
      "приветствую",
      "здравствуй",
      "здравствуйте",
      "хай",
      "доброе утро",
      "добрый день",
      "добрый вечер",
    ].includes(text);
  }

  function akaReply(raw) {
    const text = normalize(raw)
      .replace(/^ака\s+/, "")
      .replace(/\s+ака$/, "");
    if (!text) return "Напиши что-нибудь — я попробую помочь.";

    if (state.numberGame) {
      const result = playNumber(text);
      if (result) return result;
      if (isStop(text)) {
        const secret = state.numberGame.secret;
        state.numberGame = null;
        return `Игра окончена. Я загадывала ${secret}. Напиши «угадай число», чтобы сыграть ещё.`;
      }
    }

    if (state.rpsActive) {
      if (isStop(text)) {
        state.rpsActive = false;
        return "Игра окончена. Напиши «камень ножницы бумага», чтобы сыграть ещё.";
      }
      const result = playRps(text);
      if (result) return result;
    }

    if (/(угадай|загадай|угадать)\s+число/.test(text) || text.includes("игра в числа") || text.includes("числовая игра")) {
      return startNumber();
    }

    if (
      (text.includes("камень") && text.includes("ножниц")) ||
      (text.includes("ножницы") && text.includes("бумага"))
    ) {
      return startRps();
    }

    if (text === "сыграем" || text.includes("поигра") || text.includes("сыгра") || text.includes("во что")) {
      return "Могу сыграть в «Угадай число» или «Камень, ножницы, бумага». Напиши «угадай число» или «камень ножницы бумага».";
    }

    if (isGreeting(text)) {
      const name = state.user ? `, ${state.user.name}` : "";
      return `Привет${name}! Чем займёмся? Могу сыграть в игру или рассказать, что умею.`;
    }

    if (text.includes("как дела") || text.includes("как ты") || text.includes("как настроение")) {
      return "У меня всё хорошо: я же программа. А у тебя как дела?";
    }

    if (text.includes("что ты умеешь") || text.includes("что можешь") || text.includes("кто ты") || text.includes("расскажи о себе")) {
      return "Я Ака. В приложении открываю приложения, ставлю будильник, таймер и напоминания, веду заметки и покупки, считаю, играю и смотрю в камеру. Здесь, на сайте, пока демо-чат. Публичного релиза ещё не было — сначала исправляем баги.";
    }

    if (text.includes("как тебя зовут") || text.includes("твое имя")) {
      return "Меня зовут Ака.";
    }

    if (text.includes("сколько времени") || text.includes("который час")) {
      return `Сейчас ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}.`;
    }

    if (text.includes("какое число") || text.includes("какая дата") || text.includes("какой сегодня день")) {
      return `Сегодня ${new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`;
    }

    if (text === "спасибо" || text.includes("благодарю")) {
      return "Пожалуйста! Рада помочь.";
    }

    if (text === "пока" || text.includes("до свидания") || text.includes("прощай")) {
      return "До связи! Возвращайся.";
    }

    if (text.includes("баг") || text.includes("ошибка") || text.includes("не работает")) {
      return "Напиши в разделе «Баги» — там можно открыть репорт на GitHub. Это лучший способ помочь проекту.";
    }

    if (text.includes("релиз") || text.includes("скачать") || text.includes("apk") || text.includes("апк")) {
      return "Публичного релиза ещё не было: сейчас много багов. Как только сборка будет готова, она появится на этой странице.";
    }

    if (text.includes("пароль") || text.includes("аккаунт") || text.includes("кабинет")) {
      return "Личный кабинет хранится только в этом браузере. Пароль хешируется, на сервер ничего не уходит. Подробнее — в разделе «Защита».";
    }

    if (text.includes("защита") || text.includes("безопасность")) {
      return "На сайте включена строгая CSP, пароль хранится как PBKDF2-хеш, а чат и аккаунт не покидают браузер. Подробнее — в разделе «Защита».";
    }

    if (text.includes("помощь") || text.includes("что писать") || text.includes("примеры")) {
      return "Попробуй: «привет», «что ты умеешь», «угадай число», «камень ножницы бумага», «сколько времени» или «как тебя зовут».";
    }

    return "Я пока демо на сайте. В приложении я умею больше. Попробуй «что ты умеешь», «угадай число» или «камень ножницы бумага».";
  }

  function handleChatSubmit(event) {
    event.preventDefault();
    if (state.busy) return;

    const raw = els.chatInput.value.trim();
    if (!raw) return;
    const text = raw.slice(0, 300);
    if (!chatAllowed()) {
      addMessage("aka", "Слишком много сообщений подряд. Подожди минуту и продолжим.");
      return;
    }

    addMessage("user", text);
    els.chatInput.value = "";
    els.chatInput.focus();
    touchSession();

    state.busy = true;
    const submit = els.chatForm.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    setChatStatus("Ака печатает…");

    const reply = akaReply(text);
    const delay = 300 + Math.min(reply.length * 8, 700);
    window.setTimeout(() => {
      addMessage("aka", reply);
      speak(reply);
      setChatStatus(CHAT_IDLE);
      state.busy = false;
      if (submit) submit.disabled = false;
    }, delay);
  }

  // ——— Голос ———

  function updateVoiceUI() {
    els.chatVoice.setAttribute("aria-pressed", String(state.voice));
    els.chatVoice.textContent = `Озвучка: ${state.voice ? "вкл" : "выкл"}`;
    els.accountVoice.checked = state.voice;
  }

  function toggleVoice() {
    state.voice = !state.voice;
    writeJSON(LS.voice, state.voice);
    updateVoiceUI();
    if (state.voice) speak("Озвучка включена.");
  }

  function speak(text) {
    if (!state.voice || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 400));
      utterance.lang = "ru-RU";
      utterance.rate = 1;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Озвучка не критична.
    }
  }

  function initSpeechRecognition() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      els.chatMic.hidden = true;
      return;
    }

    const recognition = new Recognition();
    recognition.lang = "ru-RU";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;
    state.recognition = recognition;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        els.chatInput.value = transcript;
        els.chatForm.requestSubmit();
      }
    };

    recognition.onerror = (event) => {
      state.recording = false;
      els.chatMic.classList.remove("recording");
      setChatStatus(
        event.error === "not-allowed"
          ? "Браузер не дал доступ к микрофону."
          : "Не удалось распознать голос. Попробуй ещё раз.",
      );
    };

    recognition.onend = () => {
      state.recording = false;
      els.chatMic.classList.remove("recording");
    };

    els.chatMic.addEventListener("click", () => {
      if (state.recording) {
        recognition.stop();
        return;
      }
      try {
        recognition.start();
        state.recording = true;
        els.chatMic.classList.add("recording");
        setChatStatus("Слушаю…");
      } catch {
        setChatStatus("Микрофон уже занят. Подожди секунду.");
      }
    });
  }

  // ——— Баг-репорт ———

  function setBugResult(text, kind = "", url = "") {
    els.bugResult.replaceChildren();
    els.bugResult.className = `form-result ${kind}`.trim();
    if (!url) {
      els.bugResult.textContent = text;
      return;
    }
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = text;
    els.bugResult.append(link);
  }

  function handleBugSubmit(event) {
    event.preventDefault();

    if (els.bugExtra.value) {
      setBugResult("Спасибо! Репорт принят.", "ok");
      els.bugForm.reset();
      return;
    }

    const what = els.bugWhat.value.trim();
    const steps = els.bugSteps.value.trim();
    const contact = els.bugContact.value.trim();

    if (what.length < 10) {
      setBugResult("Опиши ошибку чуть подробнее — хотя бы 10 символов.", "err");
      return;
    }

    const last = Number(readJSON(LS.bugCooldown, 0)) || 0;
    if (Date.now() - last < BUG_COOLDOWN_MS) {
      setBugResult("Слишком часто. Подожди минуту перед новым репортом.", "err");
      return;
    }

    const title = `Баг: ${what.slice(0, 80)}`;
    const body = [
      "**Что случилось**",
      what,
      "",
      "**Как повторить**",
      steps || "—",
      "",
      "**Контакт**",
      contact || "—",
      "",
      `_Отправлено с сайта Аки, ${new Date().toLocaleString("ru-RU")}._`,
    ].join("\n");

    const url = `https://github.com/stolbik/Aka-download/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;

    writeJSON(LS.bugCooldown, Date.now());
    const opened = window.open(url, "_blank");
    if (opened) opened.opener = null;

    if (opened) {
      setBugResult("Открыл GitHub в новой вкладке. Проверь текст и нажми «Submit new issue».", "ok");
      els.bugForm.reset();
    } else {
      setBugResult("Браузер заблокировал окно. Открой репорт вручную:", "err", url);
    }
  }

  // ——— Вкладки ———

  function showTab(which) {
    const login = which === "login";
    els.tabLogin.classList.toggle("active", login);
    els.tabRegister.classList.toggle("active", !login);
    els.tabLogin.setAttribute("aria-selected", String(login));
    els.tabRegister.setAttribute("aria-selected", String(!login));
    els.loginForm.hidden = !login;
    els.registerForm.hidden = login;
  }

  // ——— Запуск ———

  function init() {
    state.voice = readJSON(LS.voice, false) === true;
    state.account = loadAccount();
    const session = loadSession();
    if (state.account && session && state.account.name.toLowerCase() === session.name.toLowerCase()) {
      state.user = state.account;
    } else if (session) {
      removeKey(LS.session);
    }

    initChat();
    renderAccount();
    updateVoiceUI();
    initSpeechRecognition();

    els.chatForm.addEventListener("submit", handleChatSubmit);
    els.chatClear.addEventListener("click", () => {
      if (!window.confirm("Очистить историю чата?")) return;
      state.chat = [];
      state.numberGame = null;
      state.rpsActive = false;
      addMessage("aka", welcomeText());
    });
    els.chatVoice.addEventListener("click", toggleVoice);

    els.tabLogin.addEventListener("click", () => showTab("login"));
    els.tabRegister.addEventListener("click", () => showTab("register"));
    els.loginForm.addEventListener("submit", handleLogin);
    els.registerForm.addEventListener("submit", handleRegister);
    els.accountLogout.addEventListener("click", leaveAccount);
    els.accountDelete.addEventListener("click", handleDeleteAccount);
    els.accountVoice.addEventListener("change", () => {
      state.voice = els.accountVoice.checked;
      writeJSON(LS.voice, state.voice);
      updateVoiceUI();
      if (state.voice) speak("Озвучка включена.");
    });

    els.bugForm.addEventListener("submit", handleBugSubmit);
  }

  init();
})();
