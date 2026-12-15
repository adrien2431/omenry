# Screen reader, started once by the app and fed one JSON request per line on stdin. It answers one JSON line per
# request on stdout, with the same id. Captures use GDI (cheap enough to poll); text uses the OCR built into Windows
# (Windows.Media.Ocr). Coordinates are physical screen pixels.
#   {"id":1,"op":"grab","x":0,"y":0,"w":1920,"h":2160,"ow":200,"oh":225}  -> {"id":1,"ok":true,"data":"<base64 BGR rows>"}
#   {"id":2,"op":"ocr","x":0,"y":0,"w":900,"h":1200,"scale":2,"file":"C:\\...\\remnant.png"} -> {"id":2,"ok":true,"lang":"en-US","lines":[...]}
#   {"id":3,"op":"ocrFile","file":"C:\\...\\shot.png","scale":2}         -> same, for a saved screenshot
# "scale" reads the region that many times its size: above 1 the OCR reads it enlarged (text against icons reads
# better larger), under 1 it is captured smaller (a quick search for a title). Line boxes are in region pixels.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::InputEncoding = [Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class ScreenGrab {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, int rop);
  [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);
  const int SRCCOPY = 0x00CC0020, HALFTONE = 4;
  // Physical pixels on every monitor, whatever its display scale (per-monitor aware v2, Windows 10 1703+; system
  // aware before, where monitors scaled unlike the main one are scaled).
  public static void Init() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) {}
    SetProcessDPIAware();
  }
  static Bitmap Capture(int x, int y, int w, int h, int ow, int oh) {
    var bmp = new Bitmap(ow, oh, PixelFormat.Format24bppRgb);
    using (var g = Graphics.FromImage(bmp)) {
      IntPtr dst = g.GetHdc(), src = GetDC(IntPtr.Zero);
      SetStretchBltMode(dst, HALFTONE);
      StretchBlt(dst, 0, 0, ow, oh, src, x, y, w, h, SRCCOPY);
      ReleaseDC(IntPtr.Zero, src); g.ReleaseHdc(dst);
    }
    return bmp;
  }
  /** The region scaled down to ow x oh, rows of blue-green-red bytes with no padding. */
  public static string Small(int x, int y, int w, int h, int ow, int oh) {
    using (var bmp = Capture(x, y, w, h, ow, oh)) {
      var d = bmp.LockBits(new Rectangle(0, 0, ow, oh), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
      var bytes = new byte[ow * oh * 3];
      for (int r = 0; r < oh; r++) Marshal.Copy(d.Scan0 + r * d.Stride, bytes, r * ow * 3, ow * 3);
      bmp.UnlockBits(d);
      return Convert.ToBase64String(bytes);
    }
  }
  /** The region scaled to ow x oh, saved as PNG. */
  public static void Save(int x, int y, int w, int h, int ow, int oh, string file) {
    using (var bmp = Capture(x, y, w, h, ow, oh)) bmp.Save(file, ImageFormat.Png);
  }
}
'@
[ScreenGrab]::Init()

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  $task.Result
}
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

# The game shows item names in English: the English model when installed, else the Windows display language.
$engine = $null
foreach ($tag in @('en-US', 'en-GB')) {
  $l = [Windows.Globalization.Language]::new($tag)
  if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($l)) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); break }
}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }

function Read-Text([string]$path, [double]$scale) {
  if (-not $engine) { throw 'No OCR language installed in Windows.' }
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    # Never past the largest image the OCR takes.
    $side = [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight)
    $s = [Math]::Min([Math]::Max($scale, 1), [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / $side)
    if ([Math]::Abs($s - 1) -lt 0.01) {
      $s = 1
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    } else {
      $t = [Windows.Graphics.Imaging.BitmapTransform]::new()
      $t.ScaledWidth = [uint32][Math]::Round($decoder.PixelWidth * $s)
      $t.ScaledHeight = [uint32][Math]::Round($decoder.PixelHeight * $s)
      $t.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $t,
        [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    }
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  } finally { $stream.Dispose() }
  $lines = foreach ($line in $result.Lines) {
    $x0 = [double]::MaxValue; $y0 = [double]::MaxValue; $x1 = 0; $y1 = 0
    foreach ($w in $line.Words) {
      $r = $w.BoundingRect
      $x0 = [Math]::Min($x0, $r.X); $y0 = [Math]::Min($y0, $r.Y); $x1 = [Math]::Max($x1, $r.X + $r.Width); $y1 = [Math]::Max($y1, $r.Y + $r.Height)
    }
    $ends = @(foreach ($w in $line.Words) { [int](($w.BoundingRect.X + $w.BoundingRect.Width - $x0) / $s) })
    @{ text = $line.Text; x = [int]($x0 / $s); y = [int]($y0 / $s); w = [int](($x1 - $x0) / $s); h = [int](($y1 - $y0) / $s); ends = $ends }
  }
  @{ lang = $engine.RecognizerLanguage.LanguageTag; lines = @($lines | Where-Object { $_ }) }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $id = $null
  try {
    $q = $line | ConvertFrom-Json
    $id = $q.id
    switch ($q.op) {
      'grab' { $out = @{ data = [ScreenGrab]::Small($q.x, $q.y, $q.w, $q.h, $q.ow, $q.oh) } }
      'ocr' {
        # Under 1, the capture itself is smaller; the boxes the OCR gives in it are brought back to region pixels.
        $small = [Math]::Min([double]$q.scale, 1); if ($small -le 0) { $small = 1 }
        [ScreenGrab]::Save($q.x, $q.y, $q.w, $q.h, [Math]::Max(1, [int]($q.w * $small)), [Math]::Max(1, [int]($q.h * $small)), $q.file)
        $out = Read-Text $q.file $q.scale
        if ($small -lt 1) { foreach ($l in $out.lines) { $l.x = [int]($l.x / $small); $l.y = [int]($l.y / $small); $l.w = [int]($l.w / $small); $l.h = [int]($l.h / $small); $l.ends = @($l.ends | ForEach-Object { [int]($_ / $small) }) } }
      }
      'ocrFile' { $out = Read-Text $q.file $q.scale }
      default { throw "Unknown op $($q.op)" }
    }
    $out.id = $id; $out.ok = $true
  } catch {
    $out = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}
