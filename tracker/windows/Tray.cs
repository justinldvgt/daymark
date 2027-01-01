// The Windows tracker: an icon in the taskbar with a menu.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Daymark")]
[assembly: AssemblyProduct("Daymark")]
[assembly: AssemblyVersion("0.1.0.0")]

namespace Daymark {
    internal static class Native {
        [StructLayout(LayoutKind.Sequential)]
        private struct LastInput { public uint Size; public uint Time; }
        [DllImport("user32.dll")]
        private static extern bool GetLastInputInfo(ref LastInput info);
        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();

        /// <summary>Only asks Windows how long ago the last input was, never what it was.</summary>
        internal static double IdleSeconds() {
            var info = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
            if (!GetLastInputInfo(ref info)) return -1;
            // Unsigned, because Windows' counter starts again after 49 days.
            return unchecked((uint)Environment.TickCount - info.Time) / 1000.0;
        }
    }

    internal sealed class Tray : ApplicationContext {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private readonly Storage storage;
        private readonly Detector detector = new Detector(Now());
        private readonly NotifyIcon icon = new NotifyIcon();
        private readonly ContextMenuStrip menu = new ContextMenuStrip();
        private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        private Config config;
        private Status status;
        private string problem;
        private bool syncing, connecting;

        internal Tray(Storage storage) {
            this.storage = storage;
            config = storage.LoadConfig();
            menu.Opening += (s, e) => { FillMenu(); e.Cancel = false; };
            FillMenu();
            icon.Icon = DrawIcon(SystemInformation.SmallIconSize.Width);
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += (s, e) => OpenDashboard();
            ShowToday();
            icon.Visible = true;
            // The first tick comes at once, when the message loop is running.
            timer.Interval = 100;
            timer.Tick += (s, e) => {
                if (timer.Interval == 100) { timer.Interval = 30000; Sync(); if (config.Key == "") Connect(); } else Tick();
            };
            timer.Start();
        }

