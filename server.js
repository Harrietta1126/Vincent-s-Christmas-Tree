const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e7 });

const SLOTS = 48;                              // 与前端一致
const DB_FILE = path.join(__dirname, 'ornaments.json');

let ornaments = [];

/* ---------- 启动时加载历史数据 ---------- */
try {
  if (fs.existsSync(DB_FILE)) {
    ornaments = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) || [];
  }
} catch (e) {
  console.error('读取 ornaments.json 失败:', e.message);
  ornaments = [];
}

function save() {
  fs.writeFile(DB_FILE, JSON.stringify(ornaments), (err) => {
    if (err) console.error('保存失败:', err.message);
  });
}

/** 从顶部开始分配槽位；满 48 张时替换最旧的一张 */
function allocateSlot() {
  if (ornaments.length >= SLOTS) {
    const removed = ornaments.shift();   // 最旧的
    io.emit('remove', removed.id);
    return removed.slot;
  }
  const used = new Set(ornaments.map(o => o.slot));
  let s = 0;
  while (used.has(s)) s++;
  return s;
}

/* ---------- 静态资源 ---------- */
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- Socket.IO ---------- */
io.on('connection', (socket) => {
  // 新用户连接：下发全部已挂照片
  socket.emit('init', { ornaments, slots: SLOTS });

  let lastAdd = 0;

  socket.on('add', (payload) => {
    const now = Date.now();
    if (now - lastAdd < 1500) return;         // 简单防刷
    lastAdd = now;

    if (!payload || typeof payload.image !== 'string') return;
    if (!payload.image.startsWith('data:image/')) return;
    if (payload.image.length > 2_000_000) {
      socket.emit('error', { message: '照片太大了，换一张小一点的吧' });
      return;
    }

    const slot = allocateSlot();
    const orn = {
      id: 'o-' + now + '-' + Math.random().toString(36).slice(2, 7),
      slot,
      image: payload.image,
      name: String(payload.name || '匿名').slice(0, 16),
      message: String(payload.message || '').slice(0, 80),
      ts: now
    };

    ornaments.push(orn);
    save();
    io.emit('ornament', orn);                 // 广播给所有人（含自己）
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`✨ Vincent's Christmas Tree 已启动: http://localhost:${PORT}`);
});