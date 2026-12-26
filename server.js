
const POSTS_FILE = "/data/data/com.termux/files/home/insta-app/posts.json";
function readJSON(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return fallback;
  }
}
function writeJSON(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 1e7
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 업로드 폴더 자동 생성
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const DATA_FILE = path.join(__dirname, 'data.json');
let db = {
  posts: [],
  chatRooms: ['자유 채팅방'],
  dmHistory: {},
  roomHistory: {}
};

if (fs.existsSync(DATA_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    db = {
      posts: Array.isArray(loaded.posts) ? loaded.posts : [],
      chatRooms: Array.isArray(loaded.chatRooms) ? loaded.chatRooms : ['자유 채팅방'],
      dmHistory: loaded.dmHistory || {},
      roomHistory: loaded.roomHistory || {}
    };
  } catch (e) {
    console.error('data.json 로드 오류:', e);
  }
}

function saveDB() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

// 사진 / 영상 / 음악(오디오) 업로드 설정
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '';
    cb(null, Date.now() + '-' + Math.round(Math.random() * 1e6) + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 } // 최대 100MB
});

let onlineUsers = {}; // { socketId: nickname }

// 초기 데이터 조회 API
app.get('/posts', (req, res) => {
  res.json(db.posts);
});

app.get('/data', (req, res) => {
  res.json({
    posts: db.posts,
    chatRooms: db.chatRooms,
    onlineUsers: [...new Set(Object.values(onlineUsers))]
  });
});

// 미디어(사진 / 영상 / 음악) 업로드 API
app.post('/upload', upload.single('media'), (req, res) => {
  if (!req.file) return res.status(400).send('파일이 없습니다.');

  const orig = req.file.originalname || '';
  const mime = req.file.mimetype || '';

  const isVideo =
    mime.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|avi|3gp)$/i.test(orig);
  const isAudio =
    mime.startsWith('audio/') ||
    /\.(mp3|wav|m4a|ogg|flac|aac|wma|opus)$/i.test(orig);

  let mediaType = 'image';
  if (isVideo) mediaType = 'video';
  else if (isAudio) mediaType = 'audio';

  const newPost = {
    id: Date.now().toString(),
    author: req.body.author || '익명',
    caption: req.body.caption || '',
    fileName: orig,
    mediaUrl: `/uploads/${req.file.filename}`,
    mediaType,
    likes: [],
    comments: [],
    createdAt: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  };

  db.posts.unshift(newPost);
  saveDB();
  io.emit('new_post', newPost);
  res.json(newPost);
});

// 게시물 좋아요 토글 API
app.post('/posts/:id/like', (req, res) => {
  const { id } = req.params;
  const author = (req.body && req.body.author) ? String(req.body.author).trim() : "익명";
  const post = db.posts.find(p => p.id === id);
  if (!post) return res.status(404).json({ error: '게시물이 없습니다.' });
  if (!Array.isArray(post.likes)) post.likes = [];
  const i = post.likes.indexOf(author);
  if (i === -1) post.likes.push(author);
  else post.likes.splice(i, 1);
  saveDB();
  io.emit('update_post', post);
  res.json(post);
});

// 게시물 댓글 API
app.post('/posts/:id/comment', (req, res) => {
  const { id } = req.params;
  const { author, text } = req.body;
  const post = db.posts.find(p => p.id === id);
  if (!post) return res.status(404).json({ error: '게시물이 없습니다.' });
  if (!Array.isArray(post.comments)) post.comments = [];
  post.comments.push({
    author: author || '익명',
    text: text || '',
    time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  });
  saveDB();
  io.emit('update_post', post);
  res.json(post);
});

// 게시물 삭제 API
app.delete('/posts/:id', (req, res) => {
  const { id } = req.params;
  const idx = db.posts.findIndex(p => p.id === id);
  if (idx === -1) return res.status(404).json({ error: '게시물이 없습니다.' });
  const [removed] = db.posts.splice(idx, 1);
  if (removed.mediaUrl) {
    const filePath = path.join(__dirname, 'public', removed.mediaUrl);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (e) {}
    }
  }
  saveDB();
  io.emit('delete_post', id);
  res.json({ ok: true });
});

