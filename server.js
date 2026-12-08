const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e7 });

const SLOTS       = 48;    // 树上最多同时显示的照片数
const MAX_HISTORY = 96;    // 历史记录最多保留的照片数

const DB_FILE = path.join(__dirname, 'ornaments.json');

let treeOrnaments = [];    // 当前挂在树上的
let allHistory    = [];    // 所有挂过的（含已被替换下树的）

/* ---------- 启动时加载历史数据（兼容旧格式） ---------- */
try {
  if (fs.existsSync(DB_FILE)) {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (Array.isArray(raw)) {
      // 旧版本：直接存的树上的照片数组
      allHistory = raw.slice();
      treeOrnaments = raw.slice(-SLOTS);
    } else if (raw && typeof raw === 'object') {
      treeOrnaments = Array.isArray(raw.treeOrnaments) ? raw.treeOrnaments : [];
      allHistory    = Array.isArray(raw.allHistory)    ? raw.allHistory    : [];
    }
  }
} catch (e) {
  console.error('读取 ornaments.json 失败:', e.message);
  treeOrnaments = [];
  allHistory = [];
}

function save() {
  const data = JSON.stringify({ treeOrnaments, allHistory });
  fs.writeFile(DB_FILE, data, (err) => {
    if (err) console.error('保存失败:', err.message);
  });
}

/** 从顶部开始分配槽位；树上满 48 张时替换最旧的一张（但保留在历史里） */
function allocateSlot() {
  if (treeOrnaments.length >= SLOTS) {
    const removed = treeOrnaments.shift();   // 最旧的从树上移除
    io.emit('remove', removed.id);           // 但 allHistory 里还留着
    return removed.slot;
  }
  const used = new Set(treeOrnaments.map(o => o.slot));
  let s = 0;
  while (used.has(s)) s++;
  return s;
}

/* ---------- 静态资源 ---------- */
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- Socket.IO ---------- */
io.on('connection', (socket) => {
  // 新用户连接：下发树上的照片 + 全部历史记录
  socket.emit('init', {
    ornaments: treeOrnaments,
    history: allHistory,
    slots: SLOTS
  });

  let lastAdd = 0;

  socket.on('add', (payload) => {
    const now = Date.now();
    if (now - lastAdd < 1500) return;   // 简单防刷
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

    // 加到树上
    treeOrnaments.push(orn);

    // 同时加到历史记录
    allHistory.push(orn);
    if (allHistory.length > MAX_HISTORY) {
      allHistory.splice(0, allHistory.length - MAX_HISTORY);
    }

    save();

    io.emit('ornament', orn);                 // 广播挂饰给所有人
    io.emit('celebrate', { name: orn.name }); // 广播飘雪给所有人
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`✨ Vincent's Christmas Tree 已启动: http://localhost:${PORT}`);
});