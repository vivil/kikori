/**
 * 開いたり押したりすると、ログアウト、購読の解除、削除、購入のような操作になりかねないリンクを見分ける。
 * リンクの文言と URL の語は、ここだけで決める。判断材料を集めるときに行き先を開くかどうかも、
 * スクリプトで動くリンクを押すかどうかも、同じ語で決める。
 */

/**
 * 押すと、取り消せないことや、サーバーの状態を変えることが起きそうな部品の名前。リンク、開閉の部品、切り替えスイッチで共通に使う。
 * 「登録」「保存」「公開」は、それをする部品の言い方だけを拾う。「登録情報」「非公開」のような、開いて確かめたい部品を巻き込まない。
 * 英語の語は、語の切れ目で数える (border の order には当てない)。
 */
export const RISKY_ACTION_NAME =
  /削除|消去|購入|注文|決済|支払|送信|投稿|申し?込|確定|取り?消|解除|解約|退会|キャンセル|配信停止|購読停止|^公開$|公開(する|します)|ログアウト|ログオフ|サインアウト|オプトアウト|(新規|会員|無料|本|仮)登録|登録(する|します|はこちら)|^登録$|保存(する|します)|を保存$|^保存$|\b(delete|remove|erase|destroy|buy|purchase|checkout|order|pay|payment|submit|send|post|publish|sign ?up|register|save|confirm|approve|log ?(?:out|off)|sign ?(?:out|off)|opt ?out|unsubscribe|cancel)\b/i;

/** 開閉ではなく、押すとサーバー側の状態を変えるトグルを思わせる名前 (フォロー、いいね、購読など)。 */
export const STATE_TOGGLE_NAME = /お気に入り|いいね|フォロー|ブックマーク|購読|ミュート|\b(?:like|favou?rite|follow|bookmark|subscribe|mute|star|pin)\b/i;

/**
 * 開いたり押したりすると、取り返しのつかない操作になりかねないリンクの文言。
 * リンクは、ふつうは別のページを見せるだけなので、部品の名前 (RISKY_ACTION_NAME) ほど広くは取らない。
 * 「投稿一覧」「確定申告について」「Latest post」「Save 20%」のような、開いて確かめたいリンクを巻き込まないよう、
 * 投稿、確定、公開、登録、保存は、それをする言い方 (「投稿する」「保存」) だけを拾い、英語の post、save、register、confirm などは数えない。
 */
export const RISKY_LINK_NAME =
  /log\s*-?\s*(?:out|off)|sign\s*-?\s*(?:out|off)|opt\s*-?\s*out|ログアウト|ログオフ|サインアウト|オプトアウト|delete|remove|unsubscribe|cancel|purchase|buy|pay|order|submit|send|\b(?:erase|destroy|checkout)\b|削除|消去|退会|解除|解約|取り消|取消|キャンセル|配信停止|購読停止|購入|注文|支払|決済|送信|申し込|申込|(?:投稿|確定|公開|登録|保存)(?:する|します)$|^(?:公開|登録|保存)$|を保存$/i;

/** 開くと操作になりかねない URL の語。パスと問い合わせの部分に、語として現れるものを数える。 */
export const RISKY_LINK_URL =
  /(?<![a-z])(?:log-?out|log-?off|sign-?out|sign-?off|opt-?out|delete|remove|destroy|unsubscribe|unsub|stop|cancel|purchase|buy|pay|checkout|order|cart|add|submit|send|update|create|save|edit|vote|confirm|approve|reset|toggle|api)(?![a-z])/i;

/**
 * URL を、内容を読むために GET で開いてよいか。URL として読めないものは開かない。
 * 行き先は、文書ではなく操作のことがある (カートに入れる、など)。そう読める URL は開かない。
 */
export function safeToOpen(url: string): boolean {
  try {
    const { pathname, search } = new URL(url);
    return !RISKY_LINK_URL.test(urlWords(decodeURIComponent(pathname + search)));
  } catch {
    return false;
  }
}

/**
 * URL の語の切れ目を、ハイフンにそろえる。キャメルケースの大文字の手前 (doLogout、deleteAccount) と、下線 (sign_out) を切れ目にする。
 * RISKY_LINK_URL は、英字に続かない語だけを数えるので、切れ目がないと doLogout の logout に当たらない。
 */
export function urlWords(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/_/g, "-");
}
