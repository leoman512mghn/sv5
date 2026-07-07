const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');

const RUNNER = path.join(process.cwd(), 'runner.js');
const processes = new Map(); // botId -> { process, status, logs, startedAt }

function startBot(bot) {
  return new Promise((resolve) => {
    if (processes.has(bot.id)) {
      return resolve({ error: 'Already running' });
    }

    const botDir = path.join(process.cwd(), 'bots', bot.id);
    if (!fs.existsSync(botDir)) fs.mkdirSync(botDir, { recursive: true });

    const env = { ...process.env, BOT_TOKEN: bot.token };
    const child = fork(RUNNER, [bot.id], {
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      cwd: process.cwd(),
    });

    const entry = {
      child,
      status: 'starting',
      username: null,
      userId: null,
      guilds: 0,
      startedAt: Date.now(),
      logs: [],
      error: null,
    };

    processes.set(bot.id, entry);

    child.on('message', (msg) => {
      if (msg.type === 'log') {
        entry.logs.push({ time: Date.now(), ...msg });
        if (msg.level === 'error') entry.error = msg.message;
      }
      if (msg.type === 'heartbeat') {
        entry.status = 'online';
      }
    });

    child.stdout.on('data', (data) => {
      const text = data.toString();
      entry.logs.push({ time: Date.now(), level: 'info', message: text.trim() });
    });

    child.stderr.on('data', (data) => {
      const text = data.toString();
      entry.logs.push({ time: Date.now(), level: 'error', message: text.trim() });
      entry.error = text.trim();
    });

    child.on('error', (err) => {
      entry.status = 'error';
      entry.error = err.message;
      entry.logs.push({ time: Date.now(), level: 'error', message: 'Process error: ' + err.message });
      cleanup(bot.id);
    });

    child.on('exit', (code) => {
      entry.status = 'offline';
      entry.logs.push({ time: Date.now(), level: 'info', message: 'Process exited (code: ' + code + ')' });
      cleanup(bot.id);
      if (bot.autoRestart !== false && code !== 0) {
        setTimeout(() => startBot(bot), 3000);
      }
    });

    // Give it time to start
    setTimeout(() => {
      if (entry.status === 'starting') entry.status = 'online';
      resolve({ success: true });
    }, 3000);

    setTimeout(() => {
      if (entry.status === 'starting') {
        entry.status = 'error';
        entry.error = 'Start timeout';
        resolve({ error: 'Bot failed to start' });
      }
    }, 10000);
  });
}

function cleanup(id) {
  // Keep entry for status, but mark as offline
  const e = processes.get(id);
  if (e) e.child = null;
}

function stopBot(id) {
  const entry = processes.get(id);
  if (!entry || !entry.child) return { error: 'Not running' };
  try { entry.child.kill('SIGTERM'); } catch {}
  setTimeout(() => {
    try { if (entry.child) entry.child.kill('SIGKILL'); } catch {}
  }, 5000);
  entry.status = 'offline';
  entry.logs.push({ time: Date.now(), level: 'info', message: 'Bot stopped manually' });
  return { success: true };
}

function getBotStats(id) {
  const entry = processes.get(id);
  if (!entry) return null;
  return {
    status: entry.status,
    username: entry.username,
    userId: entry.userId,
    guilds: entry.guilds,
    startedAt: entry.startedAt,
    uptime: entry.startedAt ? Math.floor((Date.now() - entry.startedAt) / 1000) : 0,
    error: entry.error,
  };
}

function getRunningBots() {
  const result = {};
  for (const [id, entry] of processes) {
    result[id] = {
      status: entry.status,
      username: entry.username,
      guilds: entry.guilds,
      startedAt: entry.startedAt,
      error: entry.error,
    };
  }
  return result;
}

function getBotLogs(id, limit = 50) {
  const entry = processes.get(id);
  if (!entry) return [];
  return entry.logs.slice(-limit);
}

function restartBot(bot) {
  stopBot(bot.id);
  return new Promise(r => setTimeout(() => r(startBot(bot)), 1500));
}

module.exports = { startBot, stopBot, getBotStats, getRunningBots, getBotLogs, restartBot };
