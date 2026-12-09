# 資料助秘壓縮與解壓縮管理

ZIP、ZIPX、7Z、RAR、TAR 系列、WIM 等格式的壓縮與解壓縮管理工具，全繁體中文。

- **格式**：ZIP（含 AES-256）、ZIPX、7Z（可加密檔名）、TAR／TAR.GZ／TAR.BZ2／TAR.XZ／TAR.ZST、GZ、BZ2、XZ、ZST、LZ4 可建立與解開；RAR、CAB、ISO、LZH 用 Windows 內建 bsdtar 解開；WIM、ARJ、自解壓 EXE 需要 7-Zip；ALZ、EGG 用 KicomAV 外掛。做出來的檔案 Windows、7-Zip、WinRAR 都能開。
- **密碼包與分卷**：密碼庫自動試密碼、成功自動收錄；分卷（.001、.z01、.part1.rar、.7z.001）自動合併；Big5／GBK／日文舊檔名自動修正。
- **損壞包**：測試完整性，修復取回 CRC 正確的完整檔案。
- **任務中心**：一次加入很多壓縮檔，多選後一次修改配置，單一項目可展開細調；需要密碼、掃毒擋下、發現病毒時停下來問。
- **工作流程**：篩選 → 解壓縮 → 掃毒 → 壓縮 → 轉換 → 搬移 → 刪除原始檔，可依資料夾變更或排定時間自動執行，每一步的結果都有紀錄。
- **特殊壓縮**：批次縮小圖片、影片（H.264）、PDF；失敗會寫出原因，可以換輸出資料夾單獨重試。
- **壓縮包瀏覽**：像資料夾一樣打開、預覽文字與圖片、提取所選、複製到 Windows 剪貼簿、ZIP／ZIPX 內容編輯。
- **工具箱**：檔案校驗（CRC32／MD5／SHA）、資料對比、跨包搜尋、修復取回、格式轉換、雙欄檔案管理。
- **防毒**：Microsoft Defender、KicomAV、內建規則（EICAR、偽裝副檔名、巨集…）；壓縮前掃毒，解壓縮前後各掃一次，發現問題問要刪除、隔離或保留。
- **密碼庫**：分類、常用、使用紀錄、產生強密碼、加密匯出匯入到別台電腦。
- **其他**：檔案總管右鍵選單、桌面捷徑、程式內更新、真人語音動態教學、MariaDB 帳號權限（單一公司）、一鍵虛擬範例。

開發：吳玉柱 先生 與 Claude AI Opus 5.5

## 開發

```powershell
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python main.py              # 電腦版視窗
.venv\Scripts\python main.py --web 8780   # 只開伺服器，瀏覽器開 http://127.0.0.1:8780/?k=dev
```

資料庫使用內建 MariaDB（連接埠 3778，資料庫 `zms_archive`）。教學語音：`python tools/make_voice.py`（IndexTTS，需要自己的 Hugging Face 權杖放在 `data/hf_token.txt`）。

## 授權

MIT。使用的元件：py7zr（LGPL-2.1+）、pyzipper（MIT）、KicomAV（MIT）、rarfile（ISC）、pikepdf（MPL-2.0）、imageio-ffmpeg（BSD）、pywebview（BSD）、MariaDB（GPL-2.0，獨立程式）。

線上版／手機版的壓縮引擎是 [7z-wasm](https://github.com/use-strict/7z-wasm)（7-Zip 的 WebAssembly 版，GNU LGPL；RAR 解壓縮受 unRAR 授權限制，不能用來製作 RAR 壓縮程式），未經修改放在 `vendor/7z/`，授權全文見 `vendor/7z/License.txt` 與 `unRarLicense.txt`。
