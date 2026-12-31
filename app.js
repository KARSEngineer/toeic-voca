(function () {
  "use strict";

  // 원본 PDF는 저장소에 올리지 않는다. 그래서 이 PC에서 열었을 때만 메뉴에 보인다.
  const PDF_FILE = "toeic_30day.pdf";
  const PDF_PAGE = (day) => (day <= 28 ? (day - 1) * 3 + 1 : 82 + (day - 28) * 2);

  const HAS_PDF = ["", "localhost", "127.0.0.1"].includes(location.hostname);

  const C = window.Core;
  const DAYS = C.flatten(window.VOCA, window.VOCA_EX);
  const ALL = DAYS.flatMap((d) => d.items);
  const BY_ID = new Map(ALL.map((x) => [x.id, x]));
  const $ = (id) => document.getElementById(id);

  /* ---------- 저장 ---------- */
  const KEY_PROGRESS = "voca.progress.v1";
  const KEY_UI = "voca.ui.v1";
  let saveFailed = false;

  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      if (!saveFailed) toast("이 브라우저에서는 학습 기록을 저장할 수 없습니다.");
      saveFailed = true;
    }
  }

  let progress = C.cleanProgress(load(KEY_PROGRESS), BY_ID);
  const ui = Object.assign(
    { day: 1, view: "card", filter: "all", shuffle: false, hide: false, front: "en", accent: "en-US", examples: true, auto: false, quizDir: "en", quizCount: "20", at: {} },
    load(KEY_UI)
  );
  if (!DAYS.some((d) => d.day === ui.day)) ui.day = 1;
  if (!ui.at || typeof ui.at !== "object") ui.at = {};

  const today = () => DAYS.find((d) => d.day === ui.day);
  const status = (id) => (progress[id] ? progress[id].s : "");
  const saveUi = () => save(KEY_UI, ui);

  let onCommit = () => {};
  function commit() {
    save(KEY_PROGRESS, progress);
    onCommit();
  }
  function mark(id, s) {
    progress[id] = { s, t: Date.now() };
    commit();
    renderStats();
  }
  // 다른 탭이나 백업 파일의 기록을 합치고, 보고 있던 위치는 그대로 둔 채 표시만 새로 그린다.
  function absorb(theirs) {
    const merged = C.mergeProgress(progress, C.cleanProgress(theirs, BY_ID));
    if (Object.keys(merged).every((id) => merged[id] === progress[id])) return;
    progress = merged;
    save(KEY_PROGRESS, progress);
    renderDays();
    renderStats();
    if (!$("cardView").hidden) renderBadge();
    if (!$("listView").hidden) $("listView").querySelectorAll(".row").forEach(syncRow);
  }

  /* ---------- 작은 도구 ---------- */
  function el(tag, props, ...children) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...children);
    return n;
  }
  function icon(name) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    const use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  function iconButton(name, label, act) {
    const b = el("button", { className: "icon" }, icon(name));
    b.setAttribute("aria-label", label);
    b.dataset.act = act;
    return b;
  }
  function senseNodes(meaning) {
    return C.senses(meaning).map((s) => el("span", {}, ...(s.pos ? [el("span", { className: "pos", textContent: s.pos })] : []), s.text));
  }
  function ask(text, okLabel, act, danger) {
    $("askText").textContent = text;
    $("askOk").textContent = okLabel;
    $("askOk").classList.toggle("danger-fill", Boolean(danger));
    $("askOk").onclick = () => { $("askDialog").close(); act(); };
    $("askDialog").showModal();
  }
  const plainMeaning = (m) => C.senses(m).map((s) => s.text).join(" / ");

  let toastTimer;
  function toast(text) {
    $("toast").textContent = text;
    $("toast").classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("on"), Math.max(2600, text.length * 70)); // 긴 글은 읽을 시간을 더 준다
  }

  /* ---------- 발음, 예문 ---------- */
  const ACCENTS = [["en-US", "미국", "S"], ["en-GB", "영국", "D"], ["en-AU", "호주", "F"]];
  if (!ACCENTS.some(([id]) => id === ui.accent)) ui.accent = "en-US";
  const synth = window.speechSynthesis;
  if (synth) synth.getVoices(); // 일부 브라우저는 첫 호출 뒤에야 목록을 채운다

  // 같은 나라 음성이 여럿이면 자연스러운 것을 고르고, 애플 기기의 장난용 음성은 피한다.
  const GOOD_VOICE = /natural|google|premium|enhanced|samantha|daniel|karen/i;
  const ODD_VOICE = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;
  function pickVoice(voices, accent) {
    const usable = voices.filter((v) => navigator.onLine || v.localService);
    const same = usable.filter((v) => v.lang.replace("_", "-") === accent);
    const plain = same.filter((v) => !ODD_VOICE.test(v.name));
    return plain.find((v) => GOOD_VOICE.test(v.name)) || plain[0] || same[0] || null;
  }
  const missing = new Set();
  function speak(text, accent = ui.accent) {
    if (!synth) return toast("이 브라우저는 음성 재생을 지원하지 않습니다.");
    if (accent !== ui.accent) { ui.accent = accent; saveUi(); } // 자동 발음과 예문은 마지막에 고른 발음을 따른다
    const voices = synth.getVoices();
    const voice = pickVoice(voices, accent);
    if (voices.length && !voice && !missing.has(accent)) {
      missing.add(accent);
      toast(`이 브라우저에 ${ACCENTS.find(([id]) => id === accent)[1]} 음성이 없어 다르게 들릴 수 있습니다. PC에서는 Edge로 열면 세 가지가 모두 나옵니다.`);
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = accent;
    const other = voice || voices.find((v) => v.lang.startsWith("en"));
    if (other) u.voice = other;
    u.rate = 0.88;
    synth.speak(u);
  }
  const say = (word, accent) => speak(C.speakable(word), accent);
  // 예문이 여러 개면 누를 때마다 다음 것을 읽고, 읽는 예문을 화면에 표시한다.
  let lastEx = { x: null, i: -1 };
  function sayExample(x, i) {
    if (!x.ex) return;
    if (i === undefined) i = lastEx.x === x ? (lastEx.i + 1) % x.ex.length : 0;
    lastEx = { x, i };
    speak(x.ex[i][0].replace(/\*/g, ""));
    for (const n of document.querySelectorAll(".ex")) n.classList.toggle("on", n.dataset.id === x.id && Number(n.dataset.i) === i);
  }

  function soundButtons(x, withExample = true) {
    const make = (label, key, title, act) => {
      const b = el("button", { type: "button", className: "sound", title, onclick: act }, icon("sound"), label, el("kbd", { textContent: key }));
      b.setAttribute("aria-label", `${x.word} ${title}`);
      return b;
    };
    return el("div", { className: "sounds" },
      ...ACCENTS.map(([id, label, key]) => make(label, key, `${label} 발음`, () => say(x.word, id))),
      ...(withExample && x.ex ? [make("예문", "G", "예문 듣기", () => { openCard(); sayExample(x); })] : []));
  }
  function exampleNodes(x) {
    if (!x.ex) return [];
    return x.ex.map(([en, ko], i) => {
      const node = el("span", { className: "ex" },
        el("span", { className: "ex-en", lang: "en" }, ...en.split("*").map((part, k) => (k % 2 ? el("b", { textContent: part }) : part))),
        el("span", { className: "ex-ko", textContent: ko }));
      node.dataset.id = x.id;
      node.dataset.i = i;
      return node;
    });
  }

  /* ---------- 상단 진행률 ---------- */
  function count(items) {
    let k = 0, a = 0;
    for (const x of items) {
      const s = status(x.id);
      if (s === "k") k++;
      else if (s === "a") a++;
    }
    return { k, a, n: items.length };
  }
  function dayLabel(d) {
    const c = count(d.items);
    return `Day ${d.day} · ${d.title}` + (c.k ? ` (${Math.max(1, Math.floor((c.k / c.n) * 100))}%)` : "");
  }
  function renderDays() {
    $("day").replaceChildren(...DAYS.map((d) => new Option(dayLabel(d), d.day)));
    $("day").value = ui.day;
  }
  function renderStats() {
    const c = count(today().items);
    $("barKnown").style.width = (c.k / c.n) * 100 + "%";
    $("barAgain").style.width = (c.a / c.n) * 100 + "%";
    $("dayStat").textContent = `외웠음 ${c.k} / ${c.n}`;
    $("allStat").textContent = `전체 ${count(ALL).k.toLocaleString()} / ${ALL.length.toLocaleString()}`;
    $("nAll").textContent = c.n;
    $("nLeft").textContent = c.n - c.k;
    $("nAgain").textContent = c.a;
    const opt = $("day").selectedOptions[0];
    if (opt) opt.textContent = dayLabel(today());
  }

  /* ---------- 화면 전환 ---------- */
  function scope() {
    return today().items.filter((x) => {
      const s = status(x.id);
      return ui.filter === "all" || (ui.filter === "left" ? s !== "k" : s === "a");
    });
  }

  function render() {
    quiz = null;
    for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", b.dataset.view === ui.view);
    for (const b of document.querySelectorAll("[data-filter]")) b.setAttribute("aria-pressed", b.dataset.filter === ui.filter);
    $("shuffle").setAttribute("aria-pressed", ui.shuffle);
    $("shuffle").hidden = ui.view !== "card";
    $("hide").setAttribute("aria-pressed", ui.hide);
    $("examples").setAttribute("aria-pressed", ui.examples);
    $("listTools").hidden = ui.view !== "list";
    $("filters").hidden = false;
    renderStats();
    if (!scope().length) return showEmpty();
    if (ui.view === "card") startCards();
    else if (ui.view === "list") renderList();
    else renderQuizSetup();
  }

  function show(id) {
    for (const v of ["cardView", "listView", "quizView", "message"]) $(v).hidden = v !== id;
  }
  function message(title, text, actions) {
    $("msgTitle").textContent = title;
    $("msgText").textContent = text;
    $("msgActions").replaceChildren(
      ...actions.map(([label, fn], i) => el("button", { className: i ? "secondary" : "primary", textContent: label, onclick: fn }))
    );
    show("message");
  }
  function setFilter(f) { ui.filter = f; saveUi(); render(); }
  function setDay(day) {
    ui.day = day;
    $("day").value = day;
    saveUi();
    render();
  }
  function nextDayAction() {
    const next = DAYS[DAYS.indexOf(today()) + 1];
    return next ? [[`Day ${next.day}로`, () => { ui.filter = "all"; setDay(next.day); }]] : [];
  }
  function showEmpty() {
    const all = ["전체 단어 보기", () => setFilter("all")];
    if (ui.filter === "left") message("이 Day를 모두 외웠습니다", "남은 단어가 없습니다.", [...nextDayAction(), all]);
    else message("다시 볼 단어가 없습니다", "카드에서 ‘다시 보기’를 누르거나 시험에서 틀린 단어가 여기에 모입니다.", [all]);
  }

  /* ---------- 카드 ---------- */
  // 시작할 때의 목록을 그대로 쓴다. 도중에 표시를 바꿔도 순서가 밀리지 않는다.
  let deck = [];
  let at = 0;
  let open = false;

  function startCards(startId) {
    const items = scope();
    deck = ui.shuffle ? C.shuffle(items) : items;
    const saved = deck.findIndex((x) => x.id === (startId || (ui.shuffle ? "" : ui.at[ui.day])));
    at = saved < 0 ? 0 : saved;
    show("cardView");
    renderCard();
  }

  function renderCard() {
    const x = deck[at];
    ui.at[ui.day] = x.id;
    saveUi();
    $("cardSection").textContent = `${x.section} ${x.no}`;
    renderBadge();
    $("front").replaceChildren(face(x, ui.front));
    renderClosed();
    $("cardSound").replaceChildren(soundButtons(x));
    $("counter").textContent = `${at + 1} / ${deck.length}`;
    $("prev").disabled = at === 0;
    if (ui.auto && ui.front === "en") say(x.word);
  }
  function renderBadge() {
    const s = status(deck[at].id);
    $("cardBadge").className = "badge " + s;
    $("cardBadge").textContent = s === "k" ? "외웠음" : s === "a" ? "다시 보기" : "";
  }
  function face(x, side) {
    return side === "en"
      ? el("span", { className: "en", lang: "en", textContent: x.word })
      : el("span", { className: "ko" }, ...senseNodes(x.meaning));
  }
  function flip() {
    const x = deck[at];
    if (open) return renderClosed();
    open = true;
    $("back").replaceChildren(face(x, ui.front === "en" ? "ko" : "en"), ...exampleNodes(x));
    if (ui.auto && ui.front === "ko") say(x.word);
  }
  const openCard = () => { if (!$("cardView").hidden && !open) flip(); };
  function renderClosed() {
    open = false;
    $("back").replaceChildren(el("span", { className: "tip", textContent: ui.front === "en" ? "눌러서 뜻 보기" : "눌러서 영어 보기" }));
  }
  function move(step) {
    if (at + step < 0) return;
    if (at + step >= deck.length) return finishCards();
    at += step;
    renderCard();
  }
  function markCard(s) { mark(deck[at].id, s); move(1); }
  function finishCards() {
    delete ui.at[ui.day];
    saveUi();
    const c = count(today().items);
    const again = c.a ? [[`다시 보기 ${c.a}개 복습`, () => setFilter("again")]] : [];
    message("끝까지 봤습니다", `Day ${ui.day}: 외웠음 ${c.k}개, 다시 보기 ${c.a}개, 표시 안 함 ${c.n - c.k - c.a}개`, [...again, ["처음부터 다시", render], ...nextDayAction()]);
  }

  /* ---------- 목록 ---------- */
  function renderList() {
    const nodes = [];
    for (const section of ["필수", "만점 완성"]) {
      const items = scope().filter((x) => x.section === section);
      if (!items.length) continue;
      nodes.push(el("h2", { className: "sec", textContent: section }), el("ul", { className: "rows" }, ...items.map(row)));
    }
    setRow(null);
    $("listView").classList.toggle("hide-ko", ui.hide);
    $("listView").classList.toggle("no-ex", !ui.examples);
    $("listView").replaceChildren(...nodes);
    show("listView");
  }
  function row(x) {
    const li = el("li", { className: "row" },
      el("span", { className: "no", textContent: x.no }),
      el("div", {}, el("div", { className: "w", lang: "en", textContent: x.word }), el("div", { className: "m" }, ...senseNodes(x.meaning)), ...exampleNodes(x), soundButtons(x)),
      el("div", { className: "acts" }, iconButton("again", `${x.word} 다시 보기`, "a"), iconButton("check", `${x.word} 외웠음`, "k"))
    );
    li.dataset.id = x.id;
    syncRow(li);
    return li;
  }
  function syncRow(li) {
    const s = status(li.dataset.id);
    li.dataset.s = s;
    for (const act of ["a", "k"]) li.querySelector(`[data-act=${act}]`).setAttribute("aria-pressed", s === act);
  }
  $("listView").onclick = (e) => {
    const li = e.target.closest(".row");
    if (!li) return;
    setRow(li);
    if (ui.hide && e.target.closest(".m, .ex-ko")) return li.classList.toggle("show");
    const ex = e.target.closest(".ex");
    if (ex) return sayExample(BY_ID.get(li.dataset.id), Number(ex.dataset.i));
    const b = e.target.closest("[data-act]");
    if (b) markRow(li, b.dataset.act);
  };
  function markRow(li, act) {
    const id = li.dataset.id;
    mark(id, status(id) === act ? "" : act); // 한 번 더 누르면 표시를 지운다
    syncRow(li);
  }
  // 키보드로 다루는 줄. 마우스로 누른 줄에서 이어진다.
  let current = null;
  function setRow(li) {
    if (current) current.removeAttribute("aria-current");
    current = li;
    if (li) li.setAttribute("aria-current", "true");
  }
  function moveRow(step) {
    const rows = [...$("listView").querySelectorAll(".row")];
    const next = rows[rows.indexOf(current) + step] || (current && current.isConnected ? null : rows[0]);
    if (!next) return;
    setRow(next);
    next.scrollIntoView({ block: "nearest" });
  }

  /* ---------- 시험 ---------- */
  let quiz = null;

  function renderQuizSetup() {
    const n = scope().length;
    const dir = select([["en", "영어 보고 뜻 고르기"], ["ko", "뜻 보고 영어 고르기"]], ui.quizDir, (v) => { ui.quizDir = v; saveUi(); });
    const cnt = select([["20", "20문제"], ["50", "50문제"], ["all", "전부"]], ui.quizCount, (v) => { ui.quizCount = v; saveUi(); });
    $("quizView").replaceChildren(
      el("div", { className: "panel" },
        el("h2", { textContent: `Day ${ui.day} 시험` }),
        el("label", { className: "field" }, el("span", { textContent: "방식" }), dir),
        el("label", { className: "field" }, el("span", { textContent: `문제 수 (범위 ${n}개)` }), cnt),
        el("button", { className: "primary wide", textContent: "시험 시작", onclick: () => startQuiz(scope()) }),
        el("p", { className: "hint", textContent: "틀린 단어는 ‘다시 보기’에 자동으로 들어갑니다." })
      )
    );
    show("quizView");
  }
  function select(options, value, onchange) {
    const s = el("select", {}, ...options.map(([v, t]) => new Option(t, v)));
    s.value = value;
    if (s.selectedIndex < 0) s.selectedIndex = 0;
    s.onchange = () => onchange(s.value);
    return s;
  }
  function startQuiz(items) {
    const limit = ui.quizCount === "all" ? items.length : Number(ui.quizCount) || 20;
    quiz = { items: C.shuffle(items).slice(0, limit), i: 0, right: 0, wrong: [], answered: false, dir: ui.quizDir };
    $("filters").hidden = true;
    renderQuestion();
  }
  function renderQuestion() {
    const q = quiz;
    const x = q.items[q.i];
    const en = q.dir === "en";
    q.answered = false;
    q.options = C.choices(x, today().items);
    const prompt = el("div", { className: "q-body" }, face(x, q.dir));
    if (en) prompt.append(soundButtons(x, false));
    q.buttons = q.options.map((o, i) => {
      const b = el("button", { className: "opt", textContent: `${i + 1}. ${en ? plainMeaning(o.meaning) : o.word}`, onclick: () => answer(i) });
      if (!en) b.lang = "en";
      return b;
    });
    q.nextButton = el("button", { className: "primary wide", textContent: q.i + 1 < q.items.length ? "다음 문제" : "결과 보기", disabled: true, onclick: nextQuestion });
    $("quizView").replaceChildren(
      el("div", { className: "panel" },
        el("div", { className: "q-head" },
          el("span", { textContent: `${q.i + 1} / ${q.items.length} · 맞힘 ${q.right}` }),
          el("button", { className: "plain", textContent: "그만하기", onclick: render })),
        prompt,
        el("div", { className: "opts" }, ...q.buttons),
        q.nextButton)
    );
    show("quizView");
    if (ui.auto && en) say(x.word);
  }
  function answer(i) {
    const q = quiz;
    if (!q || q.answered || !q.buttons[i]) return;
    q.answered = true;
    const x = q.items[q.i];
    const ok = q.options[i] === x;
    q.buttons.forEach((b, j) => {
      b.disabled = true;
      if (q.options[j] === x) b.classList.add("ok");
      else if (j === i) b.classList.add("no");
    });
    q.nextButton.disabled = false;
    if (ok) {
      q.right++;
      const here = q.i;
      setTimeout(() => { if (quiz === q && q.i === here) nextQuestion(); }, 650);
    } else {
      q.wrong.push(x);
      mark(x.id, "a");
      q.nextButton.before(...exampleNodes(x));
      q.nextButton.focus();
    }
  }
  function nextQuestion() {
    if (!quiz || !quiz.answered) return;
    quiz.i++;
    if (quiz.i < quiz.items.length) renderQuestion();
    else renderResult();
  }
  function renderResult() {
    const { items, right, wrong } = quiz;
    quiz = null;
    const ok = items.filter((x) => !wrong.includes(x) && status(x.id) !== "k");
    const panel = el("div", { className: "panel" },
      el("h2", { textContent: "시험 결과" }),
      el("p", { className: "score", textContent: `${right} / ${items.length}` }));
    if (wrong.length) panel.append(el("button", { className: "primary wide", textContent: `틀린 ${wrong.length}개 다시 풀기`, onclick: () => startQuiz(wrong) }));
    if (ok.length) {
      panel.append(el("button", {
        className: "secondary wide", textContent: `맞힌 단어 ${ok.length}개를 외웠음으로 표시`,
        onclick: (e) => {
          const t = Date.now();
          for (const x of ok) progress[x.id] = { s: "k", t };
          commit();
          renderStats();
          e.target.disabled = true;
          e.target.textContent = "표시했습니다";
        },
      }));
    }
    panel.append(el("button", { className: "plain wide", textContent: "새 시험", onclick: render }));
    const nodes = [panel];
    if (wrong.length) nodes.push(el("h2", { className: "sec", textContent: "틀린 단어" }), el("ul", { className: "rows" }, ...wrong.map((x) =>
      el("li", { className: "row" }, el("span", { className: "no", textContent: x.no }),
        el("div", {}, el("div", { className: "w", lang: "en", textContent: x.word }), el("div", { className: "m" }, ...senseNodes(x.meaning)))))));
    $("quizView").replaceChildren(...nodes);
    show("quizView");
  }

  $("quizView").onclick = (e) => { // 틀린 뒤에 나오는 예문
    const ex = e.target.closest(".ex");
    if (ex) sayExample(BY_ID.get(ex.dataset.id), Number(ex.dataset.i));
  };

  /* ---------- 검색 ---------- */
  function renderSearch() {
    const q = $("searchInput").value;
    const hits = C.search(ALL, q, 60);
    $("searchResult").replaceChildren(
      ...(hits.length
        ? hits.map((x) => el("button", { className: "hit", onclick: () => goTo(x) },
            el("b", { lang: "en", textContent: x.word }), el("small", { textContent: `Day ${x.day} · ${x.section} ${x.no}` }),
            el("span", { className: "m" }, ...senseNodes(x.meaning))))
        : [el("p", { className: "empty", textContent: q.trim() ? "찾는 단어가 없습니다." : "30일 전체에서 영어와 뜻을 모두 찾습니다." })])
    );
    $("searchResult").scrollTop = 0;
  }
  function goTo(x) {
    $("searchDialog").close();
    ui.view = "card";
    ui.filter = "all";
    ui.at[x.day] = x.id;
    ui.shuffle = false;
    setDay(x.day);
    flip();
  }

  /* ---------- 백업 ---------- */
  function saveFile(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    el("a", { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function exportBackup() {
    const d = new Date();
    const stamp = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    saveFile(`voca-backup-${stamp}.json`, JSON.stringify({ app: "voca", version: 1, progress }));
  }
  async function importBackup(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch { data = null; }
    if (!data || data.app !== "voca") return toast("이 단어장의 백업 파일이 아닙니다.");
    const theirs = C.cleanProgress(data.progress, BY_ID);
    absorb(theirs);
    onCommit();
    render();
    $("menuDialog").close();
    toast(`${Object.keys(theirs).length}개 단어의 기록을 합쳤습니다.`);
  }

  /* ---------- 이벤트 ---------- */
  $("day").onchange = (e) => setDay(Number(e.target.value));
  for (const b of document.querySelectorAll("[data-view]")) b.onclick = () => { ui.view = b.dataset.view; saveUi(); render(); };
  for (const b of document.querySelectorAll("[data-filter]")) b.onclick = () => setFilter(b.dataset.filter);
  $("shuffle").onclick = () => { ui.shuffle = !ui.shuffle; saveUi(); render(); };
  $("hide").onclick = () => { ui.hide = !ui.hide; saveUi(); render(); };
  $("examples").onclick = () => { ui.examples = !ui.examples; saveUi(); render(); };
  $("card").onclick = flip;
  $("prev").onclick = () => move(-1);
  $("next").onclick = () => move(1);
  $("markKnown").onclick = () => markCard("k");
  $("markAgain").onclick = () => markCard("a");

  $("openSearch").onclick = () => { $("searchInput").value = ""; renderSearch(); $("searchDialog").showModal(); $("searchInput").focus(); };
  $("searchInput").oninput = renderSearch;
  $("searchInput").onkeydown = (e) => { // 검색 칸은 첫 Esc에 글자만 지우므로 바로 닫는다
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    $("searchDialog").close();
  };
  const showKeys = () => $("keysDialog").showModal();
  $("openKeys").onclick = showKeys;
  $("menuKeys").onclick = () => { $("menuDialog").close(); showKeys(); };
  $("openMenu").onclick = () => {
    $("frontSide").value = ui.front;
    $("auto").checked = ui.auto;
    $("pdf").hidden = !HAS_PDF;
    $("pdf").href = `${PDF_FILE}#page=${PDF_PAGE(ui.day)}`;
    $("menuDialog").showModal();
  };
  for (const d of document.querySelectorAll("dialog")) {
    d.onclick = (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); };
  }
  $("frontSide").onchange = (e) => { ui.front = e.target.value; saveUi(); if (!$("cardView").hidden) renderCard(); };
  $("auto").onchange = (e) => { ui.auto = e.target.checked; saveUi(); };
  $("exportBtn").onclick = exportBackup;
  $("importBtn").onclick = () => $("importFile").click();
  $("importFile").onchange = (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ""; };
  $("reset").onclick = () => {
    $("menuDialog").close();
    ask(`Day ${ui.day}의 외웠음·다시 보기 표시를 모두 지울까요? 연동된 기기에서도 지워지고, 되돌릴 수 없습니다.`, "지우기", () => {
      const t = Date.now();
      for (const x of today().items) if (status(x.id)) progress[x.id] = { s: "", t };
      commit();
      render();
    }, true);
  };

  // 글자 키는 e.code로 본다. 한글 입력 상태에서도 같은 자리의 키가 그대로 동작한다.
  const SOUND_KEYS = { KeyS: "en-US", KeyD: "en-GB", KeyF: "en-AU" };
  const press = (id) => { if ($(id).offsetParent) $(id).click(); };
  function keyWord() {
    if (!$("cardView").hidden) return deck[at];
    if (!$("listView").hidden) return current && current.isConnected ? BY_ID.get(current.dataset.id) : null;
    // 시험에서는 소리나 예문이 답을 알려 주지 않을 때만
    return quiz && (quiz.dir === "en" || quiz.answered) ? quiz.items[quiz.i] : null;
  }
  function onKey(e) {
    const enter = e.key === " " || e.key === "Enter";
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    const word = keyWord();
    const inCard = !$("cardView").hidden;
    const inList = !$("listView").hidden;

    if (e.key === "?") return showKeys();
    if (e.key === "/") return $("openSearch").click();
    if (SOUND_KEYS[e.code]) return word ? say(word.word, SOUND_KEYS[e.code]) : false;
    if (e.code === "KeyG") {
      if (!word || (quiz && !quiz.answered)) return false;
      openCard();
      return sayExample(word);
    }
    if (inCard) {
      if (enter) return flip();
      if (step && e.key !== "ArrowUp" && e.key !== "ArrowDown") return move(step);
      if (e.key === "1") return markCard("a");
      if (e.key === "2") return markCard("k");
    }
    if (inList) {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") return moveRow(step);
      if (word && enter) return ui.hide ? void current.classList.toggle("show") : false;
      if (word && e.key === "1") return markRow(current, "a");
      if (word && e.key === "2") return markRow(current, "k");
    }
    if (quiz) {
      if (enter) return nextQuestion();
      if (/^[1-4]$/.test(e.key)) return answer(Number(e.key) - 1);
      return false; // 문제를 푸는 중에는 화면을 바꾸는 키를 막는다
    }
    if (enter) {
      const main = document.querySelector("main section:not([hidden]) .primary:not(:disabled)");
      return main ? main.click() : false;
    }
    const views = { KeyJ: "card", KeyK: "list", KeyL: "quiz" };
    if (views[e.code]) return document.querySelector(`[data-view=${views[e.code]}]`).click();
    const filters = { 8: "all", 9: "left", 0: "again" };
    if (filters[e.key]) return setFilter(filters[e.key]);
    if (e.code === "KeyM") return press("shuffle");
    if (e.code === "KeyH") return press("hide");
    if (e.code === "KeyN") return press("examples");
    if (e.code === "BracketLeft" || e.code === "BracketRight") {
      const d = DAYS[DAYS.indexOf(today()) + (e.code === "BracketLeft" ? -1 : 1)];
      return d ? setDay(d.day) : undefined;
    }
    return false;
  }
  // 마우스로 누른 버튼이나 고른 목록에는 초점이 남는다. 그대로 두면 Space가 카드를 뒤집지 않고 그 버튼을 다시 누른다.
  // 그래서 Tab으로 옮겨 온 경우에만 초점이 있는 버튼이 키를 처리한다.
  let tabbed = false;
  document.addEventListener("pointerdown", () => { tabbed = false; }, true);
  document.addEventListener("change", (e) => {
    if (!tabbed && e.target.matches("header select, main select") && matchMedia("(pointer: fine)").matches) e.target.blur();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab") tabbed = true;
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
    if (e.target.closest("input, select, textarea")) return;
    if (e.repeat && !e.key.startsWith("Arrow")) return; // 키를 누르고 있어도 표시나 발음은 한 번만
    if ((e.key === " " || e.key === "Enter") && e.target.closest("button, a")) {
      if (tabbed) return;
      e.target.blur();
    }
    if (onKey(e) !== false) e.preventDefault();
  });

  // 다른 탭에서 바꾼 기록을 받아서, 이 탭의 옛 기록으로 덮어쓰지 않게 한다.
  window.addEventListener("storage", (e) => { if (e.key === KEY_PROGRESS) absorb(load(KEY_PROGRESS)); });

  /* ---------- 설치, 오프라인 ---------- */
  let installEvent;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; $("install").hidden = false; });
  window.addEventListener("appinstalled", () => { $("install").hidden = true; });
  $("install").onclick = () => { $("menuDialog").close(); installEvent.prompt(); $("install").hidden = true; };
  if (/^https?:$/.test(location.protocol) && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

  renderDays();
  render();

  window.Voca = {
    progress: () => progress,
    absorb,
    toast,
    ask,
    onCommit: (fn) => { onCommit = fn; },
  };
})();
