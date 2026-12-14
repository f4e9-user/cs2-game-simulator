export const MONEY_MAX = 99_999;

// One existing save unit is always 1,000 yuan. No conversion of balances on load.
export function formatMoney(units: number): string {
  const yuan = Math.round(Math.abs(units) * 1000);
  const sign = units < 0 && yuan ? '-' : '';
  const value =
    yuan >= 100000 && yuan % 1000 === 0
      ? (yuan / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '万'
      : yuan.toLocaleString('zh-CN');
  return sign + '¥' + value;
}

// Stories and historic saves still contain amounts in the previous display unit.
// Avoid map scores, nicknames, or tokens such as 4K when not about money.
export function localizeMoney(text: string): string {
  return text.replace(/(?<![a-zA-Z0-9.])(\d+(?:\.\d+)?)K(?![a-zA-Z0-9])/g, (raw, amount, at) =>
    /(?:资金|薪|奖金|支出|费用|开销|花费|支付|房产|抵押|还款|租金|生活费|住宿|入账|收入|贷款|借款|负债|报酬|利息|欠款|分成|首付|差旅|奖励|维护|违约金|路费|报销|成本|积蓄|积攒|手术费|借|钱|存款|打款|罚款|转账|买|价格|损失|花了|赚取|欠下|医疗|到账|余额|车费|补贴|租房|经营|月供|赞助|报价|现金|学费|捐款|押金|救济|[+-])/.test(
      text.slice(Math.max(0, at - 30), at),
    )
      ? formatMoney(Number(amount))
      : raw,
  );
}
