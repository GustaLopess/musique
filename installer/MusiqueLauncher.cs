using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

[assembly: AssemblyTitle("Musique")]
[assembly: AssemblyDescription("Musique — Estúdio de Áudio")]
[assembly: AssemblyCompany("Musique")]
[assembly: AssemblyProduct("Musique")]
[assembly: AssemblyCopyright("Musique")]
[assembly: AssemblyVersion("4.6.0.0")]
[assembly: AssemblyFileVersion("4.6.0.0")]

internal static class MusiqueLauncher
{
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string AppID);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryW(string lpFileName);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectoryW(string lpPathName);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    private static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
    private delegate int PyMainDelegate(int argc, [MarshalAs(UnmanagedType.LPArray, ArraySubType = UnmanagedType.LPWStr)] string[] argv);

    private static string ReadPythonHome(string venvDir)
    {
        string cfgPath = Path.Combine(venvDir, "pyvenv.cfg");
        if (!File.Exists(cfgPath)) return null;
        try
        {
            foreach (string line in File.ReadAllLines(cfgPath))
            {
                string trimmed = line.Trim();
                if (trimmed.StartsWith("home", StringComparison.OrdinalIgnoreCase))
                {
                    int eq = trimmed.IndexOf('=');
                    if (eq > 0)
                    {
                        string val = trimmed.Substring(eq + 1).Trim();
                        if (Directory.Exists(val)) return val;
                    }
                }
            }
        }
        catch { }
        return null;
    }

    private static string FindPythonDll(string pyHome, string venvScripts)
    {
        string[] dirs = new string[] { venvScripts, pyHome };
        foreach (string dir in dirs)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
            string[] matches = Directory.GetFiles(dir, "python3*.dll");
            string best = null;
            foreach (string m in matches)
            {
                string name = Path.GetFileName(m).ToLowerInvariant();
                if (name == "python3.dll") continue;
                best = m;
                break;
            }
            if (best != null) return best;
        }
        return null;
    }

    private static int LaunchFallback(string venvDir, string appDir, string runPy, string[] extraArgs)
    {
        string pyw = Path.Combine(venvDir, "Scripts", "pythonw.exe");
        string py = Path.Combine(venvDir, "Scripts", "python.exe");
        string exe = File.Exists(pyw) ? pyw : py;
        if (!File.Exists(exe)) return 1;

        string args = "\"" + runPy + "\"";
        foreach (string a in extraArgs)
        {
            args += " \"" + a.Replace("\"", "\\\"") + "\"";
        }
        ProcessStartInfo psi = new ProcessStartInfo(exe, args);
        psi.WorkingDirectory = appDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        Process.Start(psi);
        return 0;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try { SetCurrentProcessExplicitAppUserModelID("Musique.Studio.App"); } catch { }

        string appDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        if (string.IsNullOrEmpty(appDir)) appDir = AppDomain.CurrentDomain.BaseDirectory;
        try { Environment.CurrentDirectory = appDir; } catch { }

        string runPy = Path.Combine(appDir, "run.py");
        if (!File.Exists(runPy)) return 1;

        string venvDir = null;
        string dEnv = @"D:\video-mp3-env\.venv";
        string localEnv = Path.Combine(appDir, ".venv");
        if (Directory.Exists(localEnv)) venvDir = localEnv;
        else if (Directory.Exists(dEnv)) venvDir = dEnv;
        if (venvDir == null) return 1;

        string venvScripts = Path.Combine(venvDir, "Scripts");
        string sitePackages = Path.Combine(venvDir, "Lib", "site-packages");
        string pyHome = ReadPythonHome(venvDir);
        string dllPath = FindPythonDll(pyHome, venvScripts);

        if (!string.IsNullOrEmpty(pyHome) && !string.IsNullOrEmpty(dllPath))
        {
            try
            {
                string curPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                Environment.SetEnvironmentVariable("PATH", venvScripts + ";" + pyHome + ";" + curPath);
                Environment.SetEnvironmentVariable("VIRTUAL_ENV", venvDir);
                Environment.SetEnvironmentVariable("PYTHONHOME", pyHome);
                string curPyPath = Environment.GetEnvironmentVariable("PYTHONPATH") ?? "";
                Environment.SetEnvironmentVariable("PYTHONPATH", appDir + ";" + sitePackages + (string.IsNullOrEmpty(curPyPath) ? "" : ";" + curPyPath));
                Environment.SetEnvironmentVariable("PYTHONUTF8", "1");

                SetDllDirectoryW(pyHome);
                IntPtr hMod = LoadLibraryW(dllPath);
                if (hMod != IntPtr.Zero)
                {
                    IntPtr pMain = GetProcAddress(hMod, "Py_Main");
                    if (pMain != IntPtr.Zero)
                    {
                        PyMainDelegate pyMain = (PyMainDelegate)Marshal.GetDelegateForFunctionPointer(pMain, typeof(PyMainDelegate));
                        string[] pyArgv = new string[2 + args.Length];
                        pyArgv[0] = Assembly.GetExecutingAssembly().Location;
                        pyArgv[1] = runPy;
                        for (int i = 0; i < args.Length; i++) pyArgv[2 + i] = args[i];
                        return pyMain(pyArgv.Length, pyArgv);
                    }
                }
            }
            catch { }
        }

        return LaunchFallback(venvDir, appDir, runPy, args);
    }
}
