; Replaces a copy installed under the app's old name (docs/37-renaming.md#installed-copies-windows).
;
; The installer finds an earlier version by the product name: folder, registry keys, shortcuts.
; Under a new name it finds nothing and would install a second app next to the old one, on the
; same library. So this runs the old copy's uninstaller first.
;
; While the product name is still OLD_PRODUCT_NAME both hooks compile to nothing, so an ordinary
; update can't uninstall itself. Keep this file in every release after the rename: people skip
; versions. Don't change these three to the new name; they describe what is already installed.
; Keep this file ASCII.

!define OLD_PRODUCT_NAME "Fretline"
!define OLD_PUBLISHER "villejokinen"
!define OLD_MAIN_BINARY "fretline.exe"

; Runs before the installer copies files or writes the file association, which the old
; uninstaller removes.
!macro NSIS_HOOK_PREINSTALL
  !if "${PRODUCTNAME}" != "${OLD_PRODUCT_NAME}"
    Var /GLOBAL OldInstallDir
    Var /GLOBAL OldPublisher
    Var /GLOBAL OldExitCode
    Var /GLOBAL OldHadStartMenuShortcut
    Var /GLOBAL OldHadDesktopShortcut
    Var /GLOBAL OldCopyFound
    Var /GLOBAL RequestedUpdateMode
    Var /GLOBAL RequestedNoShortcutMode

    StrCpy $OldCopyFound 0
    ReadRegStr $OldInstallDir HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_PRODUCT_NAME}" "InstallLocation"
    ReadRegStr $OldPublisher HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_PRODUCT_NAME}" "Publisher"

    ; The installer writes the folder in quotes
    StrCpy $OldExitCode $OldInstallDir 1
    ${If} $OldExitCode == '"'
      StrCpy $OldInstallDir $OldInstallDir -1 1
    ${EndIf}

    ${If} $OldInstallDir != ""
    ${AndIf} $OldPublisher == "${OLD_PUBLISHER}"
    ${AndIf} ${FileExists} "$OldInstallDir\${OLD_MAIN_BINARY}"
      ; Asks before closing the app, as an ordinary update does. Saying no stops the installation
      ; with nothing changed. The silent uninstaller below would close it without asking.
      !insertmacro CheckIfAppIsRunning "$OldInstallDir\${OLD_MAIN_BINARY}" "${OLD_PRODUCT_NAME}"

      StrCpy $OldCopyFound 1
      !insertmacro IsShortcutTarget "$SMPROGRAMS\${OLD_PRODUCT_NAME}.lnk" "$OldInstallDir\${OLD_MAIN_BINARY}"
      Pop $OldHadStartMenuShortcut
      !insertmacro IsShortcutTarget "$DESKTOP\${OLD_PRODUCT_NAME}.lnk" "$OldInstallDir\${OLD_MAIN_BINARY}"
      Pop $OldHadDesktopShortcut

      ; /S leaves the library and settings alone: only a ticked box or /DELETEAPPDATA removes them.
      ; No /UPDATE, which would leave the old shortcuts behind. _?= makes ExecWait wait for the
      ; uninstaller itself; it must come last and without quotes, also when the folder has spaces.
      DetailPrint "Removing ${OLD_PRODUCT_NAME} from $OldInstallDir"
      ClearErrors
      StrCpy $OldExitCode ""
      ExecWait '"$OldInstallDir\uninstall.exe" /S _?=$OldInstallDir' $OldExitCode
      ${If} ${Errors}
      ${OrIf} $OldExitCode != 0
        ; Install anyway. The old copy stays whole, and the next version tries again.
        DetailPrint "Could not remove ${OLD_PRODUCT_NAME}: exit code $OldExitCode"
      ${Else}
        ; A running uninstaller can't delete itself. RMDir only removes an empty folder.
        Delete "$OldInstallDir\uninstall.exe"
        RMDir "$OldInstallDir"
      ${EndIf}
      ClearErrors

      ; An update creates no shortcuts, and a silent install always creates one on the desktop.
      ; Neither fits here, so NSIS_HOOK_POSTINSTALL creates them.
      StrCpy $RequestedUpdateMode $UpdateMode
      StrCpy $RequestedNoShortcutMode $NoShortcutMode
      StrCpy $NoShortcutMode 1

      ; In case the new copy goes into the same folder
      SetOutPath $INSTDIR
    ${EndIf}
  !endif
!macroend

; The new copy gets the shortcuts the old one had. The Start menu shortcut is also created when
; somebody runs the installer by hand, as always.
!macro NSIS_HOOK_POSTINSTALL
  !if "${PRODUCTNAME}" != "${OLD_PRODUCT_NAME}"
    ${If} $OldCopyFound = 1
      StrCpy $UpdateMode 0
      StrCpy $NoShortcutMode 0
      ${If} $OldHadStartMenuShortcut = 1
        Call CreateOrUpdateStartMenuShortcut
      ${ElseIf} $RequestedUpdateMode <> 1
      ${AndIf} $RequestedNoShortcutMode <> 1
        Call CreateOrUpdateStartMenuShortcut
      ${EndIf}
      ${If} $OldHadDesktopShortcut = 1
        Call CreateOrUpdateDesktopShortcut
      ${EndIf}
      ; The finish page's "create desktop shortcut" box needs the original values
      StrCpy $UpdateMode $RequestedUpdateMode
      StrCpy $NoShortcutMode $RequestedNoShortcutMode
    ${EndIf}
  !endif
!macroend
