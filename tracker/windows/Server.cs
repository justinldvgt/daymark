// Keeps the Daymark server running on Windows without a console window.
// `npm run service install` builds and starts it; "stop" ends the running one.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;

namespace Daymark {
    internal static class Server {
        private const string Name = @"Local\DaymarkServer";

        private static int Main(string[] args) {
            using (var stop = new EventWaitHandle(false, EventResetMode.ManualReset, Name + "Stop"))
            using (var running = new Mutex(false, Name)) {
                bool asked = args.Length > 0 && args[0] == "stop";
                if (asked) stop.Set();
                bool mine;
                try { mine = running.WaitOne(asked ? 15000 : 0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return asked ? 1 : 0; // one is already running
                try {
                    stop.Reset();
                    if (!asked) Run(stop);
                } finally { running.ReleaseMutex(); }
                return 0;
            }
        }

        private static void Run(WaitHandle stop) {
            // This file is <project>\tracker\windows\dist\DaymarkServer.exe.
            string root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\..\.."));
            string log = Path.Combine(root, @"data\server.log");
            do {
                try {
                    var settings = Json.Map(Json.Read(File.ReadAllText(Path.Combine(root, @"data\service.json"))));
                    var start = new ProcessStartInfo((string)settings["node"], "\"" + Path.Combine(root, @"src\main.js") + "\"") {
                        UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, WorkingDirectory = root,
                    };
                    foreach (KeyValuePair<string, object> v in Json.Map(settings["env"])) start.EnvironmentVariables[v.Key] = (string)v.Value;
                    using (Process server = new Process { StartInfo = start }) {
                        server.ErrorDataReceived += (s, e) => { if (e.Data != null) Write(log, e.Data); };
                        server.Start();
                        server.BeginErrorReadLine();
                        while (!server.WaitForExit(250)) if (stop.WaitOne(0)) { server.Kill(); server.WaitForExit(5000); return; }
                    }
                } catch (Exception e) { Write(log, e.Message); }
            } while (!stop.WaitOne(30000)); // it ended by itself: try again shortly
        }

        private static void Write(string log, string line) {
            try { File.AppendAllText(log, line + Environment.NewLine); } catch (IOException) { /* not worth stopping for */ }
        }
    }
}
