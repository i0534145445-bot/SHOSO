import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = (...p) => resolve(process.cwd(), ...p);
const read = (p) => readFileSync(root(p), 'utf8');

/* The "download the original, adapt it to Windows" deliverable must stay
   honest: real extracted installer metadata, a Windows-native launcher with
   no runtime downloads, and a build path that uses only what Windows ships. */
describe('Windows adaptation of the original installer', () => {
  it('keeps the decoded tag of the downloaded original installer', () => {
    const tag = JSON.parse(read('war-drone-lite/windows/original-metadata/installer-tag.json'));
    expect(tag.game.title).toBe('War Drone: 3D Shooting Games');
    expect(tag.game.package).toBe('com.miniclip.drone1');
    expect(tag.game.deeplink).toContain('googleplaygames://deeplink/details');
    expect(tag.installer.version).toBe('26.11.1004.0');
    expect(tag.installer.architecture).toMatch(/x64/);
    expect(tag.installer.tag_magic).toBe('Gact2.0Omaha');
    expect(tag.installer.size_bytes).toBe(39977576);
    expect(tag.notes).toContain('No APK/XAPK');
  });

  it('documents what could not be downloaded and why', () => {
    const notes = read('war-drone-lite/windows/SOURCE-NOTES.md');
    expect(notes).toContain('39,977,576');
    expect(notes).toContain('arm64-v8a');
    expect(notes).toContain('Unity IL2CPP');
    expect(notes).toContain('crosvm');
    expect(notes).not.toMatch(/העתקנו את ה-APK/);
  });

  it('ships a native launcher with no network, no VM and no extra runtime', () => {
    const cs = read('war-drone-lite/windows/WarDroneLite.cs');
    expect(cs).toContain('[STAThread]');
    expect(cs).toContain('new Uri(game).AbsoluteUri');
    expect(cs).toContain('--force-device-scale-factor=1');
    expect(cs).toContain('--disable-background-networking');
    expect(cs).toContain('Environment.ProcessorCount');
    expect(cs).not.toMatch(/WebClient|HttpClient|WebRequest|WebView2|Registry/);
  });

  it('can be built on Windows 11 with only the built-in compiler', () => {
    const bat = read('war-drone-lite/windows/build-windows.bat');
    expect(bat).toContain('Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe');
    expect(bat).toContain('/target:winexe');
    expect(bat).toContain('/win32icon:');
    expect(bat).toContain('WAR-DRONE-LITE.exe');
    expect(existsSync(root('war-drone-lite/windows/war-drone-lite.ico'))).toBe(true);
    expect(existsSync(root('war-drone-lite/windows/original-metadata/war-drone-installer.ico'))).toBe(true);
  });

  it('includes a Windows 11 compatibility report against the original requirements', () => {
    const ps = read('war-drone-lite/windows/check-compatibility.ps1');
    expect(ps).toContain('CurrentBuild');
    expect(ps).toContain('NumberOfCores');
    expect(ps).toContain('HypervisorPresent');
    expect(ps).toContain('Win32_VideoController');
    expect(ps).toContain('4 physical cores');
    expect(ps).toContain('10 GB free');
  });

  it('builds the exe and the ZIP in CI on windows-latest', () => {
    const yml = read('.github/workflows/war-drone-lite.yml');
    expect(yml).toContain('windows-latest');
    expect(yml).toContain('war-drone-lite\\windows\\WarDroneLite.cs');
    expect(yml).toContain('WAR-DRONE-LITE-Windows-x64');
    expect(yml).toContain('Compress-Archive');
  });

  it('detects Windows in the game profile and chooses the eco preset', () => {
    const code = read('war-drone-lite/game.js');
    expect(code).toContain('/Windows NT 10\\.0/');
    expect(code).toContain('suggested: weak || windows');
    expect(code).toContain("מערכת: ' + profile.os");
  });
});
