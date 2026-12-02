const boardElement = document.getElementById('tabuleiro');
const lobbyElement = document.getElementById('lobby');
const gameElement = document.getElementById('game');
const statusElement = document.getElementById('lobby-status');
const codeInput = document.getElementById('room-code');

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let selectedColor = 'black';
let selectedSquare = null;
let peer = null;
let connection = null;
let roomCode = '';
let playerColor = null;
let opponentColor = null;
let isHost = false;
let gameStarted = false;
let board = makeInitialBoard();
let turn = 'black';
let winner = null;

function makeInitialBoard() {
  return Array.from({ length: 8 }, (_, row) =>
    Array.from({ length: 8 }, (_, col) => {
      if ((row + col) % 2 === 0) return null;
      if (row < 3) return { color: 'black', king: false };
      if (row > 4) return { color: 'red', king: false };
      return null;
    })
  );
}

function hostPeerId(code) {
  return `damas-${code.toLowerCase()}`;
}

function setLobbyStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.classList.toggle('error', isError);
}

function setSelectedColor(color) {
  selectedColor = color;
  document.getElementById('choose-black').classList.toggle('selected', color === 'black');
  document.getElementById('choose-black').setAttribute('aria-pressed', String(color === 'black'));
  document.getElementById('choose-red').classList.toggle('selected', color === 'red');
  document.getElementById('choose-red').setAttribute('aria-pressed', String(color === 'red'));
}

document.getElementById('choose-black').addEventListener('click', () => setSelectedColor('black'));
document.getElementById('choose-red').addEventListener('click', () => setSelectedColor('red'));

document.getElementById('create-room').addEventListener('click', createRoom);
document.getElementById('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  joinRoom(codeInput.value);
});
document.getElementById('share-room').addEventListener('click', shareInvite);
document.getElementById('leave-room').addEventListener('click', leaveRoom);

function makePeer(id) {
  if (!window.Peer) {
    setLobbyStatus('Não foi possível carregar a conexão online. Confira sua internet e recarregue a página.', true);
    return null;
  }
  return new Peer(id, {
    debug: 0,
    config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
  });
}

function createRoom() {
  if (peer) return;
  isHost = true;
  playerColor = selectedColor;
  opponentColor = otherColor(playerColor);
  roomCode = createRoomCode();
  setLobbyStatus('Criando sua sala…');
  peer = makePeer(hostPeerId(roomCode));
  if (!peer) return;

  peer.on('open', () => {
    showGame();
    render();
    updateConnection('Aguardando', false);
    setTurnMessage('Compartilhe o convite para chamar alguém.');
  });
  peer.on('connection', (incoming) => {
    if (connection && connection.open) {
      incoming.close();
      return;
    }
    connection = incoming;
    attachHostConnection(incoming);
  });
  peer.on('error', (error) => {
    if (error.type === 'unavailable-id') {
      closePeer();
      setLobbyStatus('Esse código de sala já está em uso. Tente criar outra sala.', true);
      return;
    }
    setLobbyStatus(peerErrorMessage(error), true);
  });
}

function joinRoom(rawCode) {
  if (peer) return;
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
    setLobbyStatus('Digite um código válido de 6 letras ou números.', true);
    return;
  }
  roomCode = code;
  isHost = false;
  setLobbyStatus('Procurando a sala…');
  peer = makePeer();
  if (!peer) return;

  peer.on('open', () => {
    const outgoing = peer.connect(hostPeerId(roomCode), { reliable: true });
    connection = outgoing;
    outgoing.on('open', () => {
      setLobbyStatus('Conectando à partida…');
    });
    attachGuestConnection(outgoing);
    outgoing.on('error', () => setLobbyStatus('Não foi possível conectar à sala. Confira o código e tente novamente.', true));
  });
  peer.on('error', (error) => {
    if (error.type === 'peer-unavailable') {
      setLobbyStatus('Sala não encontrada. Confira o código e tente novamente.', true);
    } else {
      setLobbyStatus(peerErrorMessage(error), true);
    }
    closePeer();
  });
}

function attachHostConnection(incoming) {
  incoming.on('open', () => {
    gameStarted = true;
    sendState();
    updateConnection('Conectado', true);
    setTurnMessage(turn === playerColor ? 'Sua vez de jogar.' : 'Vez do oponente.');
    render();
  });
  incoming.on('data', (message) => {
    if (!message || message.type !== 'move' || !gameStarted || winner) return;
    if (message.color !== opponentColor || turn !== opponentColor) return;
    if (applyMove(message.from, message.to, opponentColor)) finishMove();
  });
  incoming.on('close', () => {
    connection = null;
    updateConnection('Desconectado', false);
    setTurnMessage('O oponente saiu. Aguardando alguém voltar…');
  });
  incoming.on('error', () => {
    updateConnection('Conexão instável', false);
  });
}

