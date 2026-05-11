require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const cors = require('cors');
const UAParser = require('ua-parser-js');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const PORT = process.env.PORT || 3005;

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => res.json({ ok: true, users: users.size }));

// Serve painel admin em /admin
const adminDist = path.join(__dirname, '../admin/dist');
app.use('/admin', express.static(adminDist));
app.get('/admin/*', (req, res) => res.sendFile(path.join(adminDist, 'index.html')));

// Serve client (página dos usuários) em /
const clientDist = path.join(__dirname, '../client/dist');
app.use(express.static(clientDist));
app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));

// users: Map<socketId, UserObject>
const users = new Map();

function getClientIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return socket.handshake.address || 'Desconhecido';
}

function parseDevice(ua) {
  const parser = new UAParser(ua);
  const device = parser.getDevice();
  const os = parser.getOS();
  const browser = parser.getBrowser();

  const parts = [];
  if (device.vendor) parts.push(device.vendor);
  if (device.model) parts.push(device.model);
  if (os.name) parts.push(`${os.name}${os.version ? ' ' + os.version : ''}`);
  if (browser.name) parts.push(browser.name);

  return parts.length > 0 ? parts.join(' · ') : 'Dispositivo desconhecido';
}

io.on('connection', (socket) => {
  const type = socket.handshake.query.type;

  // ─── ADMIN ──────────────────────────────────────────────────────────────
  if (type === 'admin') {
    const password = socket.handshake.auth.password;

    if (password !== ADMIN_PASSWORD) {
      socket.emit('auth:error', 'Senha incorreta');
      socket.disconnect();
      return;
    }

    socket.join('admins');
    console.log(`[ADMIN] conectado: ${socket.id}`);

    // Envia todos os usuários atuais
    socket.emit('users:all', Array.from(users.values()));

    // Admin renomeia um usuário
    socket.on('user:rename', ({ id, name }) => {
      const user = users.get(id);
      if (user) {
        user.name = name.trim();
        io.to('admins').emit('user:updated', user);
        console.log(`[RENAME] ${id} -> "${user.name}"`);
      }
    });

    // Admin limpa todos os usuários
    socket.on('users:clear', () => {
      users.clear();
      io.to('admins').emit('users:cleared');
      console.log(`[CLEAR] todos os usuários removidos pelo admin`);
    });

    socket.on('disconnect', () => {
      console.log(`[ADMIN] desconectado: ${socket.id}`);
    });

    return;
  }

  // ─── CLIENT ─────────────────────────────────────────────────────────────
  const ip = getClientIp(socket);
  const ua = socket.handshake.headers['user-agent'] || '';
  const deviceName = parseDevice(ua);

  const user = {
    id: socket.id,
    ip,
    device: deviceName,
    name: null,
    lat: null,
    lng: null,
    accuracy: null,
    online: true,
    connectedAt: new Date().toISOString(),
    lastSeen: new Date().toISOString()
  };

  users.set(socket.id, user);
  io.to('admins').emit('user:connected', user);
  console.log(`[CLIENT] conectado: ${ip} | ${deviceName}`);

  // Recebe localização do cliente
  socket.on('location:update', ({ lat, lng, accuracy }) => {
    const u = users.get(socket.id);
    if (!u) return;

    u.lat = lat;
    u.lng = lng;
    u.accuracy = accuracy || null;
    u.lastSeen = new Date().toISOString();

    io.to('admins').emit('user:updated', u);
  });

  socket.on('disconnect', () => {
    const u = users.get(socket.id);
    if (u) {
      u.online = false;
      u.lastSeen = new Date().toISOString();
      io.to('admins').emit('user:updated', u);
      console.log(`[CLIENT] desconectado: ${u.ip}`);

      // Remove da memória após 2 horas
      setTimeout(() => users.delete(socket.id), 2 * 60 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
  console.log(`Senha admin: ${ADMIN_PASSWORD}`);
});
