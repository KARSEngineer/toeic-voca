// claude.ai 링크로 열었을 때만 동작한다. 학습 기록을 계정에 저장해 여러 기기에서 이어 준다.
// 하루치 기록이 문서 하나다. 같은 단어는 더 최근에 바꾼 기기의 표시가 남는다.
(async function () {
  "use strict";
  if (!(window.claude && window.claude.use)) return;
  const V = window.Voca;
  const use = (name) => Promise.resolve(window.claude.use(name)).catch(() => null);

  use("downloads").then((downloads) => {
    if (!downloads) return V.hideExport();
    V.onSaveFile((filename, data) => {
      downloads.save({ filename, data }).catch((e) => {
        if (e.code !== "declined") V.toast("여기서는 파일을 저장하지 못했습니다. 컴퓨터의 브라우저에서 열어 보세요.");
      });
    });
  });

  const OK = "학습 기록은 Claude 계정에 저장되어, 같은 계정으로 연 다른 기기에서도 이어집니다.";
  const LATE = "지금은 계정에 연결되지 않아 이 기기에만 저장하고 있습니다. 연결되면 자동으로 합칩니다.";
  const OFF = "계정 저장이 멈췄습니다. 이 페이지를 다시 열어 주세요. 그때까지는 이 기기에만 저장됩니다.";

  const [db, user] = await Promise.all([use("db"), use("user")]);
  const me = user ? await user.id() : null;
  if (!db || !me) return; // 기본 안내문(이 브라우저에만 저장)이 그대로 맞다

  const col = db.collection("data/users/" + me);
  const remote = new Map(); // 문서 이름 -> { 단어 id: {s, t} }
  let ready = false; // 서버가 확인해 준 내용을 받은 뒤에만 쓴다
  let dead = false;
  let busy = false;
  let timer;

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(push, ms);
  }

  async function push() {
    if (!ready || busy || dead) return;
    busy = true;
    let retry = 0;
    try {
      const days = new Map();
      for (const [id, r] of Object.entries(V.progress())) {
        const name = "day-" + id.split("|")[0];
        if (!days.has(name)) days.set(name, {});
        days.get(name)[id] = r;
      }
      for (const [name, marks] of days) {
        const have = remote.get(name) || {};
        if (Object.entries(marks).every(([id, r]) => have[id] && have[id].t >= r.t)) continue;
        const next = { ...have, ...marks };
        await col.doc(name).set({ marks: JSON.stringify(next) });
        remote.set(name, next);
      }
      V.hint(OK);
    } catch (e) {
      if (e.code === "unavailable" || e.code === "resource_exhausted") {
        retry = 15000 + Math.random() * 10000;
        V.hint(LATE);
      } else {
        dead = true;
        V.hint(OFF);
      }
    }
    busy = false;
    if (retry) schedule(retry);
    else if (again) { again = false; schedule(1200); }
  }

  let again = false;
  V.onCommit(() => {
    if (busy) again = true; // 저장 중에 바뀐 것은 끝난 뒤에 한 번 더 저장한다
    else schedule(1200);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) push(); });

  const late = setTimeout(() => V.hint(LATE), 10000);
  col.onSnapshot(
    (snap) => {
      const theirs = {};
      for (const d of snap.docs) {
        let marks = null;
        try { marks = JSON.parse(d.data().marks); } catch { /* 읽을 수 없는 문서는 건너뛴다 */ }
        if (!marks || typeof marks !== "object") continue;
        remote.set(d.id, marks);
        Object.assign(theirs, marks);
      }
      V.absorb(theirs);
      if (snap.metadata.fromCache) return;
      clearTimeout(late);
      if (!ready) { ready = true; V.hint(OK); }
      schedule(300); // 이 기기에만 있던 기록이 있으면 올린다. 없으면 아무것도 쓰지 않는다.
    },
    () => { clearTimeout(late); dead = true; V.hint(OFF); }
  );
})();
