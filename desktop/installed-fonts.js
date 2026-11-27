const path = require('node:path');
const { execFile } = require('node:child_process');

const WINDOWS_FONT_ENUMERATION = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName PresentationCore
$uiLanguage = [Globalization.CultureInfo]::CurrentUICulture.IetfLanguageTag
$names = foreach ($family in [Windows.Media.Fonts]::SystemFontFamilies) {
  foreach ($entry in $family.FamilyNames.GetEnumerator()) {
    if ($entry.Key.IetfLanguageTag -in @($uiLanguage, 'ko-kr', 'en-us', 'en')) { $entry.Value }
  }
  $family.Source
}
ConvertTo-Json -Compress -InputObject @($names | Sort-Object -Unique)
`;

const MAX_AGE = 60_000;
let pending;
let cache = [];
let loadedAt = 0;

function listInstalledFonts() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  if (pending) return pending;
  if (Date.now() - loadedAt < MAX_AGE) return Promise.resolve(cache);
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  pending = new Promise((resolve) => {
    execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_FONT_ENUMERATION], {
      encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024
    }, (error, output) => {
      if (!error) {
        try {
          const values = JSON.parse(output.replace(/^\uFEFF/, ''));
          if (Array.isArray(values)) cache = [...new Set(values.filter((name) => typeof name === 'string' && name.length > 0 && name.length <= 104))].slice(0, 8192);
        } catch (_) { /* Keep the last successful result. */ }
      }
      loadedAt = Date.now();
      resolve(cache);
    });
  }).finally(() => { pending = undefined; });
  return pending;
}

module.exports = { listInstalledFonts };
