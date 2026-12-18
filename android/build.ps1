$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
$env:JAVA_HOME = if ($env:JAVA_HOME) {$env:JAVA_HOME} elseif (Test-Path 'C:\Program Files\Android\Android Studio\jbr\bin\javac.exe') {'C:\Program Files\Android\Android Studio\jbr'} else {$env:JAVA_HOME}
$jdk = "$env:JAVA_HOME\bin"
$sdk = if ($env:ANDROID_HOME) {$env:ANDROID_HOME} else {"$env:LOCALAPPDATA\Android\Sdk"}
$bt = "$sdk\build-tools\35.0.1"
$platform = "$sdk\platforms\android-35\android.jar"
function Confirm-BuildStep { if ($LASTEXITCODE -ne 0) { throw "Error de compilación ($LASTEXITCODE)" } }
node build.mjs
Confirm-BuildStep
$null = New-Item -ItemType Directory -Force -Path build,build\classes,build\dex
& "$bt\aapt2.exe" compile --dir android/res -o build/res.zip
Confirm-BuildStep
& "$bt\aapt2.exe" link -I $platform --manifest android/AndroidManifest.xml -A dist -o build/raw.apk build/res.zip
Confirm-BuildStep
& "$jdk\javac.exe" -encoding UTF-8 -source 8 -target 8 -classpath $platform -d build/classes android/GameActivity.java
Confirm-BuildStep
& "$jdk\jar.exe" cf build/game.jar -C build/classes .
Confirm-BuildStep
& "$jdk\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --min-api 26 --lib $platform --output build/dex build/game.jar
Confirm-BuildStep
& "$jdk\jar.exe" uf build/raw.apk -C build/dex classes.dex
Confirm-BuildStep
& "$bt\zipalign.exe" -f -p 4 build/raw.apk build/aligned.apk
Confirm-BuildStep
$key = "build\local.p12"
$pass = "build\local.pass"
if (!(Test-Path $key)){
  $bytes=New-Object byte[] 26
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  [Convert]::ToBase64String($bytes) | Set-Content -Encoding ascii $pass
  & "$jdk\keytool.exe" -genkeypair -alias spikebeat -keystore $key -storepass:file $pass -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Spikebeat Local" -noprompt
  Confirm-BuildStep
}
& "$jdk\java.exe" -jar "$bt\lib\apksigner.jar" sign --ks $key --ks-pass "file:$pass" --v4-signing-enabled false --out build/Spikebeat.apk build/aligned.apk
Confirm-BuildStep
& "$jdk\java.exe" -jar "$bt\lib\apksigner.jar" verify --verbose build/Spikebeat.apk
Confirm-BuildStep
& "$bt\aapt.exe" dump permissions build/Spikebeat.apk
Confirm-BuildStep
