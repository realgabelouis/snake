(function () {
  "use strict";

  // --- DOM ---
  const canvas = document.getElementById("board");
  const ctx = canvas.getContext("2d");

  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayText = document.getElementById("overlayText");
  const startBtn = document.getElementById("startBtn");
  const restartBtn = document.getElementById("restartBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const difficultyEl = document.getElementById("difficulty");
  const diffButtons = Array.from(document.querySelectorAll("[data-diff]"));
  const muteBtn = document.getElementById("muteBtn");
  const nameField = document.getElementById("nameField");
  const nameInput = document.getElementById("nameInput");
  const asLine = document.getElementById("asLine");
  const asName = document.getElementById("asName");
  const changeNameBtn = document.getElementById("changeNameBtn");
  const leaderboardBtn = document.getElementById("leaderboardBtn");
  const leaderboardEl = document.getElementById("leaderboard");
  const leaderboardList = document.getElementById("leaderboardList");
  const clearBoardBtn = document.getElementById("clearBoardBtn");

  // --- Config ---
  const COLS = 20;
  const ROWS = 20;
  const CELL = canvas.width / COLS; // 20px cells

  // Difficulty presets: base ms/step, ms shaved off per food, and a floor.
  const DIFFICULTIES = {
    easy: { base: 170, speedup: 1, min: 95, label: "Easy" },
    normal: { base: 120, speedup: 3, min: 55, label: "Normal" },
    hard: { base: 75, speedup: 4, min: 40, label: "Hard" },
  };

  // --- State ---
  let snake, direction, nextDirection, food, score, best, speed;
  let difficulty = "normal";
  let loopTimer = null;
  let running = false;
  let paused = false;
  let colors = {};
  let bgCanvas = null;
  let leaves = [];
  let lastTime = 0;
  const LEAF_COUNT = 16;
  const LEAF_COLORS = ["#c98a4b", "#b56a34", "#8a5a2b", "#d9a860", "#9fae4a"];

  // --- Name + leaderboard ---
  // The name is asked once per session and retained until refresh; the
  // leaderboard is persisted across refreshes in localStorage.
  let playerName = "";
  let nameCaptured = false; // only prompt for a name once, until refresh
  let lastRank = null;
  let leaderboard = [];
  const LB_KEY = "snake_leaderboard";
  const NAME_KEY = "snake_name";
  const LB_MAX = 10;

  // --- Safe storage ---
  // localStorage throws on file:// in some browsers (notably Safari on macOS).
  // Guard it so the game still runs if storage is unavailable.
  function safeGet(key, fallback) {
    try {
      const v = window.localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }
  function safeSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      /* storage unavailable; ignore */
    }
  }

  best = Number(safeGet("snake_best", 0));
  bestEl.textContent = best;

  // --- Leaderboard + name ---
  function loadLeaderboard() {
    try {
      const parsed = JSON.parse(safeGet(LB_KEY, "[]"));
      leaderboard = Array.isArray(parsed)
        ? parsed.filter(
            (e) => e && typeof e.name === "string" && Number.isFinite(e.score)
          )
        : [];
    } catch (e) {
      leaderboard = [];
    }
  }

  function saveLeaderboard() {
    safeSet(LB_KEY, JSON.stringify(leaderboard));
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  }

  function renderLeaderboard() {
    if (!leaderboard.length) {
      leaderboardList.innerHTML =
        '<div class="lb-empty">No scores yet — be the first on the board!</div>';
      return;
    }
    leaderboardList.innerHTML = leaderboard
      .map((e, i) => {
        const name = escapeHtml(e.name);
        const diff = escapeHtml(e.difficulty || "");
        const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : String(i + 1);
        return (
          '<div class="lb-row">' +
          '<span class="lb-rank">' +
          medal +
          "</span>" +
          '<span class="lb-name" title="' +
          name +
          '">' +
          name +
          "</span>" +
          '<span class="lb-diff">' +
          diff +
          "</span>" +
          '<span class="lb-score">' +
          e.score +
          "</span>" +
          "</div>"
        );
      })
      .join("");
  }

  // Record a finished game; returns the new board rank, or null if it didn't place.
  function submitScore() {
    if (score <= 0) return null;
    const entry = {
      name: playerName || "Player",
      score: score,
      difficulty: DIFFICULTIES[difficulty].label,
    };
    leaderboard.push(entry);
    leaderboard.sort((a, b) => b.score - a.score);
    leaderboard = leaderboard.slice(0, LB_MAX);
    saveLeaderboard();
    renderLeaderboard();
    const idx = leaderboard.indexOf(entry);
    return idx >= 0 ? idx + 1 : null;
  }

  // Lock in the name for this session; only prompts the first time.
  function captureName() {
    if (nameCaptured) return;
    const typed = (nameInput.value || "").trim().slice(0, 16);
    playerName = typed || safeGet(NAME_KEY, "") || "Player";
    safeSet(NAME_KEY, playerName);
    asName.textContent = playerName;
    nameCaptured = true;
  }

  // Show the name input once per session, then the retained "Playing as" line.
  function applyNameBlock() {
    if (nameCaptured) {
      nameField.classList.add("hidden");
      asName.textContent = playerName;
      asLine.classList.remove("hidden");
    } else {
      asLine.classList.add("hidden");
      nameInput.value = playerName || "";
      nameField.classList.remove("hidden");
    }
  }

  // --- Audio (Web Audio API; no audio files needed) ---
  let audioCtx = null;
  let muted = safeGet("snake_muted", "0") === "1";

  // Browsers block audio until a user gesture, so the context is created/resumed
  // lazily on the first Start / key press / tap.
  function ensureAudio() {
    if (muted) return;
    if (!audioCtx) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = AC ? new AC() : null;
      } catch (e) {
        audioCtx = null;
      }
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playEat() {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  function playGameOver() {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    // A short descending three-note tone.
    [
      [300, 0],
      [200, 0.13],
      [120, 0.26],
    ].forEach(([freq, delay]) => {
      const t = now + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  }

  function buildBackground() {
    // Offscreen canvas we blit every frame. Start with a gradient fallback so the
    // board isn't blank before the scene image has loaded.
    const bg = document.createElement("canvas");
    bg.width = canvas.width;
    bg.height = canvas.height;
    const g = bg.getContext("2d");
    const W = bg.width;
    const H = bg.height;

    // Darken + vignette so the snake, food, and leaves stay readable over a bright photo.
    function shade(gx) {
      gx.fillStyle = "rgba(8, 14, 8, 0.38)";
      gx.fillRect(0, 0, W, H);
      const vg = gx.createRadialGradient(W / 2, H / 2, H * 0.20, W / 2, H / 2, H * 0.78);
      vg.addColorStop(0, "rgba(0, 0, 0, 0)");
      vg.addColorStop(1, "rgba(0, 0, 0, 0.45)");
      gx.fillStyle = vg;
      gx.fillRect(0, 0, W, H);
    }

    // Fallback fill (visible only until the image finishes loading).
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#3aa0d8");
    grad.addColorStop(0.55, "#6fbf57");
    grad.addColorStop(1, "#3f7a2f");
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    shade(g);

    // Paint the scene image cover-fit into the offscreen canvas.
    const img = new Image();
    img.onload = function () {
      const scale = Math.max(W / img.width, H / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      g.clearRect(0, 0, W, H);
      g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      shade(g);
    };
    img.onerror = function () {
      /* keep the gradient fallback if the image can't be loaded */
    };
    img.src = "background.jpg";

    return bg;
  }

  // --- Falling leaves (ambient, driven by requestAnimationFrame) ---
  function spawnLeaf(fromTop) {
    const w = canvas.width;
    const h = canvas.height;
    return {
      x: Math.random() * w,
      y: fromTop ? -10 - Math.random() * 40 : Math.random() * h,
      size: 3 + Math.random() * 5,
      fall: 14 + Math.random() * 24,      // px/sec, gentle
      sway: 6 + Math.random() * 14,        // horizontal sway amplitude (px)
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.6,   // rad/sec
      rot: Math.random() * Math.PI * 2,
      color: LEAF_COLORS[(Math.random() * LEAF_COLORS.length) | 0],
      alpha: 0.30 + Math.random() * 0.30,
    };
  }

  function initLeaves() {
    leaves.length = 0;
    for (let i = 0; i < LEAF_COUNT; i++) leaves.push(spawnLeaf(false));
  }

  function updateLeaves(dt) {
    const w = canvas.width;
    const h = canvas.height;
    for (const l of leaves) {
      l.y += l.fall * dt;
      l.phase += dt * 2;
      l.x += Math.sin(l.phase) * l.sway * dt;
      l.rot += l.spin * dt;
      if (l.x < -12) l.x = w + 12;
      else if (l.x > w + 12) l.x = -12;
      if (l.y - l.size > h) Object.assign(l, spawnLeaf(true));
    }
  }

  function drawLeaf(l) {
    ctx.save();
    ctx.globalAlpha = l.alpha;
    ctx.translate(l.x, l.y);
    ctx.rotate(l.rot);
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, l.size, l.size * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -l.size * 0.55);
    ctx.lineTo(0, l.size * 0.55);
    ctx.stroke();
    ctx.restore();
  }

  function frame(t) {
    const dt = Math.min((t - lastTime) / 1000, 0.05);
    lastTime = t;
    updateLeaves(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function loadColors() {
    const cs = getComputedStyle(document.documentElement);
    colors.grid = cs.getPropertyValue("--grid").trim();
    colors.food = cs.getPropertyValue("--food").trim();
    colors.snake = cs.getPropertyValue("--snake").trim();
    colors.head = cs.getPropertyValue("--snake-head").trim();
  }

  function reset() {
    snake = [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ];
    direction = { x: 1, y: 0 };
    nextDirection = { x: 1, y: 0 };
    score = 0;
    speed = DIFFICULTIES[difficulty].base;
    placeFood();
    scoreEl.textContent = score;
    paused = false;
    pauseBtn.textContent = "Pause";
  }

  function placeFood() {
    // Spawn on a cell that isn't occupied by the snake.
    while (true) {
      const f = {
        x: Math.floor(Math.random() * COLS),
        y: Math.floor(Math.random() * ROWS),
      };
      if (!snake.some((s) => s.x === f.x && s.y === f.y)) {
        food = f;
        return;
      }
    }
  }

  function step() {
    // Commit the queued direction (prevents 180° reversals within one tick).
    direction = nextDirection;

    const head = {
      x: snake[0].x + direction.x,
      y: snake[0].y + direction.y,
    };

    // Wall collision
    if (head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS) {
      return gameOver();
    }

    // Self collision
    if (snake.some((s) => s.x === head.x && s.y === head.y)) {
      return gameOver();
    }

    snake.unshift(head);

    if (head.x === food.x && head.y === food.y) {
      score++;
      scoreEl.textContent = score;
      placeFood();
      playEat();
      speed = Math.max(DIFFICULTIES[difficulty].min, DIFFICULTIES[difficulty].base - score * DIFFICULTIES[difficulty].speedup);
      scheduleLoop(); // restart timer at the new speed
    } else {
      snake.pop();
    }
  }

  function scheduleLoop() {
    clearTimeout(loopTimer);
    loopTimer = setInterval(step, speed);
  }

  function startGame() {
    ensureAudio();
    captureName();
    reset();
    overlay.classList.add("hidden");
    running = true;
    paused = false;
    scheduleLoop();
  }

  function gameOver() {
    running = false;
    paused = false;
    clearInterval(loopTimer);
    playGameOver();
    if (score > best) {
      best = score;
      safeSet("snake_best", String(best));
      bestEl.textContent = best;
    }
    lastRank = submitScore();
    showOverlay("over");
  }

  function togglePause() {
    if (!running) return;
    paused = !paused;
    if (paused) {
      clearInterval(loopTimer);
      showOverlay("paused");
    } else {
      overlay.classList.add("hidden");
      scheduleLoop();
    }
  }

  // Show the overlay in one of three states; the difficulty picker is hidden while paused.
  function showOverlay(state) {
    if (state === "paused") {
      overlayTitle.textContent = "Paused";
      overlayText.textContent = "Take a breath. Press P or Space to resume.";
      startBtn.textContent = "Resume";
      difficultyEl.style.display = "none";
      nameField.classList.add("hidden");
      asLine.classList.add("hidden");
    } else if (state === "over") {
      overlayTitle.textContent = "Game Over";
      let msg =
        "You scored " +
        score +
        " on " +
        DIFFICULTIES[difficulty].label +
        ".";
      if (lastRank) msg += " You're #" + lastRank + " on the board!";
      msg += " Press restart or Space to play again.";
      overlayText.textContent = msg;
      startBtn.textContent = "Play Again";
      difficultyEl.style.display = "";
      applyNameBlock();
    } else {
      overlayTitle.textContent = "Ready?";
      overlayText.textContent =
        "Eat the food, grow longer, and don't hit the walls or yourself.";
      startBtn.textContent = "Start";
      difficultyEl.style.display = "";
      applyNameBlock();
    }
    overlay.classList.remove("hidden");
  }

  function draw() {
    ctx.drawImage(bgCanvas, 0, 0);

    // Falling leaves (ambient, behind the gameplay so they never obscure the snake)
    for (let i = 0; i < leaves.length; i++) drawLeaf(leaves[i]);

    // Food
    ctx.fillStyle = colors.food;
    roundRect(food.x * CELL, food.y * CELL, CELL, CELL, 5, true);

    // Snake (head last so it draws on top)
    for (let i = snake.length - 1; i >= 0; i--) {
      const seg = snake[i];
      ctx.fillStyle = i === 0 ? colors.head : colors.snake;
      roundRect(seg.x * CELL, seg.y * CELL, CELL, CELL, 4, true);
    }
  }

  function roundRect(x, y, w, h, r, fill) {
    const pad = 1; // 1px gap between cells
    ctx.beginPath();
    ctx.moveTo(x + pad + r, y + pad);
    ctx.arcTo(x + w - pad, y + pad, x + w - pad, y + h - pad, r);
    ctx.arcTo(x + w - pad, y + h - pad, x + pad, y + h - pad, r);
    ctx.arcTo(x + pad, y + h - pad, x + pad, y + pad, r);
    ctx.arcTo(x + pad, y + pad, x + w - pad, y + pad, r);
    ctx.closePath();
    if (fill) ctx.fill();
  }

  function setDirection(dx, dy) {
    // Reject reversals directly opposite to the current heading.
    if (dx === -direction.x && dy === -direction.y) return;
    nextDirection = { x: dx, y: dy };
  }

  // --- Difficulty picker ---
  diffButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      difficulty = btn.dataset.diff;
      diffButtons.forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  // --- Keyboard ---
  document.addEventListener("keydown", function (e) {
    // Let the name field handle its own typing (spaces, Enter, etc.).
    if (e.target === nameInput) return;
    ensureAudio();
    switch (e.key) {
      case "ArrowUp":
        setDirection(0, -1);
        e.preventDefault();
        break;
      case "ArrowDown":
        setDirection(0, 1);
        e.preventDefault();
        break;
      case "ArrowLeft":
        setDirection(-1, 0);
        e.preventDefault();
        break;
      case "ArrowRight":
        setDirection(1, 0);
        e.preventDefault();
        break;
      case " ":
      case "p":
      case "P":
        e.preventDefault();
        if (running) togglePause();
        else startGame();
        break;
      default:
        return;
    }
  });

  // --- Touch: swipe on the board ---
  let touchStart = null;
  canvas.addEventListener(
    "touchstart",
    (e) => {
      touchStart = e.changedTouches[0];
    },
    { passive: true }
  );
  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (!touchStart) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - touchStart.clientX;
      const dy = t.clientY - touchStart.clientY;
      const THRESHOLD = 20;
      if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        setDirection(dx > 0 ? 1 : -1, 0);
      } else {
        setDirection(0, dy > 0 ? 1 : -1);
      }
      touchStart = null;
      e.preventDefault();
    },
    { passive: false }
  );

  // --- Mouse: move the cursor to steer (no click needed) ---
  // Routed through setDirection, so the 180°-turn guard applies here too.
  let mouseLast = null;
  canvas.addEventListener("mousemove", (e) => {
    if (!mouseLast) {
      mouseLast = { x: e.clientX, y: e.clientY };
      return;
    }
    const dx = e.clientX - mouseLast.x;
    const dy = e.clientY - mouseLast.y;
    const THRESHOLD = 12; // ignore sub-threshold jitter
    if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      setDirection(dx > 0 ? 1 : -1, 0);
    } else {
      setDirection(0, dy > 0 ? 1 : -1);
    }
    mouseLast = { x: e.clientX, y: e.clientY };
  });

  // --- Buttons ---
  startBtn.addEventListener("click", () => {
    if (paused) togglePause();
    else startGame();
  });
  restartBtn.addEventListener("click", startGame);
  pauseBtn.addEventListener("click", togglePause);
  muteBtn.addEventListener("click", () => {
    muted = !muted;
    safeSet("snake_muted", muted ? "1" : "0");
    muteBtn.textContent = muted ? "🔇 Muted" : "🔊 Sound";
    if (!muted) ensureAudio();
  });

  // Enter in the name field starts the game.
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      startGame();
    }
  });

  // "Change" re-opens the name prompt for this session.
  changeNameBtn.addEventListener("click", () => {
    nameCaptured = false;
    applyNameBlock();
    nameInput.focus();
  });

  // Toggle the leaderboard panel.
  leaderboardBtn.addEventListener("click", () => {
    const hidden = leaderboardEl.classList.toggle("hidden");
    leaderboardBtn.textContent = hidden ? "🏆 Leaderboard" : "🏆 Hide scores";
    renderLeaderboard();
  });

  // Wipe the persisted leaderboard.
  clearBoardBtn.addEventListener("click", () => {
    leaderboard = [];
    saveLeaderboard();
    renderLeaderboard();
  });

  // --- Boot ---
  loadLeaderboard();
  playerName = safeGet(NAME_KEY, "");
  loadColors();
  bgCanvas = buildBackground();
  initLeaves();
  muteBtn.textContent = muted ? "🔇 Muted" : "🔊 Sound";
  renderLeaderboard();
  reset();
  showOverlay("ready");
  requestAnimationFrame(frame);
})();
