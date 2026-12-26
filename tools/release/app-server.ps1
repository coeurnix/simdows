# A small web server for the "app" folder, reachable from this computer only. Browsers do not run apps like this straight from a folder.
param([int]$Port = 8095, [switch]$NoBrowser)
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'app')) + [IO.Path]::DirectorySeparatorChar
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.wasm' = 'application/wasm'; '.svg' = 'image/svg+xml'; '.webmanifest' = 'application/manifest+json' }
if (-not (Test-Path (Join-Path $root 'index.html'))) { Write-Host 'The "app" folder is missing. Please unpack the whole ZIP file first.'; exit 1 }
# The address stays the same between starts, because the browser keeps your environments for each address.
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  try { $r = Invoke-WebRequest "http://localhost:$Port/size.json" -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { Write-Host 'Simdows is already running.'; if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }; exit 0 } } catch { }
  Write-Host "Port $Port is in use by another program: $($_.Exception.Message)"; exit 1
}
Write-Host ''; Write-Host "  Simdows is running at http://localhost:$Port/"; Write-Host '  Keep this window open while you use it. Close it to stop.'; Write-Host ''
if (-not $NoBrowser) { Start-Process "http://localhost:$Port/" }
while ($listener.IsListening) {
  # Waiting in short steps lets Ctrl+C work.
  $task = $listener.GetContextAsync(); while (-not $task.Wait(300)) { }
  $c = $task.Result; $res = $c.Response
  try {
    $name = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath).TrimStart('/'); if ($name -eq '' -or $name.EndsWith('/')) { $name += 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $name))
    if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($file)) {
      $bytes = [IO.File]::ReadAllBytes($file); $type = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
      $res.ContentType = if ($type) { $type } else { 'application/octet-stream' }
      $res.Headers['Cache-Control'] = 'no-cache'; $res.Headers['X-Content-Type-Options'] = 'nosniff'; $res.ContentLength64 = $bytes.Length
      if ($c.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
    } else { $res.StatusCode = 404 }
  } catch { } finally { try { $res.Close() } catch { } }
}
