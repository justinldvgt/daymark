import Foundation
import TrackerCore

var failures = 0
func check(_ name: String, _ ok: Bool) { print(ok ? "ok    \(name)" : "FAIL  \(name)"); if !ok { failures += 1 } }

var d = Detector(start: 1000)
check("input since the last look is reported", d.look(now: 1030, idle: 5) == 1_025_000)
check("no new input, no event", d.look(now: 1060, idle: 35) == nil)
check("a late look still finds the input", d.look(now: 1100, idle: 38) == 1_062_000)
check("nonsense idle time is ignored", d.look(now: 1130, idle: -1) == nil)

check("https is allowed", serverURL("https://time.example.com") != nil)
check("http to this computer is allowed", serverURL(" http://localhost:4700 ") != nil && serverURL("http://127.0.0.1:1") != nil)
check("http elsewhere is refused", serverURL("http://time.example.com") == nil && serverURL("http://localhost.evil.com") == nil)
check("other text is refused", serverURL("hello") == nil && serverURL("file:///etc") == nil)

let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let store = try Storage(folder: folder)
for t in 1...3 { try store.add(Event(t: Int64(t), mode: .work, project: t == 1 ? "p" : nil)) }
try store.removeFirst(1)
check("the queue survives a restart", try Storage(folder: folder).queue.map(\.t) == [2, 3])
var config = Config(); config.key = "k"; config.mode = .leisure
try store.save(config)
check("settings survive a restart", store.loadConfig() == config)
let mode = try FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent("config.json").path)[.posixPermissions] as? Int
check("the key file is private", mode == 0o600)
try Data("junk".utf8).write(to: folder.appendingPathComponent("queue.json"))
check("a damaged queue does not stop the tracker", try Storage(folder: folder).queue.isEmpty)
check("a damaged queue is kept aside", try FileManager.default.contentsOfDirectory(atPath: folder.path).contains { $0.contains("damaged") })
try FileManager.default.removeItem(at: folder)

exit(failures == 0 ? 0 : 1)
