// 環境変数の掃除は、設定を読むモジュールより先に読み込む。
import "./clean-env.js";
import { fileURLToPath } from "node:url";
import { configure, getSettings } from "../src/config.js";
import { useDesktop } from "../src/desktop.js";

// 検査の関数を直接呼ぶテストのために、このコンピューターのブラウザを使う設定にする。
useDesktop();

// file: の範囲は、テストを実行するディレクトリではなく、このリポジトリに固定する。
configure({ ...getSettings(), fileRoot: fileURLToPath(new URL("../../", import.meta.url)) });
