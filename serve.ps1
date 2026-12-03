# Tiny static server for local preview:  pwsh ./serve.ps1   then open http://localhost:8765
$root = $PSScriptRoot
$l = [System.Net.HttpListener]::new(); $l.Prefixes.Add("http://localhost:8765/"); $l.Start()
Write-Host "Serving $root at http://localhost:8765"
$types = @{ ".html"="text/html; charset=utf-8"; ".css"="text/css"; ".js"="application/javascript"; ".json"="application/json"; ".jpg"="image/jpeg"; ".png"="image/png"; ".svg"="image/svg+xml" }
while ($l.IsListening) {
  $c = $l.GetContext(); $p = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath.TrimStart("/")); if (!$p) { $p = "index.html" }
  $f = Join-Path $root $p
  if ((Test-Path $f -PathType Leaf) -and ([IO.Path]::GetFullPath($f)).StartsWith($root)) {
    $b = [IO.File]::ReadAllBytes($f); $t = $types[[IO.Path]::GetExtension($f)]; if ($t) { $c.Response.ContentType = $t }
    $c.Response.OutputStream.Write($b, 0, $b.Length)
  } else { $c.Response.StatusCode = 404 }
  $c.Response.Close()
}
