# Downhill Ride

山道を一人称で下るローポリ・サイクリングゲーム(Three.js / TypeScript / Vite)。

- 速度が上がると風の筋・視野の広がり・細かな振動で疾走感が増す
- 操作: 画面の左/右を**押し続ける**と、その方向へ曲がる(長いほど鋭く曲がる)/ **上へスワイプ**でジャンプ(PC は ←→ と Space)
- 速いまま鋭く曲がると転倒(画面の縁が赤くなったら警告)。丸太・岩・穴・ジャンプ台あり
- お邪魔ギミック: **倒れてくる木**(道脇で傾いた木が、近づくときしんで道へ倒れる。反対側へよけるか幹の部分をジャンプ)、**対向車**(ヘッドライトとクラクション。横によける)
- URL パラメータ: `?cam=3`(自分を後ろから見る)/ `?cam=3&side=1`(横から)、`?debug`(FPS・調整パネル)、`?seed=123`(コース固定)、`?eruda`(スマホ用コンソール)、`?start=30000`(遠い地点から開始)、`?hz=tree` / `?hz=car`(スタート直後に木/車を出す確認用)
- 開発: `npm install --include=dev` → `npm run dev` / `npm test` / `npm run build`
- 公開: GitHub Pages(main へのマージで自動デプロイ)。設定 → Pages → Source を **GitHub Actions** にする

## サウンド(すべて WebAudio で生成、音声ファイルなし)
- BGM 3種: **シンセポップ**(D, 140BPM)/ **ロック**(E, 150BPM)/ **EDM**(C, 128BPM)。タイトル画面の「BGM:」ボタンで切替、BGM・効果音の音量スライダーあり(端末に保存)
- 速度が上がるほど BGM が明るく・厚くなる(フィルタとパート追加)。空中ではこもり、着地で戻る。転倒で止まり、カウントダウン→GO で曲頭、ゴールでファンファーレ
- 走行音: 風(速度²)、タイヤのロードノイズとブロックの唸り、惰性走行時のラチェット音(フリーハブ)、漕いでいる時のチェーン音、路面の継ぎ目、砂利・草、限界コーナリングのタイヤ鳴き
- 対戦相手の走行音は立体音響(後ろから迫る音が聞こえる)
- サウンドテスト: `sound.html`(全BGM・全効果音をその場で鳴らせる/WAV書き出し)
- コード: `src/audio/`(engine 土台 / instruments 楽器 / songs 曲データ / music シーケンサ / ride 走行音 / ghostvoices 相手の音 / index ゲーム用API)

## オンライン(中継サーバ)
- `server/` = Cloudflare Workers + Durable Objects の中継(ルームごとにシード配布と状態転送のみ)
- ローカル確認: `cd server && npm install --include=dev && npm run dev` → ゲームを `?room=test&relay=ws://localhost:8787` で開く
- 本番: GitHub の Secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID`、Variables に `RELAY_URL`(例 `wss://downhill-relay.xxxx.workers.dev`)を登録すると、main へのマージで自動デプロイ
- オンライン対戦: タイトルの「オンライン対戦」でランダムマッチ(2人以上で10秒後、6人で即開始)→ 2000m 先のゴールを目指すレース
- フレンド戦: `?room=名前` 付き URL を開き「フレンド戦」→ 全員が「準備OK」でスタート

## ロードマップ
M0 環境 ✅ / M1 走行プロトタイプ ✅ / M2 無限コース強化 ✅ / M3 転倒・ジャンプ・障害物 ✅ / M4 音・軽量化 ✅ /
M5 中継サーバ(Cloudflare Workers + Durable Objects) ✅ / M6 ランダムマッチ・ゴール付きレース ✅ / 見た目強化 ✅ / 音の作り直し ✅ / M7 仕上げ
