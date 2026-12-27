# BusVision 公車路線辨識器

**BusVision Bus Route Recognizer · Android 與 iOS 測試版 2.0.0-rc.47.1**

站在站牌前等 208，手機畫面裡可能同時有車頭的「208」、下方的車牌「533-FL」和路旁廣告。BusVision 先找出公車，再放大追蹤車體，從車頭或側窗的電子燈牌讀取路線。對看不清遠處小字的乘客來說，這能減少一邊找車、一邊手動放大的操作。

這是開發中的候車輔助工具。畫面、語音和震動會分別提示「找到車」與「讀到路線」。若聽到「候車路線號碼符合 208，方向待確認」，請再核對目的地或詢問司機。車框只標示公車所在位置。

**[閱讀 rc.47 自動追蹤與測試](docs/rc47.md) · [下載 GitHub 測試版](https://github.com/chessmanbry/busvision-recognizer/releases/tag/v2.0.0-rc.47.1) · [查看實拍測試集與授權](test-assets/public-buses/README.md)**

| 使用環境 | 下載與使用方式 |
| --- | --- |
| Android 8.0 以上 | 下載 [Android 測試 APK](https://github.com/chessmanbry/busvision-recognizer/releases/download/v2.0.0-rc.47.1/BusVision-Android-2.0.0-rc.47.1.apk) 到手機安裝。已使用同簽章 rc.46 或 rc.47 的人可直接更新。 |
| Mac 上的 iPhone 模擬器 | 下載 [iOS Simulator ZIP](https://github.com/chessmanbry/busvision-recognizer/releases/download/v2.0.0-rc.47.1/BusVision-iOS-2.0.0-rc.47.1-Simulator.zip) 並解壓，依 [iOS 安裝說明](README_IOS.md) 操作。iPhone 實機安裝需要另行簽署，最低版本為 iOS 16。 |

## 第一次使用

1. 開啟「辨識」並允許相機。保持手機直向，讓整輛公車進入畫面。支援超廣角的裝置會從較寬視角開始。
2. 保持「自動取景」開啟。畫面鎖定車體後會自動放大。車已經開到面前時，也可以對準車側的電子燈牌。
3. 想試特定路線時，進「公車查詢」選路線、去返程和上車站，再按「我要搭這班」。只有號碼符合時，才會給候車目標的雙短震提示。
4. 使用 TalkBack 或 VoiceOver 時，可關閉「App 語音報讀」，讓螢幕閱讀器接收確認訊息。按「候車與辨識資訊」可重看結果。

**手邊沒有公車也可以試。** 把下方任一張測試照存到手機，再開啟「辨識操作」→「匯入圖片」。第一張同時有路線和車牌。第二張已遮住車頭燈牌與站牌路線表，可以單獨測試車側辨識。

| 車頭的路線是 208 | 車側的路線是 100 |
| --- | --- |
| [![車頭上方顯示 208，保險桿附近另有車牌 533-FL](test-assets/public-buses/route-208.jpg)](test-assets/public-buses/route-208.jpg) | [![斜向公車的車頭燈牌已遮住，側窗上仍亮著 100](test-assets/public-buses/side-100-oblique.jpg)](test-assets/public-buses/side-100-oblique.jpg) |
| Sap32aaa，[原圖與 CC BY-SA 3.0 授權](test-assets/public-buses/README.md) | Antonio Vera，縮圖並遮蔽車頭與站牌，[原圖與 CC BY-SA 2.0 授權](test-assets/public-buses/README.md) |

## rc.47 怎麼找車和讀號碼

**rc.47.1 修補版**會在廣角下複查中央的小車，並降低低光下細長車身色帶的排序，讓真正的燈牌優先送進文字辨識。[查看 S22 遇到的問題及修正方式](docs/rc47.md)

等 208 時，先把手機朝向來車方向，讓公車進入畫面。YOLOX-S 連續兩次找到同一輛車，且換倍率後車身仍留得下安全邊界，App 才會請相機放大。車靠近時退一級，跟丟或出現多輛車時退回廣角。手機無法自行轉向，實際切換到哪一顆鏡頭也由裝置決定。

找車後，App 從原始影格找前方或側窗的發光筆畫，校正斜度與部分斷筆，才把燈牌交給 Android 的 Google ML Kit 或 iOS 的 Apple Vision 讀號碼。兩平台都能在裝置上執行 YOLOX-S。連續找不到車時減少推論，升溫時限制辨識重試次數。

[閱讀架構、模型來源、測試與限制](docs/rc47.md) · [斷筆與夜拍](docs/rc46.md) · [初次使用與語音提示圖解](docs/rc45.md)

### 版本與建置

Android 測試版套件為 `com.chessman.busvision2.recognizer`，版本碼 48。「暫停自動辨識」會停止當次掃描。離開辨識頁或切到背景會釋放相機。從背景回到辨識頁時，可按「開始自動辨識」恢復。

Android、iOS、共用橋接與 CLI 均鎖定 [Capacitor 9.2.1](https://github.com/ionic-team/capacitor/releases/tag/9.2.1)。iOS 由 SwiftUI 啟動，透過 Swift Package Manager 從 npm 鎖定的原始碼編譯原生框架。拍照與匯入使用第 9 版相機介面。車體與燈牌在裝置上處理。

9.2.0 限制可呼叫原生功能的頁面來源與框架，並改善 Android 關閉畫面時釋放 WebView 的行為。專案使用 Android Gradle Plugin 9.4.1 及 Gradle 9.8.2。[Capacitor 9.2.0 發布說明](https://github.com/ionic-team/capacitor/releases/tag/9.2.0)

rc.45 移除四個未使用的前端套件，將開發工具與 App 執行期相依分開。GitHub 建置會檢查 npm 套件公告，回歸測試也會核對兩個平台實際安裝的核心與 CLI 版本。[Capacitor 原廠安全公告](https://github.com/ionic-team/capacitor/security/advisories/GHSA-rvm3-566m-v7fv)

## 廣角搜尋與 LED 燈牌

辨識頁會使用後鏡頭回報的最小倍率找車，並完整顯示搜尋畫面。支援超廣角的手機可在倍率滑桿選擇低於 1× 的倍率。找到穩定車體後自動放大取景，按兩指或滑桿可手動調整。重新開啟「自動取景」會回到廣角搜尋。

車體上方與車窗範圍共用一個燈牌定位器。它利用局部亮度、彩色或白色發光筆畫、筆畫間距與面板背景，找出文字行並校正斜拍的基線。OCR 只讀定位到的區域。讀不到完整號碼時會顯示待確認。廣角的用途是增加搜尋範圍，遠距燈牌的可讀性仍取決於字的像素數與曝光。

實拍樣本、人工標記與授權收在 [燈牌測試集](test-assets/public-buses/README.md)。在已安裝測試 APK 的 Android 上可執行下列兩項驗證。

```sh
BUSVISION_REPORT_DIR=test-results/led node scripts/benchmark-public-buses.mjs SERIAL --led --assert
BUSVISION_REPORT_DIR=test-results/lens node scripts/benchmark-public-buses.mjs SERIAL --wide
```

### Galaxy S22 Ultra 歷史基準（rc.41 與 rc.44）

rc.41 與 rc.44 在同一支手機上重播相同的三張公車照片及一張只有數字 533 的空場景，每張兩輪。計時從按下匯入至 App 記錄該次結果，包括影像解碼、車體辨識與燈牌 OCR。選圖器、寫檔及語音使用測試替身。第一輪包含模型啟動時間。

| 項目 | rc.41 | rc.44 |
| --- | ---: | ---: |
| 八次辨識耗時中位數 | 423.5 毫秒 | 371 毫秒 |
| 無公車時誤報 533 | 2/2 | 0/2 |
| 車頭 208 讀取成功 | 2/2 | 2/2 |
| 605、紅2 讀取成功 | 0/4 | 0/4 |

在另一組實拍照片中，rc.44 兩輪均從斜側面的燈牌讀出 100。遮住同一張照片的側牌後，兩輪均停止報讀。窄字缺筆的另一張側面 100 仍漏讀，LED 掃描條紋切斷字元的樣本則維持待確認。手機實際回報的搜尋倍率為 0.6×。這組測試的耗時減少約 12%，距整體 100 倍加速仍有差距。耗電改善幅度需在相同供電、亮度及場景下另行量測。

iOS build 48 的模擬器下載、驗證範圍及定期更新方式見 [iOS 測試版說明](README_IOS.md)。

從 rc.41 到雙平台 build 45，辨識主元件 `Recorder.jsx` 從 1,490 行縮至 654 行。計入前端、兩個 App、兩平台原生外掛及收集服務的 JS、JSX、Swift 和 Java 程式碼，共從 6,490 行降至 6,313 行。這項統計排除測試、建置腳本、樣式及模型資料。

## 公車查詢與站點輔助

- 移除首頁，開啟即為辨識；深藍青色介面，公車掃描圖示，同步 Android 和 iOS。
- 「公車查詢」可搜尋雙北路線、選主管城市；點路線後看去程／返程及沿途站牌。資料來自官方 blobbus 與 ntpcbus 的 Route、Stop、EstimateTime，不是第三方「台北等公車」App 的私人 API；未接入車輛 GPS、票價或路線軌跡 API。
- 2026-11-14 備份索引有臺北 416、新北 637 筆去重路線，共 1,053 筆（含支線）。北大周邊依三峽校區中心 1.2 公里直線距離內有站牌篩選，共 51 條；不是熱門排名或步行距離。
- 路線與站牌在前景查詢時更新，記憶體快取最多 24 小時；預估到站每 30 秒更新。超過 2 分鐘的預估資料不顯示分鐘，離線時只保留備份路線索引。
- 每個站牌可「設為辨識站點」。手動選站後載入該實體站位行經路線，保留 30 分鐘，可在辨識頁清除。按「附近站牌」可另外使用 GPS。預估到站與鏡頭實際讀號會分開顯示。
- 站點只核對視覺候選：不符的號碼繼續嘗試其他候選，仍不符就提示並停止報讀；絕不把 332 硬改成 932。選錯站點、臨時改道或官方漏資料可能造成拒絕正確結果，可清除站點再試。
- rc33 通過 35 項程式測試。前版 rc29 已在 S22 Ultra 驗證兩市到站資料及去返程操作。
- S22 Ultra 的 rc29 照片重播讀出 932 與 208，605 和紅2仍漏讀。三張公開照共六輪的分析耗時為 106～500 毫秒。詳細條件見 Word 報告。

## 在 VS Code 開始測試

解壓縮後，用 VS Code 開啟包含 `package.json` 的資料夾。在整合式終端機執行以下命令。Capacitor 9 的建置需要 Node.js 24 以上。

```bash
npm ci
npm test
npm run dev
```

在電腦瀏覽器開啟 `http://localhost:5173`。瀏覽器版可測試介面、攝影機與支援的 Web 功能。手機透過區域網路連線時，相機需要 HTTPS 或受信任的安全來源。Android 原生相機、檔案分享與語音行為以實機安裝結果為準。

瀏覽器版的備援辨識首次使用會載入 COCO-SSD 及 Tesseract 資源。Android 使用隨 App 打包的原生文字辨識，公車即時到站需要網路。

## Android 編譯與安裝

需要 JDK 21、Android SDK Platform 37.0、Build Tools 37.0.0、NDK 29.0.14206865、CMake 3.22.1 與 Android SDK Platform Tools。先用 Android Studio 開啟 `android/`，讓它建立本機的 SDK 設定，或自行建立 `android/local.properties`，內容為自己電腦上的 `sdk.dir` 路徑。

macOS 與 Linux 的建置命令如下。Windows 請將 `./gradlew` 換成 `gradlew.bat`。

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
cd ..
adb devices
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

直接下載 GitHub Release 的 APK 時，在下載目錄執行下列指令。

```bash
adb install -r BusVision-Android-2.0.0-rc.47.1.apk
```

若手機回報簽章不同，請先匯出現有辨識紀錄並確認舊版的簽章來源，再決定更新方式。解除安裝會移除 App 內部資料。

## 附近站牌定位

Android 辨識頁左上角的「附近站牌」會要求定位權限，並使用雙北官方站牌座標找出約 120 公尺內最近的站位。按站名可更新，結果在這次開啟的 App 中保留三分鐘。座標在手機上比對，App 不上傳也不保存定位座標。

如果 GPS 無法分辨鄰近站位，畫面會提示確認方向。可靠定位只提高本站路線候選的排序，影像讀到的號碼仍需通過辨識門檻。手動選站優先。這些路線是官方站牌資料中的行經路線，實際到站預估仍在公車查詢查看。

## 辨識操作與螢幕閱讀器

「開始／暫停自動辨識」常駐。「辨識操作」可展開立即辨識、拍照、匯入圖片與辨識詳情。鍵盤可按 Enter 或空白鍵展開，接著按 Tab 順序操作。

開啟 TalkBack 或 VoiceOver 時，可關閉「App 語音報讀」，讓螢幕閱讀器讀出確認結果。自動掃描期間只通知重要事件，手動辨識沒有結果時亦會提示。放大文字時可捲動操作區。VoiceOver 仍待 iPhone 實機驗收。

## 辨識流程

Android 用 ncnn、iOS 用 Core ML 執行 YOLOX-S FP16，採用 bus 類別及 0.55 門檻。瀏覽器與原生推論失敗時用離線 COCO-SSD。立即辨識、拍照、匯入與影片回放先在同一影格定位車體，再裁出車頭上方或側窗的燈牌區。未定位到公車時，OCR 呼叫數為零。自動模式追蹤每輛車的獨立讀值，相交時清除證據。照片出現多輛車時會提示重新對準。

自動取景預設啟用。連續兩張影格找到同一輛公車後，預覽跟隨車體位置與大小。分析使用當前相機倍率的完整影格，變更倍率後重新確認車體。手勢或倍率滑桿可切到手動，按「自動取景」可恢復。Android 使用 CameraX 原生預覽。搜尋時只傳最長邊 320 像素的縮圖。車體確認後才取回同一影格的高解析度資料，讀取紅色或琥珀色燈牌。支援手動感光元件的裝置會以自動測光估算感光度，優先嘗試 1/250 秒或更短的曝光，漏讀時交替嘗試 1/120 秒。光線或硬體條件不足時交回相機自動曝光。不同車款的 LED 掃描頻率仍需外場驗證。

Android 停用明文流量、系統備份及資料轉移。匯出辨識紀錄預設只含分析資料，可勾選附上相片與 OCR 原文。Android 發布用 manifest 排除相機診斷 Activity；本倉庫的 APK 提供開發實機測試。

rc.43 匯入照片時直接解碼並共用影像。拍照操作等候相機釋放完成，相簿可立即選圖。

### 回歸與效能重播

`npm test` 執行辨識、站點、候車目標與紀錄回歸。歷史案例在 `tests/fixtures/recognition-history.json`；相簿實機樣本的來源與授權在 `test-assets/public-buses/manifest.json`。外場雙機記錄器可用 `python3 -m unittest discover -s scripts/field` 測試。獨立資料蒐集器在 `server/` 內執行 `npm ci && npm test`。

已安裝測試 APK 的手機可透過下列指令進行配對重播。將 SERIAL 替換為手機序號，兩版使用不同的輸出資料夾。`--assert` 會檢查已知的 208 與 605 正例及錯報。報告逐筆列出漏讀。第一輪可能包含模型載入，系統選圖器、語音與寫檔以測試替身隔離，圖片解碼與辨識在手機上執行。空場景測試預熱 10 秒，量測 60 秒的 OCR 次數、傳輸量與整機電量計變化。

```sh
BUSVISION_REPORT_DIR=test-results/rc47/photos node scripts/benchmark-public-buses.mjs SERIAL --assert
BUSVISION_REPORT_DIR=test-results/rc47/search node scripts/benchmark-public-buses.mjs SERIAL --search
node scripts/test-android-alignment.mjs SERIAL --moving
```


## 本次修正與驗證範圍

- OCR 工作程序可跨候選圖重用，逾時或離開辨識頁面時釋放資源。
- 自動辨識有候選路線後，安排較快的第二次確認，並處理停止、重新開始與過期工作的狀態。
- 清楚的 OCR 字串優先保留路線身分，避免 `307` 被紅色 LED 修正成 `397`、`F123` 遺失前綴，或 `1921` 被截成 `921`。
- 辨識紀錄共用序列化儲存服務，修正紀錄會讀取最新資料後更新，讀取或資料格式錯誤會顯示訊息。
- 版本號同步至 Android 與診斷資料，分數以規則分數呈現。

`npm test` 執行回歸測試，`npm run build` 產生正式前端資源。整個舊專案仍有既有的 ESLint 問題，因此 `npm run lint` 目前不是全部通過的驗證項目。實際速度與辨識率需要使用固定照片集和 Android／iOS 實機測試。

## 實機測試步驟

1. 先以同一批照片測試 `307`、`F123`、`1921`、`921` 與 `932`，記下實際號碼、辨識結果及失敗樣本。
2. 分別量測首次啟動及連續辨識，記錄從按下按鈕到顯示結果，以及到語音開始的時間。
3. 測試自動辨識、暫停、重新開始、切換鏡像與靜音，以及辨識中切換到紀錄頁。
4. 測試無公車、反光、逆光、夜間 LED、遠距離與多台公車，保存錯誤案例。
5. 到「辨識紀錄」匯出除錯資料包，並以人工確認路線作為評估答案。

查看辨識日誌可使用以下命令。

```bash
adb logcat -s Capacitor/Console
```

日誌中的 `BusVisionRecognizer` 記錄辨識階段與耗時。診斷匯出預設僅含分析資料，使用者可自行勾選要一併分享的影像。

## 平台與未來整合

Android 與 iOS 共用 React 介面、離線車體模型、LED 定位、候選評分及站點比對。啟動策略由 `src/App.jsx` 傳入，平台文字辨識走 `src/services/nativeOcr.js` 的共用介面。Android 使用 ML Kit，iOS 使用 Apple Vision。

## 專案目錄

| 路徑 | 用途 |
| --- | --- |
| `src/components/Recorder.jsx` | 辨識入口、相機、候選區、OCR 與報讀 |
| `src/components/RecognitionLogs.jsx` | 紀錄檢視、人工修正與診斷匯出 |
| `src/services/` | 共用儲存與辨識處理服務 |
| `tests/` | 回歸測試 |
| `android/` | Android 主程式 |
| `plugins/bus-vision-native/` | 現有原生插件 |
| [rc.47 自動追蹤與驗證](docs/rc47.md) | 原生 YOLOX-S、鏡頭控制、取景與溫控測試 |
| [rc.46 新功能與驗證](docs/rc46.md) | 斷筆、夜拍、溫控與量測方法 |
| [rc.45 圖文指南](docs/rc45.md) | 操作、判讀範例、技術原理、實驗與問題回報 |
| [GitHub Release](https://github.com/chessmanbry/busvision-recognizer/releases/tag/v2.0.0-rc.47.1) | 預先編譯的 Android 測試包與 iOS 模擬器 ZIP |

專案壓縮檔省略 `node_modules`、本機 SDK 路徑及建置快取。請使用鎖定的 `package-lock.json` 安裝依賴。

<details>
<summary>過往版本的操作及測試紀錄（rc.34、rc.35）</summary>

### rc.34 候車目標與車體提示（Android）

公車查詢 → 選路線 → 選去／返程 → 在上車站按「我要搭這班」。
這是 App 內、兩小時內有效的候車目標，不會通知司機或向官方預約。
辨識頁可取消；到站資料每 30 秒更新，過期或斷線不觸發到站提醒。
官方預估三分鐘內到站時提醒準備，前景自動 OCR 間隔縮短為約兩秒（實際受辨識耗時影響）。

離線 COCO-SSD 車體模型每輪完成後隔 1.2 秒再掃描，只接受 bus 類別 ≥ 0.55；連續兩次才確認。
灰框：未就緒／暫停；紅框：尚未找到；綠框：畫面中偵測到公車。另有文字及語音，不只靠顏色。
首次穩定偵測短震一次，持續可見不震，遮擋五秒才提示重新對準；重新取得震動冷卻 15 秒。
原有 OCR 穩定確認路線且最近五秒仍有車體偵測，符合目標才雙短震與語音提醒，30 秒內不重複。
可分別關閉 App 語音及震動；關閉 App 語音時由無障礙即時訊息提供提示。

車頭號碼無法確認去返程，提示會要求再確認方向；綠框不代表車門位置或可安全上車。
目前沒有後台定位追蹤；離開前景停止相機，ETA 僅前景輪詢。iOS 原生實測仍延後。
新增驗證：`npm test`、`node scripts/test-android-device.mjs --serial SERIAL --expect-auto-start --check-waiting`、`node scripts/test-android-alignment.mjs SERIAL`。
照片重播只驗證模型與互動，不代表視障使用者街頭實測，也未驗證震動實際體感。

### Android rc.35 外場測試版

辨識畫面的「候車與辨識資訊」可重看站點、到站時間及辨識結果，按 × 關閉。手動開啟的資訊會等使用者讀完。即時車體與路線提示可單獨關閉，預設至少八秒，每個字保留一秒。相機倍率按鈕依序切換 1、2、3 倍數位放大，OCR 使用相同的中央取景，車體偵測持續搜尋整個相機畫面。

車體偵測每輪完成後等待 280 毫秒再取新影格，保留連續兩次確認和震動冷卻。平時 OCR 週期調為約 2.2 秒，目標快到站時約一秒，實際速度依手機與畫面複雜程度而異。相機請求 1080p，實際解析度由裝置決定。LED 亮區搜尋在獨立執行緒執行，超過 900 毫秒就略過該輪亮區搜尋。真實動態車輛、夜間眩光及 TalkBack 使用體驗仍需要外場驗證。

</details>

## Mac 雙手機外測記錄器

接上 iPhone 和 Android 後，在專案目錄執行 `python3 scripts/field/record.py`。現場可標記車次，結束時會產生跨手機辨識報告。[操作說明](scripts/field/README.md)
