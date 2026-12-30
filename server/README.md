# LINE 串接後端

Cloudflare Worker＋Durable Object（SQLite）。前台規則（`core.js`、`notify.js`、`roster.js`）由 `build.mjs` 直接包進後端，只有一份，不用兩邊改。
GitHub Pages 上的示範版不會連到這裡，資料仍然只在瀏覽器裡。

## 現在可以做什麼

**員工帳號**
- 綁定：店長在「員工與設定」產生 6 碼連結碼，員工傳到 LINE（1 天內有效，只能用一次）
- 登入：傳「登入」拿一次性連結；電腦版把畫面上的登入碼傳過去。傳「登出」會登出所有裝置
- 推播：當天派工、警示、催促、上報。可以直接按「收到」「完成接體」「美容完成」
- 查詢（回覆，不計費）：今天、明天、待辦
- 上班／下班打卡（傳位置）、待命出勤、劃休

**飼主帳號**
- 在案件頁產生連結碼（7 天內有效），飼主傳過來就連結
- 收到接送、儀式、送回等通知，以及照片；骨骼照片可以直接按「確認無誤」或「我想再確認」
- 傳「進度」查進度。其他留言系統不回，交給客服在官方帳號 App 回覆

**沒送到怎麼辦**：暫時連不上會用同一個重試鍵重送（最多 5 次）；額度用完、被封鎖或還沒連結，會在案件上標成「要改用電話告知」。

## 備份與還原

- 每天凌晨 3 點後自動備份到另一個儲存空間（R2 `pet-aquamation-backup`），保留 35 天；每月另留一份，保留約一年。照片也會備份。超過 30 小時沒有成功，店長和管理員會收到 LINE。
- 店長、管理員在「員工與設定 → 備份」可以立即備份、下載、還原。還原前會先備份現在的資料。
- **資料庫整個不見時**：重新部署後，用新的 `SETUP_CODE` 綁定店長登入，再到備份頁還原。這種情況會連 LINE 連結一起還原。
- 只有下載的檔案時：`npx wrangler r2 object put pet-aquamation-backup/manual/restore-file.json.gz --file 檔案 --remote`，再到備份頁還原。
- 另外 Cloudflare 本身保留 Durable Object 30 天內任一時間點（PITR），需要寫程式呼叫 `onNextSessionRestoreBookmark`，畫面上沒有。
- 沒有備份的：登入狀態、還沒使用的連結碼、LINE 金鑰（要自己保管）。

## 還沒做

- 飼主網頁（進度頁、商城、紀念頁）還沒接到後端
- 電子發票、LINE Pay 都還是模擬的。系統裡的發票號碼只是內部紀錄，正式發票要另外開
- 操作紀錄防竄改

## 設定 LINE（只有帳號持有人能做）

1. 到 [LINE Official Account Manager](https://manager.line.biz/) 建立兩個官方帳號：對外的飼主帳號、內部的員工帳號。
2. 各自在「設定 → Messaging API」按「啟用 Messaging API」。**兩個都要選同一個 Provider，選定之後不能更改。**
3. 到 [LINE Developers Console](https://developers.line.biz/console/)，每個 channel 抄兩個值：
   - 「Basic settings」的 **Channel secret**
   - 「Messaging API」最下面的 **Channel access token (long-lived)**，按 Issue 產生
4. 在官方帳號管理後台的「回應設定」：
   - Webhook：兩個帳號都開
   - 自動回應訊息：兩個都關
   - 聊天：飼主帳號開（客服要回訊息）、員工帳號關

## 部署

在這個資料夾執行：

```powershell
npm install
npx wrangler login
npx wrangler secret put STAFF_CHANNEL_SECRET
npx wrangler secret put STAFF_ACCESS_TOKEN
npx wrangler secret put OWNER_CHANNEL_SECRET
npx wrangler secret put OWNER_ACCESS_TOKEN
npx wrangler secret put SETUP_CODE
npx wrangler r2 bucket create pet-aquamation-backup
npx wrangler deploy
```

`SETUP_CODE` 自己取，至少 12 個英數字。部署後會拿到 `https://pet-aquamation.<你的子網域>.workers.dev`。

回到 LINE Developers Console，「Messaging API」的 Webhook URL 填入下面的網址，按 Verify，打開 Use webhook，再打開 Webhook redelivery：

- 員工帳號：`https://…workers.dev/line/staff`
- 飼主帳號：`https://…workers.dev/line/owner`

最後店長加員工帳號好友，把 `SETUP_CODE` 傳過去，就會綁定成第一位店長。傳「登入」就能進系統。

- 店面座標（比對打卡距離用）填在 `wrangler.toml` 的 `STORE_LAT`、`STORE_LNG`。
- 第一次啟動是空白資料，只有一位「店長」和預設方案。**方案與加購品的價格是示範用的，開始用之前要先改。**
- 權限在「員工與設定 → 權限」勾選，後端照同一份檢查。店長固定有全部權限；只有店長和管理員能改權限表、設定管理職。
- 更新程式後第一次啟動，舊資料會自動補上新欄位（班別、特約商固定金額、骨灰處理方式）。舊的分潤百分比不會換算，要由店長填固定金額。
- 店長換 LINE 帳號進不來時：重設一組新的 `SETUP_CODE`，再傳一次就能重綁。

## 開發

```powershell
npm test
```

`test/e2e.test.mjs` 會啟動真的 Worker，把 LINE 換成本機的假伺服器，不會送出任何真的訊息。
要在本機接真的 LINE：複製 `.dev.vars.example` 成 `.dev.vars`，執行 `npm run dev`，再用 cloudflared 開一條通道。改了上一層的前台檔案要重新執行 `npm run build`。
