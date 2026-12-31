// 화면과 무관한 계산만 모은 파일 (DOM을 쓰지 않는다)
(function (root) {
  "use strict";

  const POS_LABEL = { n: "명", v: "동", a: "형", ad: "부", phr: "구", prep: "전" };

  // [day, section, word, meaning] 원본을 화면에서 쓰기 좋은 평평한 목록으로 바꾸고, 예문을 붙인다.
  function flatten(voca, examples = {}) {
    return voca.map((d) => {
      const make = (list, section) =>
        list.map(([word, meaning], i) => ({
          id: d.day + "|" + word,
          day: d.day,
          section,
          no: i + 1,
          word,
          meaning,
          ex: examples[d.day + "|" + word] || null, // [["영어 예문 (*단어* 표시)", "해석"], ...]
        }));
      return { day: d.day, title: d.title, items: [...make(d.core, "필수"), ...make(d.extra, "만점 완성")] };
    });
  }

  // "v. 쌓다\nn. 더미" -> [{pos:"동", text:"쌓다"}, {pos:"명", text:"더미"}]
  function senses(meaning) {
    return meaning.split("\n").map((line) => {
      const m = /^(n|v|a|ad|phr|prep)\. (.*)$/.exec(line);
      return m ? { pos: POS_LABEL[m[1]], text: m[2] } : { pos: "", text: line };
    });
  }

  // 음성 합성이 기호를 읽지 않도록 정리한다. "city[town] hall" -> "city hall", "(re)pave" -> "repave"
  function speakable(word) {
    return word
      .replace(/\(=[^)]*\)|\([A-Z]+\)|\[[^\]]*\]|[~`]|[가-힣]+/g, "")
      .replace(/[()]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function shuffle(list, rng = Math.random) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 뜻을 낱개로 쪼갠다. 보기끼리 뜻이 겹쳐 정답이 둘이 되는 일을 막는 데 쓴다.
  function glosses(meaning) {
    return senses(meaning)
      .flatMap((s) => s.text.replace(/\([^)]*\)|\[[^\]]*\]/g, "").split(/[,/]/))
      .map((g) => g.replace(/[~\s]/g, ""))
      .filter(Boolean);
  }

  function kind(meaning) {
    const first = senses(meaning)[0];
    if (first.pos) return first.pos;
    const t = first.text.split(",")[0].replace(/\([^)]*\)/g, "").trim();
    if (/다$/.test(t)) return "동";
    if (/(게|히|으로)$/.test(t)) return "부";
    if (/(의|한|된|는|운|은|인|던)$/.test(t)) return "형";
    return "명";
  }

  // 정답 1개 + 뜻이 겹치지 않는 오답 3개. 품사가 같은 단어를 먼저 고른다.
  function choices(answer, pool, rng = Math.random) {
    const picked = [answer];
    const taken = new Set(glosses(answer.meaning));
    const words = new Set([speakable(answer.word).toLowerCase()]);
    const k = kind(answer.meaning);
    const mixed = shuffle(pool, rng);
    const ordered = [...mixed.filter((x) => kind(x.meaning) === k), ...mixed.filter((x) => kind(x.meaning) !== k)];
    for (const c of ordered) {
      if (picked.length === 4) break;
      const g = glosses(c.meaning);
      const w = speakable(c.word).toLowerCase();
      if (words.has(w) || g.some((x) => taken.has(x))) continue;
      picked.push(c);
      words.add(w);
      g.forEach((x) => taken.add(x));
    }
    return shuffle(picked, rng);
  }

  // 기록 한 건은 { s: "k"(외웠음) | "a"(다시 보기) | ""(표시 지움), t: 바꾼 시각 }
  function cleanProgress(raw, validIds) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [id, r] of Object.entries(raw)) {
      if (validIds.has(id) && r && ["k", "a", ""].includes(r.s) && Number.isFinite(r.t)) out[id] = { s: r.s, t: r.t };
    }
    return out;
  }

  // 두 기기의 기록을 합친다. 같은 단어는 더 최근에 바꾼 쪽이 이긴다.
  function mergeProgress(mine, theirs) {
    const out = { ...mine };
    for (const [id, r] of Object.entries(theirs)) if (!out[id] || r.t > out[id].t) out[id] = r;
    return out;
  }

  function search(items, query, limit) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const starts = [];
    const rest = [];
    for (const it of items) {
      const w = it.word.toLowerCase();
      if (w.startsWith(q)) starts.push(it);
      else if (w.includes(q) || it.meaning.includes(q)) rest.push(it);
    }
    return [...starts, ...rest].slice(0, limit);
  }

  const api = { flatten, senses, speakable, shuffle, glosses, kind, choices, cleanProgress, mergeProgress, search };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== "undefined" ? window : globalThis);
