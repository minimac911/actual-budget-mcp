// Shows a password window on this computer. The password goes straight to this program, never to Claude.
import { spawn } from "node:child_process";
import path from "node:path";

const quote = (text) => text.replace(/['\u2018-\u201B]/g, "''");
const script = (name, message) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Unlock Actual Budget'
$f.ClientSize = New-Object System.Drawing.Size(380, 150)
$f.StartPosition = 'CenterScreen'
$f.FormBorderStyle = 'FixedDialog'
$f.MaximizeBox = $false
$f.MinimizeBox = $false
$f.TopMost = $true
$l = New-Object System.Windows.Forms.Label
$l.Text = '${quote(message || `Claude wants to read ${name}.`)}' + [Environment]::NewLine + 'Enter its encryption password:'
$l.SetBounds(15, 12, 350, 40)
$t = New-Object System.Windows.Forms.TextBox
$t.UseSystemPasswordChar = $true
$t.SetBounds(15, 58, 350, 24)
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Unlock'
$ok.SetBounds(195, 102, 80, 30)
$ok.DialogResult = 'OK'
$no = New-Object System.Windows.Forms.Button
$no.Text = 'Cancel'
$no.SetBounds(285, 102, 80, 30)
$no.DialogResult = 'Cancel'
$f.Controls.AddRange(@($l, $t, $ok, $no))
$f.AcceptButton = $ok
$f.CancelButton = $no
$f.Add_Shown({ $f.Activate(); $t.Focus() | Out-Null })
if ($f.ShowDialog() -eq 'OK') { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t.Text))) }
`;

export function askPassword(name, message) {
  if (process.platform !== "win32")
    return Promise.reject(
      new Error("The password window only works on Windows."),
    );
  const exe = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const encoded = Buffer.from(script(name, message), "utf16le").toString(
    "base64",
  );
  return new Promise((resolve, reject) => {
    // Closes itself after 5 minutes. windowsHide is left off because it can hide the password window too.
    const child = spawn(
      exe,
      ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded],
      { stdio: ["ignore", "pipe", "ignore"], timeout: 300_000 },
    );
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.on("error", (e) =>
      reject(new Error(`Could not open the password window (${e.message}).`)),
    );
    child.on("close", (code, signal) =>
      code || (code === null && !signal)
        ? reject(
            new Error(`The password window failed to open (code ${code}).`),
          )
        : resolve(Buffer.from(out, "base64").toString("utf8")),
    );
  });
}
