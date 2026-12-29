(() => {
  const REPO_OWNER = "saifiwalidest-tech";
  const REPO_NAME = "biskra-chess-2026";
  const OWNER_EMAIL = "saifiwalidest@gmail.com";
  const STATE_PATH = "state.json";
  const CHAT_PATH = "chat.json";
  const TOKEN_KEY = "biskra_chess_owner_token_v1";
  const OWNER_SESSION_KEY = "biskra_chess_owner_session_v1";
  const OWNER_PIN_HASH = "abf9189a45f0a525c9c2dfccbd33a48a1755a863c1b957182ed8c2a9f993aa32";
  const DRAFT_KEY = "biskra_chess_owner_draft_v1";
  const VISITOR_ID_KEY = "biskra_chess_visitor_id_v1";
  const VISITOR_PROFILE_KEY = "biskra_chess_visitor_profile_v1";
  const LOCAL_CHAT_KEY = "biskra_chess_chat_local_v1";
  const ARABIC_LETTERS = ["أ", "ب", "ج", "د", "ه", "و", "ز", "ح", "ط", "ي", "ك", "ل"];

  let state = cloneInitial();
  let chatState = { updatedAt: null, webhookUrl: "", bannedVisitorIds: [], messages: [] };
  let activeDivision = "men";
  let activeView = "roster";
  let ownerToken = localStorage.getItem(TOKEN_KEY) || "";
  let isOwner = false;
  let dirty = false;
  let lastUpdated = null;
  let isDrawing = false;
  let broadcastDrawEnabled = true;
  let lastSeenLiveRunKey = "";
  let pendingConfirmAction = null;
  let soundEnabled = true;

  function getOrCreateVisitorId() {
    let id = localStorage.getItem(VISITOR_ID_KEY);
    if (!id) {
      const b = new Uint8Array(6);
      crypto.getRandomValues(b);
      id = "V-" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
      localStorage.setItem(VISITOR_ID_KEY, id);
    }
    return id;
  }

  function collectVisitorMeta(contactInput = "") {
    return {
      visitorId: getOrCreateVisitorId(),
      contact: String(contactInput || "").trim(),
      userAgent: navigator.userAgent || "",
      platform: navigator.platform || "",
      language: navigator.language || "",
      screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      referrer: document.referrer ? "رابط خارجي" : "دخول مباشر",
      capturedAt: new Date().toISOString(),
    };
  }

  function extractRosterFromGroups(groups) {
    const out = [];
    for (const g of groups || []) {
      for (const p of g.players || []) {
        out.push({ name: p.name, wilaya: p.wilaya || "" });
      }
    }
    return out;
  }

  function normalizeDivision(div, fallbackGroups = []) {
    const safeGroups = Array.isArray(div?.groups) ? div.groups : [];
    const safeRoster =
      Array.isArray(div?.roster) && div.roster.length > 0
        ? div.roster.map((p) => ({ name: String(p.name || "").trim(), wilaya: String(p.wilaya || "").trim() })).filter((p) => p.name)
        : extractRosterFromGroups(safeGroups.length > 0 ? safeGroups : fallbackGroups);
    return {
      label: div?.label || "",
      roster: safeRoster,
      groups: safeGroups,
      knockout: div?.knockout && typeof div.knockout === "object" ? div.knockout : {},
      drawMeta: div?.drawMeta || null,
      deletedPlayers: Array.isArray(div?.deletedPlayers) ? div.deletedPlayers : [],
      drawLive: div?.drawLive && typeof div.drawLive === "object" ? div.drawLive : null,
    };
  }

  function cloneInitial() {
    const base = window.INITIAL_TOURNAMENT_DATA
      ? JSON.parse(JSON.stringify(window.INITIAL_TOURNAMENT_DATA))
      : { men: { groups: [] } };
    const menRoster = extractRosterFromGroups(base.men.groups);
    return {
      men: { label: "الذكور", roster: menRoster, groups: [], knockout: {}, drawMeta: null, deletedPlayers: [], drawLive: null },
      women: { label: "الإناث", roster: [], groups: [], knockout: {}, drawMeta: null, deletedPlayers: [], drawLive: null },
    };
  }

  function setOwnerUI() {
    document.body.classList.toggle("owner-mode", isOwner);
    const authBtn = document.getElementById("btn-owner-auth");
    const modeText = document.getElementById("mode-text");
    const syncMeta = document.getElementById("sync-meta");

    if (isOwner) {
      authBtn.textContent = "🔓 خروج المالك";
      modeText.textContent = dirty
        ? `✏️ وضع المالك (${OWNER_EMAIL}) — لديك تعديلات غير منشورة (اضغط «حفظ ونشر للجميع»).`
        : `✏️ وضع المالك مفعّل (${OWNER_EMAIL}) — يمكنك إدارة اللاعبين والبث المباشر ومراجعة بيانات الدردشة.`;
    } else {
      authBtn.textContent = "🔐 دخول المالك";
      modeText.textContent = "👁️ وضع المشاهدة فقط — التعديل متاح لصاحب المشروع فقط.";
    }

    syncMeta.textContent = lastUpdated
      ? `آخر تحديث رسمي: ${new Date(lastUpdated).toLocaleString("ar-DZ")}`
      : "البيانات الرسمية الأولية";
  }

  function saveDraftIfOwner() {
    if (!isOwner) return;
    dirty = true;
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ state, savedAt: new Date().toISOString() }));
    setOwnerUI();
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normWilaya(w) {
    return String(w || "").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function fmt(num) {
    const r = Math.round(num * 100) / 100;
    return Number.isInteger(r) ? String(r) : r.toFixed((r * 2) % 1 === 0 ? 1 : 2);
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function playChime(freq = 523, duration = 0.09) {
    if (!soundEnabled) return;
    try {
      const ctx = playChime._ctx || new (window.AudioContext || window.webkitAudioContext)();
      playChime._ctx = ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch {
      // blocked
    }
  }

  function launchConfetti() {
    const canvas = document.getElementById("confetti-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ["#0f4c3a", "#f59e0b", "#fde68a", "#22c55e", "#ef4444", "#ffffff"];
    const pieces = Array.from({ length: 110 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 140,
      w: 6 + Math.random() * 7,
      h: 4 + Math.random() * 6,
      vx: -3 + Math.random() * 6,
      vy: 3 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vr: -0.15 + Math.random() * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    let frames = 0;
    function step() {
      frames++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.vy += 0.06;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (frames < 140) requestAnimationFrame(step);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(step);
  }

  function openConfirmModal(msg, infoHtml, onConfirm) {
    document.getElementById("confirm-modal-msg").textContent = msg;
    document.getElementById("confirm-modal-info").innerHTML = infoHtml;
    pendingConfirmAction = onConfirm;
    document.getElementById("confirm-modal").classList.remove("hidden");
  }

  function normalizePinInput(raw) {
    return String(raw || "")
      .replace(/[\u200e\u200f\u202a-\u202e\s]/g, "")
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
      .toUpperCase();
  }

  function sha256Fallback(ascii) {
    function rrot(v, n) { return (v >>> n) | (v << (32 - n)); }
    const mathPow = Math.pow, maxWord = mathPow(2, 32), l = ascii.length;
    let i, j, result = "";
    const words = [], asciiBitLength = l * 8;
    const hash = [], k = [];
    let primeCounter = 0;
    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += "\x80";
    while ((ascii.length % 64) - 56) ascii += "\x00";
    for (i = 0; i < ascii.length; i++) {
      j = ascii.charCodeAt(i);
      if (j >> 8) return "";
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (j = 0; j < words.length; ) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);
      for (i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const t1 = hash[7] + (rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rrot(w15, 7) ^ rrot(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rrot(w2, 17) ^ rrot(w2, 19) ^ (w2 >>> 10))) | 0);
        const t2 = (rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((t1 + t2) | 0);
        hash[4] = (hash[4] + t1) | 0;
        hash.pop();
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) {
      for (j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result += (b < 16 ? "0" : "") + b.toString(16);
      }
    }
    return result;
  }

  async function sha256Hex(str) {
    if (window.crypto && window.crypto.subtle) {
      try {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
      } catch {
        // fallback below
      }
    }
    return sha256Fallback(unescape(encodeURIComponent(str)));
  }

  async function verifyOwnerPin(candidate) {
    const clean = normalizePinInput(candidate);
    if (!clean) return false;
    try {
      return (await sha256Hex(clean)) === OWNER_PIN_HASH;
    } catch {
      return false;
    }
  }

  async function verifyOwnerToken(token) {
    if (!token) return false;
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`, {
        headers: { Authorization: `token ${token}`, Accept: "application/vnd.github+json" },
        cache: "no-store",
      });
      if (!res.ok) return false;
      const repo = await res.json();
      return Boolean(repo && repo.permissions && repo.permissions.push);
    } catch {
      return false;
    }
  }

  async function fetchOfficialState(showMsg = false, isPoll = false) {
    const ts = Date.now();
    const urls = [
      `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/${STATE_PATH}?t=${ts}`,
      `./${STATE_PATH}?t=${ts}`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && data.men && data.women) {
          if (isPoll && dirty && isOwner) return true;
          const prevMenLive = state.men.drawLive?.runId + ":" + state.men.drawLive?.currentIndex;
          const prevWomenLive = state.women.drawLive?.runId + ":" + state.women.drawLive?.currentIndex;
          state = {
            men: normalizeDivision(data.men, window.INITIAL_TOURNAMENT_DATA?.men?.groups || []),
            women: normalizeDivision(data.women, []),
          };
          lastUpdated = data.updatedAt || null;
          if (!isPoll) dirty = false;

          const activeLive = state.men.drawLive?.active ? "men" : state.women.drawLive?.active ? "women" : null;
          const alertBar = document.getElementById("live-alert-bar");
          if (alertBar) alertBar.classList.toggle("hidden", !activeLive);

          const curKey = activeLive ? `${activeLive}:${state[activeLive].drawLive.runId}:${state[activeLive].drawLive.currentIndex}` : "";
          const changed =
            prevMenLive !== state.men.drawLive?.runId + ":" + state.men.drawLive?.currentIndex ||
            prevWomenLive !== state.women.drawLive?.runId + ":" + state.women.drawLive?.currentIndex;

          if (isPoll && activeLive && curKey !== lastSeenLiveRunKey) {
            lastSeenLiveRunKey = curKey;
            playChime(660, 0.1);
            if (state[activeLive].drawLive.phase === "done") launchConfetti();
          }

          if (!isPoll || changed) {
            render();
            setOwnerUI();
          }
          if (showMsg) showToast("تم تحديث النتائج الرسمية.");
          return true;
        }
      } catch {
        // fallback
      }
    }
    if (!isPoll) {
      render();
      setOwnerUI();
    }
    return false;
  }

  async function publishFileToGitHub(filePath, jsonObject, commitMsg) {
    const apiUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${filePath}`;
    let sha;
    const getRes = await fetch(`${apiUrl}?t=${Date.now()}`, {
      headers: { Authorization: `token ${ownerToken}`, Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (getRes.ok) sha = (await getRes.json()).sha;

    const payload = JSON.stringify(jsonObject, null, 2);
    const putRes = await fetch(apiUrl, {
      method: "PUT",
      headers: {
        Authorization: `token ${ownerToken}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: commitMsg,
        content: utf8ToBase64(payload),
        ...(sha ? { sha } : {}),
        branch: "main",
      }),
    });
    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${putRes.status}`);
    }
    return true;
  }

  async function publishStateToGitHub(silent = false) {
    if (!isOwner) {
      if (!silent) showToast("سجّل الدخول كمالك أولًا.");
      return false;
    }
    if (!ownerToken) {
      if (!silent) {
        showToast("أدخل رمز النشر أولًا لرفع التعديلات لجميع الزوار.");
        document.getElementById("owner-error").textContent = "أدخل رمز النشر (GitHub PAT) لرفع التعديلات للجميع.";
        document.getElementById("owner-token-input").value = "";
        document.getElementById("owner-modal").classList.remove("hidden");
        document.getElementById("owner-token-input").focus();
      }
      return false;
    }
    const publishBtn = document.getElementById("btn-publish");
    if (!silent && publishBtn) {
      publishBtn.disabled = true;
      publishBtn.textContent = "⏳ جارٍ النشر...";
    }
    try {
      const updatedAt = new Date().toISOString();
      await publishFileToGitHub(
        STATE_PATH,
        { updatedAt, men: state.men, women: state.women },
        `chore: update official chess results (${updatedAt.slice(0, 16)})`
      );
      lastUpdated = updatedAt;
      dirty = false;
      localStorage.removeItem(DRAFT_KEY);
      setOwnerUI();
      if (!silent) showToast("✅ تم حفظ النتائج ونشرها لجميع المتصفحات!");
      return true;
    } catch (err) {
      if (!silent) showToast(`تعذر النشر: ${err.message}`);
      return false;
    } finally {
      if (!silent && publishBtn) {
        publishBtn.disabled = false;
        publishBtn.textContent = "☁️ حفظ ونشر للجميع";
      }
    }
  }

  // === Chat Persistence ===
  function loadLocalChat() {
    try { return JSON.parse(localStorage.getItem(LOCAL_CHAT_KEY) || "[]"); } catch { return []; }
  }
  function saveLocalChat(msgs) {
    localStorage.setItem(LOCAL_CHAT_KEY, JSON.stringify(msgs.slice(-200)));
  }
  function mergeMessages(remoteMsgs, localMsgs) {
    const map = new Map();
    for (const m of [...(remoteMsgs || []), ...(localMsgs || [])]) {
      if (m && m.id) map.set(m.id, m);
    }
    return Array.from(map.values()).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }
  function updateChatBadges() {
    const count = chatState.messages.length;
    const b1 = document.getElementById("badge-chat");
    const b2 = document.getElementById("chat-fab-badge");
    if (b1) b1.textContent = count;
    if (b2) b2.textContent = count;
  }

  async function fetchChatState() {
    const ts = Date.now();
    let remote = { updatedAt: null, webhookUrl: "", bannedVisitorIds: [], messages: [] };
    for (const url of [`https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/${CHAT_PATH}?t=${ts}`, `./${CHAT_PATH}?t=${ts}`]) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && Array.isArray(data.messages)) { remote = data; break; }
      } catch {
        // fallback
      }
    }
    if (remote.webhookUrl) {
      try {
        const wRes = await fetch(`${remote.webhookUrl}${remote.webhookUrl.includes("?") ? "&" : "?"}action=list&t=${ts}`, { cache: "no-store" });
        if (wRes.ok) {
          const wData = await wRes.json();
          if (Array.isArray(wData?.messages)) remote.messages = mergeMessages(remote.messages, wData.messages);
        }
      } catch {
        // ignore
      }
    }
    chatState = {
      updatedAt: remote.updatedAt || null,
      webhookUrl: remote.webhookUrl || "",
      bannedVisitorIds: Array.isArray(remote.bannedVisitorIds) ? remote.bannedVisitorIds : [],
      messages: mergeMessages(remote.messages, loadLocalChat()),
    };
    updateChatBadges();
    if (activeView === "chat") renderChat();
  }

  async function publishChatToGitHub() {
    if (!isOwner) return showToast("سجّل الدخول كمالك أولًا.");
    if (!ownerToken) {
      showToast("أدخل رمز النشر أولًا لمزامنة الدردشة لجميع الزوار.");
      document.getElementById("owner-error").textContent = "أدخل رمز النشر (GitHub PAT) لمزامنة الدردشة للجميع.";
      document.getElementById("owner-token-input").value = "";
      document.getElementById("owner-modal").classList.remove("hidden");
      document.getElementById("owner-token-input").focus();
      return;
    }
    try {
      const updatedAt = new Date().toISOString();
      await publishFileToGitHub(
        CHAT_PATH,
        {
          updatedAt,
          webhookUrl: chatState.webhookUrl || "",
          bannedVisitorIds: chatState.bannedVisitorIds || [],
          messages: chatState.messages,
        },
        `chore: sync group chat (${updatedAt.slice(0, 16)})`
      );
      chatState.updatedAt = updatedAt;
      saveLocalChat([]);
      showToast("✅ تم نشر الدردشة وحفظها لجميع الزوار.");
      renderChat();
    } catch (err) {
      showToast(`تعذر نشر الدردشة: ${err.message}`);
    }
  }

  // === FIDE Scoring & Standings ===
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
      w.played++; b.played++;
      if (m.result === "1-0") { w.won++; w.points += 1; b.lost++; }
      else if (m.result === "0-1") { b.won++; b.points += 1; w.lost++; }
      else if (m.result === "1/2") { w.drawn++; w.points += 0.5; b.drawn++; b.points += 0.5; }
    }

    for (const m of group.matches) {
      if (!m.result) continue;
      const w = stats[m.white];
      const b = stats[m.black];
      if (!w || !b) continue;
      if (m.result === "1-0") w.sb += b.points;
      else if (m.result === "0-1") b.sb += w.points;
      else if (m.result === "1/2") { w.sb += b.points * 0.5; b.sb += w.points * 0.5; }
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
    for (const r of rows) pointsCount[r.points] = (pointsCount[r.points] || 0) + 1;

    rows.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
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
    const groupStandings = div.groups.map((g) => ({ group: g, rows: computeGroupStandings(g) }));
    const leaders = groupStandings.filter((gs) => gs.rows.length > 0).map((gs) => ({ ...gs.rows[0], role: "متصدر مجموعة" }));
    const runnersUp = groupStandings.filter((gs) => gs.rows.length > 1).map((gs) => ({ ...gs.rows[1], role: "ثاني مجموعة" }));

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
    const qualified = [...leaders, ...runnersUp.slice(0, needed).map((r) => ({ ...r, role: "أفضل ثاني" }))].slice(0, 8);

    const playerCount = div.groups.reduce((s, g) => s + g.players.length, 0);
    const totalMatches = div.groups.reduce((s, g) => s + g.matches.length, 0);
    const playedMatches = div.groups.reduce((s, g) => s + g.matches.filter((m) => Boolean(m.result)).length, 0);
    return { groupStandings, leaders, runnersUp, wildcardIds, qualified, playerCount, totalMatches, playedMatches, neededWildcards: needed };
  }

  function cryptoShuffle(list) {
    const arr = [...list];
    const buf = new Uint32Array(arr.length);
    crypto.getRandomValues(buf);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = buf[i] % (i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function makeVerificationCode() {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  function generateRoundRobinMatches(groupId, players) {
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
        matches.push({ id: `${groupId}-R${r + 1}-M${i + 1}`, round: r + 1, white: swap ? b.id : a.id, black: swap ? a.id : b.id, result: null });
      }
      const fixed = list[0];
      const rest = list.slice(1);
      rest.unshift(rest.pop());
      list.splice(0, list.length, fixed, ...rest);
    }
    return matches;
  }

  function planWilayaSeparatedDraw(players, numGroups) {
    const byWilaya = new Map();
    for (const p of cryptoShuffle(players)) {
      const key = normWilaya(p.wilaya) || `__no_wilaya_${Math.random()}`;
      if (!byWilaya.has(key)) byWilaya.set(key, []);
      byWilaya.get(key).push(p);
    }
    const buckets = Array.from(byWilaya.entries()).sort((a, b) => b[1].length - a[1].length);
    const groupCounts = Array.from({ length: numGroups }, () => ({ total: 0, wilayas: {} }));
    const plan = [];

    for (const [wKey, members] of buckets) {
      for (const player of members) {
        const candidates = groupCounts.map((gc, idx) => ({
          idx,
          sameW: wKey.startsWith("__no_wilaya_") ? 0 : gc.wilayas[wKey] || 0,
          total: gc.total,
        }));
        const minSameW = Math.min(...candidates.map((c) => c.sameW));
        const step1 = candidates.filter((c) => c.sameW === minSameW);
        const minTotal = Math.min(...step1.map((c) => c.total));
        const step2 = cryptoShuffle(step1.filter((c) => c.total === minTotal));
        const chosen = step2[0].idx;
        groupCounts[chosen].total++;
        if (!wKey.startsWith("__no_wilaya_")) {
          groupCounts[chosen].wilayas[wKey] = (groupCounts[chosen].wilayas[wKey] || 0) + 1;
        }
        plan.push({ player, groupIdx: chosen });
      }
    }
    return cryptoShuffle(plan);
  }

  function countWilayaCollisions(groups) {
    let collisions = 0;
    for (const g of groups || []) {
      const seen = {};
      for (const p of g.players || []) {
        const key = normWilaya(p.wilaya);
        if (!key) continue;
        seen[key] = (seen[key] || 0) + 1;
        if (seen[key] > 1) collisions++;
      }
    }
    return collisions;
  }

  function switchToView(viewName) {
    activeView = viewName;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.getElementById(`view-${viewName}`).classList.add("active");
    if (viewName === "chat") renderChat();
  }

  function renderLiveGroupBoardHtml(groups) {
    if (!groups || !groups.length) return "";
    return `
      <div class="live-groups-board">
        ${groups
          .map(
            (g) => `
              <div class="live-group-card">
                <h4><span>${esc(g.name)}</span><span>${g.players.length}</span></h4>
                <div class="live-group-list">
                  ${g.players
                    .map(
                      (p) => `
                        <div class="live-player-chip">
                          <span>${esc(p.name)}</span>
                          <span class="chip-w">${esc(p.wilaya || "")}</span>
                        </div>
                      `
                    )
                    .join("")}
                </div>
              </div>
            `
          )
          .join("")}
      </div>
    `;
  }

  async function runElectronicDraw(animated) {
    if (!isOwner || isDrawing) return;
    const div = state[activeDivision];
    if (div.roster.length < 4) return showToast("يجب تسجيل 4 لاعبين على الأقل لإجراء القرعة.");
    if (div.groups.length > 0 && !confirm("توجد قرعة سابقة. هل تريد إعادة القرعة ومسح نتائج المجموعات الحالية؟")) return;

    isDrawing = true;
    const prefix = activeDivision === "men" ? "M" : "W";
    const numGroups = Math.max(1, Math.round(div.roster.length / 4));
    const plan = planWilayaSeparatedDraw(div.roster, numGroups);
    const runId = makeVerificationCode();
    const spotlight = document.getElementById("draw-spotlight");
    const spName = document.getElementById("spotlight-name");
    const spMeta = document.getElementById("spotlight-meta");
    const bar = document.getElementById("draw-progress-bar");
    const liveBoard = document.getElementById("live-groups-board-wrap");

    const drawnGroups = Array.from({ length: numGroups }, (_, idx) => ({
      id: `${prefix}${idx + 1}`,
      name: `المجموعة ${ARABIC_LETTERS[idx] || idx + 1}`,
      players: [],
      matches: [],
    }));

    if (animated && spotlight && spName && spMeta && bar) {
      spotlight.classList.add("rolling");
      if (broadcastDrawEnabled && ownerToken) {
        div.drawLive = {
          active: true,
          phase: "rolling",
          runId,
          drawnAt: new Date().toISOString(),
          total: plan.length,
          currentIndex: 0,
          currentPlayer: null,
          currentGroupName: "",
          groups: drawnGroups,
        };
        publishStateToGitHub(true);
      }

      for (let i = 0; i < plan.length; i++) {
        for (let t = 0; t < 4; t++) {
          const fake = plan[(i + t) % plan.length].player;
          spName.textContent = fake.name;
          spMeta.textContent = "جارٍ السحب العشوائي وفصل الولايات...";
          playChime(300 + t * 50, 0.04);
          await new Promise((r) => setTimeout(r, 65));
        }
        const { player, groupIdx } = plan[i];
        const g = drawnGroups[groupIdx];
        const seed = g.players.length + 1;
        g.players.push({ id: `${g.id}-${seed}`, seed, name: player.name, wilaya: player.wilaya || "" });

        spName.textContent = `🎯 ${player.name}${player.wilaya ? ` (${player.wilaya})` : ""}`;
        spMeta.textContent = `→ ${g.name} • (${i + 1} / ${plan.length})`;
        bar.style.width = `${Math.round(((i + 1) / plan.length) * 100)}%`;
        if (liveBoard) liveBoard.innerHTML = renderLiveGroupBoardHtml(drawnGroups);
        playChime(523 + (groupIdx % 4) * 65, 0.1);

        if (broadcastDrawEnabled && ownerToken && ((i + 1) % 4 === 0 || i === plan.length - 1)) {
          div.drawLive = {
            active: i < plan.length - 1,
            phase: i === plan.length - 1 ? "done" : "rolling",
            runId,
            drawnAt: new Date().toISOString(),
            total: plan.length,
            currentIndex: i + 1,
            currentPlayer: player,
            currentGroupName: g.name,
            groups: drawnGroups,
          };
          await publishStateToGitHub(true);
        }
        await new Promise((r) => setTimeout(r, 260));
      }
      for (const g of drawnGroups) g.matches = generateRoundRobinMatches(g.id, g.players);
      div.groups = drawnGroups;
      spotlight.classList.remove("rolling");
    } else {
      for (const { player, groupIdx } of plan) {
        const g = drawnGroups[groupIdx];
        const seed = g.players.length + 1;
        g.players.push({ id: `${g.id}-${seed}`, seed, name: player.name, wilaya: player.wilaya || "" });
      }
      for (const g of drawnGroups) g.matches = generateRoundRobinMatches(g.id, g.players);
      div.groups = drawnGroups;
    }

    const collisions = countWilayaCollisions(div.groups);
    div.knockout = {};
    div.drawLive = {
      active: false,
      phase: "done",
      runId,
      drawnAt: new Date().toISOString(),
      total: plan.length,
      currentIndex: plan.length,
      currentPlayer: null,
      currentGroupName: "",
      groups: div.groups,
    };
    div.drawMeta = {
      drawnAt: new Date().toISOString(),
      verificationCode: runId,
      totalPlayers: plan.length,
      groupCount: div.groups.length,
      wilayaCollisions: collisions,
      mode: animated ? "قرعة مباشرة أمام الجمهور" : "قرعة إلكترونية سريعة",
    };

    isDrawing = false;
    launchConfetti();
    playChime(784, 0.16);
    saveDraftIfOwner();
    if (broadcastDrawEnabled && ownerToken) await publishStateToGitHub(true);
    render();
    showToast(
      collisions === 0
        ? `✅ تمت القرعة بدون أي تكرار لنفس الولاية داخل المجموعات! (رمز: ${runId})`
        : `✅ تمت القرعة بأقل تكرار ممكن للولايات (${collisions})! (رمز: ${runId})`
    );
  }

  // === Soft Delete & Restore preserving player points/SB/results ===
  function findPlayerMatchSnapshot(div, playerName, playerWilaya) {
    const found = { group: null, playerObj: null, groupMatches: [] };
    for (const g of div.groups || []) {
      const p = g.players.find((x) => x.name === playerName && (x.wilaya || "") === (playerWilaya || ""));
      if (p) {
        found.group = g;
        found.playerObj = { ...p };
        found.groupMatches = g.matches.filter((m) => m.white === p.id || m.black === p.id).map((m) => ({ ...m }));
        break;
      }
    }
    return found;
  }

  function softDeletePlayer(idx) {
    const div = state[activeDivision];
    const p = div.roster[idx];
    if (!p) return;
    const snap = findPlayerMatchSnapshot(div, p.name, p.wilaya);
    const record = {
      archiveId: makeVerificationCode(),
      deletedAt: new Date().toISOString(),
      name: p.name,
      wilaya: p.wilaya || "",
      fromGroupId: snap.group ? snap.group.id : null,
      fromGroupName: snap.group ? snap.group.name : null,
      playerObj: snap.playerObj,
      savedMatches: snap.groupMatches,
    };
    if (snap.group && snap.playerObj) {
      snap.group.players = snap.group.players.filter((x) => x.id !== snap.playerObj.id);
      snap.group.matches = snap.group.matches.filter((m) => m.white !== snap.playerObj.id && m.black !== snap.playerObj.id);
    }
    div.roster.splice(idx, 1);
    div.deletedPlayers.push(record);
    saveDraftIfOwner();
    render();
    showToast(`تم نقل "${p.name}" إلى سلة الاسترجاع مع حفظ جميع نتائجه ونقاطه.`);
  }

  function restorePlayer(archiveId) {
    const div = state[activeDivision];
    const aIdx = div.deletedPlayers.findIndex((d) => d.archiveId === archiveId);
    if (aIdx === -1) return;
    const rec = div.deletedPlayers[aIdx];

    div.roster.push({ name: rec.name, wilaya: rec.wilaya || "" });

    if (rec.fromGroupId && rec.playerObj) {
      const g = div.groups.find((x) => x.id === rec.fromGroupId);
      if (g) {
        if (!g.players.some((x) => x.id === rec.playerObj.id)) {
          g.players.push({ ...rec.playerObj });
          g.players.sort((a, b) => a.seed - b.seed);
        }
        const existingIds = new Set(g.matches.map((m) => m.id));
        for (const m of rec.savedMatches || []) {
          if (!existingIds.has(m.id)) g.matches.push({ ...m });
        }
        g.matches.sort((a, b) => a.round - b.round || a.id.localeCompare(b.id));
      }
    }

    div.deletedPlayers.splice(aIdx, 1);
    saveDraftIfOwner();
    render();
    showToast(`✅ تم استرجاع "${rec.name}" مع كامل نقاطه ونتائجه السابقة!`);
  }

  function addPlayerSmart(name, wilaya) {
    const div = state[activeDivision];
    div.roster.push({ name, wilaya });
    if (div.groups.length > 0) {
      const wKey = normWilaya(wilaya);
      const scored = div.groups.map((g, idx) => ({
        idx,
        sameW: wKey ? g.players.filter((p) => normWilaya(p.wilaya) === wKey).length : 0,
        total: g.players.length,
      }));
      scored.sort((a, b) => a.sameW - b.sameW || a.total - b.total);
      const target = div.groups[scored[0].idx];
      const maxSeed = target.players.reduce((m, p) => Math.max(m, p.seed || 0), 0);
      const newId = `${target.id}-${maxSeed + 1}-${Date.now().toString(36).slice(-2)}`;
      const newPlayer = { id: newId, seed: maxSeed + 1, name, wilaya };
      const existingOpponents = [...target.players];
      target.players.push(newPlayer);
      existingOpponents.forEach((opp, i) => {
        target.matches.push({
          id: `${target.id}-ADD-${newId}-${i + 1}`,
          round: Math.min(3, i + 1),
          white: i % 2 === 0 ? newId : opp.id,
          black: i % 2 === 0 ? opp.id : newId,
          result: null,
        });
      });
      showToast(`تمت إضافة "${name}" وتوزيعه في ${target.name} (مع فصل الولايات).`);
    } else {
      showToast(`تمت إضافة "${name}".`);
    }
    saveDraftIfOwner();
    render();
  }

  function renderStats(summary) {
    document.getElementById("badge-men").textContent = state.men.roster.length;
    document.getElementById("badge-women").textContent = state.women.roster.length;
    updateChatBadges();

    const div = state[activeDivision];
    const pct = summary.totalMatches ? Math.round((summary.playedMatches / summary.totalMatches) * 100) : 0;

    document.getElementById("stats-strip").innerHTML = `
      <div class="stat-card"><div class="stat-label">المسجلون في القائمة</div><div class="stat-value">${div.roster.length}</div></div>
      <div class="stat-card"><div class="stat-label">حالة القرعة</div><div class="stat-value" style="font-size:1.1rem">${div.groups.length > 0 ? `تمت (${div.groups.length} مجموعات)` : "بانتظار القرعة"}</div></div>
      <div class="stat-card"><div class="stat-label">مباريات المجموعات</div><div class="stat-value">${summary.playedMatches} / ${summary.totalMatches} <small style="font-size:0.8rem;color:#52635b">(${pct}%)</small></div></div>
      <div class="stat-card"><div class="stat-label">بطاقات التأهل</div><div class="stat-value">${summary.leaders.length} متصدر + ${summary.neededWildcards} أفضل ثاني</div></div>
    `;
  }

  function renderRoster() {
    const container = document.getElementById("view-roster");
    const div = state[activeDivision];
    const divTitle = activeDivision === "men" ? "الذكور" : "الإناث";
    const rosterLocked = div.groups.length > 0;
    const isLiveNow = Boolean(div.drawLive?.active);

    const collisions = rosterLocked ? countWilayaCollisions(div.groups) : 0;
    const wilayaPillHtml = rosterLocked
      ? `<span class="wilaya-status-pill ${collisions > 0 ? "warn" : ""}">${
          collisions === 0 ? "🛡️ فصل الولايات: ممتاز (0 تكرار)" : `🛡️ فصل الولايات: أقل تكرار ممكن (${collisions})`
        }</span>`
      : `<span class="wilaya-status-pill">🛡️ نظام فصل الولايات مفعّل تلقائيًا</span>`;

    const drawMetaHtml = div.drawMeta
      ? `<span class="draw-meta-pill">✅ آخر قرعة: ${new Date(div.drawMeta.drawnAt).toLocaleString("ar-DZ")} • رمز التحقق: ${esc(div.drawMeta.verificationCode)}</span>`
      : `<span class="draw-meta-pill">⏳ لم تُجرَ القرعة بعد — يمكنك إضافة أو حذف اللاعبين</span>`;

    const drawControlsHtml = isOwner
      ? `<div class="draw-controls no-print">
           <label class="draw-toggle-label"><input type="checkbox" id="chk-broadcast-draw" ${broadcastDrawEnabled ? "checked" : ""} /> بث مباشر للمتصفحات</label>
           <button id="btn-sound-toggle" class="btn btn-light" type="button">${soundEnabled ? "🔊 الصوت" : "🔇 كتم"}</button>
           <button id="btn-draw-live" class="btn btn-gold" type="button" ${div.roster.length < 4 ? "disabled" : ""}>🎲 قرعة مباشرة أمام الجمهور</button>
           <button id="btn-draw-fast" class="btn btn-light" type="button" ${div.roster.length < 4 ? "disabled" : ""}>⚡ قرعة سريعة</button>
           ${rosterLocked ? `<button id="btn-clear-draw" class="btn btn-danger-outline" type="button">🔓 مسح القرعة</button>` : ""}
         </div>`
      : "";

    const rowsHtml = div.roster.length
      ? div.roster
          .map((p, idx) => {
            const snap = rosterLocked ? findPlayerMatchSnapshot(div, p.name, p.wilaya) : null;
            const grpLabel = snap?.group ? `<span class="q-tag leader">${esc(snap.group.name)}</span>` : "";
            return `
              <tr>
                <td><span class="rank-pill">${idx + 1}</span></td>
                <td class="name-col"><div class="player-name-cell"><span class="player-name">${esc(p.name)}</span>${grpLabel}</div></td>
                <td>${esc(p.wilaya || "—")}</td>
                ${
                  isOwner
                    ? `<td class="no-print"><button class="roster-del-btn" data-del-idx="${idx}" type="button">🗑 حذف</button></td>`
                    : ""
                }
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="${isOwner ? 4 : 3}" style="padding:20px;color:#52635b">لا توجد أسماء مسجلة في فئة ${divTitle} بعد.</td></tr>`;

    const sideHtml = isOwner
      ? `
        <div class="card setup-card">
          <h2>إدارة قائمة اللاعبين (${divTitle})</h2>
          <p class="setup-hint">${
            rosterLocked
              ? "يمكنك إضافة لاعب جديد حتى بعد القرعة (سيُوزّع تلقائيًا على مجموعة لا تضم ولايته إن أمكن). كما يمكنك حذف أي لاعب واسترجاعه لاحقًا مع نقاطه ونتائجه."
              : "أضف أو احذف اللاعبين بحرية قبل القرعة. توزّع القرعة أبناء الولاية الواحدة على مجموعات مختلفة تلقائيًا."
          }</p>
          <div class="setup-form">
            <div class="roster-form-row">
              <input id="roster-add-name" class="roster-input" type="text" placeholder="الاسم الكامل" />
              <input id="roster-add-wilaya" class="roster-input" type="text" placeholder="الولاية" />
              <button id="btn-roster-add" class="btn btn-primary" type="button">+ إضافة</button>
            </div>
            ${
              !rosterLocked
                ? `
                  <textarea id="roster-bulk-input" placeholder="لصق قائمة كاملة دفعة واحدة (اسم في كل سطر):
أحمد بن علي - بسكرة
محمد مرابط - الجزائر"></textarea>
                  <div style="display:flex;flex-wrap:wrap;gap:8px">
                    <button id="btn-roster-bulk" class="btn btn-outline" type="button">استبدال القائمة</button>
                    <button id="btn-roster-append" class="btn btn-outline" type="button">إضافة النص للقائمة</button>
                  </div>
                `
                : `<div style="margin-top:8px"><button id="btn-goto-groups" class="btn btn-primary" type="button">عرض المجموعات والجولات ←</button></div>`
            }
          </div>
        </div>
      `
      : `
        <div class="card setup-card">
          <h2>شفافية القرعة الإلكترونية</h2>
          <p class="setup-hint">تعرض هذه الصفحة القائمة الاسمية الرسمية لفئة <strong>${divTitle}</strong>. عند بدء القرعة المباشرة ستظهر النتائج والمؤثرات لحظيًا على هاتفك ومتصفحك.</p>
          ${rosterLocked ? `<div style="margin-top:12px"><button id="btn-goto-groups" class="btn btn-primary" type="button">عرض المجموعات والجولات ←</button></div>` : ""}
        </div>
      `;

    const archiveHtml =
      isOwner && div.deletedPlayers.length > 0
        ? `
          <div class="card deleted-archive-card">
            <div class="section-head">
              <h2>↺ سلة الاسترجاع — اللاعبون المحذوفون (${div.deletedPlayers.length})</h2>
              <p>استرجاع أي لاعب يُعيد اسمه ومجموعته وجميع نقاطه ومعامل SB ونتائجه فورًا.</p>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>#</th><th class="name-col">الاسم واللقب</th><th>الولاية</th><th>المجموعة السابقة</th><th>المباريات المحفوظة</th><th>إجراء</th></tr></thead>
                <tbody>
                  ${div.deletedPlayers
                    .map(
                      (d, i) => `
                        <tr>
                          <td>${i + 1}</td>
                          <td class="name-col"><strong>${esc(d.name)}</strong></td>
                          <td>${esc(d.wilaya || "—")}</td>
                          <td>${esc(d.fromGroupName || "قبل القرعة")}</td>
                          <td>${(d.savedMatches || []).filter((m) => m.result).length} نتيجة</td>
                          <td><button class="restore-btn" data-restore-id="${esc(d.archiveId)}" type="button">↺ استرجاع</button></td>
                        </tr>
                      `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        `
        : "";

    const spotlightGroups = isLiveNow ? div.drawLive.groups : div.groups;
    const spotlightTitle = isLiveNow
      ? `🔴 مباشر الآن: ${div.drawLive.currentPlayer ? div.drawLive.currentPlayer.name : "جارٍ السحب..."}`
      : rosterLocked
      ? "✅ تم توزيع اللاعبين على المجموعات مع فصل الولايات"
      : div.roster.length >= 4
      ? "جاهز لبدء القرعة الإلكترونية المباشرة"
      : "أضف 4 لاعبين على الأقل";
    const spotlightMeta = isLiveNow
      ? `${div.drawLive.currentGroupName ? `→ ${div.drawLive.currentGroupName} • ` : ""}${div.drawLive.currentIndex} / ${div.drawLive.total}`
      : rosterLocked
      ? `${div.groups.length} مجموعات • اضغط «المجموعات والجولات» لمشاهدة الجدول`
      : `سيُوزّع ${div.roster.length} لاعبًا عشوائيًا بدون جمع نفس الولاية`;

    container.innerHTML = `
      <div class="draw-stage">
        <div class="draw-stage-head">
          <div>
            <h2>${isLiveNow ? '<span class="live-dot"></span> ' : ""}🎲 منصة القرعة الإلكترونية — الشطرنج (${divTitle})</h2>
            <p>عدد المسجلين: <strong>${div.roster.length}</strong> • عشوائية تشفيرية + فصل الولايات</p>
          </div>
          ${drawControlsHtml}
        </div>
        <div id="draw-spotlight" class="draw-spotlight ${isLiveNow ? "rolling" : ""}">
          <div id="spotlight-name" class="spotlight-name">${esc(spotlightTitle)}</div>
          <div id="spotlight-meta" class="spotlight-meta">${esc(spotlightMeta)}</div>
        </div>
        <div class="draw-progress"><div id="draw-progress-bar" class="draw-progress-bar" style="width:${
          isLiveNow && div.drawLive.total ? Math.round((div.drawLive.currentIndex / div.drawLive.total) * 100) : rosterLocked ? "100" : "0"
        }%"></div></div>
        <div id="live-groups-board-wrap">${renderLiveGroupBoardHtml(spotlightGroups)}</div>
        ${drawMetaHtml}${wilayaPillHtml}
      </div>

      <div class="roster-grid">
        <div class="card">
          <div class="section-head">
            <h2>القائمة الاسمية الرسمية (${divTitle})</h2>
            <p>${div.roster.length} مشارك(ة) • ${rosterLocked ? "موزعون على المجموعات" : "مفتوحة قبل القرعة"}</p>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>#</th><th class="name-col">الاسم واللقب</th><th>الولاية</th>${isOwner ? `<th class="no-print">حذف</th>` : ""}</tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
        ${sideHtml}
      </div>
      ${archiveHtml}
    `;

    const gotoBtn = document.getElementById("btn-goto-groups");
    if (gotoBtn) gotoBtn.addEventListener("click", () => switchToView("groups"));

    if (isOwner) {
      const bcChk = document.getElementById("chk-broadcast-draw");
      if (bcChk) bcChk.addEventListener("change", () => (broadcastDrawEnabled = bcChk.checked));
      const sndBtn = document.getElementById("btn-sound-toggle");
      if (sndBtn) sndBtn.addEventListener("click", () => { soundEnabled = !soundEnabled; render(); });

      const liveBtn = document.getElementById("btn-draw-live");
      const fastBtn = document.getElementById("btn-draw-fast");
      const clearBtn = document.getElementById("btn-clear-draw");
      if (liveBtn) liveBtn.addEventListener("click", () => runElectronicDraw(true));
      if (fastBtn) fastBtn.addEventListener("click", () => runElectronicDraw(false));
      if (clearBtn) {
        clearBtn.addEventListener("click", () => {
          openConfirmModal(
            "هل تريد مسح القرعة الحالية وإعادة فتح القائمة من جديد؟",
            "سيتم مسح توزيع المجموعات ونتائجها الحالية فقط (الأسماء تبقى محفوظة).",
            () => {
              div.groups = []; div.knockout = {}; div.drawMeta = null; div.drawLive = null;
              saveDraftIfOwner(); render();
              showToast("تم مسح القرعة وإعادة فتح القائمة.");
            }
          );
        });
      }

      document.getElementById("btn-roster-add").addEventListener("click", () => {
        const name = document.getElementById("roster-add-name").value.trim();
        const wilaya = document.getElementById("roster-add-wilaya").value.trim();
        if (!name) return showToast("أدخل اسم اللاعب(ة) أولًا.");
        addPlayerSmart(name, wilaya);
      });

      const bulkBtn = document.getElementById("btn-roster-bulk");
      const appendBtn = document.getElementById("btn-roster-append");
      const parseBulk = () =>
        (document.getElementById("roster-bulk-input")?.value || "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => {
            const parts = line.split(/[-–—,]/).map((s) => s.trim());
            return { name: parts[0], wilaya: parts[1] || "" };
          });
      if (bulkBtn) bulkBtn.addEventListener("click", () => {
        const parsed = parseBulk();
        if (!parsed.length) return showToast("الصق قائمة الأسماء أولًا.");
        div.roster = parsed; saveDraftIfOwner(); render();
        showToast(`تم تحديث القائمة (${parsed.length}).`);
      });
      if (appendBtn) appendBtn.addEventListener("click", () => {
        const parsed = parseBulk();
        if (!parsed.length) return showToast("الصق قائمة الأسماء أولًا.");
        div.roster.push(...parsed); saveDraftIfOwner(); render();
        showToast(`تمت إضافة ${parsed.length} مشارك(ة).`);
      });

      container.querySelectorAll("[data-del-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.delIdx);
          const p = div.roster[idx];
          if (!p) return;
          const snap = rosterLocked ? findPlayerMatchSnapshot(div, p.name, p.wilaya) : null;
          const savedCount = snap ? snap.groupMatches.filter((m) => m.result).length : 0;
          openConfirmModal(
            `هل أنت متأكد من حذف «${p.name}»؟`,
            `<strong>الاسم:</strong> ${esc(p.name)}<br><strong>الولاية:</strong> ${esc(p.wilaya || "—")}${
              snap?.group ? `<br><strong>المجموعة:</strong> ${esc(snap.group.name)}` : ""
            }<br><strong>نتائج محفوظة:</strong> ${savedCount} مباراة — <em>ستعود كاملة مع نقاطه ومعامل SB فور استرجاعه من سلة الاسترجاع.</em>`,
            () => softDeletePlayer(idx)
          );
        });
      });

      container.querySelectorAll("[data-restore-id]").forEach((btn) => {
        btn.addEventListener("click", () => restorePlayer(btn.dataset.restoreId));
      });
    }
  }

  function renderWaitingForDraw() {
    const div = state[activeDivision];
    const divTitle = activeDivision === "men" ? "الذكور" : "الإناث";
    return `
      <div class="card waiting-draw-card">
        <div style="font-size:2.4rem">🎲</div>
        <h2>الدورة لم تبدأ بعد — بانتظار إجراء القرعة الإلكترونية</h2>
        <p>عدد المسجلين في القائمة الاسمية لفئة <strong>${divTitle}</strong>: <strong>${div.roster.length}</strong>. أجرِ القرعة العشوائية من تبويب «القائمة والقرعة» قبل انطلاق الجولات.</p>
        <button class="btn btn-primary" type="button" id="btn-go-roster-draw">الانتقال إلى القائمة والقرعة ←</button>
      </div>
    `;
  }

  function renderMatchCenter(group, m) {
    if (isOwner) {
      return `
        <div class="result-btns no-print">
          <button class="r-btn ${m.result === "1-0" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="1-0" title="فوز الأبيض">1-0</button>
          <button class="r-btn ${m.result === "1/2" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="1/2" title="تعادل">½</button>
          <button class="r-btn ${m.result === "0-1" ? "active" : ""}" data-group="${group.id}" data-match="${m.id}" data-res="0-1" title="فوز الأسود">0-1</button>
          ${m.result ? `<button class="r-btn clear" data-group="${group.id}" data-match="${m.id}" data-res="" title="مسح">×</button>` : ""}
        </div>
      `;
    }
    const label = m.result === "1-0" ? "1 - 0" : m.result === "0-1" ? "0 - 1" : m.result === "1/2" ? "½ - ½" : "—";
    return `<span class="result-pill ${m.result ? "done" : ""}">${label}</span>`;
  }

  function renderGroups(summary) {
    const container = document.getElementById("view-groups");
    if (state[activeDivision].groups.length === 0) {
      container.innerHTML = renderWaitingForDraw();
      container.querySelector("#btn-go-roster-draw").addEventListener("click", () => switchToView("roster"));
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
            const tag = isLeader ? `<span class="q-tag leader">متصدر</span>` : isWildcard ? `<span class="q-tag wildcard">أفضل 2</span>` : "";
            return `
              <tr class="${isLeader ? "rank-1" : isWildcard ? "rank-2-best" : ""}">
                <td><span class="rank-pill">${idx + 1}</span></td>
                <td class="name-col"><span class="player-name">${esc(r.name)}</span>${tag}${r.wilaya ? `<span class="player-wilaya">${esc(r.wilaya)}</span>` : ""}</td>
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
                        <div class="side white ${m.result === "1-0" ? "winner" : ""}"><span class="p-n">⚪ ${esc(w.name)}</span>${w.wilaya ? `<span class="p-w">(${esc(w.wilaya)})</span>` : ""}</div>
                        ${renderMatchCenter(group, m)}
                        <div class="side black ${m.result === "0-1" ? "winner" : ""}"><span class="p-n">⚫ ${esc(b.name)}</span>${b.wilaya ? `<span class="p-w">(${esc(b.wilaya)})</span>` : ""}</div>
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
              <span class="group-progress ${allDone ? "done" : ""}">${played} / ${group.matches.length} مباريات</span>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>#</th><th class="name-col">اللاعب</th><th>لعب</th><th>النقاط</th><th>SB</th></tr></thead>
                <tbody>${tableRows}</tbody>
              </table>
            </div>
            <div class="rounds-box">${roundsHtml}</div>
          </article>
        `;
      })
      .join("");

    container.innerHTML = `<div class="groups-grid">${cardsHtml}</div>`;

    if (isOwner) {
      container.querySelectorAll(".r-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const g = state[activeDivision].groups.find((x) => x.id === btn.dataset.group);
          const m = g && g.matches.find((x) => x.id === btn.dataset.match);
          if (!m) return;
          m.result = btn.dataset.res || null;
          saveDraftIfOwner(); render();
        });
      });
    }
  }

  function renderQualifiers(summary) {
    const container = document.getElementById("view-qualifiers");
    if (!summary.groupStandings.length) {
      container.innerHTML = renderWaitingForDraw();
      container.querySelector("#btn-go-roster-draw").addEventListener("click", () => switchToView("roster"));
      return;
    }

    const qRows = summary.qualified
      .map(
        (p, idx) => `
          <tr class="${p.role === "أفضل ثاني" ? "rank-2-best" : "rank-1"}">
            <td><span class="rank-pill">${idx + 1}</span></td>
            <td class="name-col"><span class="player-name">${esc(p.name)}</span>${p.wilaya ? `<span class="player-wilaya">${esc(p.wilaya)}</span>` : ""}</td>
            <td>${esc(p.groupName)}</td>
            <td><span class="q-tag ${p.role === "أفضل ثاني" ? "wildcard" : "leader"}">${esc(p.role)}</span></td>
            <td>${p.played}</td>
            <td class="pts-cell">${fmt(p.points)}</td>
            <td>${fmt(p.sb)}</td>
            <td>${p.won}</td>
          </tr>
        `
      )
      .join("");

    const r2Rows = summary.runnersUp
      .map(
        (p, idx) => `
          <tr class="${summary.wildcardIds.has(p.id) ? "rank-2-best" : ""}">
            <td><span class="rank-pill">${idx + 1}</span></td>
            <td class="name-col"><span class="player-name">${esc(p.name)}</span>${summary.wildcardIds.has(p.id) ? `<span class="q-tag wildcard">متأهل</span>` : ""}${p.wilaya ? `<span class="player-wilaya">${esc(p.wilaya)}</span>` : ""}</td>
            <td>${esc(p.groupName)}</td>
            <td>${p.played}</td>
            <td class="pts-cell">${fmt(p.points)}</td>
            <td>${fmt(p.sb)}</td>
            <td>${p.won}</td>
          </tr>
        `
      )
      .join("");

    container.innerHTML = `
      <div class="qual-grid">
        <div class="card">
          <div class="section-head"><h2>المتأهلون إلى ربع النهائي (التصنيف #1 – #8)</h2><p>الترتيب حسب النقاط ← معامل SB ← عدد الانتصارات</p></div>
          <div class="table-wrap"><table><thead><tr><th>التصنيف</th><th class="name-col">اللاعب</th><th>المجموعة</th><th>الصفة</th><th>لعب</th><th>النقاط</th><th>SB</th><th>الفوز</th></tr></thead><tbody>${qRows}</tbody></table></div>
        </div>
        <div class="card">
          <div class="section-head"><h2>ترتيب أصحاب المركز الثاني عبر المجموعات</h2><p>يتأهل ${summary.neededWildcards} لاعب(ين) لإكمال العدد إلى 8</p></div>
          <div class="table-wrap"><table><thead><tr><th>#</th><th class="name-col">اللاعب</th><th>المجموعة</th><th>لعب</th><th>النقاط</th><th>SB</th><th>الفوز</th></tr></thead><tbody>${r2Rows}</tbody></table></div>
        </div>
      </div>
    `;
  }

  function getKoOutcome(key, p1, p2) {
    const val = state[activeDivision].knockout[key];
    if (!val || !p1 || !p2) return { winner: null, loser: null, val: "" };
    if (val === "p1") return { winner: p1, loser: p2, val };
    if (val === "p2") return { winner: p2, loser: p1, val };
    return { winner: null, loser: null, val: "" };
  }

  function renderKoMatch(key, title, p1, p2, extraClass = "") {
    const out = getKoOutcome(key, p1, p2);
    const slot = (p, isWin, fallback) =>
      p
        ? `<div class="ko-slot ${isWin ? "winner" : ""}"><div class="ko-player">${p.seedLabel ? `<span class="seed-badge">${esc(p.seedLabel)}</span>` : ""}<div><div class="ko-name">${esc(p.name)}</div><span class="ko-origin">${esc(p.groupName || "")}${p.wilaya ? ` • ${esc(p.wilaya)}` : ""}</span></div></div><strong>${isWin ? "فائز ✓" : ""}</strong></div>`
        : `<div class="ko-slot"><div class="ko-player"><span class="ko-name" style="color:#85948d">${esc(fallback)}</span></div></div>`;

    const actions =
      isOwner && p1 && p2
        ? `<div class="ko-actions no-print">
             <button class="r-btn ${out.val === "p1" ? "active" : ""}" data-ko="${key}" data-win="p1">فوز ${esc(p1.name.split(" ")[0])}</button>
             <button class="r-btn ${out.val === "p2" ? "active" : ""}" data-ko="${key}" data-win="p2">فوز ${esc(p2.name.split(" ")[0])}</button>
             ${out.val ? `<button class="r-btn clear" data-ko="${key}" data-win="">×</button>` : ""}
           </div>`
        : "";

    return `
      <div class="ko-card ${extraClass}">
        <div class="ko-meta"><span>${esc(title)}</span><span>${out.winner ? `تأهل: ${esc(out.winner.name.split(" ")[0])}` : "بانتظار النتيجة"}</span></div>
        ${slot(p1, out.winner === p1, "يُحدد لاحقًا")}
        ${slot(p2, out.winner === p2, "يُحدد لاحقًا")}
        ${actions}
      </div>
    `;
  }

  function renderKnockout(summary) {
    const container = document.getElementById("view-knockout");
    if (!summary.groupStandings.length) {
      container.innerHTML = renderWaitingForDraw();
      container.querySelector("#btn-go-roster-draw").addEventListener("click", () => switchToView("roster"));
      return;
    }
    const q = summary.qualified.map((p, i) => ({ ...p, seedLabel: `#${i + 1}` }));
    const s = (i) => q[i] || null;
    const qf1 = getKoOutcome("QF1", s(0), s(7));
    const qf2 = getKoOutcome("QF2", s(3), s(4));
    const qf3 = getKoOutcome("QF3", s(1), s(6));
    const qf4 = getKoOutcome("QF4", s(2), s(5));
    const sf1 = getKoOutcome("SF1", qf1.winner, qf2.winner);
    const sf2 = getKoOutcome("SF2", qf3.winner, qf4.winner);
    const fin = getKoOutcome("FINAL", sf1.winner, sf2.winner);
    const thr = getKoOutcome("THIRD", sf1.loser, sf2.loser);

    const champHtml = fin.winner
      ? `<div class="champion-banner"><div class="trophy">🏆</div><div><h2>بطل الدورة: ${esc(fin.winner.name)}</h2><p>${esc(fin.winner.wilaya || "")}${thr.winner ? ` • المركز الثالث: ${esc(thr.winner.name)}` : ""}</p></div></div>`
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
          ${renderKoMatch("SF1", "نصف النهائي 1", qf1.winner, qf2.winner)}
          ${renderKoMatch("SF2", "نصف النهائي 2", qf3.winner, qf4.winner)}
        </div>
        <div class="bracket-col" style="justify-content:center;">
          <div class="bracket-col-title">النهائي والمركز الثالث</div>
          ${renderKoMatch("FINAL", "🏆 المباراة النهائية", sf1.winner, sf2.winner, "final-card")}
          ${renderKoMatch("THIRD", "🥉 تحديد المركز الثالث", sf1.loser, sf2.loser)}
        </div>
      </div>
    `;

    if (isOwner) {
      container.querySelectorAll("[data-ko]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!btn.dataset.win) delete state[activeDivision].knockout[btn.dataset.ko];
          else state[activeDivision].knockout[btn.dataset.ko] = btn.dataset.win;
          saveDraftIfOwner(); render();
        });
      });
    }
  }

  // === Group Chat Renderer ===
  function renderChat() {
    const container = document.getElementById("view-chat");
    if (!container) return;
    const myId = getOrCreateVisitorId();
    const savedProfile = (() => {
      try { return JSON.parse(localStorage.getItem(VISITOR_PROFILE_KEY) || "{}"); } catch { return {}; }
    })();
    const isBanned = !isOwner && chatState.bannedVisitorIds.includes(myId);

    const msgsHtml = chatState.messages.length
      ? chatState.messages
          .map((m) => {
            const isOwnerMsg = m.role === "owner";
            const isMine = m.meta?.visitorId === myId && !isOwnerMsg;
            const ownerMetaHtml =
              isOwner && m.meta
                ? `
                  <div class="chat-meta-owner">
                    <span class="chat-meta-chip">ID: ${esc(m.meta.visitorId || "—")}</span>
                    ${m.meta.contact ? `<span class="chat-meta-chip">تواصل: ${esc(m.meta.contact)}</span>` : ""}
                    <span class="chat-meta-chip">${esc(m.meta.screen || "—")}</span>
                    <span class="chat-meta-chip">${esc(m.meta.timezone || "—")}</span>
                    <span class="chat-meta-chip">${esc(m.meta.language || "—")}</span>
                    <span class="chat-meta-chip">${esc((m.meta.platform || "").slice(0, 28))}</span>
                    <span class="chat-meta-chip" title="${esc(m.meta.userAgent || "")}">${esc((m.meta.userAgent || "").slice(0, 42))}…</span>
                  </div>
                  <div class="chat-mod-actions">
                    <button class="roster-del-btn" data-chat-del="${esc(m.id)}" type="button">🗑 حذف الرسالة</button>
                    ${
                      m.meta.visitorId && !isOwnerMsg
                        ? `<button class="btn btn-outline" style="padding:3px 8px;font-size:0.74rem" data-chat-ban="${esc(m.meta.visitorId)}" type="button">${
                            chatState.bannedVisitorIds.includes(m.meta.visitorId) ? "رفع الحظر" : "🚫 حظر المرسل"
                          }</button>`
                        : ""
                    }
                  </div>
                `
                : "";
            return `
              <div class="chat-bubble ${isOwnerMsg ? "owner-msg" : isMine ? "mine-msg" : ""}">
                <div class="chat-bubble-head">
                  <div>
                    <span class="chat-sender">${esc(m.senderName || "زائر")}</span>
                    ${isOwnerMsg ? `<span class="chat-role-badge">المنظم / المالك</span>` : ""}
                  </div>
                  <span class="chat-time">${new Date(m.createdAt).toLocaleString("ar-DZ")}</span>
                </div>
                <p class="chat-text">${esc(m.text)}</p>
                ${ownerMetaHtml}
              </div>
            `;
          })
          .join("")
      : `<div class="chat-empty">لا توجد رسائل بعد. شارك تساؤلك أو اقتراحك بخصوص الدورة!</div>`;

    const ownerPanelHtml = isOwner
      ? `
        <div class="card" style="padding:16px">
          <h3 style="margin:0 0 8px;color:var(--primary-dark)">🛡️ لوحة إشراف الدردشة (خاصة بالمالك)</h3>
          <p class="chat-notice" style="margin-bottom:10px">تظهر معلومات المرسل التقنية ووسيلة التواصل لك وحدك فقط (<strong>${OWNER_EMAIL}</strong>) لمتابعة التجاوزات وحفظ الآداب العامة.</p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button id="btn-chat-publish" class="btn btn-primary" type="button">☁️ نشر ومزامنة الدردشة للجميع</button>
            <label style="font-size:0.78rem;font-weight:700;color:var(--muted)">رابط خادم المزامنة الفورية (اختياري):</label>
            <input id="chat-webhook-input" type="url" dir="ltr" placeholder="https://..." value="${esc(chatState.webhookUrl || "")}" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-family:inherit;font-size:0.82rem" />
            <button id="btn-save-webhook" class="btn btn-outline" type="button">حفظ رابط الخادم</button>
            <button id="btn-chat-refresh" class="btn btn-outline" type="button">↻ تحديث الرسائل</button>
          </div>
        </div>
      `
      : `
        <div class="card" style="padding:16px">
          <h3 style="margin:0 0 8px;color:var(--primary-dark)">📜 ميثاق الدردشة الجماعية</h3>
          <ul style="margin:0;padding-right:18px;font-size:0.84rem;color:var(--muted);line-height:1.8">
            <li>علبة الدردشة مخصّصة للتساؤلات والاقتراحات البنّاءة حول الدورة.</li>
            <li>يُرجى الالتزام بالآداب العامة والروح الرياضية.</li>
            <li>تُحفظ معلومات المرسل تلقائيًا وتُتاح حصريًا لمالك المنصة (<strong>${OWNER_EMAIL}</strong>) لضمان الانضباط والتواصل عند اللزوم.</li>
          </ul>
          <div style="margin-top:12px">
            <button id="btn-chat-refresh" class="btn btn-outline" type="button">↻ تحديث الرسائل</button>
          </div>
        </div>
      `;

    container.innerHTML = `
      <div class="chat-layout">
        <div class="card chat-card">
          <div class="section-head">
            <div>
              <h2>💬 علبة الدردشة الجماعية (التساؤلات والاقتراحات)</h2>
              <p>${chatState.messages.length} رسالة • مفتوحة لكل من يملك رابط البوابة</p>
            </div>
            <span class="chat-sync-status ${chatState.webhookUrl ? "live" : ""}">
              ${chatState.webhookUrl ? "🟢 مزامنة فورية بين الأجهزة" : "🟡 محفوظة محليًا + مزامنة عند نشر المالك"}
            </span>
          </div>
          <div id="chat-messages-box" class="chat-messages">${msgsHtml}</div>
          <form id="chat-form" class="chat-composer">
            ${
              isBanned
                ? `<div class="chat-empty" style="color:var(--danger);padding:12px">تم تقييد إمكانية الإرسال لهذا الجهاز من قِبل إدارة الدورة.</div>`
                : `
                  <div class="chat-composer-row">
                    <input id="chat-name" type="text" placeholder="الاسم أو اللقب (مطلوب)" value="${esc(isOwner ? "إدارة الدورة (المالك)" : savedProfile.name || "")}" required />
                    <input id="chat-contact" type="text" placeholder="بريد إلكتروني أو هاتف (اختياري — يُعرض للمالك فقط)" value="${esc(savedProfile.contact || "")}" />
                  </div>
                  <textarea id="chat-text" placeholder="اكتب سؤالك أو اقتراحك هنا..." required></textarea>
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="chat-notice">بإرسالك توافق على حفظ بيانات الجلسة تلقائيًا لدى مالك المشروع فقط (${OWNER_EMAIL}).</span>
                    <button class="btn btn-primary" type="submit">📤 إرسال الرسالة</button>
                  </div>
                `
            }
          </form>
        </div>
        ${ownerPanelHtml}
      </div>
    `;

    const msgBox = document.getElementById("chat-messages-box");
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    const refBtn = document.getElementById("btn-chat-refresh");
    if (refBtn) refBtn.addEventListener("click", () => fetchChatState().then(() => showToast("تم تحديث الدردشة.")));

    const form = document.getElementById("chat-form");
    if (form && !isBanned) {
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const senderName = document.getElementById("chat-name").value.trim();
        const contact = document.getElementById("chat-contact").value.trim();
        const text = document.getElementById("chat-text").value.trim();
        if (!senderName || !text) return;
        localStorage.setItem(VISITOR_PROFILE_KEY, JSON.stringify({ name: senderName, contact }));

        const msg = {
          id: `M-${Date.now().toString(36)}-${makeVerificationCode().slice(0, 4)}`,
          senderName,
          text,
          role: isOwner ? "owner" : "visitor",
          createdAt: new Date().toISOString(),
          meta: collectVisitorMeta(contact),
        };
        chatState.messages.push(msg);
        const locals = loadLocalChat();
        locals.push(msg);
        saveLocalChat(locals);
        updateChatBadges();
        renderChat();

        if (chatState.webhookUrl) {
          fetch(chatState.webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "post", message: msg }),
          }).catch(() => {});
        }
        showToast(isOwner && ownerToken ? "تم إضافة الرسالة — اضغط «نشر ومزامنة الدردشة» لتثبيتها للجميع." : "تم إرسال رسالتك بنجاح.");
      });
    }

    if (isOwner) {
      const pubBtn = document.getElementById("btn-chat-publish");
      if (pubBtn) pubBtn.addEventListener("click", publishChatToGitHub);
      const saveWh = document.getElementById("btn-save-webhook");
      if (saveWh) saveWh.addEventListener("click", () => {
        chatState.webhookUrl = document.getElementById("chat-webhook-input").value.trim();
        showToast("تم تحديث رابط الخادم — اضغط «نشر ومزامنة الدردشة».");
      });
      container.querySelectorAll("[data-chat-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.chatDel;
          chatState.messages = chatState.messages.filter((m) => m.id !== id);
          saveLocalChat(loadLocalChat().filter((m) => m.id !== id));
          updateChatBadges(); renderChat();
          showToast("تم حذف الرسالة (اضغط «نشر ومزامنة» لتحديث النسخة العامة).");
        });
      });
      container.querySelectorAll("[data-chat-ban]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const vid = btn.dataset.chatBan;
          const idx = chatState.bannedVisitorIds.indexOf(vid);
          if (idx === -1) chatState.bannedVisitorIds.push(vid);
          else chatState.bannedVisitorIds.splice(idx, 1);
          renderChat();
          showToast(idx === -1 ? "تم حظر هذا المرسل محليًا." : "تم رفع الحظر عن المرسل.");
        });
      });
    }
  }

  function render() {
    const summary = computeDivisionSummary(state[activeDivision]);
    renderStats(summary);
    renderRoster();
    renderGroups(summary);
    renderQualifiers(summary);
    renderKnockout(summary);
    if (activeView === "chat") renderChat();
  }

  // Confirm Modal Listeners
  const confirmModal = document.getElementById("confirm-modal");
  document.getElementById("btn-confirm-no").addEventListener("click", () => {
    pendingConfirmAction = null;
    confirmModal.classList.add("hidden");
  });
  document.getElementById("btn-confirm-yes").addEventListener("click", () => {
    const fn = pendingConfirmAction;
    pendingConfirmAction = null;
    confirmModal.classList.add("hidden");
    if (typeof fn === "function") fn();
  });
  confirmModal.addEventListener("click", (e) => {
    if (e.target === confirmModal) {
      pendingConfirmAction = null;
      confirmModal.classList.add("hidden");
    }
  });

  // Owner Auth Modal
  const modal = document.getElementById("owner-modal");
  const tokenInput = document.getElementById("owner-token-input");
  const modalErr = document.getElementById("owner-error");

  document.getElementById("btn-owner-auth").addEventListener("click", () => {
    if (isOwner) {
      if (dirty && !confirm("لديك تعديلات غير منشورة. هل تريد الخروج؟")) return;
      isOwner = false; ownerToken = ""; dirty = false;
      localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(OWNER_SESSION_KEY); localStorage.removeItem(DRAFT_KEY);
      setOwnerUI(); fetchOfficialState(false);
      showToast("تم العودة إلى وضع المشاهدة فقط.");
      return;
    }
    modalErr.textContent = ""; tokenInput.value = "";
    modal.classList.remove("hidden"); tokenInput.focus();
  });
  document.getElementById("btn-owner-cancel").addEventListener("click", () => modal.classList.add("hidden"));
  tokenInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); document.getElementById("btn-owner-confirm").click(); }
  });
  document.getElementById("btn-owner-confirm").addEventListener("click", async () => {
    const candidate = tokenInput.value.trim();
    if (!candidate) return (modalErr.textContent = "أدخل رمز المالك السريع أو رمز النشر.");
    modalErr.textContent = "جارٍ التحقق...";
    if (await verifyOwnerPin(candidate)) {
      isOwner = true;
      localStorage.setItem(OWNER_SESSION_KEY, "1");
      modal.classList.add("hidden");
      setOwnerUI(); render();
      showToast("✅ تم تفعيل وضع المالك بالرمز السريع!");
      return;
    }
    if (await verifyOwnerToken(candidate)) {
      ownerToken = candidate; isOwner = true;
      localStorage.setItem(TOKEN_KEY, ownerToken);
      localStorage.setItem(OWNER_SESSION_KEY, "1");
      modal.classList.add("hidden");
      setOwnerUI(); render();
      showToast("✅ تم تفعيل وضع المالك وصلاحية النشر بنجاح!");
      return;
    }
    modalErr.textContent = "الرمز غير صحيح. تأكد من رمز المالك السريع أو رمز النشر.";
  });

  document.getElementById("btn-publish").addEventListener("click", () => publishStateToGitHub(false));
  document.getElementById("btn-refresh").addEventListener("click", () => { fetchOfficialState(true); fetchChatState(); });

  // Masked Link Copy & QR Modal
  const qrModal = document.getElementById("qr-modal");
  async function copySiteLink() {
    const url = window.location.href.split("#")[0];
    try {
      await navigator.clipboard.writeText(url);
      showToast("✅ تم نسخ رابط البوابة!");
    } catch {
      const tmp = document.createElement("input");
      tmp.value = url; document.body.appendChild(tmp); tmp.select();
      document.execCommand("copy"); document.body.removeChild(tmp);
      showToast("✅ تم نسخ رابط البوابة!");
    }
  }
  document.getElementById("btn-share-qr").addEventListener("click", () => qrModal.classList.remove("hidden"));
  document.getElementById("btn-qr-close").addEventListener("click", () => qrModal.classList.add("hidden"));
  qrModal.addEventListener("click", (e) => { if (e.target === qrModal) qrModal.classList.add("hidden"); });
  document.getElementById("btn-copy-link").addEventListener("click", copySiteLink);
  document.getElementById("btn-modal-copy-link").addEventListener("click", copySiteLink);

  document.getElementById("btn-open-chat").addEventListener("click", () => switchToView("chat"));
  document.getElementById("chat-fab").addEventListener("click", () => switchToView("chat"));
  document.getElementById("btn-watch-live").addEventListener("click", () => {
    const liveDiv = state.men.drawLive?.active ? "men" : state.women.drawLive?.active ? "women" : activeDivision;
    activeDivision = liveDiv;
    document.querySelectorAll(".seg-btn").forEach((b) => {
      const on = b.dataset.division === liveDiv;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    switchToView("roster");
    render();
  });

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => { b.classList.remove("active"); b.setAttribute("aria-selected", "false"); });
      btn.classList.add("active"); btn.setAttribute("aria-selected", "true");
      activeDivision = btn.dataset.division; render();
    });
  });
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchToView(btn.dataset.view));
  });

  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ updatedAt: lastUpdated, ...state }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "biskra-chess-2026-backup.json"; a.click();
    URL.revokeObjectURL(a.href); showToast("تم تصدير النسخة الاحتياطية.");
  });

  document.getElementById("input-import").addEventListener("change", (ev) => {
    if (!isOwner) return;
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed.men || !parsed.women) throw new Error("invalid");
        state = {
          men: normalizeDivision(parsed.men, window.INITIAL_TOURNAMENT_DATA?.men?.groups || []),
          women: normalizeDivision(parsed.women, []),
        };
        saveDraftIfOwner(); render();
        showToast("تم الاستيراد. اضغط «حفظ ونشر للجميع».");
      } catch {
        showToast("ملف JSON غير صالح.");
      }
      ev.target.value = "";
    };
    reader.readAsText(file);
  });

  document.getElementById("btn-print").addEventListener("click", () => window.print());
  document.getElementById("btn-reset").addEventListener("click", () => {
    if (!isOwner) return;
    openConfirmModal(
      "هل تريد إعادة ضبط جميع البيانات إلى البداية؟",
      "سيتم مسح جميع اللاعبين والنتائج محليًا حتى تضغط «حفظ ونشر للجميع».",
      () => {
        state = cloneInitial();
        saveDraftIfOwner(); render();
        showToast("تمت إعادة الضبط محليًا.");
      }
    );
  });

  // Auto-poll every 4s for real-time draw & updates on viewers' phones/browsers
  setInterval(() => {
    if (document.hidden || isDrawing) return;
    fetchOfficialState(false, true);
  }, 4000);

  (async () => {
    await Promise.all([fetchOfficialState(false), fetchChatState()]);
    const hasPinSession = localStorage.getItem(OWNER_SESSION_KEY) === "1";
    if (ownerToken) {
      if (await verifyOwnerToken(ownerToken)) {
        isOwner = true;
      } else {
        ownerToken = ""; localStorage.removeItem(TOKEN_KEY);
      }
    }
    if (!isOwner && hasPinSession) {
      isOwner = true;
    }
    if (isOwner) {
      try {
        const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
        if (draft?.state?.men && draft?.state?.women && (!lastUpdated || draft.savedAt > lastUpdated)) {
          state = {
            men: normalizeDivision(draft.state.men, window.INITIAL_TOURNAMENT_DATA?.men?.groups || []),
            women: normalizeDivision(draft.state.women, []),
          };
          dirty = true;
        }
      } catch {
        // ignore
      }
      setOwnerUI(); render();
    }
  })();
})();
