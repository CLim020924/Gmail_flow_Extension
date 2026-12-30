!include "LogicLib.nsh"
!include "WordFunc.nsh"
!insertmacro VersionCompare

!ifndef BUILD_UNINSTALLER

!include "nsDialogs.nsh"

Var CmoeInstalledVersion
Var CmoeVersionRelation
Var CmoeMaintenance
Var CmoeExistingExe
Var CmoeExistingDir
Var CmoeDesktopLink
Var CmoeStartLink
Var CmoeDesktopCheck
Var CmoeStartCheck
Var CmoeRepairStatus

Page custom CmoeMaintenancePage CmoeMaintenanceLeave

!macro customInit
  StrCpy $CmoeMaintenance "0"
  StrCpy $CmoeInstalledVersion ""
  ReadRegStr $CmoeInstalledVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
  ReadRegStr $CmoeExistingDir HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $CmoeInstalledVersion == ""
    ReadRegStr $CmoeInstalledVersion HKLM "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ReadRegStr $CmoeExistingDir HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${EndIf}
  ${If} $CmoeInstalledVersion != ""
    ${VersionCompare} "$CmoeInstalledVersion" "${VERSION}" $CmoeVersionRelation
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      ${If} $CmoeVersionRelation != "2"
        SetErrorLevel 10
        Quit
      ${EndIf}
    ${Else}
      StrCpy $CmoeMaintenance "1"
      StrCpy $CmoeExistingExe ""
      ${If} $CmoeExistingDir != ""
        StrCpy $CmoeExistingExe "$CmoeExistingDir\${APP_EXECUTABLE_FILENAME}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customHeader
Function CmoeMaintenancePage
  ${If} $CmoeMaintenance != "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "${PRODUCT_NAME}이 이미 설치되어 있습니다" "현재 $CmoeInstalledVersion · 설치 파일 ${VERSION}"
  SetShellVarContext current
  StrCpy $CmoeDesktopLink "$DESKTOP\${SHORTCUT_NAME}.lnk"
  !ifdef MENU_FILENAME
    StrCpy $CmoeStartLink "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
  !else
    StrCpy $CmoeStartLink "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
  !endif

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    MessageBox MB_OK|MB_ICONEXCLAMATION "설치 상태 화면을 열 수 없습니다. 기존 앱과 데이터는 변경하지 않았습니다."
    SetErrorLevel 10
    Quit
  ${EndIf}
  ${If} $CmoeVersionRelation == "2"
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:업데이트 설치"
  ${Else}
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:닫기"
    GetDlgItem $0 $HWNDPARENT 2
    ShowWindow $0 ${SW_HIDE}
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 18u "앱을 다시 설치하지 않고 바로가기만 복구할 수 있습니다."
  Pop $0
  ${If} ${FileExists} "$CmoeExistingExe"
    ${NSD_CreateLabel} 0 19u 100% 13u "설치된 실행 파일: 찾음"
  ${Else}
    ${NSD_CreateLabel} 0 19u 100% 13u "설치 정보는 있지만 실행 파일을 찾지 못했습니다."
  ${EndIf}
  Pop $0
  ${If} ${FileExists} "$CmoeDesktopLink"
    StrCpy $1 "있음"
  ${Else}
    StrCpy $1 "없음"
  ${EndIf}
  ${NSD_CreateCheckbox} 0 36u 100% 13u "바탕화면에 추가 또는 복구 (현재: $1)"
  Pop $CmoeDesktopCheck
  ${If} $1 == "없음"
    ${NSD_Check} $CmoeDesktopCheck
  ${EndIf}
  ${If} ${FileExists} "$CmoeStartLink"
    StrCpy $1 "있음"
  ${Else}
    StrCpy $1 "없음"
  ${EndIf}
  ${NSD_CreateCheckbox} 0 51u 100% 13u "시작 메뉴와 검색에 추가 또는 복구 (현재: $1)"
  Pop $CmoeStartCheck
  ${If} $1 == "없음"
    ${NSD_Check} $CmoeStartCheck
  ${EndIf}
  ${NSD_CreateButton} 0 71u 115u 16u "선택한 바로가기 복구"
  Pop $0
  ${NSD_OnClick} $0 CmoeRepairLinks
  ${IfNot} ${FileExists} "$CmoeExistingExe"
    EnableWindow $0 0
    EnableWindow $CmoeDesktopCheck 0
    EnableWindow $CmoeStartCheck 0
  ${EndIf}
  ${NSD_CreateLabel} 0 94u 100% 32u "선택한 바로가기만 변경합니다. 앱 파일과 저장 데이터는 건드리지 않습니다."
  Pop $CmoeRepairStatus
  nsDialogs::Show
