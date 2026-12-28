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
| Buy | Suppliers, orders, goods received, money owed, payments |
| Customers | Phone, what they bought, member discount |
| Money | Open and close the day, expenses, move cash to the bank, profit, what the shop owns and owes |
| Staff | Cashier, manager, owner. A manager approves big discounts and refunds |
| Make it yours | Shop name, colours, layout, payment types, tax, rounding, discount limit, backup and restore |

## How the data works

Everything that happens is one record in a list: a sale, a delivery, an expense. **Records are never edited.**
The screen, the stock and the reports are all worked out by reading the list from the start.

```
tap Pay -> check the rules -> save one record -> stock, money and reports change together
```

A mistake is fixed with a new record, so the history always tells the truth. Every record has an id, so a double tap counts once.

## Money rules

- Money is a whole number of kyats. Percent discounts round down.
- A discount on the whole sale is shared over the lines so the parts add up exactly. This makes returns fair.
- Every record that touches money writes entries that add up to zero (double entry). If they do not, it is not saved.
- Stock is valued at average cost. The last piece takes whatever value is left, so nothing stays behind.
- Cash can round down to 50 Ks. Other payments are exact. Prices already include tax.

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
| Two tabs open | Only one can write at a time. It reads the other tab's records first |
| The system says 0 but the shirt is in your hand | The sale can go on after a clear warning, and the line shows up in "Check stock" |
| Wrong count | A second count makes a new record. The old one stays |
| Browser data deleted | Only a backup file brings it back. The app reminds you to save one |
| Backup file is broken | It is checked completely before anything is replaced |

## What it does not do

- No sync between computers. That needs a server.
- PINs stop mistakes, not thieves. Anyone who can open this computer's files can read the data.
- It does not talk to KBZPay or WavePay. Staff check the shop's own wallet first.
- It is not tax or accounting advice.

## Done means

- [ ] Rules have tests: discounts, change, returns, exchange, average cost, set aside, day close, permissions, double tap, broken backup
- [ ] After thousands of random actions the accounts still balance and stock equals its history
- [ ] A whole day works on screen: open, sell, exchange, receive, count, spend, close
- [ ] Clean at 360, 768, 1280 and 1440 px, by touch and by keyboard
- [ ] Works after the internet is turned off
- [ ] Five shops look and work differently on the same engine
- [ ] Another developer reviewed the code
