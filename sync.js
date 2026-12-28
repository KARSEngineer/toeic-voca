// 기기 간 연동. 같은 연동 코드를 넣은 기기들이 Firebase Realtime Database 한 곳을 함께 본다.
// 연동 코드(저장소 주소와 비밀 키)는 기기에만 저장하고, 이 파일이나 저장소에는 적지 않는다.
// 같은 단어는 더 최근에 바꾼 기기의 표시가 남는다.
(function () {
  "use strict";
  const V = window.Voca;
  const $ = (id) => document.getElementById(id);
  const STORE = "voca.sync.v1";
  const CODE = /([a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:firebasedatabase\.app|firebaseio\.com))\/([A-Za-z0-9_-]{32,128})(?![A-Za-z0-9_-])/;

  const TEXT = {
    off: "연동하지 않으면 학습 기록이 이 기기에만 남습니다. 연동된 기기에서 ‘연동 링크 복사’로 받은 링크를 붙여넣으세요.",
    wait: "연결하는 중입니다.",
    ok: "연동 중입니다. 외웠음·다시 보기 표시가 다른 기기에도 바로 반영됩니다.",
    late: "지금은 연결되지 않아 이 기기에만 저장하고 있습니다. 연결되면 자동으로 합칩니다.",
    bad: "연동 코드가 맞지 않아 멈췄습니다. 연동을 끊고 링크를 다시 붙여넣어 주세요. 기록은 이 기기에 그대로 있습니다.",
  };

  function parse(text) {
    const m = CODE.exec(String(text || ""));
    return m ? { host: m[1], key: m[2] } : null;
  }
  function stored() {
    try { return parse(localStorage.getItem(STORE)); } catch { return null; }
  }
  const same = (a, b) => Boolean(a && b && a.host === b.host && a.key === b.key);

  // Firebase 키에는 . $ # [ ] / 를 쓸 수 없어서 글자 코드로 바꾼다. "1|a.m." -> "1_7c_a_2e_m_2e_"
  const encode = (id) => id.replace(/[^A-Za-z0-9 -]/gu, (c) => `_${c.codePointAt(0).toString(16)}_`);
  const decode = (key) => key.replace(/_([0-9a-f]{1,6})_/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));

  let conn = stored();
  let stream = null;
  let remote = null; // 서버에 있는 기록. 받기 전에는 null이고, 그동안은 아무것도 보내지 않는다.
  let busy = false;
  let again = false;
  let refused = 0;
  let pushTimer, lateTimer, retryTimer;

  const url = (query) => `https://${conn.host}/v1/${conn.key}.json${query ? "?" + query : ""}`;

  function state(name) {
    $("syncText").textContent = TEXT[name];
    $("syncText").dataset.state = name;
    $("syncForm").hidden = Boolean(conn);
    $("syncCopy").hidden = !conn || name === "bad";
    $("syncStop").hidden = !conn;
  }

  /* ---------- 받기 ---------- */
  function hangUp() {
    clearTimeout(lateTimer);
    clearTimeout(retryTimer);
    if (stream) stream.close();
    stream = null;
  }
  function connect() {
    hangUp();
    if (!conn) return state("off");
    if (document.hidden) return;
    remote = null;
    state("wait");
    const my = (stream = new EventSource(url()));
    lateTimer = setTimeout(() => state("late"), 10000);
    my.addEventListener("put", (e) => receive(my, e, true));
    my.addEventListener("patch", (e) => receive(my, e, false));
    my.addEventListener("cancel", () => failed(my));
    my.onerror = () => {
      if (stream !== my) return;
      if (my.readyState === EventSource.CLOSED) failed(my);
      else state("late"); // 브라우저가 스스로 다시 연결하고, 연결되면 전체를 새로 받는다
    };
  }
  function receive(my, e, replace) {
    if (stream !== my) return;
    const { path, data } = JSON.parse(e.data);
    if (path.lastIndexOf("/") > 0) return connect(); // 단어 하나보다 작은 변경은 이 앱이 만들지 않는다. 전체를 새로 받는다.
    clearTimeout(lateTimer);
    const got = {};
    for (const [key, r] of Object.entries(path === "/" ? data || {} : { [path.slice(1)]: data })) if (r) got[decode(key)] = r;
    remote = replace && path === "/" ? got : Object.assign(remote || {}, got);
    V.absorb(got);
    push(); // 이 기기에만 있던 기록이 있으면 올린다. 없으면 아무것도 쓰지 않는다.
  }
  // 연결이 거절됐다. 코드가 틀린 것인지, 잠시 안 되는 것인지 가려낸다.
  async function failed(my) {
    let status = 0;
    try { status = (await fetch(url("shallow=true"), { cache: "no-store" })).status; } catch { /* 인터넷 없음 */ }
    if (stream !== my) return;
    if ([400, 401, 403, 404].includes(status)) return giveUp();
    state("late");
    retryTimer = setTimeout(connect, 20000);
  }
  function giveUp() {
    hangUp();
    remote = null;
    state("bad");
  }

  /* ---------- 보내기 ---------- */
  function pushSoon(ms) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, ms);
  }
  async function push() {
    clearTimeout(pushTimer);
    if (!conn || !remote) return;
    if (busy) { again = true; return; }
    const mine = V.progress();
    const fresh = (id) => !(remote[id] && remote[id].t >= mine[id].t);
    const sent = Object.keys(mine).filter(fresh).map((id) => [id, mine[id]]);
    if (!sent.length) { refused = 0; return state("ok"); }

    busy = true;
    const to = conn;
    const body = JSON.stringify(Object.fromEntries(sent.map(([id, r]) => [encode(id), r])));
    let status = 0;
    try {
      // keepalive: 화면을 닫는 순간에 보낸 것도 끝까지 전달한다 (64KB까지만 허용된다)
      status = (await fetch(url("print=silent"), { method: "PATCH", body, keepalive: body.length < 60000 })).status;
    } catch { /* 인터넷 없음 */ }
    busy = false;
    if (to !== conn) return;

    if (status >= 200 && status < 300) {
      refused = 0;
      if (remote) for (const [id, r] of sent) if (!remote[id] || remote[id].t < r.t) remote[id] = r;
      state("ok");
    } else if (status === 401 || status === 403) {
      // 다른 기기가 방금 같은 단어를 더 늦게 바꿨다. 새로 받아서 합친 뒤 다시 보낸다.
      again = false;
      if (++refused > 3) return giveUp();
      return connect();
    } else {
      state("late");
      pushSoon(20000);
    }
    if (again) { again = false; pushSoon(300); }
  }

  /* ---------- 연결, 해제 ---------- */
  function pair(code) {
    conn = code;
    refused = 0;
    try { localStorage.setItem(STORE, `${conn.host}/${conn.key}`); } catch { /* 저장이 막힌 브라우저에서는 이번에만 연동된다 */ }
    connect();
  }
  function unpair() {
    conn = null;
    remote = null;
    try { localStorage.removeItem(STORE); } catch { /* 저장된 것이 없다 */ }
    connect();
  }
  function openedByLink() {
    if (!location.hash.startsWith("#sync=")) return;
    const code = parse(location.hash);
    history.replaceState(null, "", location.pathname + location.search); // 주소창에 비밀 키를 남기지 않는다
    if (!code) return V.toast("연동 링크가 올바르지 않습니다.");
    if (same(code, conn)) return V.toast("이미 연동된 기기입니다.");
    V.ask("이 기기의 학습 기록을 연동할까요? 연동된 기기들의 기록이 하나로 합쳐집니다.", "연동", () => {
      pair(code);
      V.toast("연동했습니다. 이제 기록이 자동으로 맞춰집니다.");
    });
  }

  $("syncForm").onsubmit = (e) => {
    e.preventDefault();
    const code = parse($("syncInput").value);
    if (!code) return V.toast("연동 링크가 올바르지 않습니다.");
    $("syncInput").value = "";
    pair(code);
  };
  $("syncCopy").onclick = async () => {
    const link = `${location.href.split("#")[0]}#sync=${conn.host}/${conn.key}`;
    try {
      await navigator.clipboard.writeText(link);
      V.toast("복사했습니다. 이 링크를 아는 사람은 기록을 보고 바꿀 수 있으니 본인만 쓰세요.");
    } catch {
      window.prompt("이 링크를 복사하세요.", link);
    }
  };
  $("syncStop").onclick = () => {
    $("menuDialog").close();
    V.ask("이 기기의 연동을 끊을까요? 지금까지의 기록은 이 기기에 그대로 남습니다.", "끊기", unpair);
  };

  V.onCommit(() => pushSoon(200));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return connect();
    push();
    hangUp();
  });
  window.addEventListener("online", connect);
  window.addEventListener("hashchange", openedByLink);
  window.addEventListener("storage", (e) => {
    if (e.key === STORE && !same(stored(), conn)) { conn = stored(); connect(); }
  });

  connect();
  openedByLink();
})();