FunctionEnd

Function CmoeMaintenanceLeave
  ${If} $CmoeVersionRelation != "2"
    Quit
  ${EndIf}
FunctionEnd

Function CmoeRepairLinks
  Pop $0
  ${IfNot} ${FileExists} "$CmoeExistingExe"
    ${NSD_SetText} $CmoeRepairStatus "실행 파일을 찾지 못해 바로가기를 만들지 않았습니다."
    Return
  ${EndIf}
  ${NSD_GetState} $CmoeDesktopCheck $1
  ${NSD_GetState} $CmoeStartCheck $2
  ${If} $1 != ${BST_CHECKED}
  ${AndIf} $2 != ${BST_CHECKED}
    ${NSD_SetText} $CmoeRepairStatus "추가하거나 복구할 바로가기를 선택하세요."
    Return
  ${EndIf}
  SetOutPath "$CmoeExistingDir"
  StrCpy $3 "0"
  ${If} $1 == ${BST_CHECKED}
    !insertmacro CmoeWriteShortcut "$CmoeDesktopLink" "$CmoeExistingExe"
    ${If} ${Errors}
      StrCpy $3 "1"
    ${Else}
      ${NSD_SetText} $CmoeDesktopCheck "바탕화면에 추가 또는 복구 (현재: 있음)"
      ${NSD_Uncheck} $CmoeDesktopCheck
    ${EndIf}
  ${EndIf}
  ${If} $2 == ${BST_CHECKED}
    !ifdef MENU_FILENAME
      CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    !endif
    !insertmacro CmoeWriteShortcut "$CmoeStartLink" "$CmoeExistingExe"
    ${If} ${Errors}
      StrCpy $3 "1"
    ${Else}
      ${NSD_SetText} $CmoeStartCheck "시작 메뉴와 검색에 추가 또는 복구 (현재: 있음)"
      ${NSD_Uncheck} $CmoeStartCheck
    ${EndIf}
  ${EndIf}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${If} $3 == "0"
    ${NSD_SetText} $CmoeRepairStatus "선택한 바로가기를 복구했습니다. 앱과 저장 데이터는 그대로입니다."
  ${Else}
    ${NSD_SetText} $CmoeRepairStatus "일부 바로가기를 만들지 못했습니다. 해당 폴더에 쓸 수 있는지 확인해 주세요."
  ${EndIf}
FunctionEnd
!macroend

!macro CmoeWriteShortcut link target
  ClearErrors
  CreateShortCut "${link}" "${target}" "" "${target}" 0 SW_SHOWNORMAL "" "${PRODUCT_NAME}"
  ${IfNot} ${Errors}
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
  ${EndIf}
!macroend

!macro customInstall
  ; The default keepShortcuts path also keeps missing links missing.
  !ifndef DO_NOT_CREATE_DESKTOP_SHORTCUT
    ${IfNot} ${isNoDesktopShortcut}
      !insertmacro CmoeWriteShortcut "$newDesktopLink" "$appExe"
    ${EndIf}
  !endif
  !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
    !insertmacro createMenuDirectory
    !insertmacro CmoeWriteShortcut "$newStartMenuLink" "$appExe"
  !endif
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ClearErrors
!macroend

!endif
