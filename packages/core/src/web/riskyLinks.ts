/**
 * 開いたり押したりすると、ログアウト、購読の解除、削除、購入のような操作になりかねないリンクを見分ける。
 * リンクの文言と URL の語は、ここだけで決める。判断材料を集めるときに行き先を開くかどうかも、
 * スクリプトで動くリンクを押すかどうかも、同じ語で決める。
 */

/** 開いたり押したりすると、取り返しのつかない操作になりかねないリンクの文言。 */
export const RISKY_LINK_NAME =
  /log\s*-?\s*(?:out|off)|sign\s*-?\s*(?:out|off)|opt\s*-?\s*out|ログアウト|ログオフ|サインアウト|delete|remove|unsubscribe|cancel|purchase|buy|pay|order|submit|send|削除|退会|解除|解約|取り消|取消|キャンセル|配信停止|購読停止|購入|注文|支払|決済|送信|申し込|申込/i;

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
    return !RISKY_LINK_URL.test(decodeURIComponent(pathname + search));
  } catch {
    return false;
  }
}