        private static double Now() { return (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds; }

        private void Tick() {
            long? t = detector.Look(Now(), Native.IdleSeconds());
            if (t != null) {
                try { storage.Add(new Event { T = t.Value, Mode = config.Mode, Project = config.Mode == "leisure" ? null : config.Project }); }
                catch (Exception e) { problem = "Can't save activity: " + e.Message; }
            }
            Sync();
        }

        private async void Sync() {
            if (syncing || config.Key == "") { ShowToday(); return; }
            syncing = true;
            try {
                while (storage.Queue.Count > 0) {
                    List<Event> batch = storage.Queue.Take(1000).ToList();
                    string server = config.Server, key = config.Key;
                    await Task.Run(() => Api.Upload(batch, server, key));
                    storage.RemoveFirst(batch.Count);
                }
                string from = config.Server, with = config.Key;
                Status latest = await Task.Run(() => Api.GetStatus(from, with));
                status = latest;
                problem = null;
                if (!latest.Projects.Select(p => p.Id + p.Name).SequenceEqual(config.Projects.Select(p => p.Id + p.Name))) {
                    config.Projects = latest.Projects;
                    if (latest.Projects.All(p => p.Id != config.Project)) config.Project = null;
                    SaveConfig();
                }
            } catch (BadKeyException) { problem = "The server doesn't accept this key"; }
            catch (AddressException) { problem = "The server address isn't valid"; }
            catch (Exception) { problem = "Offline, " + storage.Queue.Count + " waiting to send"; }
            finally { syncing = false; ShowToday(); }
        }

        private void SaveConfig() {
            try { storage.SaveConfig(config); } catch (Exception e) { problem = "Can't save settings: " + e.Message; }
        }

        private void ShowToday() {
            string text = config.Key == "" ? "Daymark: not connected" : status != null ? "Daymark: " + Text.Duration(status.WorkMs) + " of work today" : "Daymark";
            if (problem != null) text += "\n" + problem;
            icon.Text = text.Length > 63 ? text.Substring(0, 62) + "…" : text; // Windows allows no more
        }

        private void FillMenu() {
            menu.Items.Clear();
            if (config.Key == "") Add(menu.Items, "Not connected", null);
            else if (status != null) Add(menu.Items, "Today: " + Text.Duration(status.WorkMs) + " work, " + Text.Duration(status.LeisureMs) + " leisure", null);
            else if (problem == null) Add(menu.Items, "Connecting…", null);
            if (problem != null) Add(menu.Items, problem, null);
            menu.Items.Add(new ToolStripSeparator());

            Add(menu.Items, "Count my time as", null);
            foreach (var choice in new[] { new[] { "auto", "Automatic (weekdays work, weekends leisure)" }, new[] { "work", "Work" }, new[] { "leisure", "Leisure" } }) {
                string mode = choice[0];
                Add(menu.Items, choice[1], () => { config.Mode = mode; SaveConfig(); }, config.Mode == mode);
            }
            if (config.Projects.Count > 0) {
                Project current = config.Projects.FirstOrDefault(p => p.Id == config.Project);
                var parent = new ToolStripMenuItem("Project: " + Plain(current == null ? "None" : current.Name)) { Enabled = config.Mode != "leisure" };
                Add(parent.DropDownItems, "No project", () => { config.Project = null; SaveConfig(); }, current == null);
                foreach (Project p in config.Projects) {
                    string id = p.Id;
                    Add(parent.DropDownItems, p.Name, () => { config.Project = id; SaveConfig(); }, config.Project == id);
                }
                menu.Items.Add(parent);
            }
            menu.Items.Add(new ToolStripSeparator());
            Add(menu.Items, "Open dashboard", OpenDashboard);
            Add(menu.Items, "Connection…", Connect);
            Add(menu.Items, "Start with Windows", ToggleStart, StartsWithWindows());
            menu.Items.Add(new ToolStripSeparator());
            Add(menu.Items, "Quit Daymark", () => { icon.Visible = false; ExitThread(); });
        }
        private static string Plain(string text) { return text.Replace("&", "&&"); } // a single & would underline a letter
        private static void Add(ToolStripItemCollection items, string title, Action action, bool on = false) {
            var item = new ToolStripMenuItem(Plain(title)) { Enabled = action != null, Checked = on };
            if (action != null) item.Click += (s, e) => action();
            items.Add(item);
        }

        private void OpenDashboard() {
            Uri url = Address.Parse(config.Server);
            if (url == null) return;
            try { Process.Start(url.AbsoluteUri); } catch (Exception e) { Warn("Couldn't open the dashboard", e.Message); }
        }

        private static string StartCommand() { return "\"" + Application.ExecutablePath + "\""; }
        private static bool StartsWithWindows() {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && StartCommand().Equals(k.GetValue("Daymark") as string, StringComparison.OrdinalIgnoreCase);
        }
        private static void ToggleStart() {
            try {
                bool on = StartsWithWindows();
                using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey)) if (on) k.DeleteValue("Daymark", false); else k.SetValue("Daymark", StartCommand());
            } catch (Exception e) { Warn("Couldn't change the start setting", e.Message); }
        }
        internal static void Warn(string title, string message) { MessageBox.Show(message, title, MessageBoxButtons.OK, MessageBoxIcon.Warning); }

        private void Connect() {
            if (connecting) return;
            connecting = true;
            try {
                using (var form = new ConnectForm(config.Server, config.Key)) {
                    if (form.ShowDialog() != DialogResult.OK) return;
                    config.Server = form.Server;
                    config.Key = form.Key;
                }
                status = null;
                problem = null;
                SaveConfig();
                Sync();
            } finally { connecting = false; }
        }

