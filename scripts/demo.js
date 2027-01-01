// Runs the dashboard on made-up data, in memory only.
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { addDays, dayStart, isWeekend, localDate } from '../src/time.js';

let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const store = new Store(':memory:');
const now = Date.now();
const zone = store.settings().timeZone;
const today = localDate(now, zone);
const mac = store.addDevice('MacBook').id;
const studio = store.addDevice('Studio iMac').id;
const projects = ['Website relaunch', 'Client reports', 'Research'].map((n) => store.addProject(n).id);

const fill = (device, from, to, mode, project) => {
  const events = [];
  for (let t = from; t < Math.min(to, now); t += 25e3 + rand() * 30e3) events.push({ t: Math.round(t), mode, project });
  store.addEvents(device, events);
};
for (let i = 120; i >= 0; i--) {
  const date = addDays(today, -i);
  const at = (h) => dayStart(date, zone) + h * 3600e3;
  if (isWeekend(date)) { if (rand() > 0.4) fill(mac, at(10 + rand() * 3), at(13 + rand() * 4), 'auto', null); continue; }
  if (rand() < 0.05) continue;
  const pick = () => [...projects, null][Math.floor(rand() * rand() * 4)];
  const lunch = 12 + rand();
  fill(mac, at(8 + rand() * 1.5), at(lunch), 'auto', pick());
  const split = lunch + 1.5 + rand() * 1.5;
  fill(mac, at(lunch + 0.8), at(split), 'auto', pick());
  fill(studio, at(split - 0.2), at(16 + rand() * 2.5), 'auto', pick());
  if (rand() > 0.5) fill(mac, at(20), at(20.7 + rand() * 1.8), 'leisure', null);
}
store.seen(mac, now); store.seen(studio, now - 3 * 3600e3);

const port = Number(process.env.DAYMARK_PORT || 4701);
createApp(store).listen(port, '127.0.0.1', () => console.log(`Demo with made-up data: http://localhost:${port}`));
