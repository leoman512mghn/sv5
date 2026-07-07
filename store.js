const fs = require('fs');
const path = require('path');
const DATA = path.join(process.cwd(), 'data');

function ensure(name) {
  const p = path.join(DATA, name + '.json');
  if (!fs.existsSync(p)) fs.writeFileSync(p, '[]');
  return p;
}
function read(name) { try { return JSON.parse(fs.readFileSync(ensure(name), 'utf-8')); } catch { return []; } }
function write(name, d) { try { fs.writeFileSync(path.join(DATA, name + '.json'), JSON.stringify(d, null, 2)); } catch {} }

module.exports = {
  getUsers() { return read('users'); },
  saveUsers(u) { write('users', u); },
  addUser(u) { const l = this.getUsers(); l.push(u); this.saveUsers(l); return u; },
  findUserByEmail(e) { return this.getUsers().find(u => u.email === e); },

  getBots() { return read('bots'); },
  saveBots(b) { write('bots', b); },
  addBot(b) { const l = this.getBots(); l.push(b); this.saveBots(l); return b; },
  updateBot(id, u) { const l = this.getBots(); const i = l.findIndex(b => b.id === id); if (i > -1) { l[i] = { ...l[i], ...u }; this.saveBots(l); return l[i]; } return null; },
  removeBot(id) { this.saveBots(this.getBots().filter(b => b.id !== id)); },
  getBot(id) { return this.getBots().find(b => b.id === id); },
};
