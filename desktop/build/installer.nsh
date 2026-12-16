# Azure Requiem 安裝程式自訂（electron-builder 的 nsis.include）
#   1. 不需要系統管理員：一律「只裝給目前使用者」，跳過「給所有使用者」那一頁
#   2. 安裝位置可以自己選；第一次裝預設 C:\AceHighlander\AzureRequiem，之後重裝／更新預設上次裝的位置
#      （舊版一鍵安裝的位置 %LOCALAPPDATA%\Programs\azure-requiem-desktop 不算「上次的位置」，改回新的預設）
#   3. 遊戲素材（data）、設定與存檔和著色器快取（userdata）都放在安裝資料夾裡；
#      更新時舊版的解除安裝只刪程式檔，不刪這兩個資料夾（否則每次更新都要重新下載 2.6 GB）
#   4. 換了安裝位置：把上一次的位置寫進 previous-install.txt，殼層第一次啟動時把舊位置的素材搬過來
#
# 注意：這個檔在安裝程式本體之前就被引入（electron-builder 的共用標頭），所以只放定義、變數和巨集；
#      真正執行的程式碼都在巨集裡，由 electron-builder 的範本在對的時機展開。

!include LogicLib.nsh
!include WordFunc.nsh
!include FileFunc.nsh

!define AZR_DEFAULT_DIR "C:\AceHighlander\AzureRequiem"
!define AZR_DIR_NAME "AzureRequiem"
# 舊版（47.0.1，一鍵安裝）的資料夾名稱：package.json 的 name
!define AZR_LEGACY_DIR_NAME "azure-requiem-desktop"

!ifndef BUILD_UNINSTALLER
  Var azrDir        # 安裝位置頁顯示、讓玩家改的資料夾（不直接用 $INSTDIR：範本選安裝模式時會把 $INSTDIR 蓋回預設）
  Var azrPrevDir    # 這次安裝之前，登錄檔記的上次安裝位置（舊版解除安裝會把它清掉，所以一開始就先記下來）
  # 安裝位置頁改用 $azrDir（MUI 的目錄頁只有這一頁，這個定義會被它用掉）
  !define MUI_DIRECTORYPAGE_VARIABLE $azrDir
!endif

# 一律只裝給目前使用者：不跳「給所有使用者（需要系統管理員）」的選擇頁，也不要求提升權限
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

# .onInit 最後：決定預設安裝位置
!macro customInit
  ReadRegStr $azrPrevDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCpy $azrDir $azrPrevDir
  ${If} $azrDir == ""
    StrCpy $azrDir "${AZR_DEFAULT_DIR}"
  ${Else}
    # 舊版一鍵安裝的位置（…\Programs\azure-requiem-desktop）：改用新的預設位置
    StrLen $R0 "\${AZR_LEGACY_DIR_NAME}"
    IntOp $R0 0 - $R0
    StrCpy $R1 $azrDir "" $R0
    ${If} $R1 == "\${AZR_LEGACY_DIR_NAME}"
      StrCpy $azrDir "${AZR_DEFAULT_DIR}"
    ${EndIf}
  ${EndIf}
  # 指令列 /D=路徑 優先
  !insertmacro GetDParameter $R0
  ${If} $R0 != ""
    StrCpy $azrDir $R0
  ${EndIf}
  # 無人值守安裝（/S）不會經過任何頁面，直接用這個位置
  StrCpy $INSTDIR $azrDir

  # 47.02：已經裝了同版或更新的版本，又點了一次安裝檔 → 不重裝 100 多 MB，直接開已安裝的遊戲。
  #   （/S 無人值守、或指令列加 /reinstall 時照常安裝，方便修復）
  ${IfNot} ${Silent}
    ${GetParameters} $R3
    ClearErrors
    ${GetOptions} $R3 "/reinstall" $R4
    ${If} ${Errors}
      ReadRegStr $R5 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
      ${If} $R5 != ""
      ${AndIf} $azrPrevDir != ""
      ${AndIf} ${FileExists} "$azrPrevDir\${APP_EXECUTABLE_FILENAME}"
        ${VersionCompare} "$R5" "${VERSION}" $R6
        # 0 = 同版，1 = 已安裝的比較新
        ${If} $R6 != 2
          Exec '"$azrPrevDir\${APP_EXECUTABLE_FILENAME}"'
          Quit
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

