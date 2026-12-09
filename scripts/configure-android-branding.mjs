import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidResDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const standardIcon = path.join(rootDir, 'public', 'pwa-512x512.png');
const maskableIcon = path.join(rootDir, 'public', 'pwa-maskable-512x512.png');

if (!fs.existsSync(androidResDir)) {
  console.error('Android res directory not found. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Apply ENER STRYX launcher icons across all Android mipmap densities
const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
for (const density of densities) {
  const dir = path.join(androidResDir, `mipmap-${density}`);
  if (!fs.existsSync(dir)) continue;

  fs.copyFileSync(standardIcon, path.join(dir, 'ic_launcher.png'));
  fs.copyFileSync(standardIcon, path.join(dir, 'ic_launcher_round.png'));
  fs.copyFileSync(maskableIcon, path.join(dir, 'ic_launcher_foreground.png'));
}

// 2. Ensure adaptive icon background matches the emblem canvas (#0c0c0d)
const launcherBgValues = path.join(androidResDir, 'values', 'ic_launcher_background.xml');
fs.writeFileSync(
  launcherBgValues,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0C0C0D</color>\n</resources>\n`,
  'utf8'
);

const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n`;
const anydpiDir = path.join(androidResDir, 'mipmap-anydpi-v26');
if (fs.existsSync(anydpiDir)) {
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');
}

// 3. Configure Mystic Black (#060517) splash & status bar styling
const stylesPath = path.join(androidResDir, 'values', 'styles.xml');
fs.writeFileSync(
  stylesPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="colorPrimary">#060517</item>
        <item name="colorPrimaryDark">#060517</item>
        <item name="colorAccent">#D05B37</item>
        <item name="android:windowBackground">#060517</item>
        <item name="android:statusBarColor">#060517</item>
        <item name="android:navigationBarColor">#060517</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">#060517</item>
        <item name="android:windowBackground">#060517</item>
        <item name="android:statusBarColor">#060517</item>
        <item name="android:navigationBarColor">#060517</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">#060517</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`,
  'utf8'
);

console.log('Configured ENER STRYX Android icons and Mystic Black theme.');
