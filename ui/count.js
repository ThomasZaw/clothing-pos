import { html, useState } from '../vendor/preact-htm.js';
import * as rules from '../engine/rules.js';
import { sum } from '../engine/money.js';
import { stockList, stockOf } from '../engine/state.js';
import { cx, Empty, Ks, many, Money, Photo, Pick, Stepper, Text, useScanner, variantName } from './parts.js';
import { useShop } from './store.js';

// Count one group at a time. The person counting does not see our number until the end,
// because people tend to "find" the number they expect.
export function Count() {
  const { shop, act, say } = useShop();
  const groups = [...new Set(Object.values(shop.products).map((p) => p.group))];
  const [place, setPlace] = useState('shop');
  const [group, setGroup] = useState(groups[0]);
  const [counted, setCounted] = useState({});
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState('');
  const [costs, setCosts] = useState({});
  // What the system said about the skipped sizes when someone ticked "we have none". Later deliveries stay.
  const [zeros, setZeros] = useState(null);
  const [id, setId] = useState(crypto.randomUUID());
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
    // One tap too many must not count as zero. Going back from 1 means not counted yet.
    if (n === 0 && before?.counted) return setCounted(rest);
    const first = before ?? now(variant);
    if (first.moves === now(variant).moves) return setCounted({ ...counted, [variant.id]: { ...first, counted: n } });
    setCounted(rest);
    say(`${variantName(variant)} moved while you counted. Count that size again from the start.`, 'bad');
  };
  const restart = (change) => {
    setCounted({});
    setZeros(null);
    setChecking(false);
    setId(crypto.randomUUID());
    change();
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
    const input = { place, note, lines: lines.map(({ variant, counted: n, expected, lastCount, cost }) => ({ variant: variant.id, counted: n, expected, lastCount, cost })) };
    if (!(await act(rules.count, input, id))) return;
    say('Count saved. The stock is correct now.');
    restart(() => setNote(''));
  }

  if (checking) {
    return html`<div class="narrow">
      <h2>${wrong.length ? `${many(wrong.length, 'difference')} found` : 'Everything matches'}</h2>
      ${skipped.length > 0 && html`<label class="check"><input type="checkbox" checked=${Boolean(zeros)}
        onChange=${(e) => setZeros(e.target.checked ? Object.fromEntries(skipped.map((v) => [v.id, { counted: 0, ...now(v) }])) : null)} /> ${many(skipped.length, 'size')} not counted. We have none of them.</label>`}
      <ul class="list">${wrong.map((l) => html`<li class="list-row flat compare">
        <${Photo} of=${l.variant.photo} />
        <span>${shop.products[l.variant.product].name}<small>${variantName(l.variant)}</small></span>
        <span class="quiet">${l.expected} in the system, ${l.counted} counted</span>
        <b class=${cx('number', l.difference < 0 && 'alert')}>${l.difference > 0 ? '+' : ''}${l.difference}</b></li>`)}</ul>
      ${newItems.map((id) => html`<${Money} label=${`${shop.products[id].name} is new. What did one cost you?`} value=${costs[id]}
        onInput=${(cost) => setCosts({ ...costs, [id]: cost })} hint="Without it, the profit would be wrong." />`)}
      ${wrong.length > 0 && html`<p class="bill-total"><span>Difference at cost</span><b><${Ks} of=${sum(wrong, (l) => l.value)} /></b></p>
        <${Text} label="Note" value=${note} onInput=${setNote} hint="For example: two found behind the shelf." />`}
      <div class="row end"><button class="plain" onClick=${() => setChecking(false)}>Count again</button>
        <button class="main" disabled=${newItems.some((id) => !costs[id])} onClick=${save}>Save the count</button></div>
    </div>`;
  }
  return html`
    <div class="tools">
      <${Pick} small label="Place" value=${place} onPick=${(p) => restart(() => setPlace(p))} options=${[['shop', 'Shop floor'], ['store', 'Storeroom']]} />
      <${Pick} small label="Group" value=${group} onPick=${(g) => restart(() => setGroup(g))} options=${groups.map((g) => [g, g])} />
    </div>
    <p class="quiet">Scan each tag, or tap plus. A size with a small line is not counted yet. If there are none, tap minus.</p>
    <ul class="list">${variants.map((variant) => html`<li class="list-row flat" key=${variant.id}>
      <${Photo} of=${variant.photo} />
      <span>${shop.products[variant.product].name}<small>${variantName(variant)}</small></span>
      <${Stepper} value=${counted[variant.id]?.counted ?? null} onChange=${(n) => set(variant, n)} label=${`${shop.products[variant.product].name}, ${variantName(variant)}`} />
    </li>`)}</ul>
    ${!variants.length && html`<${Empty} title="Nothing in this group" />`}
    <div class="stick"><span>${many(sum(lines, (l) => l.counted), 'piece')} counted</span>
      <button class="main" disabled=${!lines.length} onClick=${() => setChecking(true)}>Compare</button></div>`;
}
