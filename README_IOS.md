# BusVision iPhone 測試版（2.0.0，build 48）

[rc.47](docs/rc47.md) 使用 YOLOX-S FP16。Xcode 會把專案內的 `YOLOXS.mlpackage` 編譯成 App 內的 `YOLOXS.mlmodelc`。Core ML 負責找出車體，AVFoundation 提供可切換的鏡頭倍率。裝置支援時，App 在這些倍率之間逐步調整，並重新確認車體。

本版以 Capacitor 9.2.1 與 SwiftUI 啟動，支援 iOS 16 以上。App 使用 AVFoundation 提供直向預覽與變焦。取像先輸出 320 像素縮圖，穩定找到公車後才由同一個像素緩衝區取回高解析度燈牌交給 Apple Vision。自動取景與 Android 使用同一套車體追蹤規則。支援自訂曝光的裝置會依現場測光嘗試短曝光與抗條紋曝光。支援的 iPhone 會選用包含超廣角的後置相機組，從其最小倍率搜尋。前方與側窗 LED 均使用共用的像素定位與斜拍校正，再由 Apple Vision 讀取燈牌裁切。首頁與切回辨識分頁會自動開始辨識。附近站牌需要使用期間的定位權限。路線查詢、候車目標、震動、語音與辨識紀錄沿用跨平台介面。

[rc.46 的燈牌與低光處理](docs/rc46.md)沿用雙平台共用程式。原生相機在支援的格式下限制預覽為每秒最多 20 張，並讀取系統低耗電模式與溫度狀態。系統回報 critical 時會停止掃描並提示使用者。這一版已建置未簽名的 iPhone 裝置版本與模擬器版本，尚未用實機驗證曝光、鏡頭、溫度或續航。

建置需要 Node.js 24 以上與 Xcode 27 以上。先執行 `npm ci` 和 `npm run ios:sync`，用 Xcode 開啟 `ios/App/App.xcodeproj`，選擇開發 Team 和實機。若要驗證自動辨識，在 Debug scheme 的啟動參數加上 `--busvision-smoke`。在 Xcode 主控台搜尋 `BV_SMOKE`，可看到啟動後第 3、10、20、35 秒的預覽尺寸、當次自動辨識次數和最近一輪結果。把手機保持解鎖並允許相機。測試紀錄僅輸出統計。

## 下載與驗證

