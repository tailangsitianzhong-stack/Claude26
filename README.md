# Downhill Ride

山道を一人称で下るローポリ・サイクリングゲーム(Three.js / TypeScript / Vite)。

- 操作: 画面の左/右を**押し続ける**と、その方向へ曲がる(長いほど鋭く曲がる)/ **上へスワイプ**でジャンプ(PC は ←→ と Space)
- 速いまま鋭く曲がると転倒(画面の縁が赤くなったら警告)。丸太・岩・穴・ジャンプ台あり
- URL パラメータ: `?debug`(FPS・調整パネル)、`?seed=123`(コース固定)、`?eruda`(スマホ用コンソール)、`?start=30000`(遠い地点から開始)
- 開発: `npm install --include=dev` → `npm run dev` / `npm test` / `npm run build`
- 公開: GitHub Pages(main へのマージで自動デプロイ)。設定 → Pages → Source を **GitHub Actions** にする

## オンライン(中継サーバ)
- `server/` = Cloudflare Workers + Durable Objects の中継(ルームごとにシード配布と状態転送のみ)
- ローカル確認: `cd server && npm install --include=dev && npm run dev` → ゲームを `?room=test&relay=ws://localhost:8787` で開く
- 本番: GitHub の Secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID`、Variables に `RELAY_URL`(例 `wss://downhill-relay.xxxx.workers.dev`)を登録すると、main へのマージで自動デプロイ
- 遊び方(M5時点): 同じ `?room=名前` を付けた URL を開いた人同士が同じコースを走り、互いが見える

## ロードマップ
M0 環境 ✅ / M1 走行プロトタイプ ✅ / M2 無限コース強化 ✅ / M3 転倒・ジャンプ・障害物 ✅ / M4 音・軽量化 ✅ /
M5 中継サーバ(Cloudflare Workers + Durable Objects) ✅ / M6 ランダムマッチ・ゴール付きレース / M7 仕上げ
