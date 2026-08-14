const ROOM_PREFIX = "numball-";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 0/O, 1/I 제외

const el = (id) => document.getElementById(id);

const screens = {
  connect: el("screen-connect"),
  secret: el("screen-secret"),
  game: el("screen-game"),
  end: el("screen-end"),
};

function showScreen(name) {
  Object.values(screens).forEach((s) => s.classList.add("hidden"));
  screens[name].classList.remove("hidden");
}

// ---------- 테마 ----------
function setTheme(theme) {
  document.body.dataset.theme = theme;
  el("btn-theme").textContent = theme === "dark" ? "☀️" : "🌙";
  localStorage.setItem("numball-theme", theme);
}

setTheme(localStorage.getItem("numball-theme") === "dark" ? "dark" : "light");

el("btn-theme").addEventListener("click", () => {
  setTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
});

// ---------- 월루모드 ----------
function setStealth(on) {
  document.body.classList.toggle("stealth", on);
  document.title = on ? "월간집계.xlsx - Excel" : "숫자야구";
  el("btn-stealth").textContent = on ? "📊" : "👔";
  el("btn-stealth").title = on ? "월루모드 끄기" : "월루모드 켜기";
  localStorage.setItem("numball-stealth", on ? "1" : "0");
}

setStealth(localStorage.getItem("numball-stealth") === "1");

el("btn-stealth").addEventListener("click", () => {
  setStealth(!document.body.classList.contains("stealth"));
});

let peer = null;
let conn = null;
let isHost = false;
let digits = 4;
let mySecret = "";
let opponentSecret = "";
let localReady = false;
let remoteReady = false;
let gameStarted = false;
let gameOver = false;
let myTurn = false;
let lastIWon = null; // 다음 판 선공 결정용: 진 사람이 먼저 시작
let roundStarter = null; // 이번 판에서 각 회차를 여는 쪽: "me" | "opponent"
let roundCount = 0;