// 채팅방 목록 / 내역 API
app.get('/rooms', (req, res) => {
  res.json(db.chatRooms);
});

app.get('/history/:roomId', (req, res) => {
  const { roomId } = req.params;
  if (roomId.startsWith('dm_')) {
    return res.json(db.dmHistory[roomId] || []);
  }
  return res.json(db.roomHistory[roomId] || []);
});

// Socket.IO (실시간 채팅 + 보이스톡/페이스톡 WebRTC 시그널링)
io.on('connection', (socket) => {
  socket.emit('room_list', db.chatRooms);
  socket.emit('online_users', [...new Set(Object.values(onlineUsers))]);

  // 닉네임 등록
  socket.on('register_user', (nickname) => {
    if (!nickname) return;
    onlineUsers[socket.id] = nickname;
    io.emit('online_users', [...new Set(Object.values(onlineUsers))]);
  });

  // 오픈 채팅방 생성 (영구 저장)
  socket.on('create_room', (roomName) => {
    if (roomName && !db.chatRooms.includes(roomName)) {
      db.chatRooms.push(roomName);
      if (!db.roomHistory[roomName]) db.roomHistory[roomName] = [];
      saveDB();
      io.emit('room_list', db.chatRooms);
    }
  });

  // 방 입장 (오픈채팅 & 1:1 DM 모두 이전 대화 불러오기)
  socket.on('join_room', (roomId) => {
    socket.rooms.forEach(r => {
      if (r !== socket.id) socket.leave(r);
    });
    socket.join(roomId);
    if (roomId.startsWith('dm_')) {
      socket.emit('dm_history', db.dmHistory[roomId] || []);
    } else {
      socket.emit('room_history', db.roomHistory[roomId] || []);
    }
  });

  // 메시지 전송 (오픈채팅 & 1:1 DM 모두 영구 저장)
  socket.on('chat_message', ({ room, author, text, mediaUrl, mediaType, fileName }) => {
    if (!room) return;
    const msg = {
      id: Date.now().toString(),
      author: author || '익명',
      text: text || '',
      mediaUrl: mediaUrl || null,
      mediaType: mediaType || null,
      fileName: fileName || null,
      time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
    };

    if (room.startsWith('dm_')) {
      if (!db.dmHistory[room]) db.dmHistory[room] = [];
      db.dmHistory[room].push(msg);
    } else {
      if (!db.roomHistory[room]) db.roomHistory[room] = [];
      db.roomHistory[room].push(msg);
    }
    saveDB();
    io.to(room).emit('receive_message', msg);
  });

  // === 보이스톡 / 페이스톡 (WebRTC 시그널링) ===
  function findSocketIdsByNickname(targetName) {
    return Object.entries(onlineUsers)
      .filter(([, name]) => name === targetName)
      .map(([id]) => id);
  }

  // 전화 걸기 (offer)
  socket.on('call_offer', ({ to, from, offer, callType }) => {
    const targets = findSocketIdsByNickname(to);
    targets.forEach(tid => {
      io.to(tid).emit('call_offer', { from, offer, callType }); // callType: 'voice' | 'video'
    });
  });

  // 전화 받기 (answer)
  socket.on('call_answer', ({ to, from, answer }) => {
    const targets = findSocketIdsByNickname(to);
    targets.forEach(tid => {
      io.to(tid).emit('call_answer', { from, answer });
    });
  });

  // 네트워크 경로 교환 (ICE candidate)
  socket.on('ice_candidate', ({ to, from, candidate }) => {
    const targets = findSocketIdsByNickname(to);
    targets.forEach(tid => {
      io.to(tid).emit('ice_candidate', { from, candidate });
    });
  });

  // 통화 거절 / 종료
  socket.on('call_reject', ({ to, from }) => {
    const targets = findSocketIdsByNickname(to);
    targets.forEach(tid => {
      io.to(tid).emit('call_reject', { from });
    });
  });

  socket.on('call_hangup', ({ to, from }) => {
    const targets = findSocketIdsByNickname(to);
    targets.forEach(tid => {
      io.to(tid).emit('call_hangup', { from });
    });
  });

  socket.on('disconnect', () => {
    delete onlineUsers[socket.id];
    io.emit('online_users', [...new Set(Object.values(onlineUsers))]);
  });
});

