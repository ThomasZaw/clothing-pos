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
| Money | Open and close the day, expenses, pay tax, move money, check each wallet, profit, what the shop owns and owes |
| Staff | Cashier, manager, owner. A manager approves big discounts, refunds and changes to a customer. The owner approves money out of a wallet or the bank. Only the owner sees profit, the wallets and bank, and what the shop is worth |
| Make it yours | Shop name, colours, layout, payment types, tax, rounding, discount limit, money back or exchange only, backup and restore. A real shop starts empty |

## How the data works

Everything that happens is one record in a list: a sale, a delivery, an expense. **Records are never edited.**
The screen, the stock and the reports are all worked out by reading the list from the start.

```
tap Pay -> check the rules -> read the record once -> save it -> stock, money and reports change together
```

A mistake is fixed with a new record, so the history always tells the truth. Not every mistake has its own button yet, see the end. Every record has an id, so a double tap counts once. Every bill has its own number too, so two windows cannot finish the same bill twice.
Before a record is saved, it is tried on a small copy of the shop. A record that could not be read again would lock the shop, so it is refused.

## Money rules

- Money is a whole number of kyats. Percent discounts round down.
- A discount on the whole sale is shared over the lines so the parts add up exactly. This makes returns fair.
- Every record that touches money writes entries that add up to zero (double entry). If they do not, it is not saved.
- Stock is valued at average cost. Transport is shared into it. The last piece takes whatever value is left, so nothing stays behind.
- Damaged pieces leave the shelf at once and their cost becomes a loss. They can still go back to the supplier.
- Cash can round down to 50 or 100 Ks. Other payments are exact. Prices already include tax.
- Cash cannot move while the day is closed. Every kyat in the drawer belongs to a day.
- A supplier cannot give back more than the pieces cost us.
- An empty cost is not zero. Free pieces need a typed 0.
- A refund is what the customer really paid. Cash refunds round down too, so a visit can leave up to 49 Ks with the shop, or 99 Ks if it rounds to 100.
- A wallet payment for part of a bill is in the books at once, as money we owe that customer. The sale uses it up, or it is given back. Until then the bill cannot change: not the customer, the clothes or the discount.
- Tax in the prices is owed from the first sale. Paying it makes the debt smaller and is not a cost.
- Stock that is counted for the first time is the owner's, not a profit.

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
| Two tabs open | Only one can write at a time. It reads the other tab's records first. If a price, a debt, a deposit, a part payment, a balance on the screen or the open day changed since then, nothing is saved and the person looks again. The same for an item, a customer or a person that was changed in the other tab |
| Two tabs make the shop, or one opens a backup | The first shop stays. A tab that still shows the old shop cannot write into the new one |
| The till stops after a part payment | The money is in the books. The bill is under *on hold* in every window, and asks only for the rest |
| Somebody leaves the till with a question open | Locking answers it with no. Nothing from before the lock can be saved |
| The day stays open after midnight | Money says so, and shows what this day sold since it opened |
| The till stops while a held bill opens | It is on the bill or still on hold, never lost |
| Plus was tapped by mistake in a count | Going back from 1 means not counted. One more minus is a real zero |
| An item gets a new name or is hidden | Old receipts keep the old name. Hidden sizes stay in Stock and Count until they are gone |
| The system says 0 but the shirt is in your hand | The till asks first. With a manager's PIN it writes the piece in as "found", then sells it, so stock never goes below zero |
| Wrong count | A second count makes a new record. The old one stays |
| Browser data deleted | Only a backup file brings it back. Setup shows when the last one was asked for and how many records came after it. It cannot know if the file was kept, so it says to look |
| Backup file is broken or changed | Every record is made again by the same rules, and must give the same pieces, costs, receipt and money. If one is different, nothing is replaced. A new file also knows how many records it had, so a cut file is refused. An older file does not, so the till shows its last receipt, stock and money and the owner decides. This finds accidents, not cheating |
| The open bill or count in the browser is damaged | It is thrown away and the shop opens. Saved records are never touched |
| A shop changes its return rule | Each new sale keeps the rule it was sold with. A sale from before this version follows the rule of today |
| A backup is older than a setting | It opens, and the new setting gets the value that fits what the shop did before |

## What it does not do

- No sync between computers. That needs a server.
- PINs stop mistakes, not thieves. Anyone who can open this computer's files can read the data.
- It does not talk to KBZPay or WavePay. Staff check the shop's own wallet first.
- It is not tax or accounting advice.
- Days and months follow the clock and time zone of this computer. If somebody changes the time zone, a sale close to midnight can move to another day in the reports. Keep it on Yangon time.
- The day list on Receipts shows what the receipts are worth, not the money of that day. A deposit may have come earlier. The money book of today is on the Money page.

Not built yet, and a real shop may miss it:

- Credit for customers who take clothes now and pay later
- A page each evening that settles every wallet and the card by itself, not only the drawer
- One account for each supplier, with advances and one payment for many orders
- Debts and deposits from before the first day, and reports as a CSV file
- Screens in Burmese, new colours and sizes on an old item, the supplier's own barcodes, and many items at once
- A button that turns back a wrong cost, transfer, delivery or supplier payment

## Done means

- [x] Rules have tests: discounts, change, returns, exchange, average cost, set aside, day close, permissions, double tap, broken backup
- [x] After 5,000 random tries, about 2,000 of them allowed, the accounts still balance and stock equals its history
- [x] A whole day works on screen: open, sell, exchange, receive, count, spend, close
- [x] Clean at 360, 768, 1280 and 1440 px, by touch and by keyboard. The last round was looked at again at 390 and 1280
- [x] Works after the internet is turned off
- [x] Five shops look and work differently on the same engine
- [x] A second review (by Codex) found 39 problems in the rules and screens. All of them were fixed or answered here, and the money ones now have a test
- [x] A third review, from the faults of a sister till: each one was tried here, fixed where it was true, and has a test in `tests/review.test.js`
- [x] A fourth review, again by Codex: 35 faults and the wording. Backups are worked out again now, part payments are in the books, and a real shop can start empty
- [x] A fifth review, again by Codex: 35 faults. 34 are fixed, and the time zone is written down above. The tests pass on any date