function genCode() {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

function isValidNumber(str) {
  return new RegExp(`^\\d{${digits}}$`).test(str) && new Set(str).size === digits;
}

function evaluate(secret, guess) {
  let strikes = 0;
  let balls = 0;
  for (let i = 0; i < secret.length; i++) {
    if (guess[i] === secret[i]) strikes++;
    else if (secret.includes(guess[i])) balls++;
  }
  return { strikes, balls };
}

function applyDigits(n) {
  digits = n;
  el("secret-input").maxLength = n;
  el("guess-input").maxLength = n;
  el("secret-input").placeholder = `${n}자리 숫자`;
  el("guess-input").placeholder = `${n}자리 숫자`;
  el("secret-hint").textContent = `0~9 중 서로 다른 숫자 ${n}개를 정하세요.`;
}

// ---------- 방 만들기 ----------
el("btn-create").addEventListener("click", () => {
  el("btn-create").disabled = true;
  el("btn-join").disabled = true;
  el("connect-status").textContent = "방을 만드는 중...";
  tryCreateHost(0);
});

function tryCreateHost(attempt) {
  if (attempt >= 5) {
    el("connect-status").textContent = "방 생성에 실패했습니다. 새로고침 후 다시 시도해주세요.";
    el("btn-create").disabled = false;
    el("btn-join").disabled = false;
    return;
  }
  const code = genCode();
  const p = new Peer(ROOM_PREFIX + code);

  p.on("open", () => {
    peer = p;
    isHost = true;
    el("create-result").classList.remove("hidden");
    el("room-code").textContent = code;
    el("connect-status").textContent = "친구가 입장하기를 기다리는 중...";
  });

  p.on("connection", (c) => {
    // 이미 상대가 있으면 추가 접속 거부 (게임 중 난입 방지)
    if (conn) {
      c.on("open", () => c.close());
      return;
    }
    conn = c;
    setupConnection();
    conn.on("open", () => {
      el("connect-status").textContent = "친구가 입장했습니다!";
      applyDigits(parseInt(el("digit-select").value, 10));
      conn.send({ type: "config", digits });
      goToSecretScreen();
    });
  });

  p.on("error", (err) => {
    if (err.type === "unavailable-id") {
      p.destroy();
      tryCreateHost(attempt + 1);
    } else {
      el("connect-status").textContent = "오류가 발생했습니다: " + err.type;
      el("btn-create").disabled = false;
      el("btn-join").disabled = false;
    }
  });
}

// ---------- 입장하기 ----------
el("join-code").addEventListener("input", (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

el("join-code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("btn-join").click();
});

el("btn-join").addEventListener("click", () => {
  const code = el("join-code").value.trim();
  if (code.length !== 4) {
    el("connect-status").textContent = "코드 4자리를 입력해주세요.";
    return;
  }
  el("btn-join").disabled = true;
  el("btn-create").disabled = true;
  el("connect-status").textContent = "연결하는 중...";

  const p = new Peer();

  p.on("open", () => {
    peer = p;
    isHost = false;
    const c = p.connect(ROOM_PREFIX + code, { reliable: true });
    conn = c;
    setupConnection();
    conn.on("open", () => {
      // 방장이 보내는 config를 받은 뒤에 숫자 정하기 화면으로 넘어감
      el("connect-status").textContent = "연결되었습니다!";
    });
  });

  p.on("error", (err) => {
    if (conn && conn.open) return; // 게임 중 일시 오류는 무시 (끊김은 conn "close"에서 처리)
    if (err.type === "peer-unavailable") {
      el("connect-status").textContent = "해당 코드의 방을 찾을 수 없습니다.";
    } else {
      el("connect-status").textContent = "오류가 발생했습니다: " + err.type;
    }
    p.destroy();
    peer = null;
    conn = null;
    el("btn-join").disabled = false;
    el("btn-create").disabled = false;
  });
});

// ---------- 연결 공통 처리 ----------
function setupConnection() {
  conn.on("data", handleData);
  conn.on("close", () => {
    alert("상대방과의 연결이 끊어졌습니다. 새로고침 후 다시 시도해주세요.");
  });
}

function handleData(msg) {
  if (msg.type === "config") {
    applyDigits(msg.digits);
    goToSecretScreen();
  } else if (msg.type === "ready") {
    remoteReady = true;
    tryStartGame();
  } else if (msg.type === "guess") {
    if (!gameStarted || gameOver || !mySecret) return;
    const { strikes, balls } = evaluate(mySecret, msg.number);
    addHistoryRow("opponent", msg.number, strikes, balls);
    conn.send({ type: "result", number: msg.number, strikes, balls });
    if (strikes === digits) {
      endGame(false);
    } else {
      myTurn = true;
      updateTurnUI();
    }
  } else if (msg.type === "result") {
    addHistoryRow("me", msg.number, msg.strikes, msg.balls);
    if (msg.strikes === digits) {
      endGame(true);
    } else {
      myTurn = false;
      updateTurnUI();
    }
  } else if (msg.type === "reveal") {
    // 종료 화면일 때만 반영 (이미 다시하기를 눌렀으면 지난 판 정보이므로 무시)
    if (!gameOver) return;
    opponentSecret = msg.secret;
    updateEndSecrets();
  } else if (msg.type === "rematch") {
    // 내가 이미 다시하기를 눌러 리셋된 상태면 무시 (동시 클릭 레이스 방지)
    if (!gameOver) return;
    resetGame();
    goToSecretScreen();
  }
}

// ---------- 숫자 정하기 ----------
function goToSecretScreen() {
  showScreen("secret");
}

el("secret-input").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/[^0-9]/g, "");
});

el("secret-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("btn-ready").click();
});