function attachGuestConnection(outgoing) {
  outgoing.on('data', (message) => {
    if (!message || message.type !== 'state') return;
    roomCode = message.roomCode || roomCode;
    playerColor = message.guestColor;
    opponentColor = message.hostColor;
    board = message.board;
    turn = message.turn;
    winner = message.winner || null;
    gameStarted = true;
    showGame();
    updateConnection('Conectado', true);
    render();
  });
  outgoing.on('close', () => {
    updateConnection('Desconectado', false);
    setTurnMessage('A conexão com o anfitrião foi encerrada.');
  });
  outgoing.on('error', () => setLobbyStatus('A conexão falhou. Tente entrar novamente.', true));
}

function sendState() {
  if (!isHost || !connection || !connection.open) return;
  connection.send({
    type: 'state',
    roomCode,
    board,
    turn,
    winner,
    hostColor: playerColor,
    guestColor: opponentColor
  });
}

function showGame() {
  lobbyElement.classList.add('hidden');
  gameElement.classList.remove('hidden');
  document.getElementById('room-label').textContent = roomCode;
  document.getElementById('self-color').textContent = colorName(playerColor);
  document.getElementById('self-avatar').className = `avatar self-avatar ${playerColor || ''}`;
  const shareUrl = new URL(window.location.href);
  shareUrl.searchParams.set('sala', roomCode);
  history.replaceState(null, '', shareUrl);
}

function createRoomCode() {
  const values = new Uint32Array(6);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => ROOM_ALPHABET[value % ROOM_ALPHABET.length]).join('');
}

async function shareInvite() {
  const invite = new URL(window.location.href);
  invite.searchParams.set('sala', roomCode);
  try {
    await navigator.clipboard.writeText(invite.toString());
    const button = document.getElementById('share-room');
    button.innerHTML = 'Convite copiado <span aria-hidden="true">✓</span>';
    window.setTimeout(() => { button.innerHTML = 'Copiar convite <span aria-hidden="true">↗</span>'; }, 1800);
  } catch {
    window.prompt('Copie este link e envie para seu oponente:', invite.toString());
  }
}

function leaveRoom() {
  closePeer();
  history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  lobbyElement.classList.remove('hidden');
  gameElement.classList.add('hidden');
  roomCode = '';
  playerColor = null;
  opponentColor = null;
  gameStarted = false;
  winner = null;
  board = makeInitialBoard();
  turn = 'black';
  selectedSquare = null;
  setLobbyStatus('Escolha uma cor para criar sua sala.');
}

function closePeer() {
  if (connection) connection.close();
  if (peer) peer.destroy();
  connection = null;
  peer = null;
}

function render() {
  boardElement.replaceChildren();
  for (let visualRow = 0; visualRow < 8; visualRow += 1) {
    for (let visualCol = 0; visualCol < 8; visualCol += 1) {
      const row = playerColor === 'black' ? 7 - visualRow : visualRow;
      const col = playerColor === 'black' ? 7 - visualCol : visualCol;
      const square = document.createElement('button');
      square.type = 'button';
      square.className = `square ${(row + col) % 2 === 0 ? 'light' : 'dark'}`;
      square.setAttribute('role', 'gridcell');
      square.setAttribute('aria-label', `${row + 1}, ${col + 1}${board[row][col] ? `, peça ${colorName(board[row][col].color)}` : ''}`);
      if (selectedSquare && selectedSquare.row === row && selectedSquare.col === col) square.classList.add('selected-square');
      if (selectedSquare && isLegalMove(selectedSquare, { row, col }, turn)) square.classList.add('legal-square');
      const piece = board[row][col];
      if (piece) {
        const disc = document.createElement('span');
        disc.className = `piece ${piece.color}${piece.king ? ' king' : ''}`;
        square.append(disc);
      }
      square.addEventListener('click', () => clickSquare(row, col));
      boardElement.append(square);
    }
  }
  updateTurnDisplay();
}

function clickSquare(row, col) {
  if (!gameStarted || winner || !connection || !connection.open || turn !== playerColor) return;
  const square = { row, col };
  const piece = board[row][col];
  if (piece && piece.color === playerColor) {
    selectedSquare = square;
    render();
    return;
  }
  if (!selectedSquare || !isLegalMove(selectedSquare, square, playerColor)) return;
  if (isHost) {
    if (applyMove(selectedSquare, square, playerColor)) finishMove();
  } else {
    connection.send({ type: 'move', from: selectedSquare, to: square, color: playerColor });
    selectedSquare = null;
    render();
  }
}

