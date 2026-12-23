; Inno Setup script. Run build.py first, then: iscc installer.iss
#define AppName "Musicolet Lite"

[Setup]
AppId={{6E0B7C52-3F0E-4B7B-9C43-6E2E6B1F5A11}
AppName={#AppName}
AppVersion=1.0.6-lite.1
AppPublisher=Original software by TSOOLGEE - https://tsoolgee.uk
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=build\app.ico
UninstallDisplayIcon={app}\MusicoletLite.exe
; The license wants its credit on every window, the installer's included.
AppCopyright=Original software by TSOOLGEE - https://tsoolgee.uk
LicenseFile=LICENSE
OutputDir=dist
OutputBaseFilename=MusicoletLite-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes

[Languages]
Name: "he"; MessagesFile: "compiler:Languages\Hebrew.isl"

[Messages]
BeveledLabel=Original software by TSOOLGEE - https://tsoolgee.uk

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "dist\MusicoletLite\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\MusicoletLite.exe"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\MusicoletLite.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\MusicoletLite.exe"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent
