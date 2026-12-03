// analyze-session.js — 分析 Codex 会话日志，判断模型调用是否真的成功过
'use strict';
const fs = require('fs');
const path = require('path');

const sessionsDir = path.join(process.env.USERPROFILE, '.codex', 'sessions');
if (!fs.existsSync(sessionsDir)) { console.log('no sessions dir'); process.exit(0); }

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl')) files.push(p);
  }
})(sessionsDir);

files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

for (const f of files.slice(0, 3)) {
  const st = fs.statSync(f);
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  const types = {};
  const bad = [];

  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    const t = o.type || (o.payload && o.payload.type) || 'unknown';
    types[t] = (types[t] || 0) + 1;
    const s = JSON.stringify(o);
    if (/401|Unauthorized|could not be refreshed|insufficient|forbidden/i.test(s)) {
      if (bad.length < 8) bad.push(s.slice(0, 260));
    }
  }

  console.log('==============================================');
  console.log(f.split(path.sep).pop());
  console.log('  size:', Math.round(st.size / 1024) + ' KB', '| mtime:', st.mtime.toLocaleString('zh-CN'));
  console.log('  lines:', lines.length);
  console.log('  event types:');
  for (const [k, v] of Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log('    ' + k.padEnd(28) + v);
  }
  if (bad.length) {
    console.log('  auth/permission errors found: ' + bad.length);
    for (const b of bad) console.log('    > ' + b);
  } else {
    console.log('  no auth errors in this session');
  }
  console.log();
}
