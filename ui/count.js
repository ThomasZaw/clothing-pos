import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { sum } from '../engine/money.js';
import { stockList, stockOf } from '../engine/state.js';
import { cx, Empty, Ks, many, Money, Photo, Pick, Stepper, Text, useScanner, variantName } from './parts.js';
import { useKept, useShop } from './store.js';

// Count one group at a time. The person counting does not see our number until the end,
// because people tend to "find" the number they expect.
export function Count() {
  const { shop, act, say, sure } = useShop();
  const isLine = ([id, line]) => id in shop.variants && [line?.counted, line?.expected].every(Number.isSafeInteger);
  const isDraft = (d) => typeof d.id === 'string' && ['shop', 'store'].includes(d.place) && typeof d.costs === 'object'
    && [d.counted, d.zeros ?? {}].every((all) => Object.entries(all).every(isLine));
  const groups = [...new Set(Object.values(shop.products).map((p) => p.group))];
  const fresh = () => ({ id: crypto.randomUUID(), place: 'shop', group: groups[0], counted: {}, zeros: null, note: '', costs: {} });
  // Counting a rack takes long, so the count stays here when somebody opens another page or the till locks.
  // zeros is what the system said about the skipped sizes when someone ticked "we have none". Later deliveries stay.
  const [draft, keep] = useKept('count', fresh, isDraft);
  const { id, place, group, counted, zeros, note, costs } = draft;
  const change = (changes) => keep({ ...draft, ...changes });
  const [checking, setChecking] = useState(false);
  const variants = stockList(shop).filter((v) => shop.products[v.product].group === group);

  const now = (variant) => ({
    expected: stockOf(shop, variant.id)[place],
    lastCount: shop.lastCount[`${place} ${variant.id}`],
    moves: shop.stock[variant.id]?.moves.length,
  });
  // I remember what the system said at the first piece, so later sales are not called a loss.
  // If somebody sells this size while I am still counting it, nobody can know which one it was.
  const set = (variant, n) => {
    const { [variant.id]: before, ...rest } = counted;
    // Whoever touches a size takes it out of "we have none of them" too.
    const { [variant.id]: _, ...others } = zeros ?? {};
    const put = (next) => change({ counted: next, zeros: zeros && others });
    // One tap too many must not count as zero. Going back from 1 means not counted yet.
    if (n === 0 && before?.counted) return put(rest);
    const first = before ?? now(variant);
    if (first.moves === now(variant).moves) return put({ ...counted, [variant.id]: { ...first, counted: n } });
    put(rest);
    say(`${variantName(variant)} moved while you counted. Count that size again from the start.`, 'bad');
  };
  // Another shelf is another count. Fifty scanned tags must not go away with one tap.
  const go = async (next) => {
    if (Object.entries(next).every(([key, value]) => draft[key] === value)) return;
    const pieces = many(sum(Object.values(counted), (c) => c.counted), 'piece');
    if (Object.keys(counted).length && !(await sure('Leave this count?', `You counted ${pieces} here and did not save it. It will be forgotten.`, 'Forget it'))) return;
    keep({ ...fresh(), place, group, ...next });
  };
  useScanner((code) => {
    const variant = variants.find((v) => v.code === code);
    if (!variant) return say('That tag is not in this group.', 'bad');
    set(variant, (counted[variant.id]?.counted ?? 0) + 1);
  });

  const skipped = variants.filter((v) => !counted[v.id]);
  // Forgetting a shelf must not wipe its stock, so skipped sizes only count as 0 when someone says so.
  const lines = variants.filter((v) => counted[v.id] ?? zeros?.[v.id]).map((variant) => {
    const line = counted[variant.id] ?? zeros[variant.id];
    const difference = line.counted - line.expected;
    const isNew = difference > 0 && !rules.knowsCost(shop, variant.id);
    const value = rules.countValue(shop, variant.id, difference, costs[variant.product]);
    return { variant, ...line, difference, isNew, value, ...(isNew && { cost: costs[variant.product] }) };
  });
  const wrong = lines.filter((l) => l.difference);
  const newItems = [...new Set(lines.filter((l) => l.isNew).map((l) => l.variant.product))];

  async function save() {
    const input = { place, note, shown: sum(lines, (l) => l.value), lines: lines.map(({ variant, counted: n, expected, lastCount, cost }) => ({ variant: variant.id, counted: n, expected, lastCount, cost })) };
    if (!(await act(rules.count, input, id))) return;
    say('Count saved. The stock is correct now.');
    keep({ ...fresh(), place, group });
    setChecking(false);
  }

  if (checking) {
    return html`<div class="narrow">
      <h2>${wrong.length ? `${many(wrong.length, 'difference')} found` : 'Everything matches'}</h2>
      ${skipped.length > 0 && html`<label class="check"><input type="checkbox" checked=${Boolean(zeros)}
        onChange=${(e) => change({ zeros: e.target.checked ? Object.fromEntries(skipped.map((v) => [v.id, { counted: 0, ...now(v) }])) : null })} /> ${many(skipped.length, 'size')} not counted. We have none of them.</label>`}
      <ul class="list">${wrong.map((l) => html`<li class="list-row flat compare">
        <${Photo} of=${l.variant.photo} />
        <span>${shop.products[l.variant.product].name}<small>${variantName(l.variant)}</small></span>
        <span class="quiet">${l.expected} in the system, ${l.counted} counted</span>
        <b class=${cx('number', l.difference < 0 && 'alert')}>${l.difference > 0 ? '+' : ''}${l.difference}</b></li>`)}</ul>
      ${newItems.map((id) => html`<${Money} label=${`${shop.products[id].name} is new. What did one cost you?`} blank=${null} value=${costs[id]}
        onInput=${(cost) => change({ costs: { ...costs, [id]: cost } })} hint="Without it, the profit would be wrong. Type 0 if it was free." />`)}
      ${wrong.length > 0 && html`<p class="bill-total"><span>Difference at cost</span><b><${Ks} of=${sum(wrong, (l) => l.value)} /></b></p>
        <${Text} label="Note" value=${note} onInput=${(text) => change({ note: text })} hint="For example: two found behind the shelf." />`}
      <div class="row end"><button class="plain" onClick=${() => setChecking(false)}>Count again</button>
        <button class="main" disabled=${newItems.some((item) => costs[item] == null)} onClick=${save}>Save the count</button></div>
    </div>`;
  }
  return html`
    <div class="tools">
      <${Pick} small label="Place" value=${place} onPick=${(p) => go({ place: p })} options=${[['shop', 'Shop floor'], ['store', 'Storeroom']]} />
      <${Pick} small label="Group" value=${group} onPick=${(g) => go({ group: g })} options=${groups.map((g) => [g, g])} />
    </div>
    <p class="quiet">Scan each tag, or tap plus. A size with a small line is not counted yet. If there are none, tap minus until it says 0.</p>
    <ul class="list">${variants.map((variant) => html`<li class="list-row flat" key=${variant.id}>
      <${Photo} of=${variant.photo} />
      <span>${shop.products[variant.product].name}<small>${variantName(variant)}</small></span>
      <${Stepper} value=${counted[variant.id]?.counted ?? null} onChange=${(n) => set(variant, n)} label=${`${shop.products[variant.product].name}, ${variantName(variant)}`} />
    </li>`)}</ul>
    ${!variants.length && html`<${Empty} title="Nothing in this group" />`}
    <div class="stick"><span>${many(sum(lines, (l) => l.counted), 'piece')} counted</span>
      ${lines.length > 0 && html`<button class="plain" onClick=${() => go({ id: crypto.randomUUID() })}>Start again</button>`}
      <button class="main" disabled=${!lines.length} onClick=${() => setChecking(true)}>Compare</button></div>`;
}
