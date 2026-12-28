# Clothing store POS

One screen for a clothing shop: selling, stock, buying, customers and the accounts. It runs in the browser, works without internet and needs no build.

![Hnin Lane, one of the five sample shops](docs/hnin-lane.webp)

## Try it

```bash
npm start
```

Open http://localhost:8080 and choose a shop. PINs: owner **1111**, manager **2222**, cashier **3333**.
Each sample shop has ten weeks of sales in it. Break anything you like, then use *Setup, Backup, Start again*.

## Five shops, one engine

| | |
|---|---|
| ![](docs/street-19.webp) **Street 19.** Clothes on a rail, bill along the bottom | ![](docs/little-tamarind.webp) **Little Tamarind.** Large coloured tiles for children's clothes |
| ![](docs/shwe-acheik.webp) **Shwe Acheik House.** One piece of silk at a time | ![](docs/depot-48.webp) **Depot 48.** No photos. A scanner, a keyboard and speed |

The look is one word in [shops/index.js](shops/index.js). You can also change it while the shop is open.

## What it does

- **Sell:** colours and sizes with pieces left, barcode scanner, discounts, hold, set aside with a deposit
- **Pay:** cash with change, KBZPay, WavePay, card, or a mix of them
- **Bring back:** return and exchange from the old receipt, at the price the customer really paid
- **Stock:** shop floor and storeroom, counting, damage, history of every piece, printed tags
- **Buy:** orders that start from what is low, part deliveries, transport cost, supplier debts
- **Money:** day close with a note count, costs, profit, what we own, what sells, what is asleep

## How it works

Every action is one record in a list, and records are never edited. Stock, money and reports are all read from that list.

```
ui/       screens        ask a question, show the answer
engine/   the rules      check, then make one record
shops/    five samples   names, prices, settings
styles/   the looks      base, sell, and one block for each shop
```

Start with these three files:

1. [engine/money.js](engine/money.js): how a discount is shared so nothing is lost
2. [engine/rules.js](engine/rules.js): one function for each thing a shop can do
3. [engine/state.js](engine/state.js): how a list of records becomes a shop

[PLAN.md](PLAN.md) has the money rules with an example in numbers, and what can go wrong.

## Make it yours

Copy one shop in `shops/index.js`, then change its name, prices and settings. Garment photos live in `photos/` as `shirt-sky.webp`.
After you add a file, run `node tools/files.js` so it also works offline.

## Test it

```bash
npm test
```

One test tries 5,000 random things on a shop, about 2,000 are allowed, then it checks that the books still balance.
Another opens the same shop in two windows, with a small stand-in for the browser's database.

## Know this before a real shop uses it

- The data lives in one browser on one computer. Save a backup every day, and look that the file is really there. For two tills you need a server.
- PINs stop mistakes, not thieves. A manager does not see profit, the bank or what the shop is worth, but the file on the computer holds everything.
- It does not connect to KBZPay or WavePay. Look at the shop's own phone before you say yes.

## Licence

[MIT](LICENSE). Made by ZeonaX in Yangon. The shops and customers are made up.
Preact and htm are in `vendor/` (MIT and Apache 2.0), icons are Phosphor (MIT), and each font has its licence in `fonts/`.
