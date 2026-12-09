/* 語音動態教學的內容（tools/make_voice.py 也會讀這個檔，產生每一句的真人語音 MP3）。
 * sel：聚光框指出的地方；do：講這一句之前先做的動作
 *   go:頁面[:參數]、sub:子分頁、click:選擇器 */
window.ZC_LESSONS = [
  { id: 'start', title: '認識畫面', desc: '分頁、拖放區、常用功能', steps: [
    { sel: '.brand', do: 'go:home', say: '歡迎使用資料助秘壓縮與解壓縮管理！我是小柯，接下來用語音一步一步帶你認識這套系統。' },
    { sel: '#tabs', do: '', say: '最上面是分頁：任務中心、壓縮、壓縮包瀏覽、工具箱、特殊壓縮、工作流程、防毒中心、密碼庫和系統。' },
    { sel: '#homeDrop', do: '', say: '最簡單的用法：把壓縮檔拖進這個框框，就會準備解壓縮；把一般檔案或資料夾拖進來，就會準備壓縮。' },
    { sel: '.quick-grid', do: '', say: '下面是常用功能的捷徑，例如密碼庫、防毒中心、修復損壞的壓縮檔、跨包搜尋和檔案校驗。' },
    { sel: '.eng', do: '', say: '右邊可以看到引擎狀態。綠燈代表可以使用，橘燈代表需要另外安裝或設定。' },
  ] },
  { id: 'extract', title: '解壓縮與任務中心', desc: '多選一次設定、單項展開、輸入密碼', steps: [
    { sel: '#main .card', do: 'go:tasks', say: '這是任務中心。加入的壓縮檔會先排在待處理清單，確認設定以後再開始。' },
    { sel: '#main .card .row-flex', do: '', say: '可以一次加入很多個壓縮檔，或是整個資料夾裡的壓縮檔。' },
    { sel: '.cfg-panel', do: '', say: '勾選好幾項以後，在這裡一次修改用途、輸出位置和密碼，再按套用到所選的項目。' },
    { sel: '#main .card', do: '', say: '某一個壓縮檔需要特別設定，就按它右邊的展開調整，例如改舊壓縮檔的檔名編碼，或只執行這一項。' },
    { sel: '#main', do: '', say: '開始以後，下方會即時顯示進度。遇到密碼包，會先自動試密碼庫；都不對才請你輸入，輸入正確的密碼會自動收錄。' },
  ] },
  { id: 'compress', title: '壓縮與自動產生密碼', desc: '格式、等級、密碼、分卷', steps: [
    { sel: '#main .card', do: 'go:compress', say: '壓縮頁面先選要壓縮的檔案或資料夾，再選格式。ZIP 最通用，七Z 壓得最小，還可以連檔名一起加密。' },
    { sel: '#main .card', do: '', say: '要加密，可以自己打密碼，按產生強密碼，或從密碼庫選。也可以勾選每個壓縮檔自動產生不同的新密碼，完成後會顯示，並存進密碼庫。' },
    { sel: '#main .card', do: '', say: '檔案太大寄不出去，就設定分卷大小。壓縮前會先掃描病毒和木馬，乾淨才壓縮，做好之後還會自動測試一次。' },
  ] },
  { id: 'browse', only: 'desktop', title: '壓縮包瀏覽', desc: '像資料夾一樣打開、預覽、提取', steps: [
    { sel: '#main .card', do: 'go:browse', say: '壓縮包瀏覽可以把壓縮檔當成資料夾打開，雙擊進入資料夾，點一下檔案就能預覽文字和圖片。' },
    { sel: '#main .card', do: '', say: '勾選需要的檔案，可以只提取這幾個，也可以按複製到 Windows，再到檔案總管按 Control V 貼上。ZIP 檔還能直接加入、刪除或改名裡面的檔案。' },
  ] },
  { id: 'tools', title: '工具箱', desc: '校驗、對比、搜尋、修復、轉換', steps: [
    { sel: '.quick-grid.tools', do: 'go:toolbox:hash', say: '工具箱裡每個功能都有自己的入口：檔案校驗、資料對比、跨包搜尋、修復取回、格式轉換和雙欄檔案管理。' },
    { sel: '#main', do: '', say: '例如壓縮檔解到一半出錯，用修復取回，就能救回裡面完整沒壞的檔案。' },
  ] },
  { id: 'special', only: 'desktop', title: '特殊壓縮', desc: '照片、影片、PDF 變小', steps: [
    { sel: '#main .card', do: 'go:special', say: '特殊壓縮可以把照片、影片和 PDF 一次批次變小。選好品質，標準或網路分享通常就很夠用。' },
    { sel: '#main', do: '', say: '右邊會列出每個檔案的結果。失敗的檔案會寫出原因，可以換一個輸出資料夾，單獨重試那一個。' },
  ] },
  { id: 'workflow', only: 'desktop', title: '工作流程', desc: '依資料夾變更或時間自動執行', steps: [
    { sel: '#main .card', do: 'go:workflow', say: '工作流程可以把篩選、解壓縮、掃毒、壓縮、轉換這些步驟存起來，一次完成。' },
    { sel: '#main', do: '', say: '可以設定資料夾有新檔案時自動執行，或每天固定時間執行。每一次執行，都看得到每一步成功幾個、哪一個失敗、為什麼。' },
  ] },
  { id: 'antivirus', only: 'desktop', title: '防毒中心', desc: '壓縮與解壓縮前後掃毒', steps: [
    { sel: '#main .card', do: 'go:antivirus', say: '防毒中心使用微軟 Defender、開源的 KicomAV，加上內建規則，一起檢查病毒和木馬。' },
    { sel: '.sw', do: '', say: '公司的掃毒政策在這裡設定：壓縮前先掃，解壓縮前先掃，解壓縮後再掃一次。發現病毒會問你要刪除、隔離還是保留。' },
  ] },
  { id: 'vault', title: '密碼庫', desc: '常用密碼、自動收錄、匯出匯入', steps: [
    { sel: '#main .card', do: 'go:vault', say: '密碼庫存放常用的密碼，解壓縮時會自動一個一個試。打星號的常用密碼會優先試。' },
    { sel: '#main .card', do: '', say: '密碼可以分類，也看得到每個密碼試過幾次、成功幾次。換電腦的時候，用加密匯出，再到另一台電腦匯入就好。' },
  ] },
  { id: 'system', only: 'desktop', title: '系統與右鍵選單', desc: '右鍵選單、虛擬範例、權限', steps: [
    { sel: '.subtabs', do: 'go:admin:shell', say: '在系統的右鍵選單與捷徑，可以啟用檔案總管的右鍵選單，以後對壓縮檔按右鍵，就能直接解壓縮、掃毒或打開瀏覽。' },
    { sel: '.subtabs', do: 'sub:demo', say: '想先練習，可以建立虛擬範例，裡面有各種格式、密碼包、分卷和故意弄壞的壓縮檔。' },
    { sel: '#btnGuide', do: '', say: '右上角的語音教學按鈕，隨時可以再點開，選想聽的主題。祝你使用愉快！' },
  ] },
  { id: 'w-browse', only: 'web', title: '壓縮包瀏覽', desc: '像資料夾一樣打開、預覽、提取', steps: [
    { sel: '#main .card', do: 'go:browse', say: '壓縮包瀏覽可以把壓縮檔當成資料夾打開，雙擊進入資料夾，點一下檔案就能預覽文字和圖片。' },
    { sel: '#main .card', do: '', say: '勾選需要的檔案，按提取所選就會存到這台裝置。ZIP 檔還能直接加入、刪除或改名裡面的檔案，再另外儲存。' },
  ] },
  { id: 'w-special', only: 'web', title: '特殊壓縮', desc: '批次縮小照片', steps: [
    { sel: '#main .card', do: 'go:special', say: '特殊壓縮可以一次把很多張照片縮小，選寄信、一般或網頁，品質和尺寸就會自動設定好。' },
    { sel: '#main', do: '', say: '每張照片都會列出結果，失敗的會寫出原因，可以單獨重試。影片和 PDF 的壓縮，請用電腦版。' },
  ] },
  { id: 'w-antivirus', only: 'web', title: '防毒中心', desc: '內建規則檢查', steps: [
    { sel: '#main .card', do: 'go:antivirus', say: '線上版用內建規則檢查，例如防毒測試碼、偽裝成照片的程式、含巨集的文件。解壓縮後和壓縮前都會自動檢查。' },
    { sel: '#main .card', do: '', say: '可以按用測試碼試試看，看看發現威脅時會怎麼提醒你。需要每天更新病毒碼的完整掃毒，請用電腦版。' },
  ] },
  { id: 'w-privacy', only: 'web', title: '線上版與手機版', desc: '檔案不上傳、離線也能用', steps: [
    { sel: '.brand', do: 'go:home', say: '線上版和手機版的壓縮引擎就在這台裝置裡執行，檔案不會上傳到任何伺服器，用過一次以後沒有網路也能用。' },
    { sel: '#btnGuide', do: '', say: '工作流程、右鍵選單和多人權限是電腦版的功能。右上角的語音教學按鈕，隨時可以再點開。祝你使用愉快！' },
  ] },
];
