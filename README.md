# QZSS 災危通報チャットプレビュー

[ブラウザでプレビューを開く](https://sake846.github.io/dcr-dcx-format/dcr-dcx-format/)

2026年12月のQZSS試験通報を、スマートフォン、T-Deck Plus、T-Deck Pro（InkHUD、日本語フォント導入想定）、T-Lora Pager、T-Watch Ultra、T-Watch S3 Plus（MUI想定）で比較できます。受信した通常放送などのMT43・MT44生電文も入力できます。

[Meshtasticの表示・転送ルール](qzss-meshtastic-rules.md)

## 生電文の復号

ブラウザの標準JavaScriptでL1S電文のCRCを確認し、MT43・MT44を読み取ります。MT43では北西太平洋津波、台風、海上情報を含む災害種別を処理します。MT44では共通項目と国内の規定配信元を処理します。辞書にないコードはコード番号で表示し、未対応のMT43災害種別やMT44の国・配信元固有領域もエラーにせず、入力電文を詳細欄に残します。コード辞書は全地域・全機関を網羅していないため、数値表示になる項目があります。

元電文の一覧 `dcr-dcx-format/qzss-trial-data.js` は2026年12月第1回の公開試験配信です。復号処理は `dcr-dcx-format/qzss-decoder.js` にあります。

