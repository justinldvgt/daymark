// Checks of the tracker's logic: build.cmd check
// With a server address, a key and a folder it also checks a real connection
// and leaves a connected tracker's files in that folder.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace Daymark {
    internal static class Check {
        private static int failures;
        private static void That(string name, bool ok) { Console.WriteLine((ok ? "ok    " : "FAIL  ") + name); if (!ok) failures++; }

        private static int Main(string[] args) {
            var d = new Detector(1000);
            That("input since the last look is reported", d.Look(1030, 5) == 1025000);
            That("no new input, no event", d.Look(1060, 35) == null);
            That("a late look still finds the input", d.Look(1100, 38) == 1062000);
            That("nonsense idle time is ignored", d.Look(1130, -1) == null);

            That("https is allowed", Address.Parse("https://time.example.com") != null);
            That("http to this computer is allowed", new[] { " http://localhost:4700 ", "http://127.0.0.1:1", "http://[::1]:1" }.All(a => Address.Parse(a) != null));
            That("http elsewhere is refused", Address.Parse("http://time.example.com") == null && Address.Parse("http://localhost.evil.com") == null);
            That("other text is refused", new[] { "hello", "file:///etc", "", null }.All(a => Address.Parse(a) == null));
            That("durations read well", Text.Duration(59 * 60000) == "59m" && Text.Duration(65 * 60000) == "1h 05m");

            string folder = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
            var store = new Storage(folder);
            for (int t = 1; t <= 3; t++) store.Add(new Event { T = t, Mode = "work", Project = t == 1 ? "p" : null });
            store.RemoveFirst(1);
            That("the queue survives a restart", new Storage(folder).Queue.Select(e => e.T).SequenceEqual(new long[] { 2, 3 }));
            store.SaveConfig(new Config { Key = "secret-key", Mode = "leisure", Projects = { new Project { Id = "1", Name = "Ä & B" } } });
            Config c = new Storage(folder).LoadConfig();
            That("settings survive a restart", c.Key == "secret-key" && c.Mode == "leisure" && c.Project == null && c.Projects.Single().Name == "Ä & B");
            That("the key is not stored in plain text", !File.ReadAllText(Path.Combine(folder, "config.json")).Contains("secret-key"));
            File.WriteAllText(Path.Combine(folder, "queue.json"), "junk");
            That("a damaged queue does not stop the tracker", new Storage(folder).Queue.Count == 0);
            That("a damaged queue is kept aside", Directory.GetFiles(folder).Any(f => f.Contains("damaged")));
            Directory.Delete(folder, true);

            if (args.Length == 3) Connected(args[0], args[1], args[2]);
            return failures == 0 ? 0 : 1;
        }

        private static void Connected(string server, string key, string folder) {
            long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            var events = new List<Event>();
            for (int i = 10; i > 0; i--) events.Add(new Event { T = now - i * 60000, Mode = "work" });
            Api.Upload(events, server, key);
            Api.Upload(events, server, key);
            Status s = Api.GetStatus(server, key);
            That("the server counts the time", s.Device != "" && s.WorkMs >= 9 * 60000);
            try { Api.GetStatus(server, "wrong"); That("a wrong key is noticed", false); } catch (BadKeyException) { That("a wrong key is noticed", true); }
            var store = new Storage(folder);
            store.SaveConfig(new Config { Server = server, Key = key });
            store.Add(new Event { T = now - 30000, Mode = "work" });
        }
    }
}
