const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const botId = process.argv[2];
const botDir = path.join(process.cwd(), 'bots', botId);
const BOT_TOKEN = process.env.BOT_TOKEN;

if (!botId || !BOT_TOKEN) {
  console.error('[Runner] Missing botId or BOT_TOKEN');
  process.exit(1);
}

console.log('[Runner] Starting bot ' + botId);

// Install dependencies if package.json exists
const pkgFile = path.join(botDir, 'package.json');
if (fs.existsSync(pkgFile)) {
  console.log('[Runner] Installing dependencies from package.json...');
  try {
    execSync('npm install --production --prefix "' + botDir + '"', {
      cwd: botDir,
      timeout: 120000,
      stdio: 'pipe',
    });
    console.log('[Runner] Dependencies installed');
  } catch (e) {
    console.error('[Runner] Failed to install dependencies: ' + e.message);
    process.exit(1);
  }
}

// Add botDir to module resolution paths so require('./file') works from bot code
const mainFile = path.join(botDir, 'main.js');
if (!fs.existsSync(mainFile)) {
  console.error('[Runner] main.js not found in ' + botDir);
  process.exit(1);
}

// Require the user's bot code directly
// process.env.BOT_TOKEN is inherited from the parent fork
// All require() calls work naturally in this child process
try {
  require(mainFile);
  console.log('[Runner] Bot code loaded successfully');
} catch (e) {
  console.error('[Runner] Bot code error: ' + (e.stack || e.message));
  process.exit(1);
}

// Handle uncaught errors gracefully
process.on('uncaughtException', (e) => {
  console.error('[Runner] Uncaught: ' + (e.stack || e.message));
});

process.on('unhandledRejection', (e) => {
  console.error('[Runner] Unhandled rejection: ' + (e?.stack || e?.message || e));
});
