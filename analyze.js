const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function analyzeBot(botId) {
  const botDir = path.join(process.cwd(), 'bots', botId);
  if (!fs.existsSync(botDir)) return { error: 'Bot directory not found' };

  const results = {
    files: [],
    issues: [],
    warnings: [],
    info: [],
    syntax: 'unknown',
    hasPackageJson: false,
    dependencies: [],
  };

  // List files
  try {
    const entries = fs.readdirSync(botDir, { withFileTypes: true });
    entries.forEach(e => {
      const full = path.join(botDir, e.name);
      const stat = fs.statSync(full);
      results.files.push({
        name: e.name,
        isDirectory: e.isDirectory(),
        size: stat.size,
      });
    });
  } catch { results.issues.push('Cannot read bot directory'); }

  // Check main.js
  const mainFile = path.join(botDir, 'main.js');
  if (!fs.existsSync(mainFile)) {
    results.issues.push('main.js not found');
    results.syntax = 'missing';
    return results;
  }

  let code;
  try { code = fs.readFileSync(mainFile, 'utf-8'); }
  catch { results.issues.push('Cannot read main.js'); return results; }

  // Syntax check
  try {
    execSync('node --check "' + mainFile + '"', { timeout: 10000, stdio: 'pipe' });
    results.syntax = 'valid';
    results.info.push('JavaScript syntax is valid');
  } catch (e) {
    results.syntax = 'invalid';
    results.issues.push('Syntax error: ' + (e.stderr ? e.stderr.toString().trim().split('\n').pop() : e.message));
  }

  // Check for hardcoded tokens
  const tokenPatterns = [
    /['"`]([MN][A-Za-z\d]{23}\.[\w-]{6}\.[\w-]{27,})['"`]/g,
    /['"`]([A-Za-z\d]{24,26}\.[\w-]{5,7}\.[\w-]{27,})['"`]/g,
  ];
  for (const pat of tokenPatterns) {
    let match;
    while ((match = pat.exec(code)) !== null) {
      const tok = match[1];
      if (tok && tok.length > 50) {
        results.warnings.push('Hardcoded Discord token detected! Use process.env.BOT_TOKEN instead. Token starts with: ' + tok.slice(0, 10) + '...');
      }
    }
  }

  // Check for process.env.BOT_TOKEN usage
  if (code.includes('process.env.BOT_TOKEN') || code.includes('process.env[\'BOT_TOKEN\']') || code.includes('process.env["BOT_TOKEN"]')) {
    results.info.push('Bot uses environment variable BOT_TOKEN (recommended)');
  } else if (code.includes('.login(')) {
    results.warnings.push('Bot may be using a hardcoded token with client.login()');
  }

  // Check for client.login
  if (code.includes('.login(')) {
    results.info.push('Found client.login() call');
  } else {
    results.warnings.push('No client.login() found - bot will not connect to Discord');
  }

  // Check for intents
  if (code.includes('intents') || code.includes('IntentBits') || code.includes('Intents')) {
    results.info.push('Bot defines gateway intents');
  } else {
    results.warnings.push('No gateway intents configured - bot may miss events');
  }

  // Check for ready event
  if (code.includes('once') && (code.includes('ready') || code.includes('"ready"'))) {
    results.info.push('Bot has a ready event handler');
  } else {
    results.warnings.push('No ready event handler found');
  }

  // Check package.json for dependencies
  const pkgFile = path.join(botDir, 'package.json');
  if (fs.existsSync(pkgFile)) {
    results.hasPackageJson = true;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf-8'));
      if (pkg.dependencies) {
        results.dependencies = Object.entries(pkg.dependencies).map(([k, v]) => ({ name: k, version: v }));
        results.info.push('Found package.json with ' + results.dependencies.length + ' dependenc(y/ies)');
      }
    } catch {
      results.warnings.push('package.json is invalid JSON');
    }
  } else {
    results.warnings.push('No package.json found - using default dependencies only');
  }

  // Check for common missing dependencies
  const usesRequire = code.match(/require\(['"]([^'"]+)['"]\)/g) || [];
  const usedModules = [...new Set(usesRequire.map(r => r.match(/require\(['"]([^'"]+)['"]\)/)?.[1]).filter(Boolean))];
  const defaultModules = ['discord.js'];
  const missing = usedModules.filter(m => !defaultModules.includes(m) && !m.startsWith('.') && !m.startsWith('/'));
  if (missing.length > 0 && !results.hasPackageJson) {
    results.warnings.push('Bot uses modules that may not be installed: ' + missing.join(', ') + '. Add a package.json with these dependencies.');
  }

  return results;
}

module.exports = { analyzeBot };