        /// <summary>The same mark as the dashboard's icon.</summary>
        internal static Icon DrawIcon(int size) {
            using (var image = new Bitmap(size, size))
            using (Graphics g = Graphics.FromImage(image))
            using (var corners = new GraphicsPath())
            using (var cyan = new SolidBrush(Color.FromArgb(0x19, 0xcd, 0xea)))
            using (var dark = new SolidBrush(Color.FromArgb(0x00, 0x13, 0x16)))
            using (var magenta = new SolidBrush(Color.FromArgb(0xff, 0x4f, 0xc3))) {
                float u = size / 16f, r = 7 * u;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                corners.AddArc(0, 0, r, r, 180, 90);
                corners.AddArc(size - r, 0, r, r, 270, 90);
                corners.AddArc(size - r, size - r, r, r, 0, 90);
                corners.AddArc(0, size - r, r, r, 90, 90);
                corners.CloseFigure();
                g.FillPath(cyan, corners);
                g.SmoothingMode = SmoothingMode.None;
                g.FillRectangle(dark, 2 * u, 6 * u, 5 * u, 4 * u);
                g.FillRectangle(dark, 8 * u, 6 * u, 3 * u, 4 * u);
                g.FillRectangle(magenta, 12 * u, 6 * u, 2 * u, 4 * u);
                return Icon.FromHandle(image.GetHicon());
            }
        }

        protected override void Dispose(bool disposing) {
            if (disposing) { timer.Dispose(); icon.Dispose(); menu.Dispose(); }
            base.Dispose(disposing);
        }
    }

    internal sealed class ConnectForm : Form {
        private readonly TextBox server = new TextBox { Dock = DockStyle.Fill };
        private readonly TextBox key = new TextBox { Dock = DockStyle.Fill, UseSystemPasswordChar = true };
        private readonly Label error = new Label { AutoSize = true, ForeColor = Color.Firebrick, MaximumSize = new Size(380, 0), Visible = false };
        internal string Server { get { return server.Text.Trim(); } }
        internal string Key { get { return key.Text.Trim(); } }

        internal ConnectForm(string currentServer, string currentKey) {
            SuspendLayout();
            Font = SystemFonts.MessageBoxFont;
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = "Connect to Daymark";
            Icon = Tray.DrawIcon(32);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            server.Text = currentServer;
            key.Text = currentKey;

            var connect = new Button { Text = "Connect", AutoSize = true };
            var cancel = new Button { Text = "Cancel", AutoSize = true, DialogResult = DialogResult.Cancel };
            connect.Click += (s, e) => {
                error.Text = Address.Parse(server.Text) == null ? "Use an https address, or http://localhost for a server on this PC."
                    : Key == "" ? "Paste the device key from the dashboard." : "";
                error.Visible = error.Text != "";
                if (!error.Visible) DialogResult = DialogResult.OK;
            };
            var buttons = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Fill, Margin = new Padding(0, 12, 0, 0) };
            buttons.Controls.Add(cancel);
            buttons.Controls.Add(connect);

            var rows = new TableLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 1, Padding = new Padding(16) };
            rows.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 390));
            rows.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(380, 0), Margin = new Padding(3, 0, 3, 10), Text = "Create a device key under Settings in the dashboard, then paste it here." });
            rows.Controls.Add(new Label { AutoSize = true, Text = "Server address" });
            rows.Controls.Add(server);
            rows.Controls.Add(new Label { AutoSize = true, Text = "Device key", Margin = new Padding(3, 8, 3, 0) });
            rows.Controls.Add(key);
            rows.Controls.Add(error);
            rows.Controls.Add(buttons);
            Controls.Add(rows);
            AcceptButton = connect;
            CancelButton = cancel;
            ResumeLayout(true);
            Shown += (s, e) => { Activate(); key.Focus(); };
        }
    }

    internal static class Program {
        [STAThread]
        private static void Main() {
            bool first;
            using (new Mutex(true, @"Local\DaymarkTracker", out first)) {
                if (!first) return; // already running
                Native.SetProcessDPIAware();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                string folder = Environment.GetEnvironmentVariable("DAYMARK_HOME")
                    ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Daymark");
                Tray tray;
                try { tray = new Tray(new Storage(folder)); }
                catch (Exception e) { Tray.Warn("Daymark can't read or save its data", e.Message); return; }
                using (tray) Application.Run(tray);
            }
        }
    }
}
