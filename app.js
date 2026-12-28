(() => {
  const STORAGE_KEY = "biskra_chess_2026_v1";
  const ARABIC_LETTERS = ["أ", "ب", "ج", "د", "ه", "و", "ز", "ح", "ط", "ي", "ك", "ل"];

  let state = loadState();
  let activeDivision = "men";
  let activeView = "groups";

  function cloneInitial() {
    return JSON.parse(JSON.stringify(window.INITIAL_TOURNAMENT_DATA));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.men && parsed.women) return parsed;
      }
    } catch (_) {
      // ignore corrupted localStorage and fall back to initial data
    }
    return cloneInitial();
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove("show"), 2200);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmt(num) {
    const r = Math.round(num * 100) / 100;
    return Number.isInteger(r) ? String(r) : r.toFixed(r * 2 % 1 === 0 ? 1 : 2);
  }

  function computeGroupStandings(group) {
    const stats = {};
    for (const p of group.players) {
      stats[p.id] = {
        ...p,
        groupId: group.id,
        groupName: group.name,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        points: 0,
        sb: 0,
      };
    }

    for (const m of group.matches) {
      if (!m.result) continue;
      const w = stats[m.white];
      const b = stats[m.black];
      if (!w || !b) continue;
      w.played++;
      b.played++;
      if (m.result === "1-0") {
        w.won++; w.points += 1;
        b.lost++;
      } else if (m.result === "0-1") {
        b.won++; b.points += 1;
        w.lost++;
      } else if (m.result === "1/2") {
        w.drawn++; w.points += 0.5;
        b.drawn++; b.points += 0.5;
      }
    }

    // Sonneborn-Berger: sum of defeated opponents' points + 0.5 * drawn opponents' points
    for (const m of group.matches) {
      if (!m.result) continue;
      const w = stats[m.white];
      const b = stats[m.black];
      if (!w || !b) continue;
      if (m.result === "1-0") {
        w.sb += b.points;
      } else if (m.result === "0-1") {
        b.sb += w.points;
      } else if (m.result === "1/2") {
        w.sb += b.points * 0.5;
        b.sb += w.points * 0.5;
      }
    }

    const headToHead = (idA, idB) => {
      let scoreA = 0, scoreB = 0, found = false;
      for (const m of group.matches) {
        if (!m.result) continue;
        if (m.white === idA && m.black === idB) {
          found = true;
          if (m.result === "1-0") scoreA += 1;
          else if (m.result === "0-1") scoreB += 1;
          else { scoreA += 0.5; scoreB += 0.5; }
        } else if (m.white === idB && m.black === idA) {
          found = true;
          if (m.result === "1-0") scoreB += 1;
          else if (m.result === "0-1") scoreA += 1;
          else { scoreA += 0.5; scoreB += 0.5; }
        }
      }
      return found ? scoreB - scoreA : 0;
    };

    const rows = Object.values(stats);
    const pointsCount = {};
    for (const r of rows) {
      pointsCount[r.points] = (pointsCount[r.points] || 0) + 1;
    }

    rows.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      // Direct encounter only when exactly two players share the same score
      if (pointsCount[a.points] === 2) {
        const h2h = headToHead(a.id, b.id);
        if (h2h !== 0) return h2h;
      }
      if (b.sb !== a.sb) return b.sb - a.sb;
      if (b.won !== a.won) return b.won - a.won;
      return a.seed - b.seed;
    });

    return rows;
  }

  function computeDivisionSummary(div) {
    const groupStandings = div.groups.map((g) => ({
      group: g,
      rows: computeGroupStandings(g),
    }));

    const leaders = groupStandings
      .filter((gs) => gs.rows.length > 0)
      .map((gs) => ({ ...gs.rows[0], role: "متصدر مجموعة" }));

    const runnersUp = groupStandings
      .filter((gs) => gs.rows.length > 1)
      .map((gs) => ({ ...gs.rows[1], role: "ثاني مجموعة" }));

    const sortCrossGroup = (a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.sb !== a.sb) return b.sb - a.sb;
      if (b.won !== a.won) return b.won - a.won;
      return a.groupId.localeCompare(b.groupId);
    };

    leaders.sort(sortCrossGroup);
    runnersUp.sort(sortCrossGroup);

    const needed = Math.max(0, 8 - leaders.length);
    const wildcardIds = new Set(runnersUp.slice(0, needed).map((r) => r.id));

    const qualified = [
      ...leaders,
      ...runnersUp.slice(0, needed).map((r) => ({ ...r, role: "أفضل ثاني" })),
    ].slice(0, 8);

    const playerCount = div.groups.reduce((s, g) => s + g.players.length, 0);
    const totalMatches = div.groups.reduce((s, g) => s + g.matches.length, 0);
    const playedMatches = div.groups.reduce(
      (s, g) => s + g.matches.filter((m) => Boolean(m.result)).length,
      0
    );

    return {
      groupStandings,
      leaders,
      runnersUp,
      wildcardIds,
      qualified,
      playerCount,
      totalMatches,
      playedMatches,
      neededWildcards: needed,
    };
  }

  function renderStats(summary) {
    document.getElementById("badge-men").textContent = state.men.groups.reduce(
      (s, g) => s + g.players.length,
      0
    );
    document.getElementById("badge-women").textContent = state.women.groups.reduce(
      (s, g) => s + g.players.length,
      0
    );

    const pct = summary.totalMatches
      ? Math.round((summary.playedMatches / summary.totalMatches) * 100)
      : 0;

    document.getElementById("stats-strip").innerHTML = `
      <div class="stat-card">
        <div class="stat-label">عدد المجموعات</div>
        <div class="stat-value">${state[activeDivision].groups.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">عدد اللاعبين</div>
        <div class="stat-value">${summary.playerCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">مباريات المجموعات</div>
        <div class="stat-value">${summary.playedMatches} / ${summary.totalMatches} <small style="font-size:0.8rem;color:#52635b">(${pct}%)</small></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">بطاقات التأهل</div>
        <div class="stat-value">${summary.leaders.length} متصدر + ${summary.neededWildcards} أفضل ثاني</div>
      </div>
    `;
  }

  function renderWomenSetup() {
    return `
      <div class="card setup-card">
        <h2>إعداد منافسة الإناث (مجموعات ثم إقصائيات)</h2>
        <p class="setup-hint">
          أدخلي أسماء اللاعبات (لاعبة في كل سطر)، ويمكن إضافة الولاية بعد فاصلة أو شرطة، مثل:
          <strong>أمينة بن علي - بسكرة</strong>
        </p>
        <div class="setup-form">
          <textarea id="women-players-input" placeholder="مثال:
أمينة بن علي - بسكرة
سارة مرابط - الجزائر
مريم بوزيد - وهران
نور الهدى - قسنطينة"></textarea>
          <div>
            <button id="btn-generate-women" class="btn btn-primary" type="button">
              توليد المجموعات والجولات تلقائيًا
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function generateRoundRobinMatches(groupId, players) {
    // Exact standard 4-player Berger table matching the official Men's schedule
    if (players.length === 4) {
      const [p1, p2, p3, p4] = players;
      return [
        { id: `${groupId}-R1-M1`, round: 1, white: p1.id, black: p4.id, result: null },
        { id: `${groupId}-R1-M2`, round: 1, white: p2.id, black: p3.id, result: null },
        { id: `${groupId}-R2-M1`, round: 2, white: p4.id, black: p2.id, result: null },
        { id: `${groupId}-R2-M2`, round: 2, white: p3.id, black: p1.id, result: null },
        { id: `${groupId}-R3-M1`, round: 3, white: p1.id, black: p2.id, result: null },
        { id: `${groupId}-R3-M2`, round: 3, white: p3.id, black: p4.id, result: null },
      ];
    }
    // Generic circle method for non-4 groups
    const list = [...players];
    if (list.length % 2 === 1) list.push(null);
    const n = list.length;
    const matches = [];
    for (let r = 0; r < n - 1; r++) {
      for (let i = 0; i < n / 2; i++) {
        const a = list[i];
        const b = list[n - 1 - i];
        if (!a || !b) continue;
        const swap = (r + i) % 2 === 1;
        matches.push({
          id: `${groupId}-R${r + 1}-M${i + 1}`,
          round: r + 1,
          white: swap ? b.id : a.id,
          black: swap ? a.id : b.id,
          result: null,
        });
      }
      const fixed = list[0];
      const rest = list.slice(1);
      rest.unshift(rest.pop());
      list.splice(0, list.length, fixed, ...rest);
    }
    return matches;
  }

  function generateWomenGroups() {
    const raw = document.getElementById("women-players-input").value || "";
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 4) {
      showToast("يرجى إدخال 4 لاعبات على الأقل.");
      return;
    }

    const players = lines.map((line, i) => {
      const parts = line.split(/[-–—,]/).map((s) => s.trim());
      return {
        name: parts[0],
        wilaya: parts[1] || "",
        order: i,
      };
    });

    const numGroups = Math.max(1, Math.round(players.length / 4));
    const groups = Array.from({ length: numGroups }, (_, idx) => ({
      id: `W${idx + 1}`,
      name: `المجموعة ${ARABIC_LETTERS[idx] || idx + 1}`,
      players: [],
      matches: [],
    }));

    // Snake seeding across groups
    players.forEach((p, idx) => {
      const row = Math.floor(idx / numGroups);
      const col = idx % numGroups;
      const gIdx = row % 2 === 0 ? col : numGroups - 1 - col;
      const group = groups[gIdx];
      const seed = group.players.length + 1;
      group.players.push({
        id: `${group.id}-${seed}`,
        seed,
        name: p.name,
        wilaya: p.wilaya,
      });
    });

    for (const g of groups) {
      g.matches = generateRoundRobinMatches(g.id, g.players);
    }

    state.women.groups = groups;
    state.women.knockout = {};
    saveState();
    render();
    showToast(`تم توليد ${groups.length} مجموعات بنجاح.`);
  }

  function renderGroups(summary) {
    const div = state[activeDivision];
    if (div.groups.length === 0) {
      document.getElementById("view-groups").innerHTML = renderWomenSetup();
      document
        .getElementById("btn-generate-women")
        .addEventListener("click", generateWomenGroups);
      return;
    }

    const cardsHtml = summary.groupStandings
      .map(({ group, rows }) => {
        const playerById = Object.fromEntries(group.players.map((p) => [p.id, p]));
        const played = group.matches.filter((m) => Boolean(m.result)).length;
        const allDone = played === group.matches.length && played > 0;

        const tableRows = rows
          .map((r, idx) => {
            const isLeader = idx === 0 && r.played > 0;
            const isWildcard = idx === 1 && summary.wildcardIds.has(r.id) && r.played > 0;
            const rowCls = isLeader ? "rank-1" : isWildcard ? "rank-2-best" : "";
            const tag = isLeader
              ? `<span class="q-tag leader">متصدر</span>`
              : isWildcard
              ? `<span class="q-tag wildcard">أفضل 2</span>`
              : "";
            return `
              <tr class="${rowCls}">
                <td><span class="rank-pill">${idx + 1}</span></td>
                <td class="name-col">
                  <span class="player-name">${esc(r.name)}</span>${tag}
                  ${r.wilaya ? `<span class="player-wilaya">${esc(r.wilaya)}</span>` : ""}
                </td>
                <td>${r.played}</td>
                <td class="pts-cell">${fmt(r.points)}</td>
                <td>${fmt(r.sb)}</td>
              </tr>
            `;
          })
          .join("");

        const rounds = [...new Set(group.matches.map((m) => m.round))].sort((a, b) => a - b);
        const roundsHtml = rounds
          .map((rNum) => {
            const ms = group.matches.filter((m) => m.round === rNum);
            return `
              <div class="round-block">
                <div class="round-title">الجولة ${rNum}</div>
                ${ms
                  .map((m) => {
                    const w = playerById[m.white] || { name: "?", wilaya: "" };
                    const b = playerById[m.black] || { name: "?", wilaya: "" };
                    return `
                      <div class="match-row">
                        <div class="side white ${m.result === "1-0" ? "winner" : ""}">
                          <span class="p-n">⚪ ${esc(w.name)}</span>
                          ${w.wilaya ? `<span class="p-w">(${esc(w.wilaya)})</span>` : ""}
                        </div>
                        <div class="result-btns no-print">
                          <button class="r-btn ${m.result === "1-0" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="1-0" title="فوز الأبيض">1-0</button>
                          <button class="r-btn ${m.result === "1/2" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="1/2" title="تعادل">½</button>
                          <button class="r-btn ${m.result === "0-1" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="0-1" title="فوز الأسود">0-1</button>
                          ${m.result ? `<button class="r-btn clear" data-group="${group.id}" data-match="${m.id}" data-res="" title="مسح">×</button>` : ""}
                        </div>
                        <div class="side black ${m.result === "0-1" ? "winner" : ""}">
                          <span class="p-n">⚫ ${esc(b.name)}</span>
                          ${b.wilaya ? `<span class="p-w">(${esc(b.wilaya)})</span>` : ""}
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>
            `;
          })
          .join("");

        return `
          <article class="card">
            <div class="group-header">
              <h2 class="group-title">${esc(group.name)}</h2>
              <span class="group-progress ${allDone ? "done" : ""}">
                ${played} / ${group.matches.length} مباريات
              </span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th class="name-col">اللاعب</th>
                    <th>لعب</th>
                    <th>النقاط</th>
                    <th>SB</th>
                  </tr>
                </thead>
                <tbody>${tableRows}</tbody>
              </table>
            </div>
            <div class="rounds-box">${roundsHtml}</div>
          </article>
        `;
      })
      .join("");

    const extraToolbar =
      activeDivision === "women"
        ? `<div class="no-print" style="margin-bottom:14px;display:flex;justify-content:flex-end;">
             <button id="btn-clear-women" class="btn btn-outline" type="button">تعديل قائمة اللاعبات وإعادة التوليد</button>
           </div>`
        : "";

    const container = document.getElementById("view-groups");
    container.innerHTML = `${extraToolbar}<div class="groups-grid">${cardsHtml}</div>`;

    container.querySelectorAll(".r-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const gid = btn.dataset.group;
        const mid = btn.dataset.match;
        const res = btn.dataset.res || null;
        const group = state[activeDivision].groups.find((g) => g.id === gid);
        const match = group && group.matches.find((m) => m.id === mid);
        if (!match) return;
        match.result = res;
        saveState();
        render();
      });
    });

    const clearWomenBtn = document.getElementById("btn-clear-women");
    if (clearWomenBtn) {
      clearWomenBtn.addEventListener("click", () => {
        if (!confirm("هل تريد مسح مجموعات الإناث وإدخال قائمة جديدة؟")) return;
        state.women.groups = [];
        state.women.knockout = {};
        saveState();
        render();
      });
    }
  }

  function renderQualifiers(summary) {
    const container = document.getElementById("view-qualifiers");
    if (summary.groupStandings.length === 0) {
      container.innerHTML = renderWomenSetup();
      document
        .getElementById("btn-generate-women")
        .addEventListener("click", generateWomenGroups);
      return;
    }

    const qRows = summary.qualified
      .map((p, idx) => {
        const isWild = p.role === "أفضل ثاني";
        return `
          <tr class="${isWild ? "rank-2-best" : "rank-1"}">
            <td><span class="rank-pill">${idx + 1}</span></td>
            <td class="name-col">
              <span class="player-name">${esc(p.name)}</span>
              ${p.wilaya ? `<span class="player-wilaya">${esc(p.wilaya)}</span>` : ""}
            </td>
            <td>${esc(p.groupName)}</td>
            <td><span class="q-tag ${isWild ? "wildcard" : "leader"}">${esc(p.role)}</span></td>
            <td>${p.played}</td>
            <td class="pts-cell">${fmt(p.points)}</td>
            <td>${fmt(p.sb)}</td>
            <td>${p.won}</td>
          </tr>
        `;
      })
      .join("");

    const r2Rows = summary.runnersUp
      .map((p, idx) => {
        const inTop = summary.wildcardIds.has(p.id);
        return `
          <tr class="${inTop ? "rank-2-best" : ""}">
            <td><span class="rank-pill">${idx + 1}</span></td>
            <td class="name-col">
              <span class="player-name">${esc(p.name)}</span>
              ${inTop ? `<span class="q-tag wildcard">متأهل</span>` : ""}
              ${p.wilaya ? `<span class="player-wilaya">${esc(p.wilaya)}</span>` : ""}
            </td>
            <td>${esc(p.groupName)}</td>
            <td>${p.played}</td>
            <td class="pts-cell">${fmt(p.points)}</td>
            <td>${fmt(p.sb)}</td>
            <td>${p.won}</td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="qual-grid">
        <div class="card">
          <div class="section-head">
            <h2>المتأهلون إلى ربع النهائي (التصنيف #1 – #8)</h2>
            <p>الترتيب حسب النقاط ← SB ← عدد الانتصارات</p>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التصنيف</th>
                  <th class="name-col">اللاعب</th>
                  <th>المجموعة</th>
                  <th>الصفة</th>
                  <th>لعب</th>
                  <th>النقاط</th>
                  <th>SB</th>
                  <th>فوز</th>
                </tr>
              </thead>
              <tbody>${qRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="section-head">
            <h2>ترتيب أصحاب المركز الثاني عبر المجموعات</h2>
            <p>يتأهل ${summary.neededWildcards} لاعب(ين) لإكمال العدد إلى 8</p>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th class="name-col">اللاعب</th>
                  <th>المجموعة</th>
                  <th>لعب</th>
                  <th>النقاط</th>
                  <th>SB</th>
                  <th>فوز</th>
                </tr>
              </thead>
              <tbody>${r2Rows}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function getKoWinner(matchKey, pA, pB) {
    const res = state[activeDivision].knockout[matchKey];
    if (res === "A" && pA) return pA;
    if (res === "B" && pB) return pB;
    return null;
  }

  function getKoLoser(matchKey, pA, pB) {
    const res = state[activeDivision].knockout[matchKey];
    if (res === "A" && pB) return pB;
    if (res === "B" && pA) return pA;
    return null;
  }

  function renderKoMatch(key, title, pA, pB, extraClass = "") {
    const res = state[activeDivision].knockout[key] || "";
    const slot = (p, side, fallback) => {
      const active = res === side;
      if (!p) {
        return `<div class="ko-slot"><div class="ko-player"><span class="ko-name" style="color:#8a9992">${esc(fallback)}</span></div></div>`;
      }
      return `
        <div class="ko-slot ${active ? "winner" : ""}">
          <div class="ko-player">
            ${p.seedLabel ? `<span class="seed-badge">${esc(p.seedLabel)}</span>` : ""}
            <div>
              <div class="ko-name">${esc(p.name)}</div>
              <span class="ko-origin">${esc(p.groupName || "")}${p.wilaya ? ` • ${esc(p.wilaya)}` : ""}</span>
            </div>
          </div>
          <strong>${active ? "فائز ✓" : ""}</strong>
        </div>
      `;
    };

    return `
      <div class="ko-card ${extraClass}">
        <div class="ko-meta">
          <span>${esc(title)}</span>
          <span>${res === "A" ? "1 - 0" : res === "B" ? "0 - 1" : "بانتظار النتيجة"}</span>
        </div>
        ${slot(pA, "A", "يُحدد لاحقًا")}
        ${slot(pB, "B", "يُحدد لاحقًا")}
        <div class="ko-actions no-print">
          <button class="r-btn ${res === "A" ? "active" : ""}" data-ko="${key}" data-val="A" ${!pA || !pB ? "disabled" : ""}>فوز 1</button>
          <button class="r-btn ${res === "B" ? "active" : ""}" data-ko="${key}" data-val="B" ${!pA || !pB ? "disabled" : ""}>فوز 2</button>
          ${res ? `<button class="r-btn clear" data-ko="${key}" data-val="">×</button>` : ""}
        </div>
      </div>
    `;
  }

  function renderKnockout(summary) {
    const container = document.getElementById("view-knockout");
    if (summary.groupStandings.length === 0) {
      container.innerHTML = renderWomenSetup();
      document
        .getElementById("btn-generate-women")
        .addEventListener("click", generateWomenGroups);
      return;
    }

    const q = summary.qualified.map((p, i) => ({ ...p, seedLabel: `#${i + 1}` }));
    const s = (idx) => q[idx] || null;

    const qf1W = getKoWinner("QF1", s(0), s(7));
    const qf2W = getKoWinner("QF2", s(3), s(4));
    const qf3W = getKoWinner("QF3", s(1), s(6));
    const qf4W = getKoWinner("QF4", s(2), s(5));

    const sf1W = getKoWinner("SF1", qf1W, qf2W);
    const sf1L = getKoLoser("SF1", qf1W, qf2W);
    const sf2W = getKoWinner("SF2", qf3W, qf4W);
    const sf2L = getKoLoser("SF2", qf3W, qf4W);

    const champion = getKoWinner("FINAL", sf1W, sf2W);
    const thirdPlace = getKoWinner("THIRD", sf1L, sf2L);

    const champHtml = champion
      ? `
        <div class="champion-banner">
          <div class="trophy" aria-hidden="true">🏆</div>
          <div>
            <h2>بطل الدورة: ${esc(champion.name)}</h2>
            <p>${esc(champion.wilaya || "")}${thirdPlace ? ` • المركز الثالث: ${esc(thirdPlace.name)}` : ""}</p>
          </div>
        </div>
      `
      : "";

    container.innerHTML = `
      ${champHtml}
      <div class="bracket-wrap">
        <div class="bracket-col">
          <div class="bracket-col-title">ربع النهائي (4 مباريات)</div>
          ${renderKoMatch("QF1", "ربع النهائي 1 (#1 × #8)", s(0), s(7))}
          ${renderKoMatch("QF2", "ربع النهائي 2 (#4 × #5)", s(3), s(4))}
          ${renderKoMatch("QF3", "ربع النهائي 3 (#2 × #7)", s(1), s(6))}
          ${renderKoMatch("QF4", "ربع النهائي 4 (#3 × #6)", s(2), s(5))}
        </div>

        <div class="bracket-col" style="justify-content:center;">
          <div class="bracket-col-title">نصف النهائي (مباراتان)</div>
          ${renderKoMatch("SF1", "نصف النهائي 1", qf1W, qf2W)}
          ${renderKoMatch("SF2", "نصف النهائي 2", qf3W, qf4W)}
        </div>

        <div class="bracket-col" style="justify-content:center;">
          <div class="bracket-col-title">النهائي والمركز الثالث</div>
          ${renderKoMatch("FINAL", "🏆 المباراة النهائية", sf1W, sf2W, "final-card")}
          ${renderKoMatch("THIRD", "🥉 تحديد المركز الثالث", sf1L, sf2L)}
        </div>
      </div>
    `;

    container.querySelectorAll("[data-ko]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.ko;
        const val = btn.dataset.val;
        if (!val) {
          delete state[activeDivision].knockout[key];
        } else {
          state[activeDivision].knockout[key] = val;
        }
        saveState();
        render();
      });
    });
  }

  function render() {
    const summary = computeDivisionSummary(state[activeDivision]);
    renderStats(summary);
    renderGroups(summary);
    renderQualifiers(summary);
    renderKnockout(summary);
  }

  // Event bindings
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      activeDivision = btn.dataset.division;
      render();
    });
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeView = btn.dataset.view;
      document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
      document.getElementById(`view-${activeView}`).classList.add("active");
    });
  });

  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "biskra-chess-2026-backup.json";
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("تم تصدير النسخة الاحتياطية بنجاح.");
  });

  document.getElementById("input-import").addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed.men || !parsed.women) throw new Error("invalid");
        state = parsed;
        saveState();
        render();
        showToast("تم استيراد النتائج بنجاح.");
      } catch {
        showToast("ملف JSON غير صالح.");
      }
      ev.target.value = "";
    };
    reader.readAsText(file);
  });

  document.getElementById("btn-print").addEventListener("click", () => {
    window.print();
  });

  document.getElementById("btn-reset").addEventListener("click", () => {
    if (!confirm("هل تريد إعادة ضبط جميع النتائج إلى البداية؟")) return;
    state = cloneInitial();
    saveState();
    render();
    showToast("تمت إعادة الضبط.");
  });

  render();
})();
