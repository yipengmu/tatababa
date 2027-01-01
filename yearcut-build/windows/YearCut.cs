using System;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class YearCut : Form
{
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    private readonly Process engine = new Process();
    private string origin;
    private bool ready, exiting, checking, started;

    [STAThread]
    static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new YearCut()) Application.Run(window);
        return Environment.ExitCode;
    }

    YearCut()
    {
        Text = "YearCut · 正在打开年度相册…";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new Size(1000, 700);
        ClientSize = new Size(1320, 820);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(25, 26, 30);
        Controls.Add(view);
        Shown += Start;
        FormClosing += ClosingWindow;
        FormClosed += delegate {
            exiting = true;
            if (started && !engine.HasExited) engine.StandardInput.Close();
            engine.Dispose();
        };
    }

    void Fail(string reason)
    {
        if (exiting) return;
        exiting = true;
        Environment.ExitCode = 1;
#if SMOKE
        File.WriteAllText("failure.txt", reason);
#else
        MessageBox.Show(this, reason, "YearCut", MessageBoxButtons.OK, MessageBoxIcon.Error);
#endif
        Close();
    }

    async void Start(object sender, EventArgs args)
    {
        try {
            engine.StartInfo = new ProcessStartInfo {
                FileName = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Engine", "YearCutEngine.exe"),
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true
            };
            engine.StartInfo.EnvironmentVariables["PYTHONUTF8"] = "1";
            engine.SynchronizingObject = this;
            engine.EnableRaisingEvents = true;
            engine.Exited += delegate { if (!exiting) Fail("本地引擎停止，请检查解压目录是否完整。"); };
            started = engine.Start();
            var line = await engine.StandardOutput.ReadLineAsync();
            if (exiting) return;
            var info = json.Deserialize<Dictionary<string, object>>(line);
            origin = "http://127.0.0.1:" + Convert.ToInt32(info["port"]);
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YearCut", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, data);
            if (exiting) return;
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.NavigationStarting += (s, e) => { e.Cancel = !e.Uri.StartsWith(origin + "/?", StringComparison.Ordinal); };
            core.NewWindowRequested += (s, e) => e.Handled = true;
            core.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += HandleMessage;
            core.NavigationCompleted += (s, e) => {
                if (!e.IsSuccess) { Fail("无法打开工作台：" + e.WebErrorStatus); return; }
                ready = true;
                Text = "YearCut · 年度相册";
#if SMOKE
                Smoke();
#endif
            };
            var cookie = core.CookieManager.CreateCookie("yearcutSession", (string)info["secret"], "127.0.0.1", "/");
            cookie.IsHttpOnly = true;
            core.CookieManager.AddOrUpdateCookie(cookie);
            core.Navigate(origin + "/?project=" + Uri.EscapeDataString((string)info["project"]));
        } catch (WebView2RuntimeNotFoundException) {
            Fail("请先安装 Microsoft Edge WebView2 运行时，再打开 YearCut。");
        } catch (Exception ex) { Fail(ex.ToString()); }
    }

    void HandleMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(origin + "/", StringComparison.Ordinal)) return;
        string id = null, value = null, error = null;
        try {
            var msg = json.Deserialize<Dictionary<string, string>>(e.WebMessageAsJson);
            id = msg["id"];
            switch (msg["kind"]) {
            case "folder":
                using (var dialog = new FolderBrowserDialog { Description = "选择照片文件夹", ShowNewFolderButton = false })
                    if (dialog.ShowDialog(this) == DialogResult.OK) value = dialog.SelectedPath;
                break;
            case "audio":
                using (var dialog = new OpenFileDialog { Filter = "音频与视频|*.mp3;*.wav;*.aac;*.flac;*.ogg;*.m4a;*.mp4;*.mov;*.m4v;*.webm" })
                    if (dialog.ShowDialog(this) == DialogResult.OK) value = dialog.FileName;
                break;
            case "backup":
                using (var dialog = new SaveFileDialog { FileName = "YearCut.json", Filter = "项目备份|*.json" })
                    if (dialog.ShowDialog(this) == DialogResult.OK) File.WriteAllText(dialog.FileName, msg["contents"]);
                break;
            case "reveal":
                var path = Path.GetFullPath(msg["path"]);
                if (!path.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase) || !File.Exists(path))
                    throw new IOException("成片不存在");
                Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "/select,\"" + path + "\"");
                break;
            default: throw new InvalidOperationException("未知请求");
            }
        } catch (Exception ex) { error = ex.Message; }
        view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { id, value, error }));
    }

    async void ClosingWindow(object sender, FormClosingEventArgs e)
    {
        if (exiting || !ready) return;
        e.Cancel = true;
        if (checking) return;
        checking = true;
        try {
            // WebView2 ExecuteScriptAsync does not unwrap a JS Promise.
            await view.ExecuteScriptAsync("window.quitState='wait'; window.prepareToQuit().then(ok=>window.quitState=ok?'ok':'busy',()=>window.quitState='error');void 0");
            for (int n = 0; n < 100; n++) {
                await Task.Delay(80);
                string status = await view.ExecuteScriptAsync("window.quitState");
                if (status == "\"ok\"") { exiting = true; Close(); return; }
                if (status == "\"busy\"") { WindowState = FormWindowState.Minimized; return; }
                if (status != "\"wait\"") break;
            }
        } catch (Exception) { }
        finally { checking = false; }
        if (MessageBox.Show(this, "无法确认保存状态，退出可能丢失修改。仍要退出吗？", "YearCut", MessageBoxButtons.YesNo) == DialogResult.Yes) {
            exiting = true;
            Close();
        }
    }
#if SMOKE
    async void Smoke()
    {
        try {
            for (int i=0; i<100; i++) {
                await Task.Delay(100);
                if (await view.ExecuteScriptAsync("document.querySelectorAll('.clip').length") == "12") break;
            }
            if (await view.ExecuteScriptAsync("document.querySelectorAll('.clip').length") != "12")
                throw new Exception(await view.ExecuteScriptAsync("document.body.innerText.slice(0,400)"));
            await view.ExecuteScriptAsync("document.querySelector('#export').click(); document.querySelector('#quality').value='720'; document.querySelector('#go').click()");
            await Task.Delay(200);
            Close();
            await Task.Delay(500);
            if (WindowState != FormWindowState.Minimized) throw new Exception("Background export failed");
            for (int i=0; i<180; i++) {
                if (await view.ExecuteScriptAsync("!!document.querySelector('#reveal')") == "true") {
                    File.WriteAllText("passed.txt","720p export completed");
                    Close();
                    return;
                }
                await Task.Delay(500);
            }
            throw new Exception(await view.ExecuteScriptAsync("document.querySelector('dialog').innerText"));
        } catch(Exception ex) { Fail(ex.ToString()); }
    }
#endif
}
