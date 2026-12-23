; 星愿提词 · V3.5 Release 安装包脚本
#ifndef MyAppDir
  #define MyAppDir "..\dist\星愿提词"
#endif
#ifndef MyOutputDir
  #define MyOutputDir "..\dist\installer"
#endif
#ifndef MyProjectRoot
  #define MyProjectRoot ".."
#endif

#define MyAppName "星愿提词"
#define MyAppVersion "V3.5 Release"
#define MyAppPublisher "北极幸运星 Arctic Lucky Star"
#define MyAppExeName "星愿提词.exe"
#define MyAppId "{{A3F9E0C6-8B7D-4A1E-9B2C-3F5D7A9E1C42}"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
VersionInfoVersion=3.5.0.0
AppPublisher={#MyAppPublisher}
AppPublisherURL=https://space.bilibili.com/362493716
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir={#MyOutputDir}
OutputBaseFilename=星愿提词-V3.5-Release-Setup
SetupIconFile={#MyProjectRoot}\assets\app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
AppMutex=Local\XingyuanTeleprompterDesktop_v3
CloseApplications=yes
CloseApplicationsFilter=*.exe
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："; Flags: unchecked

[Files]
Source: "{#MyAppDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#MyProjectRoot}\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#MyProjectRoot}\使用说明.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#MyProjectRoot}\第三方许可.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "启动星愿提词"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
  LocalDir: String;
begin
  if CurUninstallStep <> usPostUninstall then
    Exit;

  DataDir := ExpandConstant('{userappdata}\Xingyuan');
  LocalDir := ExpandConstant('{localappdata}\Xingyuan');
  if DirExists(DataDir) or DirExists(LocalDir) then
  begin
    if MsgBox('是否同时删除星愿提词的本地数据？' + #13#10 + #13#10 +
      '包括脚本库、草稿、版本历史、回收站、设置和日志。' + #13#10 +
      '选择“否”会保留这些数据，方便以后重新安装。',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    begin
      DelTree(DataDir, True, True, True);
      DelTree(LocalDir, True, True, True);
    end;
  end;
end;
