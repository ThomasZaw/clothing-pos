# Plan: a clothing store POS that runs in the browser

**Who it is for:** a clothing shop with 1 to 6 staff that wants one screen for selling, stock and money.
**Size:** the full counter for one shop on one computer or tablet. No server, no account, no internet needed.

## What it must do

| Area | Must have |
|---|---|
| Sell | Search, scan a barcode, choose colour and size, see what is left, discount a line or the whole sale, hold a sale |
| Pay | Cash with change, KBZPay, WavePay, card, or a mix. Receipt to print |
| Bring back | Return or exchange from the old receipt, back to the shelf or marked as damaged |
| Set aside | Customer pays part now and collects later. The piece leaves the shelf |
| Stock | Size and colour table, shop floor and storeroom, move, count, correct, low stock, history, labels |
| Buy | Suppliers, orders, part deliveries, transport cost, money owed, payments |
| Customers | Phone, what they bought, member discount |
| Money | Open and close the day, expenses, move money, check each wallet, profit, what the shop owns and owes |
| Staff | Cashier, manager, owner. A manager approves big discounts, refunds and changes to a customer. Only the owner sees profit, the wallets and bank, and what the shop is worth |
| Make it yours | Shop name, colours, layout, payment types, tax, rounding, discount limit, backup and restore |

## How the data works

Everything that happens is one record in a list: a sale, a delivery, an expense. **Records are never edited.**
The screen, the stock and the reports are all worked out by reading the list from the start.

```
tap Pay -> check the rules -> read the record once -> save it -> stock, money and reports change together
```

A mistake is fixed with a new record, so the history always tells the truth. Every record has an id, so a double tap counts once.
Before a record is saved, it is tried on a small copy of the shop. A record that could not be read again would lock the shop, so it is refused.

## Money rules

- Money is a whole number of kyats. Percent discounts round down.
- A discount on the whole sale is shared over the lines so the parts add up exactly. This makes returns fair.
- Every record that touches money writes entries that add up to zero (double entry). If they do not, it is not saved.
- Stock is valued at average cost. Transport is shared into it. The last piece takes whatever value is left, so nothing stays behind.
- Damaged pieces leave the shelf at once and their cost becomes a loss. They can still go back to the supplier.
- Cash can round down to 50 Ks. Other payments are exact. Prices already include tax.
- Cash cannot move while the day is closed. Every kyat in the drawer belongs to a day.
- A supplier cannot give back more than the pieces cost us.
- An empty cost is not zero. Free pieces need a typed 0.
- A refund is what the customer really paid. Cash refunds round down too, so each visit can leave up to 49 Ks with the shop.

### One example in numbers

Two shirts at 38,000 and one scarf at 15,000. The sale gets 10% off.

| | Before | Share of the discount | Paid |
|---|---|---|---|
| 2 shirts | 76,000 | 7,600 | 68,400 |
| 1 scarf | 15,000 | 1,500 | 13,500 |
| Total | 91,000 | 9,100 | **81,900** |

The customer brings back one shirt: they get 34,200, half of 68,400. If a shirt cost the shop 21,000, that goes back into stock and out of the cost of sales.

## What can go wrong

| Problem | What happens |
|---|---|
| Power cut while paying | The record is saved whole or not at all. "Paid" shows only after it is saved |
| A sale happens while we count | The count remembers what the system said at that moment, so the sale is not called a loss |
| Two tabs open | Only one can write at a time. It reads the other tab's records first. If a price, a debt or a delivery changed since the form was opened, nothing is saved and the new amount shows |
| Two tabs make the shop, or one opens a backup | The first shop stays. A tab that still shows the old shop cannot write into the new one |
| The till stops after a part payment | A wallet payment stays with the bill in that window. The next screen asks only for the rest |
| The till stops while a held bill opens | It is on the bill or still on hold, never lost |
| Plus was tapped by mistake in a count | Going back from 1 means not counted. Zero has to be chosen |
| An item gets a new name or is hidden | Old receipts keep the old name. Hidden sizes stay in Stock and Count until they are gone |
| The system says 0 but the shirt is in your hand | The till asks first. With a manager's PIN it writes the piece in as "found", then sells it, so stock never goes below zero |
| Wrong count | A second count makes a new record. The old one stays |
| Browser data deleted | Only a backup file brings it back. Setup shows when the last one was asked for. It cannot know if the file was kept, so it says to look |
| Backup file is broken | Every record is checked before anything is replaced: the owner's PIN, each receipt against its payments and money entries, deliveries, debts and stock |

## What it does not do

- No sync between computers. That needs a server.
- PINs stop mistakes, not thieves. Anyone who can open this computer's files can read the data.
- It does not talk to KBZPay or WavePay. Staff check the shop's own wallet first.
- It is not tax or accounting advice.

## Done means

- [x] Rules have tests: discounts, change, returns, exchange, average cost, set aside, day close, permissions, double tap, broken backup
- [x] After 5,000 random tries, about 2,000 of them allowed, the accounts still balance and stock equals its history
- [x] A whole day works on screen: open, sell, exchange, receive, count, spend, close
- [x] Clean at 360, 768, 1280 and 1440 px, by touch and by keyboard
- [x] Works after the internet is turned off
- [x] Five shops look and work differently on the same engine
- [x] A second review (by Codex) found 39 problems in the rules and screens. All of them were fixed or answered here, and the money ones now have a test
- [x] A third review, from the faults of a sister till: each one was tried here, fixed where it was true, and has a test in `tests/review.test.js`