// Render 클라우드 서버 포트 호환
const PORT = process.env.PORT || 3000;

// 조회수 증가 API
app.post('/posts/:id/view', (req, res) => {
  const posts = readJSON(POSTS_FILE, []);
  const post = posts.find(p => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: '없음' });
  post.views = (post.views || 0) + 1;
  writeJSON(POSTS_FILE, posts);
  res.json({ views: post.views });
});

// 댓글 좋아요 토글 API

app.post('/posts/:id/comment/:idx/like', (req, res) => {
  const post = (db.posts || []).find(p => String(p.id) === String(req.params.id));
  if (!post) return res.status(404).json({ error: '게시물 없음' });
  const idx = parseInt(req.params.idx, 10);
  if (!Array.isArray(post.comments) || !post.comments[idx]) {
    return res.status(404).json({ error: '댓글 없음' });
  }
  const author = (req.body && req.body.author) ? String(req.body.author).trim() : '익명';
  post.comments[idx].likes = Array.isArray(post.comments[idx].likes) ? post.comments[idx].likes : [];
  const i = post.comments[idx].likes.indexOf(author);
  if (i === -1) post.comments[idx].likes.push(author);
  else post.comments[idx].likes.splice(i, 1);
  if (typeof saveDB === 'function') saveDB();
  else writeJSON(path.join(__dirname, 'data.json'), db);
  res.json(post);
});

app.get('/api/users', (req, res) => {
  const profiles = readJSON(path.join(__dirname, 'profiles.json'), {});
  const notes = readJSON(path.join(__dirname, 'notes.json'), []);
  const set = new Set(Object.keys(profiles));
  (db.posts || []).forEach(p => {
    if (p.author) set.add(p.author);
    (p.comments || []).forEach(c => { if (c.author) set.add(c.author); });
    (p.likes || []).forEach(l => { if (l) set.add(l); });
  });
  notes.forEach(n => {
    if (n.from) set.add(n.from);
    if (n.to) set.add(n.to);
  });
  res.json(Array.from(set).filter(Boolean));
});

app.post('/api/profile/:nick/photo', upload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '파일 없음' });
  const pf = path.join(__dirname, 'profiles.json');
  const profiles = readJSON(pf, {});
  const cur = profiles[req.params.nick] || { bio: '', theme: '#ffeef4', avatar: '', bgUrl: '', bgmUrl: '', bgmName: '', friends: [] };
  const url = '/uploads/' + req.file.filename;
  if (req.query.type === 'bg') cur.bgUrl = url;
  else cur.avatarUrl = url;
  profiles[req.params.nick] = cur;
  writeJSON(pf, profiles);
  res.json(cur);
});


app.post('/api/friend', (req, res) => {
  const pf = path.join(__dirname, 'profiles.json');
  const profiles = readJSON(pf, {});
  const from = String((req.body && req.body.from) || '').trim().replace(/^@/, '');
  const to = String((req.body && req.body.to) || '').trim().replace(/^@/, '');
  if (!from || !to || from === to) return res.status(400).json({ error: '잘못된 요청' });

  profiles[from] = profiles[from] || { bio: '', theme: '#ffeef4', avatar: '', bgUrl: '', bgmUrl: '', bgmName: '', friends: [] };
  profiles[to] = profiles[to] || { bio: '', theme: '#ffeef4', avatar: '', bgUrl: '', bgmUrl: '', bgmName: '', friends: [] };
  profiles[from].friends = Array.isArray(profiles[from].friends) ? profiles[from].friends : [];
  profiles[to].friends = Array.isArray(profiles[to].friends) ? profiles[to].friends : [];

  const idx = profiles[from].friends.indexOf(to);
  let added = false;
  if (idx === -1) {
    profiles[from].friends.push(to);
    if (!profiles[to].friends.includes(from)) profiles[to].friends.push(from);
    added = true;
  } else {
    profiles[from].friends.splice(idx, 1);
    const rIdx = profiles[to].friends.indexOf(from);
    if (rIdx !== -1) profiles[to].friends.splice(rIdx, 1);
  }
  writeJSON(pf, profiles);
  res.json({ ok: true, added, friends: profiles[from].friends });
});