el("btn-ready").addEventListener("click", () => {
  const value = el("secret-input").value;
  if (!isValidNumber(value)) {
    el("secret-status").textContent = `서로 다른 숫자 ${digits}개를 입력해주세요.`;
    return;
  }
  mySecret = value;
  localReady = true;
  el("secret-input").disabled = true;
  el("btn-ready").disabled = true;
  el("secret-status").textContent = "상대방을 기다리는 중...";
  conn.send({ type: "ready" });
  tryStartGame();
});

function tryStartGame() {
  if (localReady && remoteReady && !gameStarted) {
    gameStarted = true;
    // 첫 판은 방장 선공, 이후에는 진 사람이 선공
    myTurn = lastIWon === null ? isHost : !lastIWon;
    roundStarter = myTurn ? "me" : "opponent";
    roundCount = 0;
    el("my-secret-display").textContent = mySecret;
    showScreen("game");
    updateTurnUI();
  }
}

// ---------- 게임 ----------
el("guess-input").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/[^0-9]/g, "");
});

el("guess-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("btn-guess").click();
});

el("btn-guess").addEventListener("click", () => {
  if (!myTurn || gameOver) return;
  const value = el("guess-input").value;
  if (!isValidNumber(value)) {
    el("turn-indicator").textContent = `서로 다른 숫자 ${digits}개를 입력해주세요.`;
    return;
  }
  conn.send({ type: "guess", number: value });
  el("guess-input").value = "";
  myTurn = false;
  updateTurnUI();
  el("turn-indicator").textContent = "결과를 기다리는 중...";
}, false);

function updateTurnUI() {
  if (gameOver) return;
  el("guess-input").disabled = !myTurn;
  el("btn-guess").disabled = !myTurn;
  el("turn-indicator").textContent = myTurn
    ? "내 차례입니다! 숫자를 입력하세요."
    : "상대방의 차례입니다...";
}

function addHistoryRow(who, number, strikes, balls) {
  const badges =
    `<span class="badge strike">${strikes}S</span>` +
    `<span class="badge ball">${balls}B</span>` +
    (strikes === 0 && balls === 0 ? `<span class="badge out">OUT</span>` : "");
  // 회차를 여는 쪽의 추측이면 새 행, 아니면 마지막 행의 반대편 열 채우기
  let row = el("history-body").lastElementChild;
  if (who === roundStarter || !row) {
    roundCount++;
    row = document.createElement("tr");
    row.innerHTML = `<td class="xl-rownum"></td><td>${roundCount}</td><td></td><td></td><td></td><td></td>`;
    el("history-body").appendChild(row);
  }
  const cells = row.children;
  if (who === "me") {
    cells[2].textContent = number;
    cells[3].innerHTML = badges;
  } else {
    cells[4].textContent = number;
    cells[5].innerHTML = badges;
  }
}

// ---------- 종료 / 재시작 ----------
function endGame(iWon) {
  gameOver = true;
  lastIWon = iWon;
  el("guess-input").disabled = true;
  el("btn-guess").disabled = true;
  showScreen("end");
  el("end-message").textContent = iWon ? "🎉 승리했습니다!" : "😢 패배했습니다";
  conn.send({ type: "reveal", secret: mySecret });
  updateEndSecrets();
}

function updateEndSecrets() {
  el("end-secrets").textContent =
    `내 숫자: ${mySecret} · 상대 숫자: ${opponentSecret || "확인 중..."}`;
}

el("btn-rematch").addEventListener("click", () => {
  conn.send({ type: "rematch" });
  resetGame();
  goToSecretScreen();
});

function resetGame() {
  mySecret = "";
  opponentSecret = "";
  localReady = false;
  remoteReady = false;
  gameStarted = false;
  gameOver = false;
  myTurn = false;
  el("secret-input").value = "";
  el("secret-input").disabled = false;
  el("btn-ready").disabled = false;
  el("secret-status").textContent = "";
  el("guess-input").value = "";
  el("history-body").innerHTML = "";
  el("end-secrets").textContent = "";
  el("my-secret-display").textContent = "";
  roundStarter = null;
  roundCount = 0;
}
