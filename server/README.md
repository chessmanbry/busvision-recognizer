# BusVision2 Backend (Dataset Collector)

用途：接收 App 上傳的 **影片** 與 **截圖/標註**，並按 `label` 依資料夾整理成訓練資料集。

## 啟動

```bash
cd server
npm i
npm run dev
```

預設在本機 127.0.0.1 的 8787 埠監聽。可用 `PORT` 指定埠。

## App 端設定

蒐集器是獨立的開發工具。手機辨識在裝置上執行。需開放跨裝置上傳時，使用 HTTPS 反向代理，設定 `BUSVISION_UPLOAD_TOKEN`，並讓呼叫端在上傳或下載時送出 `Authorization: Bearer <token>`。如需直接綁定區網介面，以 `HOST` 指定地址並使用至少 32 字元的隨機 token。額外的瀏覽器來源可透過 `BUSVISION_ORIGINS` 指定，以逗號分隔。

## 產出

- `server/data/uploads/`：暫存檔（正常流程下標註圖片會搬到 dataset）
- `server/data/dataset/<label>/...`：依 label 分類的截圖資料
- `server/data/index.jsonl`：每次上傳的紀錄（方便後續做資料清洗/統計）

## 轉出 OCR 訓練資料（可選）

若你的標註框是框住「公車號碼/文字區域」，可用工具把截圖依框裁切成 OCR 資料集：

```bash
cd server/tools
pip install pillow
python export_ocr_dataset.py
```

會輸出：

- `server/data/ocr_dataset/images/`：裁切後的圖片
- `server/data/ocr_dataset/labels.csv`：檔名與文字 label

## API

- `GET /api/health`
- `POST /api/upload/video` (form-data: `file`, `meta`)
- `POST /api/upload/annotation` (form-data: `image`, `meta`)
