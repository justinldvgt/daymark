// Logic without a window, shared by the tracker and its checks.
// Written in C# 5, the version of the compiler that comes with Windows.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Daymark {
    public sealed class Event {
        public long T;
        public string Mode;
        public string Project;
    }

    public sealed class Project {
        public string Id;
        public string Name;
    }

    public sealed class Config {
        public string Server = "http://localhost:4700";
        public string Key = "";
        public string Mode = "auto"; // auto, work or leisure
        public string Project;
        public List<Project> Projects = new List<Project>();
    }

    public static class Address {
        /// <summary>Plain http would expose the key, so it is only allowed to this computer.</summary>
        public static Uri Parse(string text) {
            Uri url;
            if (!Uri.TryCreate((text ?? "").Trim(), UriKind.Absolute, out url) || url.Host == "") return null;
            return url.Scheme == "https" || (url.Scheme == "http" && IsLocal(url)) ? url : null;
        }
        public static bool IsLocal(Uri url) {
            IPAddress ip;
            return url.Host.ToLowerInvariant() == "localhost" || (IPAddress.TryParse(url.Host, out ip) && IPAddress.IsLoopback(ip));
        }
    }

    /// <summary>Decides whether there was input since the previous look.</summary>
    public sealed class Detector {
        private double lastLook;
        private double lastInput;
        public Detector(double start) { lastLook = start; }

        /// <summary>Times are seconds since 1970. Returns the moment of new input, if any.</summary>
        public long? Look(double now, double idle) {
            double input = now - idle, previous = lastLook;
            lastLook = now;
            if (idle < 0 || input <= previous || input <= lastInput) return null;
            lastInput = input;
            return (long)(input * 1000);
        }
    }

    public static class Json {
        private static JavaScriptSerializer Serializer() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }; }
        public static string Write(object value) { return Serializer().Serialize(value); }
        public static object Read(string text) { return Serializer().DeserializeObject(text); }
        public static Dictionary<string, object> Map(object value) {
            var map = value as Dictionary<string, object>;
            if (map == null) throw new FormatException("Expected an object.");
            return map;
        }
        public static object[] List(object value) {
            var list = value as object[];
            if (list == null) throw new FormatException("Expected a list.");
            return list;
        }
        public static object EventMap(Event e) {
            return new Dictionary<string, object> { { "t", e.T }, { "mode", e.Mode }, { "project", e.Project } };
        }
        public static List<Project> Projects(object value) {
            return List(value).Select(Map).Select(p => new Project { Id = (string)p["id"], Name = (string)p["name"] }).ToList();
        }
        public static object ProjectMaps(IEnumerable<Project> projects) {
            return projects.Select(p => new Dictionary<string, object> { { "id", p.Id }, { "name", p.Name } }).ToArray();
        }
    }

    /// <summary>Files in the user's own folder. Events stay here until the server has them.</summary>
    public sealed class Storage {
        private readonly string folder;
        public readonly List<Event> Queue;

        public Storage(string folder) {
            this.folder = folder;
            Directory.CreateDirectory(folder);
            Queue = Load("queue.json", v => Json.List(v).Select(Json.Map)
                .Select(e => new Event { T = Convert.ToInt64(e["t"]), Mode = (string)e["mode"], Project = (string)e["project"] }).ToList())
                ?? new List<Event>();
        }

        private T Load<T>(string name, Func<object, T> parse) where T : class {
            string path = Path.Combine(folder, name);
            if (!File.Exists(path)) return null;
            string text = File.ReadAllText(path);
            try { return parse(Json.Read(text)); }
            catch (Exception) {
                // Set an unreadable file aside rather than overwriting it.
                File.Move(path, path + ".damaged-" + DateTime.UtcNow.Ticks);
                return null;
            }
        }

        private void Save(string name, object value) {
            string path = Path.Combine(folder, name), fresh = path + ".new";
            File.WriteAllText(fresh, Json.Write(value));
            if (File.Exists(path)) File.Replace(fresh, path, null); else File.Move(fresh, path);
        }

        public Config LoadConfig() {
            return Load("config.json", v => {
                var m = Json.Map(v);
                return new Config {
                    Server = (string)m["server"], Key = Unlock((string)m["key"]), Mode = (string)m["mode"],
                    Project = (string)m["project"], Projects = Json.Projects(m["projects"]),
                };
            }) ?? new Config();
        }
        public void SaveConfig(Config c) {
            Save("config.json", new Dictionary<string, object> {
                { "server", c.Server }, { "key", Lock(c.Key) }, { "mode", c.Mode }, { "project", c.Project }, { "projects", Json.ProjectMaps(c.Projects) },
            });
        }
        // Windows encrypts the key so that only this user account can read it.
        private static string Lock(string key) {
            return Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(key), null, DataProtectionScope.CurrentUser));
        }
        private static string Unlock(string key) {
            return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(key), null, DataProtectionScope.CurrentUser));
        }

        private void SaveQueue() { Save("queue.json", Queue.Select(Json.EventMap).ToArray()); }
        public void Add(Event e) { Queue.Add(e); SaveQueue(); }
        public void RemoveFirst(int count) { Queue.RemoveRange(0, Math.Min(count, Queue.Count)); SaveQueue(); }
    }

    public sealed class Status {
        public string Device;
        public double WorkMs;
        public double LeisureMs;
        public List<Project> Projects;
    }

    public sealed class BadKeyException : Exception { }
    public sealed class AddressException : Exception { }

    /// <summary>Talks to the server. Redirects are refused so the key never goes elsewhere.</summary>
    public static class Api {
        private static object Send(string path, string server, string key, string body) {
            Uri url = Address.Parse(server);
            if (url == null) throw new AddressException();
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var request = (HttpWebRequest)WebRequest.Create(url.GetLeftPart(UriPartial.Path).TrimEnd('/') + path);
            request.AllowAutoRedirect = false;
            request.Timeout = request.ReadWriteTimeout = 15000;
            if (Address.IsLocal(url)) request.Proxy = null;
            request.Headers["Authorization"] = "Bearer " + key;
            try {
                if (body != null) {
                    request.Method = "POST";
                    request.ContentType = "application/json";
                    byte[] bytes = Encoding.UTF8.GetBytes(body);
                    using (Stream s = request.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                }
                using (var response = (HttpWebResponse)request.GetResponse()) {
                    if (response.StatusCode != HttpStatusCode.OK) throw new WebException("The server answered " + (int)response.StatusCode);
                    using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8)) return Json.Read(reader.ReadToEnd());
                }
            } catch (WebException e) {
                using (var response = e.Response as HttpWebResponse)
                    if (response != null && response.StatusCode == HttpStatusCode.Unauthorized) throw new BadKeyException();
                throw;
            }
        }

        public static void Upload(List<Event> events, string server, string key) {
            object answer = Send("/api/events", server, key, Json.Write(new Dictionary<string, object> { { "events", events.Select(Json.EventMap).ToArray() } }));
            // Reading the receipt makes sure it was Daymark that answered.
            Convert.ToInt32(Json.Map(answer)["accepted"]);
        }
        public static Status GetStatus(string server, string key) {
            var m = Json.Map(Send("/api/tracker", server, key, null));
            return new Status {
                Device = (string)m["device"], WorkMs = Convert.ToDouble(m["workMs"]), LeisureMs = Convert.ToDouble(m["leisureMs"]),
                Projects = Json.Projects(m["projects"]),
            };
        }
    }

    public static class Text {
        public static string Duration(double ms) {
            long m = (long)(ms / 60000);
            return m < 60 ? m + "m" : m / 60 + "h " + (m % 60).ToString("00") + "m";
        }
    }
}
