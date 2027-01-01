// Keeps the server running in the background: a LaunchAgent on macOS, a small
// helper started at sign-in on Windows.
import { execFileSync, execSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = Object.entries(process.env).filter(([k]) => /^DAYMARK_(HOST|PORT|DB|PASSWORD)$/.test(k));
mkdirSync(join(root, 'data'), { recursive: true });

function mac() {
  const label = 'app.daymark.server';
  const file = join(homedir(), 'Library/LaunchAgents', `${label}.plist`);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Prefer the link on PATH: Homebrew's real path names a version and disappears
  // when Node is upgraded.
  const node = (process.env.PATH ?? '').split(delimiter).map((d) => join(d, 'node'))
    .find((f) => f.startsWith('/') && existsSync(f) && realpathSync(f) === realpathSync(process.execPath)) ?? process.execPath;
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
  const domain = `gui/${process.getuid()}`;
  const stop = () => { try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* not running */ } };
  return {
    print: () => process.stdout.write(plist),
    install() {
      mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true });
      writeFileSync(file, plist, { mode: 0o600 });
      stop();
      execFileSync('launchctl', ['bootstrap', domain, file], { stdio: 'inherit' });
    },
    uninstall() { stop(); rmSync(file, { force: true }); },
  };
}

function windows() {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const helper = join(root, 'tracker/windows/dist/DaymarkServer.exe');
  const file = join(root, 'data/service.json'); // read by the helper, see tracker/windows/Server.cs
  const settings = JSON.stringify({ node: process.execPath, env: Object.fromEntries(env) }, null, 2);
  const stop = () => { if (existsSync(helper)) execFileSync(helper, ['stop'], { stdio: 'ignore' }); };
  return {
    print: () => console.log(settings),
    install() {
      stop();
      execSync(`"${join(root, 'tracker/windows/build.cmd')}" server`, { stdio: 'inherit' });
      writeFileSync(file, settings);
      execFileSync('reg', ['add', key, '/v', 'DaymarkServer', '/t', 'REG_SZ', '/d', `"${helper}"`, '/f'], { stdio: 'ignore' });
      spawn(helper, { detached: true, stdio: 'ignore' }).unref();
    },
    uninstall() {
      stop();
      try { execFileSync('reg', ['delete', key, '/v', 'DaymarkServer', '/f'], { stdio: 'ignore' }); } catch { /* not installed */ }
      rmSync(file, { force: true });
    },
  };
}

const service = { darwin: mac, win32: windows }[process.platform]?.();
const command = process.argv[2];
if (!service) { console.error('This command is for macOS and Windows. Elsewhere, start `npm start` with your own service manager.'); process.exit(1); }
if (!['install', 'uninstall', 'print'].includes(command)) { console.error('Usage: npm run service <install|uninstall|print>'); process.exit(1); }
service[command]();
if (command === 'install') console.log('Daymark now starts when you sign in to this computer. To undo this: npm run service uninstall');
if (command === 'uninstall') console.log('Background service removed. Your data is untouched.');
