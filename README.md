# Snack Stand

Concession inventory for schools and parks: stock across several stands, a photo sell screen, QR codes, barcodes and NFC tags, demand forecast and buying list, scheduled price updates, and a customer menu board. Plain HTML, CSS and JavaScript with no build step.

## Run it
Serve this folder over HTTPS from any static host. Locally: `python3 -m http.server`, then open `http://localhost:8000`. Tests: `node --test test/*.test.js`.

| File | What it does |
|---|---|
| `engine.js` | Stock, prices, forecast and reorder math (tested) |
| `app.js`, `styles.css`, `art.js` | Screens and item drawings |
| `store.js`, `homes.js` | Where data lives: sample, this browser, a Claude page, or Supabase |
| `config.js` | Supabase address and publishable key |
| `supabase/` | Database schema and the sign-up function |

## Schools and logins
- Opening a school needs a setup code from the `private.setup_codes` table. Add or delete codes there in the Supabase SQL editor.
- The person who opens a school is its manager. Others join with the school code or invite QR on the Setup page.
- Staff can sell, count, order and add events. Only managers change items, prices, photos and setup. The database enforces this.
- Emails are not verified, and there is no "forgot password" email until you set up an email sender in Supabase. Until then, reset passwords in Supabase under Authentication.
- Item photos are readable by anyone who has their exact link.

## NFC
- USB and Bluetooth readers that type the tag number and press Enter work on any computer.
- Writing blank tags from the app needs Chrome on Android and HTTPS.
- A written tag holds an ordinary web link, so iPhones and Android phones open the item when tapped.

## Third-party code in `vendor/`
qrcode-generator 1.4.4 (MIT), jsQR 1.4.0 (Apache-2.0), supabase-js 2.95.0 (MIT).
