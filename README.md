# QZSS 災危通報チャットプレビュー

[ブラウザでプレビューを開く](https://sake846.github.io/dcr-dcx-format/dcr-dcx-format/)

2026年12月のQZSS試験通報を、スマートフォン、T-Deck Plus、T-Deck Pro（InkHUD、日本語フォント導入想定）、T-Lora Pager、T-Watch Ultra、T-Watch S3 Plus（MUI想定）で比較できます。

[Meshtasticの表示・転送ルール](qzss-meshtastic-rules.md)

## 試験電文の復号

ブラウザの標準JavaScriptで、収録したL1S電文のCRCを確認し、MT43・MT44のフィールドを読み取ります。対象は2026年12月第1回の公開試験配信に収録された通報形式です。元電文は `dcr-dcx-format/qzss-trial-data.js`、復号処理は `dcr-dcx-format/qzss-decoder.js` にあります。コード名と定型文は試験に登場する値を収録しています。