function isLegalMove(from, to, color) {
  if (!insideBoard(from) || !insideBoard(to) || (from.row + from.col) % 2 === 0 || (to.row + to.col) % 2 === 0) return false;
  const piece = board[from.row][from.col];
  if (!piece || piece.color !== color || board[to.row][to.col]) return false;
  const rowDiff = to.row - from.row;
  const colDiff = to.col - from.col;
  if (Math.abs(rowDiff) !== Math.abs(colDiff)) return false;
  if (Math.abs(rowDiff) === 1) return piece.king || rowDiff === forward(color);
  if (Math.abs(rowDiff) === 2 && (piece.king || rowDiff === 2 * forward(color))) {
    const middle = board[from.row + rowDiff / 2][from.col + colDiff / 2];
    return Boolean(middle && middle.color !== color);
  }
  return false;
}

function applyMove(from, to, color) {
  if (!isLegalMove(from, to, color)) {
    selectedSquare = null;
    render();
    return false;
  }
  const piece = board[from.row][from.col];
  if (Math.abs(to.row - from.row) === 2) board[from.row + (to.row - from.row) / 2][from.col + (to.col - from.col) / 2] = null;
  board[to.row][to.col] = piece;
  board[from.row][from.col] = null;
  if ((color === 'black' && to.row === 7) || (color === 'red' && to.row === 0)) piece.king = true;
  selectedSquare = null;
  return true;
}

function finishMove() {
  turn = otherColor(turn);
  const piecesLeft = board.flat().filter((piece) => piece && piece.color === turn).length;
  if (piecesLeft === 0 || !hasAnyMove(turn)) winner = otherColor(turn);
  render();
  if (winner) setTurnMessage(`Fim de jogo — ${colorName(winner)} venceram!`);
  else setTurnMessage(turn === playerColor ? 'Sua vez de jogar.' : 'Vez do oponente.');
  sendState();
}

function hasAnyMove(color) {
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const piece = board[row][col];
      if (!piece || piece.color !== color) continue;
      for (const rowStep of [-2, -1, 1, 2]) {
        for (const colStep of [-2, -1, 1, 2]) {
          if (isLegalMove({ row, col }, { row: row + rowStep, col: col + colStep }, color)) return true;
        }
      }
    }
  }
  return false;
}

function updateTurnDisplay() {
  const disc = document.getElementById('turn-disc');
  disc.className = `turn-disc ${gameStarted && !winner ? turn : 'neutral'}`;
  if (winner) setTurnMessage(`Fim de jogo — ${colorName(winner)} venceram!`);
  else if (!gameStarted) setTurnMessage('Aguardando o segundo jogador…');
  else setTurnMessage(turn === playerColor ? 'Sua vez de jogar.' : 'Vez do oponente.');
}

function setTurnMessage(message) {
  document.getElementById('turn-text').textContent = message;
}

function updateConnection(label, connected) {
  const state = document.getElementById('connection-state');
  state.classList.toggle('connected', connected);
  state.querySelector('span').textContent = label.toLowerCase();
  if (connected) {
    const opponent = document.getElementById('opponent-name');
    opponent.textContent = 'Oponente conectado';
    document.getElementById('opponent-color').textContent = colorName(opponentColor);
    document.getElementById('opponent-avatar').className = `avatar opponent-avatar ${opponentColor}`;
  } else if (!connection) {
    document.getElementById('opponent-name').textContent = 'Aguardando oponente';
    document.getElementById('opponent-color').textContent = 'Compartilhe o código para começar';
    document.getElementById('opponent-avatar').className = 'avatar opponent-avatar';
  }
}

function peerErrorMessage(error) {
  if (error.type === 'network' || error.type === 'server-error') return 'Não foi possível acessar o serviço de conexão. Tente novamente em instantes.';
  if (error.type === 'browser-incompatible') return 'Este navegador não oferece suporte à conexão de partidas online.';
  return 'Não foi possível abrir a sala. Confira sua conexão e tente de novo.';
}

function otherColor(color) { return color === 'black' ? 'red' : 'black'; }
function colorName(color) { return color === 'black' ? 'Peças pretas' : 'Peças vermelhas'; }
function forward(color) { return color === 'black' ? 1 : -1; }
function insideBoard(square) { return square.row >= 0 && square.row < 8 && square.col >= 0 && square.col < 8; }

const inviteCode = new URLSearchParams(window.location.search).get('sala');
if (inviteCode) {
  codeInput.value = inviteCode.toUpperCase();
  window.setTimeout(() => joinRoom(inviteCode), 50);
}
