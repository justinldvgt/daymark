// Keeps the server running in the background on macOS (a LaunchAgent).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const label = 'app.daymark.server';
const root = fileURLToPath(new URL('..', import.meta.url));
const file = join(homedir(), 'Library/LaunchAgents', `${label}.plist`);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Prefer the link on PATH: Homebrew's real path names a version and disappears
// when Node is upgraded.
const node = (process.env.PATH ?? '').split(delimiter).map((d) => join(d, 'node'))
  .find((f) => f.startsWith('/') && existsSync(f) && realpathSync(f) === realpathSync(process.execPath)) ?? process.execPath;
const env = Object.entries(process.env).filter(([k]) => /^DAYMARK_(HOST|PORT|DB|PASSWORD)$/.test(k));
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${esc(node)}</string><string>${esc(join(root, 'src/main.js'))}</string></array>
  <key>EnvironmentVariables</key><dict>${env.map(([k, v]) => `<key>${k}</key><string>${esc(v)}</string>`).join('')}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardErrorPath</key><string>${esc(join(root, 'data/server.log'))}</string>
</dict></plist>
`;
const domain = `gui/${process.getuid?.()}`;
const stop = () => { try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* not running */ } };

const command = process.argv[2];
if (command === 'print') process.stdout.write(plist);
else if (process.platform !== 'darwin') { console.error('This command is for macOS only.'); process.exit(1); }
else if (command === 'install') {
  mkdirSync(join(root, 'data'), { recursive: true });
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true });
  writeFileSync(file, plist, { mode: 0o600 });
  stop();
  execFileSync('launchctl', ['bootstrap', domain, file], { stdio: 'inherit' });
  console.log('Daymark now starts with your Mac. To undo this: npm run service uninstall');
} else if (command === 'uninstall') { stop(); rmSync(file, { force: true }); console.log('Background service removed. Your data is untouched.'); }
else { console.error('Usage: npm run service <install|uninstall|print>'); process.exit(1); }