// === 프로필 조회/저장 & 일촌 API (HTML 404 방지) ===
app.get("/api/friends", (req, res) => {
  const nick = (req.query.nick || req.query.me || "").trim();
  let profilesMap = {};
  try {
    if (typeof loadData === "function") profilesMap = (loadData().profiles) || {};
    else if (typeof readStore === "function") profilesMap = (readStore().profiles) || {};
    else if (fs.existsSync("./profiles.json")) profilesMap = JSON.parse(fs.readFileSync("./profiles.json", "utf8"));
    else if (fs.existsSync("./db.json")) profilesMap = (JSON.parse(fs.readFileSync("./db.json", "utf8")).profiles) || {};
  } catch (_) {}
  const p = profilesMap[nick] || {};
  const friends = Array.isArray(p.friends) ? p.friends : [];
  res.json({ ok: true, nick, friends });
});

app.get('/api/profile/:nick', (req, res) => {
  const pf = path.join(__dirname, 'profiles.json');
  const profiles = readJSON(pf, {});
  const nick = decodeURIComponent(req.params.nick || '').replace(/^@/, '').trim();
  const cur = profiles[nick] || { bio: '', theme: '#ffeef4', avatar: '', avatarUrl: '', bgUrl: '', bgmUrl: '', bgmName: '', friends: [] };
  res.json(cur);
});

app.post('/api/profile/:nick', (req, res) => {
  const pf = path.join(__dirname, 'profiles.json');
  const profiles = readJSON(pf, {});
  const nick = decodeURIComponent(req.params.nick || '').replace(/^@/, '').trim();
  const cur = profiles[nick] || { bio: '', theme: '#ffeef4', avatar: '', avatarUrl: '', bgUrl: '', bgmUrl: '', bgmName: '', friends: [] };
  const b = req.body || {};
  if (b.bio !== undefined) cur.bio = b.bio;
  if (b.theme !== undefined) cur.theme = b.theme;
  if (b.avatar !== undefined) cur.avatar = b.avatar;
  if (b.bgUrl !== undefined) cur.bgUrl = b.bgUrl;
  if (b.avatarUrl !== undefined) cur.avatarUrl = b.avatarUrl;
  profiles[nick] = cur;
  writeJSON(pf, profiles);
  res.json(cur);
});


// === Web Push (화면 꺼져도 연락/통화 알림) ===
const webpush = require('web-push');
const SUB_FILE = path.join(__dirname, 'push_subs.json');
try {
  const vapid = JSON.parse(fs.readFileSync(path.join(__dirname, 'vapid.json'), 'utf8'));
  webpush.setVapidDetails('mailto:admin@termuxgram.local', vapid.publicKey, vapid.privateKey);
  app.get('/api/push/key', (req, res) => res.json({ publicKey: vapid.publicKey }));
} catch (e) {
  app.get('/api/push/key', (req, res) => res.status(500).json({ error: 'VAPID 없음' }));
}

app.post('/api/push/subscribe', (req, res) => {
  const { nick, subscription } = req.body || {};
  const cleanNick = String(nick || '').replace(/^@/, '').trim();
  if (!cleanNick || !subscription) return res.status(400).json({ error: '데이터 누락' });
  const subs = readJSON(SUB_FILE, {});
  subs[cleanNick] = subscription;
  writeJSON(SUB_FILE, subs);
  res.json({ ok: true });
});

app.post('/api/push/send', async (req, res) => {
  const { to, title, body, url } = req.body || {};
  const cleanTo = String(to || '').replace(/^@/, '').trim();
  const subs = readJSON(SUB_FILE, {});
  const sub = subs[cleanTo];
  if (!sub) return res.json({ ok: false, reason: '상대방이 알림을 켜지 않았습니다.' });
  try {
    await webpush.sendNotification(sub, JSON.stringify({ title: title || 'TermuxGram', body: body || '', url: url || '/' }));
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: false, reason: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TermuxGram 업그레이드 서버 실행 중: http://localhost:${PORT}`);
});