在 Mac 上下載並解壓縮 `BusVision-iOS-2.0.0-rc.47.1-Simulator.zip`。先在 Xcode 開啟一台 iPhone 模擬器，再於解壓縮目錄執行下列指令。[GitHub iOS build 48 測試版](https://github.com/chessmanbry/busvision-recognizer/releases/tag/v2.0.0-rc.47.1)

```sh
xcrun simctl install booted App.app
xcrun simctl launch booted com.chessman.busvision2.recognizer
```

本機使用 Xcode 27.3 完成 iPhone arm64 無簽章編譯，以及 arm64 和 x86_64 模擬器編譯。發布 ZIP 已解壓並在 iPhone 17 Pro、iOS 26.5 模擬器上安裝及啟動。啟動測試確認辨識首頁載入。實際廣角視野、快門、移動公車讀牌、耗電與 VoiceOver 體驗留待 iPhone 實機驗證。

## 定期更新

共用辨識程式、iOS 專案或版本號更新到 `main` 時，GitHub Actions 會在 Xcode 27 執行套件安全檢查及回歸測試、編譯 iPhone 與模擬器，並檢查包內的離線模型。另排程在每週一台北時間 09:17 重跑。平時可從 Actions 下載當次模擬器產物，保留 14 天。[iOS 建置紀錄](https://github.com/chessmanbry/busvision-recognizer/actions/workflows/ios.yml)

當符合 `v<package.json 版本>` 或 `ios-v<package.json 版本>` 的 GitHub Release 發布時，成功的建置會附上該版模擬器 ZIP。同一版本的 Android versionCode 用作 iOS build 號。本機可用 `npm ci`、`npm run ios:sync`、`bash scripts/package-ios.sh /tmp/busvision-ios-build /tmp/busvision-ios-packages` 重現兩種編譯及封裝。

<details>
<summary>先前版本的開發與驗收紀錄（rc.28）</summary>

# iOS 測試版 2.0.0 rc 28

本版沿用 rc26 的完整 iOS App 專案，新增雙北公車查詢及站點輔助辨識、共用介面與圖示更新，以及 OCR 尺寸及等待預算修正。這是供開發及實機驗證的版本，尚未發佈至 App Store 或 TestFlight。iOS 顯示版本為 `2.0.0`、build `28`；原始碼及診斷版本為 `2.0.0-rc.28`。

## 在 VS Code 修改並用 Xcode 執行

需要 Mac、Node.js 22 以上、Xcode 26 以上，以及首次解析 Swift 套件所需的網路。本次開發環境為 Xcode 27。最低部署版本設定為 iOS 15；不能據此推定所有 iOS 15 以上手機均已測試。

1. 用 VS Code 開啟解壓縮後含 `package.json` 的資料夾。
2. 在終端機執行：

```bash
npm ci
npm run ios:sync
npm run ios:open
```

3. Xcode 開啟 `ios/App/App.xcodeproj`，等待 Swift Package Manager 完成解析，選擇 `App` scheme。
4. 選擇 iPhone 模擬器並按 Run，可先測試啟動及介面。模擬器不能代表真實相機、震動或效能。
5. 使用實機時，連接並信任 iPhone，依系統提示開啟 Developer Mode；在 App target 的 Signing & Capabilities 選擇自己的開發 Team，再選 iPhone 執行。專案未填入任何人的 Team 或憑證。

VS Code 用於修改來源；iOS 安裝仍由 Mac 上的 Xcode 和 Apple 簽章完成。若自己的 Team 無法使用現有 Bundle Identifier，可在 Xcode 改成自己可用的唯一識別碼；這會成為不同 App，不會繼承舊安裝的紀錄。對應的 `capacitor.config.json` appId 也應一併維護。

每次修改前端後重新執行 `npm run ios:sync`，再於 Xcode Run。只重新開啟 Xcode 不會更新打包的網頁。

## 本版適配內容

- 新增 iOS App target、Swift Package Manager 相依關係及 `Package.resolved`。
- 對齊 Capacitor iOS 與 core 8.4.0；語音套件升級為相容 Capacitor 8 的 8.0.2。
- 加入繁體中文相機、相簿讀取及相簿新增用途說明。當前拍照設定不自動存入系統相簿。
- 加入 `PrivacyInfo.xcprivacy` 並納入 App Resources，宣告檔案時間戳 C617.1、UserDefaults CA92.1；無追蹤。這份清單不等於完成 App Store 隱私審查，未來接 API、遙測或上傳照片時須重新檢查。
- 使用 WKWebView 預覽與原生 Camera 拍照／選圖；照片模式限制分析照片尺寸，降低大照片的記憶體壓力。
- 直向操作與 iPhone 安全區域布局；iPad 設定全螢幕直向，尚未驗證 iPad 實機。
- 切到背景或鎖屏時停止即時掃描、關閉預覽並停止語音。回到前景後需再次按「立即辨識」或「自動辨識」，避免自動報讀舊畫面。系統照片選取返回後仍會處理所選照片。
- 紀錄沿用 App 私有儲存區；匯出經系統分享介面。原生自訂插件目前只有 echo，未把它宣稱為 Core ML 辨識器。

## 首輪 iPhone 驗收

2026 年 11 月 12 日已完成：11 項 Node 回歸測試、前端建置、Android APK 建置、iOS 模擬器 arm64／x86_64 建置及 iPhone arm64 無簽章編譯。已在 iPhone 17 Pro／iOS 26.5 模擬器安裝、啟動並確認首頁與底部導覽顯示。相機、OCR、語音、保存及分享尚未做完整 iPhone 實機驗收；無簽章編譯成功不代表已產生可直接安裝的 IPA。

先保留網路連線：Tesseract 與 COCO-SSD 首次使用仍需下載資源，尚未完成離線資源打包。

| 情境 | 驗收方式 |
| --- | --- |
| 立即辨識 | 同意相機權限，確認後鏡頭預覽不全螢幕跳出、不鏡像錯位，能顯示結果。 |
| 拍照辨識 | 拍攝公車，確認回 App 後能辨識；取消拍照後可再啟動預覽。 |
| 匯入圖片 | 測試 JPEG、HEIC、橫拍及直拍圖片；確認旋轉方向、框位置與文字。 |
| 自動辨識 | 確認兩次相同候選才報讀；暫停、鎖屏、切 App 後不再報讀舊結果。 |
| 語音與靜音 | 測試繁體中文語音、靜音切換、耳機及系統靜音開關；記下實際行為。 |
| 紀錄 | 保存後重開 App，檢視原圖及裁切，修改路線並匯出到「檔案」。 |
| 權限拒絕 | 拒絕相機後應顯示失敗資訊；到 iOS 設定允許後重新進入並重試。 |
| 效能 | 用同一批照片分別量冷啟動、熱機、顯示及語音延遲；連續操作 10 分鐘觀察熱度與記憶體。 |

iOS 適配並未更換辨識模型，不能由建置成功推定辨識速度或正確率改善。rc27 已接入大臺北公車官方 NTPC 開放到站資料；不需要 TDX 金鑰。自訓模型及原生 Core ML 推論仍是後續工作。

2026 年 11 月 14 日 rc28 已完成 iOS Simulator 無簽章建置。新介面與到站查詢只在 S22 Ultra 完成實機驗證，iPhone 的 HTTPS 原生資料解壓、相機、OCR 與語音仍須實機驗收。

## 官方參考

- [Capacitor iOS](https://capacitorjs.com/docs/ios)
- [Swift Package Manager](https://capacitorjs.com/docs/ios/spm)
- [Camera 權限](https://capacitorjs.com/docs/apis/camera)
- [Filesystem 隱私清單](https://capacitorjs.com/docs/apis/filesystem)

</details>
- [Preferences 隱私清單](https://capacitorjs.com/docs/apis/preferences)
