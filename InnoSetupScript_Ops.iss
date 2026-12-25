[Setup]
AppId={{8F6E2C41-4A9D-4F3B-9C1E-7A2D6B8E1002}}
AppName=Reciminsa Ops
AppVersion=1.18.0
AppPublisher=Reciminsa SRL
DefaultDirName={autopf}\Reciminsa Ops
DefaultGroupName=Reciminsa Ops
PrivilegesRequiredOverridesAllowed=dialog commandline
CloseApplications=yes
RestartApplications=no
OutputDir=dist-windows
OutputBaseFilename=Reciminsa-Ops-v1.18.0-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=v.js\apps\ReciminsaOps\app.ico
UninstallDisplayIcon={app}\ReciminsaOps.exe

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Files]
Source: "v.js\apps\ReciminsaOps\bin\Release\net10.0-windows10.0.19041.0\win-x64\publish\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "runtimes\MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall

[Icons]
Name: "{group}\Reciminsa Ops"; Filename: "{app}\ReciminsaOps.exe"
Name: "{autodesktop}\Reciminsa Ops"; Filename: "{app}\ReciminsaOps.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el escritorio"; GroupDescription: "Iconos adicionales:"

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Instalando Microsoft WebView2 Runtime..."; Flags: runascurrentuser; Check: IsWebView2RuntimeNeeded
Filename: "{app}\ReciminsaOps.exe"; Description: "Ejecutar Reciminsa Ops"; Flags: nowait postinstall skipifsilent

[Code]
function IsWebView2RuntimeNeeded(): boolean;
var
  Version: string;
  RuntimeNeeded: boolean;
begin
  RuntimeNeeded := True;

  if RegQueryStringValue(HKLM64, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) then
  begin
    if (Version <> '') and (Version <> '0.0.0.0') then RuntimeNeeded := False;
  end;

  if RuntimeNeeded then
  begin
    if RegQueryStringValue(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) then
    begin
      if (Version <> '') and (Version <> '0.0.0.0') then RuntimeNeeded := False;
    end;
  end;

  if RuntimeNeeded then
  begin
    if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) then
    begin
      if (Version <> '') and (Version <> '0.0.0.0') then RuntimeNeeded := False;
    end;
  end;

  Result := RuntimeNeeded;
end;