# 安裝位置頁之後、開始複製檔案之前：換掉範本的 instFilesPre（它只認「Azure Requiem」這個名字，
# 會把 C:\AceHighlander\AzureRequiem 變成 C:\AceHighlander\AzureRequiem\Azure Requiem）
!macro customPageAfterChangeDir
  !ifdef MUI_PAGE_CUSTOMFUNCTION_PRE
    !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_PRE azrInstFilesPre

  Function azrInstFilesPre
    !ifdef allowToChangeInstallationDirectory
      # 範本的 instFilesPre 不再使用；取一次位址只是讓編譯器知道它有被參照（否則「未使用的函式」警告會被當成錯誤）
      GetFunctionAddress $R9 instFilesPre
    !endif
    StrCpy $INSTDIR $azrDir
    # 去掉結尾的反斜線
    ${Do}
      StrCpy $R0 $INSTDIR 1 -1
      ${If} $R0 != "\"
        ${Break}
      ${EndIf}
      StrCpy $INSTDIR $INSTDIR -1
    ${Loop}
    # 選的是上層資料夾（例如 D:\Games）：自動加上 AzureRequiem 子資料夾，免得解除安裝時動到別人的檔案
    ${StrContains} $R0 "${AZR_DIR_NAME}" $INSTDIR
    ${StrContains} $R1 "${PRODUCT_NAME}" $INSTDIR
    ${If} $R0 == ""
    ${AndIf} $R1 == ""
      StrCpy $INSTDIR "$INSTDIR\${AZR_DIR_NAME}"
    ${EndIf}
    # 不能裝進舊版的素材資料夾（%LOCALAPPDATA%\AzureRequiem）：殼層第一次啟動要從那裡把素材搬到安裝資料夾
    ${If} $INSTDIR == "$LOCALAPPDATA\AzureRequiem"
      StrCpy $INSTDIR "${AZR_DEFAULT_DIR}"
    ${EndIf}
    # 一般使用者寫不進去的位置（例如 Program Files）：提示後改裝到預設位置
    ClearErrors
    CreateDirectory "$INSTDIR"
    FileOpen $R0 "$INSTDIR\.azr-write-test" w
    ${If} ${Errors}
      RMDir "$INSTDIR"
      MessageBox MB_OK|MB_ICONEXCLAMATION "目前的 Windows 帳號沒有權限寫入：$\r$\n$INSTDIR$\r$\n$\r$\n改為安裝到：${AZR_DEFAULT_DIR}$\r$\n$\r$\nNo write permission for the folder above. Installing to ${AZR_DEFAULT_DIR} instead." /SD IDOK
      StrCpy $INSTDIR "${AZR_DEFAULT_DIR}"
    ${Else}
      FileClose $R0
      Delete "$INSTDIR\.azr-write-test"
    ${EndIf}
    StrCpy $azrDir $INSTDIR
  FunctionEnd
!macroend

# 檔案裝好之後：換了位置的話，記下上一次的位置，殼層第一次啟動時把那裡的 data / userdata 搬過來
!macro customInstall
  ${If} $azrPrevDir != ""
  ${AndIf} $azrPrevDir != $INSTDIR
    ${If} ${FileExists} "$azrPrevDir\data\*.*"
    ${OrIf} ${FileExists} "$azrPrevDir\userdata\*.*"
      ClearErrors
      FileOpen $R0 "$INSTDIR\previous-install.txt" w
      ${IfNot} ${Errors}
        FileWriteWord $R0 0xFEFF            # UTF-16LE 的 BOM（路徑可能有中文）
        FileWriteUTF16LE $R0 "$azrPrevDir"
        FileClose $R0
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

# 解除安裝：只刪程式檔，保留資料夾
#   更新（新版安裝程式呼叫舊版解除安裝，帶 --updated）：保留 data（遊戲素材）、userdata（設定、存檔、著色器快取）、previous-install.txt
#   玩家自己解除安裝：素材和快取刪掉（可以重新下載、重新編譯），只保留 userdata（設定與存檔）；
#                     帶 --delete-app-data 的話連 userdata 一起刪
!macro customRemoveFiles
  SetOutPath $TEMP
  ClearErrors
  FindFirst $R0 $R1 "$INSTDIR\*.*"
  ${DoUntil} ${Errors}
    StrCpy $R2 "0"                          # 1 = 保留
    ${If} $R1 == "."
    ${OrIf} $R1 == ".."
      StrCpy $R2 "1"
    ${ElseIf} $R1 == "userdata"
      ${IfNot} ${isDeleteAppData}
        StrCpy $R2 "1"
      ${EndIf}
    ${ElseIf} $R1 == "data"
    ${OrIf} $R1 == "previous-install.txt"
      ${If} ${isUpdated}
        StrCpy $R2 "1"
      ${EndIf}
    ${EndIf}
    ${If} $R2 == "0"
      ${If} ${FileExists} "$INSTDIR\$R1\*.*"
        RMDir /r "$INSTDIR\$R1"
      ${Else}
        Delete "$INSTDIR\$R1"
      ${EndIf}
    ${EndIf}
    ClearErrors
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
  # 全部刪光了才會移除資料夾本身（不是空的就留著）
  RMDir "$INSTDIR"
!macroend
