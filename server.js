const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { hash, verify, sign, authMiddleware } = require('./lib/auth');
const store = require('./lib/store');
const manager = require('./lib/manager');
const { analyzeBot } = require('./lib/analyze');

const app = express();
const PORT = process.env.PORT || 3000;

// Ensure data directory exists
const DATA_DIR = path.join(__dirname, 'data');
const TMP_DIR = path.join(__dirname, 'tmp');
const BOTS_DIR = path.join(__dirname, 'bots');
[DATA_DIR, TMP_DIR, BOTS_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });
['users', 'bots'].forEach(f => {
  const p = path.join(DATA_DIR, f + '.json');
  if (!fs.existsSync(p)) fs.writeFileSync(p, '[]');
});

app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  dest: TMP_DIR,
  limits: { fileSize: 10 * 1024 * 1024 },
});

function body(r) { return typeof r.body === 'object' ? r.body : {}; }

// AUTH
app.post('/api/auth', (req, res) => {
  try {
    const { action, name, email, password } = body(req);
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    if (action === 'register') {
      if (!name) return res.status(400).json({ error: 'Name required' });
      if (password.length < 6) return res.status(400).json({ error: 'Password min 6 chars' });
      if (store.findUserByEmail(email)) return res.status(409).json({ error: 'Email already registered' });
      const user = { id: Date.now().toString(), name, email, password: hash(password), createdAt: new Date().toISOString() };
      store.addUser(user);
      return res.status(201).json({ token: sign({ id: user.id, email: user.email }), user: { id: user.id, name: user.name, email: user.email } });
    }
    if (action === 'login') {
      const user = store.findUserByEmail(email);
      if (!user || !verify(password, user.password)) return res.status(401).json({ error: 'Invalid credentials' });
      return res.json({ token: sign({ id: user.id, email: user.email }), user: { id: user.id, name: user.name, email: user.email } });
    }
    return res.status(400).json({ error: 'Invalid action' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

// BOTS
app.get('/api/bots', authMiddleware, (req, res) => {
  const bots = store.getBots().filter(b => b.userId === req.user.id);
  const running = manager.getRunningBots();
  res.json(bots.map(b => ({
    ...b,
    token: b.token ? b.token.slice(0, 12) + '...' : '',
    stats: running[b.id] || { status: 'offline' },
  })));
});

app.post('/api/bots', authMiddleware, upload.single('code'), async (req, res) => {
  try {
    let { name, token, code } = body(req);
    if (req.file) {
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (ext === '.zip') {
        const zip = new AdmZip(req.file.path);
        code = 'zip';
        req.zipPath = req.file.path;
      } else if (ext === '.js') {
        code = fs.readFileSync(req.file.path, 'utf-8');
      }
      try { fs.unlinkSync(req.file.path); } catch {}
    }
    if (!name || !token) return res.status(400).json({ error: 'Name and token required' });

    const botId = Date.now().toString();
    const botDir = path.join(__dirname, 'bots', botId);
    fs.mkdirSync(botDir, { recursive: true });

    if (req.zipPath) {
      try { new AdmZip(req.zipPath).extractAllTo(botDir, true); try { fs.unlinkSync(req.zipPath); } catch {} } catch {}
    } else {
      const userCode = code || `const { Client, GatewayIntentBits } = require('discord.js');
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
client.once('ready', () => { console.log('Online as ' + client.user.tag); });
client.on('messageCreate', msg => { if (!msg.author.bot && msg.content === '!ping') msg.reply('Pong!'); });
client.login(process.env.BOT_TOKEN);`;
      fs.writeFileSync(path.join(botDir, 'main.js'), userCode);
    }

    const bot = { id: botId, userId: req.user.id, name, token, autoRestart: true, createdAt: new Date().toISOString(), hasCode: true };
    store.addBot(bot);

    // Start async
    manager.startBot(bot).then(r => {
      if (r.error) store.updateBot(botId, { lastError: r.error });
    });

    res.status(201).json({ ...bot, token: token.slice(0, 12) + '...', stats: { status: 'starting' } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.delete('/api/bots/:id', authMiddleware, (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  manager.stopBot(bot.id);
  store.removeBot(bot.id);
  try { fs.rmSync(path.join(__dirname, 'bots', bot.id), { recursive: true, force: true }); } catch {}
  res.json({ success: true });
});

app.post('/api/bots/:id/start', authMiddleware, async (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const r = await manager.startBot(bot);
  res.json(r.error ? { error: r.error } : { success: true, stats: manager.getBotStats(bot.id) });
});

app.post('/api/bots/:id/stop', authMiddleware, (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  manager.stopBot(bot.id);
  res.json({ success: true });
});

app.get('/api/bots/:id', authMiddleware, (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const stats = manager.getBotStats(bot.id);
  const logs = manager.getBotLogs(bot.id, 30);
  res.json({ ...bot, token: '', stats: stats || { status: 'offline' }, logs });
});

app.post('/api/bots/:id/code', authMiddleware, upload.single('code'), (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const botDir = path.join(__dirname, 'bots', bot.id);
  if (!fs.existsSync(botDir)) fs.mkdirSync(botDir, { recursive: true });
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (ext === '.zip') { new AdmZip(req.file.path).extractAllTo(botDir, true); } 
  else { fs.writeFileSync(path.join(botDir, 'main.js'), fs.readFileSync(req.file.path)); }
  try { fs.unlinkSync(req.file.path); } catch {}
  store.updateBot(bot.id, { hasCode: true });
  manager.restartBot(bot);
  res.json({ success: true, message: 'Code uploaded and bot restarted' });
});

// ANALYZE
app.post('/api/bots/:id/analyze', authMiddleware, (req, res) => {
  const bot = store.getBot(req.params.id);
  if (!bot || bot.userId !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const result = analyzeBot(bot.id);
  res.json(result);
});

// ME
app.get('/api/me', authMiddleware, (req, res) => {
  const user = store.findUserByEmail(req.user.email);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json({ id: user.id, name: user.name, email: user.email, botCount: store.getBots().filter(b => b.userId === user.id).length });
});

app.listen(PORT, () => {
  console.log(`BotPanel running on http://localhost:${PORT}`);
  const bots = store.getBots().filter(b => b.autoRestart !== false);
  if (bots.length) {
    console.log(`Auto-starting ${bots.length} bot(s)...`);
    bots.forEach(b => {
      manager.startBot(b).then(r => {
        if (r.error) console.error(`  ${b.name}: ${r.error}`);
        else console.log(`  ${b.name}: started`);
      });
    });
  }
});
