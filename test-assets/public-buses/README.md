# 公開公車照片測試集

本資料夾包含三張車頭照片與三張車側照片。下表的三張車頭照供固定輸入測速和回歸，均為 Wikimedia Commons 原始檔案。各檔案 SHA-256、尺寸、下載位置與來源見 [manifest.json](manifest.json)。車側照片的修改與授權列在下方，所有照片只放在開發測試資料夾。想在手機上跟著試，請見 [rc.45 圖文示範](../../docs/rc45.md#用兩張照片試讀)。

| 檔案 | 車頭路線標記 | 作者 | 授權及來源 |
| --- | --- | --- | --- |
| route-605.jpg | 605（LED 掃描造成局部缺筆） | Rico Shen | [來源](https://commons.wikimedia.org/wiki/File:CSBus605_528FL_Front.jpg) · CC BY-SA 3.0 |
| route-208.jpg | 208 | Sap32aaa | [來源](https://commons.wikimedia.org/wiki/File:CSGB-CNBus_208_533FL_Front.jpg) · CC BY-SA 3.0 |
| route-red2.jpg | 紅2 | Sap32aaa；來源標示 Rico Shen 修正浮水印 | [來源](https://commons.wikimedia.org/wiki/File:CSGB-GHBus_R2_687AD_Front.jpg) · CC BY-SA 3.0 |

授權：[Creative Commons 姓名標示 相同方式分享 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。散布照片時請一併保留作者、來源、授權；若修改照片，標示改動並以相容的相同方式分享授權散布。應用程式程式碼的授權不因獨立收錄這些照片而被本文件改變。

預期路線是助理直接觀看目的地顯示器的初步標註，尚未經第二人獨立複核。照片為舊車、日間、靜態與偏正面，缺少夜間、雨天、遠距離、現代 LED 和移動模糊。

在手機保持解鎖及 App 前景時執行：

```
node scripts/benchmark-public-buses.mjs 手機序號
```

三張車頭照及一張合成的無車數字圖各測兩輪。測試暫時替換原生選圖輸入，攔截檔案寫入及語音，停用站點輔助以量測純視覺辨識。結束還原並重載 App。若強制終止，重新啟動 App。預設報告在 `test-results/public-buses/public-photo-benchmark.json`，可設定 `BUSVISION_REPORT_DIR` 為不同版本保留報告。這批固定輸入只供回歸，估計街頭準確率還需要更多獨立車次。

## 車頭與車側 LED 測試

`led-panels.json` 收錄四張手動標出車體與燈牌範圍的照片。座標以原圖寬高的比例記錄，格式為左、上、寬、高。既有 208 車頭照另見上表。

| 照片 | 可見內容與驗證 | 作者與授權 |
| --- | --- | --- |
| `side-100.jpg` | 柏林雙層公車的正側面，車門旁的燈牌顯示 100。第一筆與下一位靠得很近，接受完整號碼或待確認，並記錄漏讀。 | Geoprofi Lars，[照片來源](https://commons.wikimedia.org/wiki/File:2021-07-19_Hardenbergplatz_04.jpg)，[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `side-scanlines.jpg` | 首都客運車側，LED 字元被掃描條紋切開。預期找到窗邊的牌面，路線維持待確認。 | Solomon203，[照片來源](https://commons.wikimedia.org/wiki/File:Capital_Bus_EAL-1156_right_side_on_Zhongxiao_West_Road_20230218.jpg)，[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `side-100-oblique.jpg` | 車身斜向鏡頭，車側顯示 100。車頭燈牌及站牌的路線表已遮蔽。測試再遮住側牌時應停止報讀。 | Antonio Vera，[照片來源](https://commons.wikimedia.org/wiki/File:3464_DVB_-_Flickr_-_antoniovera1.jpg)，[CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) |

三張新增照片的長邊已縮至 1,600 像素並以 JPEG 編碼，依原授權分享。照片僅用於開發測試。`npm test` 會核對實拍燈牌框與人工標記的交集。安裝測試 APK 後可執行 `node scripts/benchmark-public-buses.mjs SERIAL --led --assert` 走完整的相簿、車體、燈牌定位與讀字流程。
